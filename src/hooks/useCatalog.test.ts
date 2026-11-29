// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useCatalog } from './useCatalog';
import * as storage from '../lib/storage';
import * as archive from '../lib/catalog-archive';
import * as catalog from '../lib/catalog';
import * as imageEngine from '../lib/image-engine';
import { exportPhotos } from '../lib/export';
import { createLocalMask } from '../lib/local-masks';
import { addPhotoSnapshot, createVirtualPhoto, resolvePhotoBeforeEdits } from '../lib/photo-versions';
import { defaultEdits } from '../lib/defaults';
import { MAX_PRESET_FILE_BYTES, parseUserPresets, PresetLibrarySizeError, serializeUserPresets } from '../lib/user-presets';
import type { EditSettings, Photo, Preset } from '../types';

vi.mock('../lib/storage', () => ({ loadCatalog: vi.fn(), saveCatalogChanges: vi.fn() }));
vi.mock('../lib/catalog-archive', async importOriginal => ({ ...await importOriginal<typeof import('../lib/catalog-archive')>(), readCatalogArchive: vi.fn(), createCatalogArchive: vi.fn() }));

function photo(id = 'existing'): Photo {
  return catalog.hydratePhoto(catalog.createPhotoRecord({ id, name: `${id}.png`, blob: new Blob(['image'], { type: 'image/png' }), source: '', thumbnail: '', width: 320, height: 240, bytes: 5, mime: 'image/png', importedAt: 1 }));
}
function detailedPreset(id: string): Preset {
  const mask = createLocalMask('brush');
  mask.strokes = Array.from({ length: 24 }, (_, index) => ({ id: `stroke-${index}`, mode: 'paint' as const, radius: 0.02, feather: 0, opacity: 100, points: Array.from({ length: 1024 }, () => ({ x: 0.12345678901234567, y: 0.8765432109876543 })) }));
  return { id, name: 'Detailed mask', group: 'Masks', settings: { masks: [mask] } };
}
function deferred<T>() {
  let resolve!: (value: T) => void; let reject!: (cause: unknown) => void;
  const promise = new Promise<T>((accept, decline) => { resolve = accept; reject = decline; });
  return { promise, resolve, reject };
}
let root: Root | undefined;
let container: HTMLDivElement;
let current: ReturnType<typeof useCatalog>;
async function mount() {
  function Harness() { current = useCatalog(); return null; }
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
  await act(async () => { root!.render(createElement(Harness)); });
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.mocked(storage.loadCatalog).mockReset().mockResolvedValue({ photos: [photo()], albums: [{ id: 'existing-album', name: 'Existing', createdAt: 1 }], presets: [] });
  vi.mocked(storage.saveCatalogChanges).mockReset().mockResolvedValue(undefined);
  vi.mocked(archive.readCatalogArchive).mockReset().mockResolvedValue({ photos: [photo('incoming')], albums: [{ id: 'new-album', name: 'Incoming', createdAt: 2 }] });
  vi.mocked(archive.createCatalogArchive).mockReset().mockResolvedValue(new Blob(['backup']));
});
afterEach(async () => { if (root) await act(async () => root!.unmount()); root = undefined; container?.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('batch edit sessions', () => {
  async function mountBatch() {
    vi.mocked(storage.loadCatalog).mockResolvedValueOnce({ photos: [photo('a'), photo('b'), photo('c')], albums: [], presets: [], revision: 4 });
    await mount();
  }

  it('keeps batch undo and redo on the original targets after selection changes', async () => {
    await mountBatch();
    await act(async () => { expect(current.editPhotos(['a', 'b', 'a'], () => ({ exposure: 1 }), 'Exposure')).toBe(true); current.setSelectedId('c'); });
    expect(current.activePhoto?.historyIndex).toBe(0); expect(current.canUndo).toBe(true);
    await act(async () => { current.undo(); });
    expect(current.photos.map(item => item.edits.exposure)).toEqual([0, 0, 0]); expect(current.canRedo).toBe(true); expect(current.canUndo).toBe(false);
    await act(async () => { current.redo(); await current.backupCatalog(); });
    expect(current.photos.map(item => item.edits.exposure)).toEqual([1, 1, 0]); expect(current.selectedId).toBe('c');
    const saved = vi.mocked(storage.saveCatalogChanges).mock.calls.at(-1)![0];
    expect(saved.upserts?.map(item => item.id)).toEqual(['a', 'b']); expect(saved.expectedRevision).toBe(4);
  });

  it('records later single-photo edits, reset, and snapshot restoration as distinct commands', async () => {
    await mountBatch();
    await act(async () => {
      current.editPhotos(['a', 'b'], () => ({ exposure: 1 }), 'Exposure');
      current.setSelectedId('c'); current.updateEdits({ contrast: 20 }, 'Contrast'); current.createSnapshot('Contrast');
      current.resetEdits();
    });
    expect(current.activePhoto?.edits.contrast).toBe(0);
    await act(async () => { current.undo(); }); expect(current.activePhoto?.edits.contrast).toBe(20);
    await act(async () => { current.undo(); }); expect(current.activePhoto?.edits.contrast).toBe(0);
    await act(async () => { current.undo(); }); expect(current.photos.map(item => item.edits.exposure)).toEqual([0, 0, 0]);
    await act(async () => { expect(current.restoreSnapshot(current.activePhoto!.snapshots![0].id)).toBe(true); });
    expect(current.activePhoto?.edits.contrast).toBe(20); expect(current.canRedo).toBe(false);
    await act(async () => { current.undo(); }); expect(current.activePhoto?.edits.contrast).toBe(0);
  });

  it('applies to other targets when the source is unchanged and rejects missing targets or resolver errors atomically', async () => {
    await mountBatch();
    await act(async () => { current.setSelectedId('b'); current.updateEdits({ exposure: 1 }, 'Initial'); });
    await act(async () => { expect(current.editPhotos(['a', 'b'], () => ({ exposure: 0 }), 'Sync')).toBe(true); });
    expect(current.photos.map(item => item.edits.exposure)).toEqual([0, 0, 0]);
    const before = current.photos;
    await act(async () => {
      expect(current.editPhotos(['a', 'missing'], () => ({ exposure: 2 }), 'Sync')).toBe(false);
      expect(current.editPhotos(['a', 'b'], (edits, item) => { edits.hsl.red.hue = 20; if (item.id === 'b') throw new Error('Mask limit reached'); return { hsl: edits.hsl }; }, 'Masks')).toBe(false);
    });
    expect(current.photos).toBe(before); expect(current.error).toBe('Mask limit reached');
    await act(async () => { current.undo(); }); expect(current.photos.map(item => item.edits.exposure)).toEqual([0, 1, 0]);
  });

  it('coalesces only the same command key and keeps explicit gestures separate', async () => {
    await mountBatch();
    await act(async () => {
      current.editPhotos(['a', 'b'], () => ({ exposure: 1 }), 'Exposure', { coalesceKey: 'exposure:a' });
      current.editPhotos(['b', 'a'], () => ({ exposure: 2 }), 'Exposure', { coalesceKey: 'exposure:a' });
      current.editPhotos(['a', 'b'], () => ({ exposure: 3 }), 'Exposure', { coalesceKey: false });
    });
    expect(current.photos[0].history).toHaveLength(3);
    await act(async () => { current.undo(); }); expect(current.photos.map(item => item.edits.exposure)).toEqual([2, 2, 0]);
    await act(async () => { current.undo(); }); expect(current.photos.map(item => item.edits.exposure)).toEqual([0, 0, 0]);
  });

  it.each(['external', 'delete'] as const)('invalidates the batch after %s changes without falling back to a partial undo', async change => {
    await mountBatch();
    await act(async () => { current.editPhotos(['a', 'b'], () => ({ exposure: 1 }), 'Exposure'); });
    await act(async () => {
      if (change === 'delete') await current.removePhotos(['b']);
      else current.setPhotos(photos => photos.map(item => item.id === 'b' ? catalog.applyPhotoEdits(item, { exposure: 2 }, 'Exposure') : item));
      current.setSelectedId('a'); current.undo();
    });
    expect(current.photos[0].edits.exposure).toBe(1); expect(current.canUndo).toBe(false); expect(current.canRedo).toBe(false);
    await act(async () => { current.restoreHistory(0); current.redo(); });
    expect(current.photos[0].edits.exposure).toBe(1);
  });

  it('keeps metadata changes outside the edit timeline', async () => {
    await mountBatch();
    await act(async () => { current.editPhotos(['a', 'b'], () => ({ exposure: 1 }), 'Exposure'); current.updatePhoto('b', { rating: 5 }); current.undo(); });
    expect(current.photos.map(item => item.edits.exposure)).toEqual([0, 0, 0]); expect(current.photos[1].rating).toBe(5);
  });

  it('retains one complete in-memory batch after a save failure and saves its undo on retry', async () => {
    await mountBatch(); vi.mocked(storage.saveCatalogChanges).mockRejectedValueOnce(new Error('Quota'));
    await act(async () => { current.editPhotos(['a', 'b'], () => ({ exposure: 1 }), 'Exposure'); await expect(current.backupCatalog()).rejects.toThrow('pending'); });
    expect(current.photos.map(item => item.edits.exposure)).toEqual([1, 1, 0]); expect(current.canUndo).toBe(true); expect(current.saveState).toBe('error');
    await act(async () => { current.undo(); await current.backupCatalog(); });
    const writes = vi.mocked(storage.saveCatalogChanges).mock.calls;
    expect(writes).toHaveLength(2); expect(writes[1][0].upserts?.map(item => item.edits.exposure)).toEqual([0, 0]); expect(writes[1][0].expectedRevision).toBe(4);
    expect(current.saveState).toBe('saved');
  });

  it('blocks batch edits and undo after a catalog revision conflict', async () => {
    await mountBatch(); vi.mocked(storage.saveCatalogChanges).mockRejectedValueOnce(Object.assign(new Error('Conflict'), { name: 'CatalogConflictError' }));
    await act(async () => { current.editPhotos(['a', 'b'], () => ({ exposure: 1 }), 'Exposure'); await expect(current.backupCatalog()).rejects.toThrow('pending'); current.undo(); expect(current.editPhotos(['a', 'b'], () => ({ exposure: 2 }), 'Exposure')).toBe(false); });
    expect(current.photos.map(item => item.edits.exposure)).toEqual([1, 1, 0]); expect(current.canUndo).toBe(false); expect(current.canRedo).toBe(false);
    expect(storage.saveCatalogChanges).toHaveBeenCalledOnce();
  });

  it('restores persisted single-photo history after a fresh mount', async () => {
    vi.mocked(storage.loadCatalog).mockResolvedValueOnce({ photos: [catalog.applyPhotoEdits(photo('a'), { exposure: 1 }, 'Exposure')], albums: [], presets: [] });
    await mount(); expect(current.canUndo).toBe(true);
    await act(async () => { current.undo(); }); expect(current.activePhoto?.edits.exposure).toBe(0); expect(current.canRedo).toBe(true);
  });

  it('continues undo into loaded history after undoing new commands and discards the former batch redo on every target', async () => {
    const loaded = catalog.applyPhotoEdits(photo('a'), { exposure: 1 }, 'Exposure', 1);
    vi.mocked(storage.loadCatalog).mockResolvedValueOnce({ photos: [loaded, photo('b')], albums: [], presets: [] });
    await mount();
    await act(async () => { current.editPhotos(['a', 'b'], () => ({ contrast: 20 }), 'Contrast'); current.undo(); });
    expect(current.canUndo).toBe(true); expect(current.canRedo).toBe(true);
    await act(async () => { current.undo(); });
    expect(current.photos.map(item => item.edits.exposure)).toEqual([0, 0]); expect(current.photos.map(item => item.history.length)).toEqual([2, 1]);
    await act(async () => { current.redo(); current.redo(); });
    expect(current.photos.map(item => item.edits.contrast)).toEqual([0, 0]); expect(current.photos[0].edits.exposure).toBe(1);
    expect(current.canRedo).toBe(false);
  });

  it('updates availability when choosing the already active history entry clears the session', async () => {
    await mountBatch();
    await act(async () => { current.editPhotos(['a', 'b'], () => ({ exposure: 1 }), 'Exposure'); current.setSelectedId('c'); });
    expect(current.canUndo).toBe(true);
    await act(async () => { current.restoreHistory(0); });
    expect(current.canUndo).toBe(false); expect(current.canRedo).toBe(false);
  });

  it('keeps loaded archive history immediately available and preserves session undo after a rejected archive', async () => {
    await mountBatch();
    await act(async () => { current.editPhotos(['a', 'b'], () => ({ exposure: 1 }), 'Exposure'); });
    vi.mocked(archive.readCatalogArchive).mockRejectedValueOnce(new Error('Bad archive'));
    await act(async () => { await expect(current.restoreCatalog(new Blob())).rejects.toThrow('Bad archive'); current.setSelectedId('c'); current.undo(); });
    expect(current.photos.map(item => item.edits.exposure)).toEqual([0, 0, 0]);
    vi.mocked(archive.readCatalogArchive).mockResolvedValueOnce({ photos: [catalog.applyPhotoEdits(photo('restored'), { exposure: 2 }, 'Exposure')], albums: [] });
    await act(async () => { await current.restoreCatalog(new Blob()); });
    expect(current.activePhoto?.edits.exposure).toBe(2); expect(current.canUndo).toBe(true);
    await act(async () => { current.undo(); }); expect(current.activePhoto?.edits.exposure).toBe(0); expect(current.canRedo).toBe(true);
  });
});

describe('asynchronous batch edits', () => {
  async function mountBatch() {
    vi.mocked(storage.loadCatalog).mockResolvedValueOnce({ photos: [photo('a'), photo('b'), photo('c')], albums: [], presets: [] });
    await mount();
  }

  it('captures deduplicated targets, computes each suggestion, and publishes once after all complete', async () => {
    await mountBatch(); const pending = deferred<Partial<EditSettings>>(); const ids = ['a', 'b', 'a'];
    const producer = vi.fn(async (target: Photo) => target.id === 'a' ? pending.promise : { exposure: 2 });
    let operation!: ReturnType<typeof current.runAsyncEdits>;
    await act(async () => { operation = current.runAsyncEdits(ids, producer, 'Auto'); current.setSelectedId('c'); ids.push('c'); });
    expect(current.photos.map(item => item.edits.exposure)).toEqual([0, 0, 0]);
    await act(async () => { pending.resolve({ exposure: 1 }); expect(await operation).toBe('applied'); });
    expect(producer).toHaveBeenCalledTimes(2); expect(current.photos.map(item => item.edits.exposure)).toEqual([1, 2, 0]); expect(current.selectedId).toBe('c');
    await act(async () => { current.undo(); }); expect(current.photos.map(item => item.edits.exposure)).toEqual([0, 0, 0]);
  });

  it.each(['edit', 'no-op', 'undo', 'redo', 'restore', 'snapshot', 'archive', 'delete', 'newer'] as const)('ignores old results after a later %s', async change => {
    await mountBatch();
    await act(async () => { current.editPhotos(['a', 'b'], () => ({ exposure: 1 }), 'Exposure'); if (change === 'snapshot') current.createSnapshot('Saved'); });
    const pending = deferred<Partial<EditSettings>>(); let operation!: ReturnType<typeof current.runAsyncEdits>;
    await act(async () => { operation = current.runAsyncEdits(['a', 'b'], async () => pending.promise, 'Auto'); });
    await act(async () => {
      if (change === 'edit') current.updateEdits({ exposure: 2 }, 'Exposure');
      else if (change === 'no-op') current.updateEdits({ exposure: 1 }, 'Exposure');
      else if (change === 'undo') current.undo();
      else if (change === 'redo') { current.undo(); current.redo(); }
      else if (change === 'restore') current.restoreHistory(0);
      else if (change === 'snapshot') current.restoreSnapshot(current.photos[0].snapshots![0].id);
      else if (change === 'archive') await current.restoreCatalog(new Blob(['archive']));
      else if (change === 'delete') await current.removePhotos(['b']);
      else expect(await current.runAsyncEdits(['a', 'b'], async () => ({ exposure: 3 }), 'New auto')).toBe('applied');
    });
    const before = current.photos;
    await act(async () => { pending.resolve({ exposure: 4 }); expect(await operation).toBe('stale'); });
    expect(current.photos).toBe(before);
  });

  it('allows metadata changes during computation without replacing the metadata or cancelling the batch', async () => {
    await mountBatch(); const pending = deferred<Partial<EditSettings>>(); let operation!: ReturnType<typeof current.runAsyncEdits>;
    await act(async () => { operation = current.runAsyncEdits(['a', 'b'], async target => target.id === 'a' ? pending.promise : { exposure: 2 }, 'Auto'); current.updatePhoto('a', { rating: 5 }); });
    await act(async () => { pending.resolve({ exposure: 1 }); expect(await operation).toBe('applied'); });
    expect(current.photos[0].rating).toBe(5); expect(current.photos.map(item => item.edits.exposure)).toEqual([1, 2, 0]);
  });

  it('keeps every target unchanged when one producer fails and reports no-op or missing requests', async () => {
    await mountBatch(); const before = current.photos;
    await act(async () => { expect(await current.runAsyncEdits(['a', 'b'], async target => { if (target.id === 'b') throw new Error('Decode failed'); return { exposure: 2 }; }, 'Auto')).toBe('failed'); });
    expect(current.photos).toBe(before); expect(current.error).toBe('Decode failed');
    await act(async () => {
      expect(await current.runAsyncEdits(['a', 'b'], async () => ({ exposure: 0 }), 'Auto')).toBe('unchanged');
      expect(await current.runAsyncEdits([], async () => ({ exposure: 1 }), 'Auto')).toBe('unchanged');
      expect(await current.runAsyncEdits(['a', 'missing'], async () => ({ exposure: 1 }), 'Auto')).toBe('failed');
    });
    expect(current.photos).toBe(before); expect(current.canUndo).toBe(false);
  });

  it.each(['resolve', 'reject'] as const)('discards an unmounted producer that later %s', outcome => {
    return (async () => {
      await mountBatch(); const pending = deferred<Partial<EditSettings>>(); let operation!: ReturnType<typeof current.runAsyncEdits>;
      await act(async () => { operation = current.runAsyncEdits(['a', 'b'], async () => pending.promise, 'Auto'); root!.unmount(); root = undefined; });
      if (outcome === 'resolve') pending.resolve({ exposure: 2 }); else pending.reject(new Error('Decode failed'));
      expect(await operation).toBe('stale'); expect(storage.saveCatalogChanges).not.toHaveBeenCalled();
    })();
  });

  it('does not overwrite a revision conflict error with late asynchronous errors', async () => {
    await mountBatch(); const pending = deferred<Partial<EditSettings>>(); let operation!: ReturnType<typeof current.runAsyncEdits>;
    await act(async () => { current.editPhotos(['a', 'b'], () => ({ exposure: 1 }), 'Exposure'); operation = current.runAsyncEdits(['a', 'b'], async () => pending.promise, 'Auto'); });
    vi.mocked(storage.saveCatalogChanges).mockRejectedValueOnce(Object.assign(new Error('Conflict'), { name: 'CatalogConflictError' }));
    await act(async () => { await expect(current.backupCatalog()).rejects.toThrow('pending'); pending.reject(new Error('Late decode failure')); expect(await operation).toBe('stale'); });
    expect(current.error).toContain('另一个标签页'); expect(current.photos.map(item => item.edits.exposure)).toEqual([1, 1, 0]);
  });
});

describe('catalog restoration transaction boundary', () => {
  it('publishes photos and collections only after the complete transaction commits', async () => {
    const saving = deferred<void>(); vi.mocked(storage.saveCatalogChanges).mockReturnValueOnce(saving.promise);
    await mount();
    let operation!: Promise<archive.CatalogRestoreResult>;
    await act(async () => { operation = current.restoreCatalog(new Blob(['zip'])); await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(storage.saveCatalogChanges).toHaveBeenCalledOnce();
    expect(current.photos.map(photo => photo.id)).toEqual(['existing']);
    expect(current.albums).toHaveLength(1);
    expect(current.canWrite).toBe(false);
    expect(current.busy).toBe(true);
    await act(async () => { current.updateEdits({ exposure: 3 }, 'Blocked edit'); });
    expect(current.activePhoto?.edits.exposure).toBe(0);
    await act(async () => { saving.resolve(); expect(await operation).toEqual({ photos: 1, albums: 1 }); });
    expect(current.photos).toHaveLength(2);
    expect(current.albums).toHaveLength(2);
    expect(current.photos[1].id).not.toBe('incoming');
    expect(current.activePhoto?.id).toBe(current.photos[1].id);
    expect(current.canWrite).toBe(true);
    expect(current.busy).toBe(false);
    expect(current.saveState).toBe('saved');
  });
  it('leaves existing state unchanged on transaction abort and releases temporary object URLs', async () => {
    vi.mocked(storage.saveCatalogChanges).mockRejectedValueOnce(new Error('Quota exceeded'));
    const release = vi.spyOn(catalog, 'releasePhoto');
    await mount(); const existing = current.photos; const albums = current.albums;
    await act(async () => { await expect(current.restoreCatalog(new Blob(['zip']))).rejects.toThrow('Quota'); });
    expect(current.photos).toBe(existing);
    expect(current.albums).toBe(albums);
    expect(current.selectedId).toBe('existing');
    expect(current.canWrite).toBe(true);
    expect(current.busy).toBe(false);
    expect(release.mock.calls.some(([photo]) => photo.id.startsWith('restored-'))).toBe(true);
    await act(async () => { await current.backupCatalog(); });
    expect(storage.saveCatalogChanges).toHaveBeenCalledOnce();
    expect(vi.mocked(archive.createCatalogArchive).mock.calls[0][0]).toBe(existing);
  });
  it('does not start a write for corrupt archives', async () => {
    vi.mocked(archive.readCatalogArchive).mockRejectedValue(new Error('Damaged archive'));
    await mount();
    await act(async () => { await expect(current.restoreCatalog(new Blob(['bad']))).rejects.toThrow('Damaged'); });
    expect(storage.saveCatalogChanges).not.toHaveBeenCalled();
    expect(current.photos).toHaveLength(1);
    expect(current.busy).toBe(false);
  });
  it('flushes existing edits before restoration and cancels when they cannot save', async () => {
    vi.mocked(storage.saveCatalogChanges).mockRejectedValueOnce(new Error('Disk full'));
    await mount();
    await act(async () => {
      current.updateEdits({ exposure: 1.2 }, 'Exposure');
      await expect(current.restoreCatalog(new Blob(['zip']))).rejects.toThrow('Existing catalog changes');
    });
    expect(storage.saveCatalogChanges).toHaveBeenCalledOnce();
    expect(vi.mocked(storage.saveCatalogChanges).mock.calls[0][0].upserts?.[0].id).toBe('existing');
    expect(current.photos).toHaveLength(1);
    expect(current.photos[0].edits.exposure).toBe(1.2);
    expect(current.saveState).toBe('error');
  });
  it('cancels validation after unmount without starting storage writes', async () => {
    const reading = deferred<archive.CatalogArchive>(); vi.mocked(archive.readCatalogArchive).mockReturnValue(reading.promise);
    await mount();
    let operation!: Promise<archive.CatalogRestoreResult>;
    await act(async () => { operation = current.restoreCatalog(new Blob(['zip'])); await Promise.resolve(); });
    const rejected = expect(operation).rejects.toThrow('cancelled');
    await act(async () => { root!.unmount(); root = undefined; reading.resolve({ photos: [], albums: [] }); await rejected; });
    expect(storage.saveCatalogChanges).not.toHaveBeenCalled();
  });
  it('waits for pending edits before creating a backup and blocks an unreadable catalog', async () => {
    await mount();
    await act(async () => { current.updateEdits({ exposure: 1.7 }, 'Exposure'); await current.backupCatalog(); });
    expect(storage.saveCatalogChanges).toHaveBeenCalledOnce();
    expect(vi.mocked(archive.createCatalogArchive).mock.calls[0][0][0].edits.exposure).toBe(1.7);
    await act(async () => { root!.unmount(); }); root = undefined;
    vi.mocked(storage.loadCatalog).mockRejectedValueOnce(new Error('Cannot load'));
    await mount();
    await act(async () => { await expect(current.backupCatalog()).rejects.toThrow('not ready'); await expect(current.restoreCatalog(new Blob())).rejects.toThrow('not ready'); });
  });
  it('keeps content-based duplicate detection after restored photo IDs change', async () => {
    const restored = { ...photo('restored-random-id'), contentId: 'photo-shared-hash' };
    vi.mocked(storage.loadCatalog).mockResolvedValueOnce({ photos: [restored], albums: [], presets: [] });
    vi.spyOn(catalog, 'importPhotoFile').mockResolvedValueOnce({ ...photo('photo-shared-hash'), contentId: 'photo-shared-hash' });
    await mount();
    await act(async () => { await current.importFiles([new File(['same'], 'same.png', { type: 'image/png' })]); });
    expect(current.photos).toHaveLength(1);
    expect(current.error).toContain('已跳过 1 张');
    expect(storage.saveCatalogChanges).not.toHaveBeenCalled();
  });
});

describe('catalog version actions', () => {
  it('creates a selected independent copy and maintains snapshot create/restore/delete behavior', async () => {
    await mount();
    await act(async () => { current.updateEdits({ exposure: 1 }, 'Exposure'); expect(current.createSnapshot('Warm')).toBe(true); });
    const snapshotId = current.activePhoto!.snapshots![0].id;
    await act(async () => { expect(current.createSnapshot('warm')).toBe(false); current.updateEdits({ exposure: -1 }, 'Exposure'); expect(current.restoreSnapshot(snapshotId)).toBe(true); });
    expect(current.activePhoto!.edits.exposure).toBe(1);
    await act(async () => { expect(current.restoreSnapshot('missing')).toBe(false); current.deleteSnapshot(snapshotId); });
    expect(current.activePhoto!.snapshots).toEqual([]);
    let id: string | null = null;
    await act(async () => { id = current.createVirtualCopy(); });
    expect(id).not.toBeNull();
    expect(current.selectedId).toBe(id);
    expect(current.photos).toHaveLength(2);
    await act(async () => { current.updateEdits({ exposure: 2 }, 'Exposure'); });
    expect(current.photos[0].edits.exposure).toBe(1);
    expect(current.activePhoto!.edits.exposure).toBe(2);
    await act(async () => { expect(current.createVirtualCopy('missing')).toBeNull(); expect(current.createSnapshot(' ')).toBe(false); });
  });
});

describe('swapping Before and After', () => {
  async function mountSwap(custom = false) {
    const original = catalog.applyPhotoEdits(photo('original'), { exposure: 2, rotation: 90, straighten: 7, flipHorizontal: true, crop: { x: 0.1, y: 0.2, width: 0.7, height: 0.6 } }, 'Initial', 10);
    if (custom) original.beforeSettings = { ...defaultEdits(), exposure: -1, rotation: 270 };
    const copy = createVirtualPhoto(original, [original], 20);
    vi.mocked(storage.loadCatalog).mockResolvedValueOnce({ photos: [original, copy], albums: [], presets: [], revision: 4 });
    await mount(); return { originalId: original.id, copyId: copy.id };
  }

  it.each([false, true])('atomically swaps both %s custom endpoints only on the explicit version and saves one record', async custom => {
    const { originalId, copyId } = await mountSwap(custom); await act(async () => current.setSelectedId(copyId));
    const previous = current.photos; const expectedBefore = resolvePhotoBeforeEdits(previous[0]);
    await act(async () => { expect(current.swapBeforeAfter(originalId)).toBe(true); await current.backupCatalog(); });
    expect(current.photos[0].edits).toEqual(expectedBefore); expect(current.photos[0].beforeSettings).toEqual(previous[0].edits);
    expect(current.photos[1]).toBe(previous[1]); expect(current.selectedId).toBe(copyId);
    expect(current.photos[0].history.at(-1)!.label).toBe('交换修改前后设置');
    expect(vi.mocked(storage.saveCatalogChanges).mock.calls.at(-1)![0]).toMatchObject({ upserts: [current.photos[0]], expectedRevision: 4 });
    await act(async () => current.undo()); expect(current.photos[0].edits).toEqual(previous[0].edits); expect(current.photos[0].beforeSettings).toEqual(previous[0].beforeSettings);
    await act(async () => current.redo()); expect(current.photos[0].edits).toEqual(expectedBefore); expect(current.photos[0].beforeSettings).toEqual(previous[0].edits);
    await act(async () => current.swapBeforeAfter(originalId)); expect(current.photos[0].edits).toEqual(previous[0].edits); expect(current.photos[0].beforeSettings).toEqual(previous[0].beforeSettings);
    if (!custom) expect(current.photos[0]).not.toHaveProperty('beforeSettings');
  });

  it('swaps the active virtual copy without changing its original', async () => {
    const { copyId } = await mountSwap(true); const previous = current.photos;
    await act(async () => { current.setSelectedId(copyId); expect(current.swapBeforeAfter(copyId)).toBe(true); });
    expect(current.photos[0]).toBe(previous[0]); expect(current.photos[1].edits).toEqual(previous[1].beforeSettings); expect(current.photos[1].beforeSettings).toEqual(previous[1].edits);
  });

  it('reads the latest edits and baseline using an old callback within the same tick', async () => {
    const { originalId } = await mountSwap(); const swap = current.swapBeforeAfter;
    await act(async () => {
      current.updateEdits({ exposure: 3, rotation: 270 }, 'Latest'); current.copyAfterToBefore(originalId);
      current.updateEdits({ exposure: -2, rotation: 180 }, 'Changed'); expect(swap(originalId)).toBe(true);
    });
    expect(current.photos[0].edits).toMatchObject({ exposure: 3, rotation: 270 }); expect(current.photos[0].beforeSettings).toMatchObject({ exposure: -2, rotation: 180 });
  });

  it.each([false, true])('does not save, append history or clear redo on an equal %s custom swap', async custom => {
    await mount(); const id = current.photos[0].id;
    await act(async () => { if (custom) current.copyAfterToBefore(id); current.updateEdits({ exposure: 1 }, 'Exposure'); current.undo(); await current.backupCatalog(); });
    const previous = current.photos; vi.mocked(storage.saveCatalogChanges).mockClear();
    await act(async () => { expect(current.swapBeforeAfter(id)).toBe(true); expect(current.swapBeforeAfter(id)).toBe(true); await current.backupCatalog(); });
    expect(current.photos).toBe(previous); expect(current.canRedo).toBe(true); expect(storage.saveCatalogChanges).not.toHaveBeenCalled();
    await act(async () => current.redo()); expect(current.photos[0].edits.exposure).toBe(1);
  });

  it('preserves later hand-set Before while undoing and redoing an earlier swap and batch', async () => {
    const { originalId, copyId } = await mountSwap();
    await act(async () => {
      current.editPhotos([originalId, copyId], () => ({ exposure: 3 }), 'Batch', { coalesceKey: false });
      current.swapBeforeAfter(originalId); current.copyAfterToBefore(originalId); current.setSelectedId(copyId);
    });
    expect(current.photos[0]).not.toHaveProperty('beforeHistory'); expect(current.photos[0].beforeSettings!.exposure).toBe(0);
    await act(async () => current.undo()); expect(current.photos.map(item => item.edits.exposure)).toEqual([3, 3]); expect(current.photos[0].beforeSettings!.exposure).toBe(0);
    await act(async () => current.undo()); expect(current.photos.map(item => item.edits.exposure)).toEqual([2, 2]);
    await act(async () => { current.redo(); current.redo(); }); expect(current.photos.map(item => item.edits.exposure)).toEqual([0, 3]); expect(current.photos[0].beforeSettings!.exposure).toBe(0);
  });

  it('preserves a pending Auto when independent Before maintenance ends a swap epoch', async () => {
    const { originalId } = await mountSwap(); await act(async () => current.swapBeforeAfter(originalId));
    const pending = deferred<Partial<EditSettings>>(); let automatic!: ReturnType<typeof current.runAsyncEdits>;
    await act(async () => { automatic = current.runAsyncEdits([originalId], async () => pending.promise, 'Auto'); current.copyAfterToBefore(originalId); });
    expect(current.photos[0]).not.toHaveProperty('beforeHistory');
    await act(async () => { pending.resolve({ exposure: 3 }); expect(await automatic).toBe('applied'); });
    expect(current.photos[0].edits.exposure).toBe(3); expect(current.photos[0].beforeSettings!.exposure).toBe(0);
    await act(async () => current.undo()); expect(current.photos[0].edits.exposure).toBe(0);
    await act(async () => current.undo()); expect(current.photos[0].edits.exposure).toBe(2); expect(current.photos[0].beforeSettings!.exposure).toBe(0);
  });

  it('keeps each swap as a distinct command and breaks a gesture after an equal swap', async () => {
    await mount(); const id = current.photos[0].id;
    await act(async () => {
      current.updateEdits({ exposure: 1 }, 'Exposure'); current.copyAfterToBefore(id); current.swapBeforeAfter(id);
      current.updateEdits({ exposure: 2 }, 'Exposure'); current.swapBeforeAfter(id); current.swapBeforeAfter(id);
    });
    expect(current.photos[0].history).toHaveLength(5);
    for (const exposure of [1, 2, 1, 0]) { await act(async () => current.undo()); expect(current.photos[0].edits.exposure).toBe(exposure); }
  });

  it('restores both endpoints when jumping directly over ordinary edits and multiple swaps', async () => {
    const { originalId } = await mountSwap(true); const original = current.photos[0];
    await act(async () => {
      current.swapBeforeAfter(originalId); current.updateEdits({ contrast: 25 }, 'Contrast'); current.swapBeforeAfter(originalId);
    });
    const latest = current.photos[0]; await act(async () => current.restoreHistory(1));
    expect(current.photos[0].edits).toEqual(original.edits); expect(current.photos[0].beforeSettings).toEqual(original.beforeSettings);
    await act(async () => current.restoreHistory(latest.historyIndex));
    expect(current.photos[0].edits).toEqual(latest.edits); expect(current.photos[0].beforeSettings).toEqual(latest.beforeSettings);
  });

  it.each(['changed', 'unchanged', 'missing'] as const)('handles pending Auto after a %s swap request', async change => {
    await mount(); const id = current.photos[0].id;
    if (change === 'changed') await act(async () => current.updateEdits({ exposure: 1 }, 'Exposure'));
    const pending = deferred<Partial<EditSettings>>(); let operation!: ReturnType<typeof current.runAsyncEdits>;
    await act(async () => { operation = current.runAsyncEdits([id], async () => pending.promise, 'Auto'); expect(current.swapBeforeAfter(change === 'missing' ? 'missing' : id)).toBe(change !== 'missing'); });
    await act(async () => { pending.resolve({ exposure: 4 }); expect(await operation).toBe(change === 'missing' ? 'applied' : 'stale'); });
    expect(current.photos[0].edits.exposure).toBe(change === 'missing' ? 4 : 0);
  });

  it('rejects a busy import through an old callback without cancelling pending Auto', async () => {
    await mount(); const id = current.photos[0].id; const swap = current.swapBeforeAfter;
    const pending = deferred<Partial<EditSettings>>(); const decoding = deferred<Photo>(); vi.spyOn(catalog, 'importPhotoFile').mockReturnValueOnce(decoding.promise);
    let automatic!: ReturnType<typeof current.runAsyncEdits>; let importing!: Promise<void>;
    await act(async () => { automatic = current.runAsyncEdits([id], async () => pending.promise, 'Auto'); importing = current.importFiles([new File(['image'], 'new.png', { type: 'image/png' })]); await Promise.resolve(); expect(swap(id)).toBe(false); });
    expect(current.error).toContain('请等待完成');
    await act(async () => { decoding.reject(new Error('Bad image')); await importing; pending.resolve({ exposure: 4 }); expect(await automatic).toBe('applied'); });
  });

  it('rejects busy archive parsing without touching either endpoint', async () => {
    const { originalId } = await mountSwap(); const previous = current.photos; const reading = deferred<archive.CatalogArchive>();
    vi.mocked(archive.readCatalogArchive).mockReturnValueOnce(reading.promise); let restoring!: ReturnType<typeof current.restoreCatalog>;
    await act(async () => { restoring = current.restoreCatalog(new Blob(['archive'])); await new Promise(resolve => setTimeout(resolve, 0)); expect(current.swapBeforeAfter(originalId)).toBe(false); });
    expect(current.photos).toBe(previous); expect(current.error).toContain('请等待完成');
    await act(async () => { reading.resolve({ photos: [], albums: [] }); await restoring; });
  });

  it('blocks pending initial loading, revision conflicts and callbacks after unmount', async () => {
    const loading = deferred<Awaited<ReturnType<typeof storage.loadCatalog>>>(); vi.mocked(storage.loadCatalog).mockReturnValueOnce(loading.promise);
    await mount(); const swap = current.swapBeforeAfter;
    await act(async () => { expect(swap('existing')).toBe(false); }); expect(current.error).toContain('尚未成功载入');
    await act(async () => loading.resolve({ photos: [photo()], albums: [], presets: [] }));
    vi.mocked(storage.saveCatalogChanges).mockRejectedValueOnce(Object.assign(new Error('Conflict'), { name: 'CatalogConflictError' }));
    await act(async () => { current.updateEdits({ exposure: 2 }, 'Exposure'); await expect(current.backupCatalog()).rejects.toThrow('pending'); });
    const previous = current.photos; await act(async () => { expect(swap('existing')).toBe(false); }); expect(current.photos).toBe(previous); expect(current.error).toContain('另一个标签页');
    await act(async () => { root!.unmount(); root = undefined; }); expect(swap('existing')).toBe(false);
  });

  it.each([1, 3, 5])('keeps both endpoints and the prior batch undo when clone %s fails', async failAt => {
    const { originalId, copyId } = await mountSwap(true); await act(async () => current.editPhotos([originalId, copyId], () => ({ exposure: 3 }), 'Batch', { coalesceKey: false }));
    const previous = current.photos; const clone = globalThis.structuredClone; let calls = 0;
    const spy = vi.spyOn(globalThis, 'structuredClone').mockImplementation(value => { if (++calls === failAt) throw new Error('Sensitive clone detail'); return clone(value); });
    try { await act(async () => { expect(current.swapBeforeAfter(originalId)).toBe(false); }); } finally { spy.mockRestore(); }
    expect(current.photos).toBe(previous); expect(current.error).toBe('无法交换修改前后设置，请检查当前照片的调整后重试。');
    await act(async () => current.undo()); expect(current.photos.map(item => item.edits.exposure)).toEqual([2, 2]);
  });

  it.each(['undo', 'restore'] as const)('preserves the swap command when a %s clone fails', async action => {
    const { originalId } = await mountSwap(); await act(async () => current.swapBeforeAfter(originalId)); const previous = current.photos;
    const spy = vi.spyOn(globalThis, 'structuredClone').mockImplementationOnce(() => { throw new Error('Sensitive clone detail'); });
    try { await act(async () => { if (action === 'undo') current.undo(); else current.restoreHistory(1); }); } finally { spy.mockRestore(); }
    expect(current.photos).toBe(previous); expect(current.error).toBe('无法恢复历史设置，当前照片和撤销记录均保持原状。');
    await act(async () => current.undo()); expect(current.photos[0].edits.exposure).toBe(2); expect(current.photos[0]).not.toHaveProperty('beforeSettings');
  });

  it('retries a failed save with the complete latest pair after undo', async () => {
    const { originalId } = await mountSwap(true); const previous = current.photos[0]; vi.mocked(storage.saveCatalogChanges).mockRejectedValueOnce(new Error('Quota'));
    await act(async () => { current.swapBeforeAfter(originalId); await expect(current.backupCatalog()).rejects.toThrow('pending'); });
    expect(current.photos[0].edits.exposure).toBe(-1); expect(current.photos[0].beforeSettings!.exposure).toBe(2); expect(current.saveState).toBe('error');
    await act(async () => { current.undo(); await current.backupCatalog(); });
    const writes = vi.mocked(storage.saveCatalogChanges).mock.calls; expect(writes).toHaveLength(2);
    expect(writes[1][0].upserts![0]).toMatchObject({ edits: previous.edits, beforeSettings: previous.beforeSettings }); expect(writes[1][0].expectedRevision).toBe(4);
  });

  it.each([false, true])('restores %s custom swaps after a fresh hook mount and keeps default provenance', async custom => {
    const { originalId } = await mountSwap(custom); const original = current.photos[0];
    await act(async () => { current.swapBeforeAfter(originalId); await current.backupCatalog(); }); const swapped = current.photos[0];
    await act(async () => { root!.unmount(); root = undefined; }); container.remove();
    vi.mocked(storage.loadCatalog).mockResolvedValueOnce({ photos: [catalog.hydratePhoto(swapped)], albums: [], presets: [] }); await mount();
    await act(async () => current.undo()); expect(current.photos[0].edits).toEqual(original.edits); expect(current.photos[0].beforeSettings).toEqual(original.beforeSettings);
    await act(async () => current.redo()); expect(current.photos[0].edits).toEqual(swapped.edits); expect(current.photos[0].beforeSettings).toEqual(swapped.beforeSettings);
    await act(async () => current.swapBeforeAfter(originalId)); expect(current.photos[0].edits).toEqual(original.edits); expect(current.photos[0].beforeSettings).toEqual(original.beforeSettings);
    if (!custom) expect(current.photos[0]).not.toHaveProperty('beforeSettings');
  });
});

describe('applying Before to current settings', () => {
  async function mountBefore(custom = false) {
    const original = catalog.applyPhotoEdits(addPhotoSnapshot(photo('original'), 'Saved'), {
      exposure: 2, rotation: 90, straighten: 7, flipHorizontal: true,
      crop: { x: 0.1, y: 0.2, width: 0.7, height: 0.6 },
    }, 'Initial', 10);
    if (custom) original.beforeSettings = { ...defaultEdits(), exposure: -1, crop: { x: 0.2, y: 0.1, width: 0.5, height: 0.7 } };
    const copy = createVirtualPhoto(original, [original], 20);
    vi.mocked(storage.loadCatalog).mockResolvedValueOnce({ photos: [original, copy], albums: [], presets: [], revision: 4 });
    await mount(); return { originalId: original.id, copyId: copy.id };
  }

  it.each([false, true])('applies the complete %s custom baseline only to the requested version and keeps it independent from history', async custom => {
    const { originalId, copyId } = await mountBefore(custom);
    await act(async () => current.setSelectedId(copyId));
    const before = current.photos; const expected = resolvePhotoBeforeEdits(before[0]); const baseline = before[0].beforeSettings;
    await act(async () => { expect(current.copyBeforeToAfter(originalId)).toBe(true); await current.backupCatalog(); });
    const updated = current.photos[0];
    expect(updated.edits).toEqual(expected); expect(updated.edits).not.toBe(baseline); expect(updated.beforeSettings).toBe(baseline);
    if (!custom) expect(updated).not.toHaveProperty('beforeSettings');
    expect(updated.history).toHaveLength(before[0].history.length + 1); expect(updated.historyIndex).toBe(updated.history.length - 1);
    expect(updated.history.at(-1)).toMatchObject({ label: '应用修改前设置', settings: expected }); expect(updated.history.at(-1)!.settings).not.toBe(updated.edits);
    for (const key of ['snapshots', 'metadata', 'blob', 'previewBlob', 'url'] as const) expect(updated[key]).toBe(before[0][key]);
    expect(current.photos[1]).toBe(before[1]); expect(current.selectedId).toBe(copyId);
    expect(vi.mocked(storage.saveCatalogChanges).mock.calls.at(-1)![0]).toMatchObject({ upserts: [updated], expectedRevision: 4 });
    await act(async () => current.undo()); expect(current.photos[0].edits).toEqual(before[0].edits); expect(current.photos[0].beforeSettings).toBe(baseline);
    await act(async () => current.redo()); expect(current.photos[0].edits).toEqual(expected); expect(current.photos[0].beforeSettings).toBe(baseline);
    current.photos[0].edits.crop!.x = 0.4;
    expect(current.photos[0].history.at(-1)!.settings.crop!.x).toBe(expected.crop!.x);
    if (custom) expect(baseline!.crop!.x).toBe(expected.crop!.x);
    expect(current.photos[1]).toBe(before[1]);
  });

  it('targets a virtual copy without changing its original or sharing nested edits with its baseline', async () => {
    const { copyId } = await mountBefore(true); const before = current.photos;
    await act(async () => { expect(current.copyBeforeToAfter(copyId)).toBe(true); });
    expect(current.photos[0]).toBe(before[0]); expect(current.photos[1].edits).toEqual(before[1].beforeSettings);
    expect(current.photos[1].beforeSettings).toBe(before[1].beforeSettings);
    current.photos[1].edits.crop!.x = 0.4; expect(current.photos[0].beforeSettings!.crop!.x).toBe(0.2); expect(current.photos[1].beforeSettings!.crop!.x).toBe(0.2);
  });

  it('reads the latest custom baseline and latest default geometry through an older callback in the same tick', async () => {
    const { originalId } = await mountBefore(); const applyBefore = current.copyBeforeToAfter;
    await act(async () => {
      current.updateEdits({ exposure: 3, rotation: 270 }, 'Latest'); current.copyAfterToBefore(originalId);
      current.updateEdits({ exposure: -2, rotation: 180 }, 'Changed'); expect(applyBefore(originalId)).toBe(true);
    });
    expect(current.photos[0].edits).toMatchObject({ exposure: 3, rotation: 270 });
    await act(async () => {
      current.resetBeforeSettings(originalId); current.updateEdits({ exposure: 4, rotation: 180 }, 'Current geometry'); expect(applyBefore(originalId)).toBe(true);
    });
    expect(current.photos[0].edits).toMatchObject({ exposure: 0, rotation: 180 }); expect(current.photos[0]).not.toHaveProperty('beforeSettings');
  });

  it.each([false, true])('keeps an unchanged %s custom request out of history and storage without clearing redo', async custom => {
    await mount(); const id = current.photos[0].id;
    await act(async () => {
      if (custom) current.copyAfterToBefore(id);
      current.updateEdits({ exposure: 1 }, 'Exposure'); current.undo(); await current.backupCatalog();
    });
    const before = current.photos; vi.mocked(storage.saveCatalogChanges).mockClear();
    await act(async () => { expect(current.copyBeforeToAfter(id)).toBe(true); expect(current.copyBeforeToAfter(id)).toBe(true); await current.backupCatalog(); });
    expect(current.photos).toBe(before); expect(current.canRedo).toBe(true); expect(current.canUndo).toBe(false); expect(storage.saveCatalogChanges).not.toHaveBeenCalled();
    await act(async () => current.redo()); expect(current.photos[0].edits.exposure).toBe(1);
  });

  it('ends coalescing after a no-op and keeps changed applications as separate commands', async () => {
    await mount(); const id = current.photos[0].id;
    await act(async () => {
      current.updateEdits({ exposure: 1 }, 'Exposure'); current.copyAfterToBefore(id); current.copyBeforeToAfter(id);
      current.updateEdits({ exposure: 2 }, 'Exposure'); current.copyBeforeToAfter(id);
      current.setHistoryAsBefore(id, current.photos[0].history[0].id); current.copyBeforeToAfter(id);
    });
    expect(current.photos[0].history).toHaveLength(5);
    for (const exposure of [1, 2, 1, 0]) { await act(async () => current.undo()); expect(current.photos[0].edits.exposure).toBe(exposure); }
  });

  it('undoes a single application before the original batch and redoes both after selection changes', async () => {
    const { originalId, copyId } = await mountBefore(true); const baseline = current.photos[0].beforeSettings;
    await act(async () => { current.editPhotos([originalId, copyId], () => ({ exposure: 3 }), 'Batch', { coalesceKey: false }); current.copyBeforeToAfter(originalId); current.setSelectedId(copyId); });
    expect(current.photos.map(item => item.edits.exposure)).toEqual([-1, 3]);
    await act(async () => current.undo()); expect(current.photos.map(item => item.edits.exposure)).toEqual([3, 3]);
    await act(async () => current.undo()); expect(current.photos.map(item => item.edits.exposure)).toEqual([2, 2]);
    await act(async () => { current.redo(); current.redo(); }); expect(current.photos.map(item => item.edits.exposure)).toEqual([-1, 3]);
    expect(current.photos[0].beforeSettings).toBe(baseline); expect(current.selectedId).toBe(copyId);
  });

  it('discards every former batch redo branch after a changed single-photo application', async () => {
    const { originalId, copyId } = await mountBefore(true); const beforeLengths = current.photos.map(item => item.history.length);
    await act(async () => { current.editPhotos([originalId, copyId], () => ({ exposure: 3 }), 'Batch', { coalesceKey: false }); current.undo(); current.copyBeforeToAfter(originalId); });
    expect(current.canRedo).toBe(false); expect(current.photos.map(item => item.history.length)).toEqual([beforeLengths[0] + 1, beforeLengths[1]]);
    expect(current.photos.map(item => item.edits.exposure)).toEqual([-1, 2]);
  });

  it.each(['changed', 'unchanged', 'missing'] as const)('handles a pending Auto after a %s request', async change => {
    await mount(); const id = current.photos[0].id;
    if (change === 'changed') await act(async () => current.updateEdits({ exposure: 1 }, 'Exposure'));
    const pending = deferred<Partial<EditSettings>>(); let operation!: ReturnType<typeof current.runAsyncEdits>;
    await act(async () => { operation = current.runAsyncEdits([id], async () => pending.promise, 'Auto'); expect(current.copyBeforeToAfter(change === 'missing' ? 'missing' : id)).toBe(change !== 'missing'); });
    await act(async () => { pending.resolve({ exposure: 4 }); expect(await operation).toBe(change === 'missing' ? 'applied' : 'stale'); });
    expect(current.photos[0].edits.exposure).toBe(change === 'missing' ? 4 : 0);
  });

  it('rejects a busy import before entering the edit pipeline without cancelling an existing Auto', async () => {
    await mount(); const id = current.photos[0].id; const applyBefore = current.copyBeforeToAfter;
    const pending = deferred<Partial<EditSettings>>(); const decoding = deferred<Photo>();
    vi.spyOn(catalog, 'importPhotoFile').mockReturnValueOnce(decoding.promise);
    let automatic!: ReturnType<typeof current.runAsyncEdits>; let importing!: Promise<void>;
    await act(async () => {
      automatic = current.runAsyncEdits([id], async () => pending.promise, 'Auto');
      importing = current.importFiles([new File(['image'], 'new.png', { type: 'image/png' })]); await Promise.resolve();
      expect(applyBefore(id)).toBe(false);
    });
    expect(current.busy).toBe(true); expect(current.error).toContain('请等待完成');
    await act(async () => { decoding.reject(new Error('Bad image')); await importing; pending.resolve({ exposure: 4 }); expect(await automatic).toBe('applied'); });
    expect(current.photos[0].edits.exposure).toBe(4);
  });

  it('blocks pending initial loading and old callbacks after a successfully loaded hook unmounts', async () => {
    const loading = deferred<Awaited<ReturnType<typeof storage.loadCatalog>>>(); vi.mocked(storage.loadCatalog).mockReturnValueOnce(loading.promise);
    await mount(); const applyBefore = current.copyBeforeToAfter;
    await act(async () => { expect(applyBefore('existing')).toBe(false); }); expect(current.error).toContain('尚未成功载入');
    await act(async () => { loading.resolve({ photos: [photo()], albums: [], presets: [] }); });
    expect(current.canWrite).toBe(true); const before = current.photos;
    await act(async () => { root!.unmount(); root = undefined; });
    expect(applyBefore('existing')).toBe(false); expect(current.photos).toBe(before); expect(storage.saveCatalogChanges).not.toHaveBeenCalled();
  });

  it.each([1, 2, 3])('rejects clone failure %s atomically without leaking details or losing the previous undo', async failAt => {
    const { originalId, copyId } = await mountBefore(true);
    await act(async () => current.editPhotos([originalId, copyId], () => ({ exposure: 3 }), 'Batch', { coalesceKey: false }));
    const before = current.photos; const clone = globalThis.structuredClone; let calls = 0;
    const mocked = vi.spyOn(globalThis, 'structuredClone').mockImplementation(value => { if (++calls === failAt) throw new Error('Sensitive clone detail'); return clone(value); });
    await act(async () => { expect(current.copyBeforeToAfter(originalId)).toBe(false); }); mocked.mockRestore();
    expect(current.photos).toBe(before); expect(current.error).toBe('无法应用修改前设置，请检查当前照片的调整后重试。'); expect(current.canUndo).toBe(true);
    await act(async () => current.undo()); expect(current.photos.map(item => item.edits.exposure)).toEqual([2, 2]);
  });

  it('retains an unsuccessful save in memory and retries the latest undo with its unchanged baseline', async () => {
    const { originalId } = await mountBefore(true); const baseline = current.photos[0].beforeSettings;
    vi.mocked(storage.saveCatalogChanges).mockRejectedValueOnce(new Error('Quota'));
    await act(async () => { current.copyBeforeToAfter(originalId); await expect(current.backupCatalog()).rejects.toThrow('pending'); });
    expect(current.photos[0].edits.exposure).toBe(-1); expect(current.saveState).toBe('error');
    await act(async () => { current.undo(); await current.backupCatalog(); });
    const writes = vi.mocked(storage.saveCatalogChanges).mock.calls;
    expect(writes).toHaveLength(2); expect(writes[1][0].upserts![0]).toMatchObject({ edits: { exposure: 2 }, beforeSettings: baseline });
    expect(writes[1][0].expectedRevision).toBe(4); expect(current.saveState).toBe('saved');
  });

  it.each([false, true])('restores %s custom After history undo and redo after a fresh hook mount', async custom => {
    const { originalId } = await mountBefore(custom); const previous = current.photos[0].edits;
    await act(async () => { current.copyBeforeToAfter(originalId); await current.backupCatalog(); });
    const saved = current.photos[0]; const applied = saved.edits; const baseline = saved.beforeSettings;
    await act(async () => { root!.unmount(); root = undefined; }); container.remove();
    vi.mocked(storage.loadCatalog).mockResolvedValueOnce({ photos: [catalog.hydratePhoto(saved)], albums: [], presets: [] }); await mount();
    expect(current.canUndo).toBe(true); await act(async () => current.undo()); expect(current.photos[0].edits).toEqual(previous); expect(current.photos[0].beforeSettings).toEqual(baseline);
    await act(async () => current.redo()); expect(current.photos[0].edits).toEqual(applied); expect(current.photos[0].beforeSettings).toEqual(baseline);
    if (!custom) expect(current.photos[0]).not.toHaveProperty('beforeSettings');
  });
});

describe('snapshot name and settings maintenance', () => {
  async function mountVersions() {
    const saved = addPhotoSnapshot(photo('original'), 'Saved', 10);
    const original = catalog.applyPhotoEdits(saved, { exposure: 1 }, 'Initial', 30);
    const copy = catalog.applyPhotoEdits(createVirtualPhoto(saved, [saved], 20), { exposure: 2 }, 'Initial', 30);
    vi.mocked(storage.loadCatalog).mockResolvedValueOnce({ photos: [original, copy], albums: [], presets: [], revision: 4 });
    await mount();
    return { originalId: original.id, copyId: copy.id, snapshotId: original.snapshots![0].id };
  }

  it.each(['after', 'history'] as const)('copies %s to Before for the explicit photo and persists only its baseline', async source => {
    const { originalId, copyId } = await mountVersions();
    await act(async () => { current.setSelectedId(copyId); });
    const before = current.photos; const entry = before[0].history[0];
    const expected = source === 'after' ? before[0].edits : entry.settings;
    await act(async () => {
      expect(source === 'after' ? current.copyAfterToBefore(originalId) : current.setHistoryAsBefore(originalId, entry.id)).toBe(true);
      await current.backupCatalog();
    });
    const updated = current.photos[0];
    expect(updated.beforeSettings).toEqual(expected); expect(updated.beforeSettings).not.toBe(expected);
    for (const key of ['edits', 'history', 'historyIndex', 'snapshots', 'blob', 'previewBlob', 'metadata', 'url'] as const) expect(updated[key]).toBe(before[0][key]);
    expect(current.photos[1]).toBe(before[1]); expect(current.photos[1].beforeSettings).toBeUndefined(); expect(current.selectedId).toBe(copyId);
    expect(vi.mocked(storage.saveCatalogChanges).mock.calls.at(-1)![0]).toMatchObject({ upserts: [updated], expectedRevision: 4 });
  });

  it.each(['after', 'history'] as const)('accepts an equal %s baseline as a no-op without replacing state or scheduling storage', async source => {
    await mount(); const target = current.photos[0];
    const copy = () => source === 'after' ? current.copyAfterToBefore(target.id) : current.setHistoryAsBefore(target.id, target.history[0].id);
    await act(async () => { expect(copy()).toBe(true); await current.backupCatalog(); });
    expect(current.photos[0].beforeSettings).toEqual(target.edits); expect(current.photos[0]).not.toBe(target);
    const before = current.photos; vi.mocked(storage.saveCatalogChanges).mockClear();
    await act(async () => { expect(copy()).toBe(true); await current.backupCatalog(); });
    expect(current.photos).toBe(before); expect(storage.saveCatalogChanges).not.toHaveBeenCalled();
  });

  it('reads current After parameters from the latest photo even through an older callback in the same tick', async () => {
    const { originalId } = await mountVersions(); const copyAfter = current.copyAfterToBefore;
    await act(async () => { current.updateEdits({ exposure: 2.5, rotation: 90, crop: { x: 0.1, y: 0.2, width: 0.8, height: 0.6 } }, 'Current'); expect(copyAfter(originalId)).toBe(true); });
    expect(current.photos[0].beforeSettings).toEqual(current.photos[0].edits);
    expect(current.photos[0].beforeSettings).not.toBe(current.photos[0].edits);
    expect(current.photos[0].beforeSettings!.exposure).toBe(2.5);
    const baseline = current.photos[0].beforeSettings;
    await act(async () => { current.updateEdits({ exposure: 3 }, 'Later'); });
    expect(current.photos[0].beforeSettings).toBe(baseline); expect(baseline!.exposure).toBe(2.5);
  });

  it('reads the latest settings of a coalesced history ID through an older callback without restoring that step', async () => {
    const { originalId } = await mountVersions(); const copyHistory = current.setHistoryAsBefore;
    await act(async () => { current.updateEdits({ exposure: 2 }, 'Exposure gesture'); });
    const id = current.photos[0].history.at(-1)!.id; const length = current.photos[0].history.length;
    await act(async () => { current.updateEdits({ exposure: 3 }, 'Exposure gesture'); expect(copyHistory(originalId, id)).toBe(true); });
    expect(current.photos[0].history.at(-1)!.id).toBe(id); expect(current.photos[0].history).toHaveLength(length);
    expect(current.photos[0].beforeSettings!.exposure).toBe(3); expect(current.photos[0].historyIndex).toBe(length - 1);
  });

  it('rejects a historical ID discarded by a new branch without using its former index', async () => {
    const { originalId } = await mountVersions(); const copyHistory = current.setHistoryAsBefore;
    await act(async () => { current.updateEdits({ exposure: 2 }, 'Discarded'); current.copyAfterToBefore(originalId); });
    const id = current.photos[0].history.at(-1)!.id; const baseline = current.photos[0].beforeSettings;
    await act(async () => { current.undo(); current.updateEdits({ contrast: 15 }, 'Replacement'); expect(copyHistory(originalId, id)).toBe(false); });
    expect(current.photos[0].history.at(-1)!.id).not.toBe(id); expect(current.photos[0].beforeSettings).toBe(baseline);
    expect(current.error).toContain('历史步骤已不存在');
  });

  it('rejects a historical ID removed by the history limit while retaining the import entry', async () => {
    let original = photo('original');
    for (let index = 1; index < 100; index++) original = catalog.applyPhotoEdits(original, { exposure: index / 100 }, `Step ${index}`, index * 1000);
    const expiredId = original.history[1].id; const importId = original.history[0].id;
    vi.mocked(storage.loadCatalog).mockResolvedValueOnce({ photos: [original], albums: [], presets: [] }); await mount();
    const copyHistory = current.setHistoryAsBefore;
    await act(async () => { current.updateEdits({ exposure: 2 }, 'Newest'); expect(copyHistory(original.id, expiredId)).toBe(false); });
    expect(current.photos[0].history).toHaveLength(100); expect(current.photos[0].beforeSettings).toBeUndefined();
    await act(async () => { expect(copyHistory(original.id, importId)).toBe(true); });
    expect(current.photos[0].beforeSettings!.exposure).toBe(0); expect(current.photos[0].edits.exposure).toBe(2);
  });

  it('isolates identical historical IDs on originals and virtual copies', async () => {
    const original = photo('original'); const copy = createVirtualPhoto(original, [original]);
    copy.history[0].id = original.history[0].id; copy.history[0].settings.exposure = 2; copy.edits.exposure = 2;
    vi.mocked(storage.loadCatalog).mockResolvedValueOnce({ photos: [original, copy], albums: [], presets: [] }); await mount();
    await act(async () => { expect(current.setHistoryAsBefore(copy.id, original.history[0].id)).toBe(true); });
    expect(current.photos[1].beforeSettings!.exposure).toBe(2); expect(current.photos[0]).toBe(original);
    expect(current.selectedId).toBe(original.id);
    await act(async () => { expect(current.copyAfterToBefore('missing')).toBe(false); expect(current.setHistoryAsBefore('missing', original.history[0].id)).toBe(false); });
    expect(current.photos[0]).toBe(original);
  });

  it('copies future history entries without moving the pointer and preserves batch undo and redo', async () => {
    const { originalId, copyId } = await mountVersions();
    await act(async () => { current.editPhotos([originalId, copyId], () => ({ exposure: 3 }), 'Batch'); current.copyAfterToBefore(originalId); });
    const futureId = current.photos[0].history.at(-1)!.id;
    await act(async () => { current.undo(); current.copyAfterToBefore(copyId); expect(current.setHistoryAsBefore(originalId, futureId)).toBe(true); });
    expect(current.photos.map(item => item.edits.exposure)).toEqual([1, 2]); expect(current.canRedo).toBe(true);
    expect(current.photos.map(item => item.beforeSettings!.exposure)).toEqual([3, 2]);
    expect(current.photos[0].historyIndex).toBe(1);
    await act(async () => { current.setSelectedId(copyId); current.redo(); });
    expect(current.photos.map(item => item.edits.exposure)).toEqual([3, 3]); expect(current.canUndo).toBe(true);
    expect(current.photos.map(item => item.beforeSettings!.exposure)).toEqual([3, 2]);
    expect(current.photos.map(item => item.history.length)).toEqual([3, 3]);
  });

  it('keeps pending Auto valid while copying current and historical baselines fixed at click time', async () => {
    const { originalId, copyId } = await mountVersions(); const pending = deferred<Partial<EditSettings>>();
    const historyId = current.photos[1].history[0].id; let operation!: ReturnType<typeof current.runAsyncEdits>;
    await act(async () => {
      operation = current.runAsyncEdits([originalId, copyId], async target => target.id === originalId ? pending.promise : { exposure: 4 }, 'Auto');
      expect(current.copyAfterToBefore(originalId)).toBe(true); expect(current.setHistoryAsBefore(copyId, historyId)).toBe(true);
    });
    await act(async () => { pending.resolve({ exposure: 3 }); expect(await operation).toBe('applied'); });
    expect(current.photos.map(item => item.edits.exposure)).toEqual([3, 4]); expect(current.photos.map(item => item.beforeSettings!.exposure)).toEqual([1, 0]);
    await act(async () => { current.undo(); });
    expect(current.photos.map(item => item.edits.exposure)).toEqual([1, 2]); expect(current.photos.map(item => item.beforeSettings!.exposure)).toEqual([1, 0]);
  });

  it.each(['after', 'history'] as const)('retains a failed %s baseline save and retries the latest comparison without restoring stale data', async source => {
    const { originalId } = await mountVersions(); const historyId = current.photos[0].history[0].id;
    vi.mocked(storage.saveCatalogChanges).mockRejectedValueOnce(new Error('Quota'));
    await act(async () => {
      expect(source === 'after' ? current.copyAfterToBefore(originalId) : current.setHistoryAsBefore(originalId, historyId)).toBe(true);
      await expect(current.backupCatalog()).rejects.toThrow('pending');
    });
    expect(current.saveState).toBe('error'); expect(current.photos[0].beforeSettings!.exposure).toBe(source === 'after' ? 1 : 0);
    await act(async () => {
      expect(source === 'after' ? current.setHistoryAsBefore(originalId, historyId) : current.copyAfterToBefore(originalId)).toBe(true);
      await current.backupCatalog();
    });
    expect(current.saveState).toBe('saved'); const writes = vi.mocked(storage.saveCatalogChanges).mock.calls;
    expect(writes).toHaveLength(2); expect(writes[1][0].expectedRevision).toBe(4);
    expect(writes[1][0].upserts![0].beforeSettings!.exposure).toBe(source === 'after' ? 0 : 1);
  });

  it.each(['after', 'history'] as const)('rejects %s clone failures atomically without exposing their details', async source => {
    const { originalId } = await mountVersions(); const before = current.photos;
    vi.spyOn(globalThis, 'structuredClone').mockImplementationOnce(() => { throw new Error('Sensitive clone details'); });
    await act(async () => { expect(source === 'after' ? current.copyAfterToBefore(originalId) : current.setHistoryAsBefore(originalId, before[0].history[0].id)).toBe(false); });
    expect(current.photos).toBe(before); expect(current.error).toContain('无法修改照片版本'); expect(current.error).not.toContain('Sensitive');
    expect(storage.saveCatalogChanges).not.toHaveBeenCalled();
  });

  it('copies a snapshot to Before for the explicit photo without broadcasting or changing edits and persists only that photo', async () => {
    const { originalId, copyId, snapshotId } = await mountVersions();
    await act(async () => { current.setSelectedId(copyId); });
    const before = current.photos;
    await act(async () => { expect(current.setSnapshotAsBefore(originalId, snapshotId)).toBe(true); await current.backupCatalog(); });
    const updated = current.photos[0];
    expect(updated.beforeSettings).toEqual(before[0].snapshots![0].settings);
    expect(updated.beforeSettings).not.toBe(before[0].snapshots![0].settings);
    expect(updated.beforeSettings!.exposure).toBe(0); expect(updated.edits.exposure).toBe(1);
    for (const key of ['edits', 'history', 'historyIndex', 'snapshots', 'blob', 'previewBlob', 'metadata', 'url'] as const) expect(updated[key]).toBe(before[0][key]);
    expect(current.photos[1]).toBe(before[1]); expect(current.photos[1].beforeSettings).toBeUndefined();
    expect(current.selectedId).toBe(copyId);
    expect(vi.mocked(storage.saveCatalogChanges).mock.calls.at(-1)![0]).toMatchObject({ upserts: [updated], expectedRevision: 4 });
  });

  it('keeps the copied Before fixed after snapshot maintenance and resets it even after its source snapshot is deleted', async () => {
    const { originalId, snapshotId } = await mountVersions();
    await act(async () => { current.setSnapshotAsBefore(originalId, snapshotId); });
    const beforeSettings = current.photos[0].beforeSettings;
    await act(async () => { current.renameSnapshot(originalId, snapshotId, 'New name'); current.updateSnapshot(originalId, snapshotId); current.deleteSnapshot(snapshotId); });
    expect(current.photos[0].snapshots).toEqual([]); expect(current.photos[0].beforeSettings).toBe(beforeSettings);
    expect(beforeSettings!.exposure).toBe(0); const before = current.photos[0];
    await act(async () => { expect(current.resetBeforeSettings(originalId)).toBe(true); await current.backupCatalog(); });
    expect(Object.hasOwn(current.photos[0], 'beforeSettings')).toBe(false);
    for (const key of ['edits', 'history', 'historyIndex', 'snapshots', 'blob', 'url'] as const) expect(current.photos[0][key]).toBe(before[key]);
    expect(vi.mocked(storage.saveCatalogChanges).mock.calls.at(-1)![0].upserts![0]).not.toHaveProperty('beforeSettings');
  });

  it('accepts equal Before copies and resets as no-ops without scheduling a save', async () => {
    const { originalId, snapshotId } = await mountVersions();
    const initial = current.photos;
    await act(async () => { expect(current.resetBeforeSettings(originalId)).toBe(true); await current.backupCatalog(); });
    expect(current.photos).toBe(initial); expect(storage.saveCatalogChanges).not.toHaveBeenCalled();
    await act(async () => { current.setSnapshotAsBefore(originalId, snapshotId); await current.backupCatalog(); });
    vi.mocked(storage.saveCatalogChanges).mockClear(); const copied = current.photos;
    await act(async () => { expect(current.setSnapshotAsBefore(originalId, snapshotId)).toBe(true); await current.backupCatalog(); });
    expect(current.photos).toBe(copied); expect(storage.saveCatalogChanges).not.toHaveBeenCalled();
    await act(async () => { current.resetBeforeSettings(originalId); await current.backupCatalog(); });
    vi.mocked(storage.saveCatalogChanges).mockClear(); const reset = current.photos;
    await act(async () => { expect(current.resetBeforeSettings(originalId)).toBe(true); await current.backupCatalog(); });
    expect(current.photos).toBe(reset); expect(storage.saveCatalogChanges).not.toHaveBeenCalled();
  });

  it('preserves batch undo and redo when Before is set and reset between history operations', async () => {
    const { originalId, copyId, snapshotId } = await mountVersions();
    await act(async () => { current.editPhotos([originalId, copyId], () => ({ exposure: 3 }), 'Batch'); current.setSnapshotAsBefore(originalId, snapshotId); current.undo(); });
    expect(current.photos.map(item => item.edits.exposure)).toEqual([1, 2]); expect(current.canRedo).toBe(true);
    expect(current.photos[0].beforeSettings!.exposure).toBe(0);
    await act(async () => { current.resetBeforeSettings(originalId); current.setSelectedId(copyId); current.redo(); });
    expect(current.photos.map(item => item.edits.exposure)).toEqual([3, 3]); expect(current.canUndo).toBe(true);
    expect(current.photos[0].beforeSettings).toBeUndefined(); expect(current.photos.map(item => item.history.length)).toEqual([3, 3]);
  });

  it('keeps asynchronous auto adjustment valid while copying and resetting Before', async () => {
    const { originalId, copyId, snapshotId } = await mountVersions();
    const pending = deferred<Partial<EditSettings>>(); let operation!: ReturnType<typeof current.runAsyncEdits>;
    await act(async () => {
      operation = current.runAsyncEdits([originalId, copyId], async target => target.id === originalId ? pending.promise : { exposure: 4 }, 'Auto');
      expect(current.setSnapshotAsBefore(originalId, snapshotId)).toBe(true);
      expect(current.resetBeforeSettings(originalId)).toBe(true);
      expect(current.setSnapshotAsBefore(originalId, snapshotId)).toBe(true);
    });
    await act(async () => { pending.resolve({ exposure: 3 }); expect(await operation).toBe('applied'); });
    expect(current.photos.map(item => item.edits.exposure)).toEqual([3, 4]); expect(current.photos[0].beforeSettings!.exposure).toBe(0);
    await act(async () => { current.undo(); });
    expect(current.photos.map(item => item.edits.exposure)).toEqual([1, 2]); expect(current.photos[0].beforeSettings!.exposure).toBe(0);
  });

  it('retains a failed Before save and retries the latest override or reset without restoring stale metadata', async () => {
    const { originalId, snapshotId } = await mountVersions();
    vi.mocked(storage.saveCatalogChanges).mockRejectedValueOnce(new Error('Quota'));
    await act(async () => { current.setSnapshotAsBefore(originalId, snapshotId); await expect(current.backupCatalog()).rejects.toThrow('pending'); });
    expect(current.saveState).toBe('error'); expect(current.photos[0].beforeSettings!.exposure).toBe(0);
    await act(async () => { current.updateSnapshot(originalId, snapshotId); current.setSnapshotAsBefore(originalId, snapshotId); await current.backupCatalog(); });
    expect(current.saveState).toBe('saved'); expect(vi.mocked(storage.saveCatalogChanges).mock.calls.at(-1)![0].upserts![0].beforeSettings!.exposure).toBe(1);
    vi.mocked(storage.saveCatalogChanges).mockRejectedValueOnce(new Error('Quota'));
    await act(async () => { current.resetBeforeSettings(originalId); await expect(current.backupCatalog()).rejects.toThrow('pending'); });
    expect(current.photos[0].beforeSettings).toBeUndefined();
    await act(async () => { await current.backupCatalog(); });
    expect(vi.mocked(storage.saveCatalogChanges).mock.calls.at(-1)![0].upserts![0]).not.toHaveProperty('beforeSettings');
  });

  it('rejects failed Before cloning without changing the current photo or exposing clone errors', async () => {
    const { originalId, snapshotId } = await mountVersions(); const before = current.photos;
    vi.spyOn(globalThis, 'structuredClone').mockImplementationOnce(() => { throw new Error('Sensitive clone detail'); });
    await act(async () => { expect(current.setSnapshotAsBefore(originalId, snapshotId)).toBe(false); });
    expect(current.photos).toBe(before); expect(current.error).toContain('无法修改照片版本');
    expect(current.error).not.toContain('Sensitive'); expect(storage.saveCatalogChanges).not.toHaveBeenCalled();
  });

  it('uses explicit photo and snapshot IDs, preserves current edits and persists only the targeted photo', async () => {
    const { originalId, copyId, snapshotId } = await mountVersions();
    await act(async () => { current.setSelectedId(copyId); });
    const before = current.photos;
    await act(async () => {
      expect(current.renameSnapshot(originalId, snapshotId, '  Renamed  ')).toBe(true);
      expect(current.updateSnapshot(originalId, snapshotId)).toBe(true);
      await current.backupCatalog();
    });
    const updated = current.photos[0];
    expect(current.selectedId).toBe(copyId); expect(current.photos[1]).toBe(before[1]);
    expect(updated.snapshots![0]).toEqual({ ...before[0].snapshots![0], name: 'Renamed', settings: before[0].edits });
    expect(updated.snapshots![0].settings).not.toBe(before[0].edits);
    for (const key of ['edits', 'history', 'historyIndex', 'blob', 'previewBlob', 'metadata', 'url'] as const) expect(updated[key]).toBe(before[0][key]);
    expect(current.photos[1].snapshots![0]).toMatchObject({ name: 'Saved', settings: { exposure: 0 } });
    const saved = vi.mocked(storage.saveCatalogChanges).mock.calls.at(-1)![0];
    expect(saved.upserts).toEqual([updated]); expect(saved.expectedRevision).toBe(4);
    expect(current.saveState).toBe('saved');
  });

  it('accepts no-op requests without replacing photos, dirtying storage or changing redo', async () => {
    const { originalId, snapshotId } = await mountVersions();
    await act(async () => { current.updateSnapshot(originalId, snapshotId); await current.backupCatalog(); });
    vi.mocked(storage.saveCatalogChanges).mockClear();
    const before = current.photos;
    await act(async () => {
      expect(current.renameSnapshot(originalId, snapshotId, '  Saved  ')).toBe(true);
      expect(current.updateSnapshot(originalId, snapshotId)).toBe(true);
      await current.backupCatalog();
    });
    expect(current.photos).toBe(before); expect(storage.saveCatalogChanges).not.toHaveBeenCalled();
  });

  it('rejects invalid and duplicate names without modifying or saving the photo', async () => {
    const original = addPhotoSnapshot(addPhotoSnapshot(photo('original'), 'Warm'), 'Cool');
    vi.mocked(storage.loadCatalog).mockResolvedValueOnce({ photos: [original], albums: [], presets: [] }); await mount();
    const before = current.photos; const id = original.snapshots![0].id;
    await act(async () => {
      for (const name of ['', ' ', 'a'.repeat(101), ' COOL ']) expect(current.renameSnapshot(original.id, id, name)).toBe(false);
      await current.backupCatalog();
    });
    expect(current.error).toContain('同名快照'); expect(current.photos).toBe(before);
    expect(storage.saveCatalogChanges).not.toHaveBeenCalled();
    await act(async () => { expect(current.renameSnapshot(original.id, id, 'warm')).toBe(true); });
    expect(current.photos[0].snapshots![0].name).toBe('warm');
  });

  it('rejects missing photos and snapshots without redirecting to the active copy', async () => {
    const { originalId, copyId, snapshotId } = await mountVersions();
    await act(async () => { current.setSelectedId(copyId); });
    const before = current.photos;
    await act(async () => {
      expect(current.renameSnapshot('missing', snapshotId, 'Wrong target')).toBe(false);
      expect(current.updateSnapshot('missing', snapshotId)).toBe(false);
      expect(current.setSnapshotAsBefore('missing', snapshotId)).toBe(false);
      expect(current.resetBeforeSettings('missing')).toBe(false);
      expect(current.copyAfterToBefore('missing')).toBe(false);
      expect(current.copyBeforeToAfter('missing')).toBe(false);
      expect(current.setHistoryAsBefore('missing', current.photos[0].history[0].id)).toBe(false);
      expect(current.renameSnapshot(originalId, 'missing', 'Wrong snapshot')).toBe(false);
      expect(current.updateSnapshot(originalId, 'missing')).toBe(false);
      expect(current.setSnapshotAsBefore(originalId, 'missing')).toBe(false);
      expect(current.setHistoryAsBefore(originalId, 'missing')).toBe(false);
      await current.backupCatalog();
    });
    expect(current.photos).toBe(before); expect(current.error).toContain('已不存在');
    expect(storage.saveCatalogChanges).not.toHaveBeenCalled();
  });

  it('permits maintenance at the snapshot limit', async () => {
    const original = addPhotoSnapshot(photo(), 'Saved');
    original.snapshots = Array.from({ length: 100 }, (_, index) => ({ ...original.snapshots![0], id: `snapshot-${index}`, name: `Name ${index}` }));
    original.edits.exposure = 2;
    vi.mocked(storage.loadCatalog).mockResolvedValueOnce({ photos: [original], albums: [], presets: [] }); await mount();
    await act(async () => {
      expect(current.renameSnapshot(original.id, 'snapshot-99', 'Renamed')).toBe(true);
      expect(current.updateSnapshot(original.id, 'snapshot-99')).toBe(true);
    });
    expect(current.activePhoto!.snapshots).toHaveLength(100);
    expect(current.activePhoto!.snapshots![99]).toMatchObject({ name: 'Renamed', settings: { exposure: 2 } });
  });

  it('rejects a failed settings clone without partially modifying the snapshot', async () => {
    const { originalId, snapshotId } = await mountVersions();
    const before = current.photos;
    vi.spyOn(globalThis, 'structuredClone').mockImplementationOnce(() => { throw new Error('Internal clone detail'); });
    await act(async () => { expect(current.updateSnapshot(originalId, snapshotId)).toBe(false); });
    expect(current.photos).toBe(before); expect(current.error).toBe('无法修改照片版本，请检查当前照片的调整后重试。');
    expect(storage.saveCatalogChanges).not.toHaveBeenCalled();
  });

  it('keeps batch undo and redo intact while snapshot name and settings updates stay outside the timeline', async () => {
    const { originalId, copyId, snapshotId } = await mountVersions();
    await act(async () => {
      current.editPhotos([originalId, copyId], () => ({ exposure: 3 }), 'Batch', { coalesceKey: false });
      current.renameSnapshot(originalId, snapshotId, 'At three'); current.updateSnapshot(originalId, snapshotId);
    });
    expect(current.canUndo).toBe(true);
    await act(async () => { current.undo(); });
    expect(current.photos.map(item => item.edits.exposure)).toEqual([1, 2]); expect(current.canRedo).toBe(true);
    expect(current.photos[0].snapshots![0]).toMatchObject({ name: 'At three', settings: { exposure: 3 } });
    await act(async () => {
      current.renameSnapshot(originalId, snapshotId, 'Before batch'); current.updateSnapshot(originalId, snapshotId);
      current.setSelectedId(copyId); current.redo();
    });
    expect(current.photos.map(item => item.edits.exposure)).toEqual([3, 3]); expect(current.canUndo).toBe(true);
    expect(current.photos[0].snapshots![0]).toMatchObject({ name: 'Before batch', settings: { exposure: 1 } });
    expect(current.photos.map(item => item.history.length)).toEqual([3, 3]);
  });

  it('allows maintenance during asynchronous auto adjustment and keeps both changes after the batch commits', async () => {
    const { originalId, copyId, snapshotId } = await mountVersions();
    const pending = deferred<Partial<EditSettings>>(); let operation!: ReturnType<typeof current.runAsyncEdits>;
    await act(async () => {
      operation = current.runAsyncEdits([originalId, copyId], async target => target.id === originalId ? pending.promise : { exposure: 4 }, 'Auto');
      expect(current.renameSnapshot(originalId, snapshotId, 'Before auto')).toBe(true);
      expect(current.updateSnapshot(originalId, snapshotId)).toBe(true);
    });
    await act(async () => { pending.resolve({ exposure: 3 }); expect(await operation).toBe('applied'); });
    expect(current.photos.map(item => item.edits.exposure)).toEqual([3, 4]);
    expect(current.photos[0].snapshots![0]).toMatchObject({ name: 'Before auto', settings: { exposure: 1 } });
    await act(async () => { current.undo(); });
    expect(current.photos.map(item => item.edits.exposure)).toEqual([1, 2]);
    expect(current.photos[0].snapshots![0].name).toBe('Before auto');
  });

  it('retains failed saves in memory and retries the latest name and settings before backup', async () => {
    const { originalId, snapshotId } = await mountVersions();
    vi.mocked(storage.saveCatalogChanges).mockRejectedValueOnce(new Error('Quota'));
    await act(async () => {
      expect(current.renameSnapshot(originalId, snapshotId, 'First change')).toBe(true);
      expect(current.updateSnapshot(originalId, snapshotId)).toBe(true);
      await expect(current.backupCatalog()).rejects.toThrow('pending');
    });
    expect(current.saveState).toBe('error');
    expect(current.photos[0].snapshots![0]).toMatchObject({ name: 'First change', settings: { exposure: 1 } });
    await act(async () => { current.renameSnapshot(originalId, snapshotId, 'Latest change'); await current.backupCatalog(); });
    expect(current.saveState).toBe('saved');
    const writes = vi.mocked(storage.saveCatalogChanges).mock.calls;
    expect(writes).toHaveLength(2); expect(writes[1][0].expectedRevision).toBe(4);
    expect(writes[1][0].upserts![0].snapshots![0]).toMatchObject({ name: 'Latest change', settings: { exposure: 1 } });
  });

  it('rejects maintenance before a catalog has loaded or after unmount', async () => {
    vi.mocked(storage.loadCatalog).mockRejectedValueOnce(new Error('Cannot load'));
    await mount();
    await act(async () => {
      expect(current.renameSnapshot('existing', 'snapshot', 'Name')).toBe(false);
      expect(current.updateSnapshot('existing', 'snapshot')).toBe(false);
      expect(current.setSnapshotAsBefore('existing', 'snapshot')).toBe(false);
      expect(current.resetBeforeSettings('existing')).toBe(false);
      expect(current.copyAfterToBefore('existing')).toBe(false);
      expect(current.copyBeforeToAfter('existing')).toBe(false);
      expect(current.setHistoryAsBefore('existing', 'history')).toBe(false);
    });
    expect(current.error).toContain('尚未成功载入'); expect(storage.saveCatalogChanges).not.toHaveBeenCalled();
    await act(async () => { root!.unmount(); root = undefined; });
    expect(current.renameSnapshot('existing', 'snapshot', 'Name')).toBe(false);
    expect(current.updateSnapshot('existing', 'snapshot')).toBe(false);
    expect(current.setSnapshotAsBefore('existing', 'snapshot')).toBe(false);
    expect(current.resetBeforeSettings('existing')).toBe(false);
    expect(current.copyAfterToBefore('existing')).toBe(false);
    expect(current.copyBeforeToAfter('existing')).toBe(false);
    expect(current.setHistoryAsBefore('existing', 'history')).toBe(false);
  });

  it('rejects further maintenance after a revision conflict without overwriting the conflict message', async () => {
    const { originalId, snapshotId } = await mountVersions();
    vi.mocked(storage.saveCatalogChanges).mockRejectedValueOnce(Object.assign(new Error('Conflict'), { name: 'CatalogConflictError' }));
    await act(async () => { current.renameSnapshot(originalId, snapshotId, 'Unsaved'); await expect(current.backupCatalog()).rejects.toThrow('pending'); });
    const before = current.photos;
    await act(async () => {
      expect(current.renameSnapshot(originalId, snapshotId, 'Blocked')).toBe(false);
      expect(current.updateSnapshot(originalId, snapshotId)).toBe(false);
      expect(current.setSnapshotAsBefore(originalId, snapshotId)).toBe(false);
      expect(current.resetBeforeSettings(originalId)).toBe(false);
      expect(current.copyAfterToBefore(originalId)).toBe(false);
      expect(current.copyBeforeToAfter(originalId)).toBe(false);
      expect(current.setHistoryAsBefore(originalId, current.photos[0].history[0].id)).toBe(false);
    });
    expect(current.canWrite).toBe(false); expect(current.photos).toBe(before);
    expect(current.error).toContain('另一个标签页'); expect(storage.saveCatalogChanges).toHaveBeenCalledOnce();
  });

  it.each(['success', 'failure'] as const)('blocks old callbacks when restore parsing begins, then unlocks after %s', async outcome => {
    const { originalId, snapshotId } = await mountVersions();
    const rename = current.renameSnapshot; const update = current.updateSnapshot;
    const setBefore = current.setSnapshotAsBefore; const resetBefore = current.resetBeforeSettings;
    const copyAfter = current.copyAfterToBefore; const copyBefore = current.copyBeforeToAfter; const copyHistory = current.setHistoryAsBefore; const historyId = current.photos[0].history[0].id;
    const reading = deferred<archive.CatalogArchive>();
    vi.mocked(archive.readCatalogArchive).mockImplementationOnce(() => {
      expect(rename(originalId, snapshotId, 'Blocked')).toBe(false);
      expect(update(originalId, snapshotId)).toBe(false);
      expect(setBefore(originalId, snapshotId)).toBe(false);
      expect(resetBefore(originalId)).toBe(false);
      expect(copyAfter(originalId)).toBe(false);
      expect(copyBefore(originalId)).toBe(false);
      expect(copyHistory(originalId, historyId)).toBe(false);
      return reading.promise;
    });
    let operation!: ReturnType<typeof current.restoreCatalog>;
    await act(async () => { operation = current.restoreCatalog(new Blob(['archive'])); await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(current.busy).toBe(true); expect(current.photos[0].snapshots![0].name).toBe('Saved');
    expect(current.error).toContain('请等待完成');
    await act(async () => {
      if (outcome === 'success') { reading.resolve({ photos: [], albums: [] }); await operation; }
      else { const check = expect(operation).rejects.toThrow('Bad archive'); reading.reject(new Error('Bad archive')); await check; }
    });
    expect(current.busy).toBe(false);
    await act(async () => { expect(rename(originalId, snapshotId, 'Allowed')).toBe(true); expect(update(originalId, snapshotId)).toBe(true); });
    expect(current.photos[0].snapshots![0]).toMatchObject({ name: 'Allowed', settings: { exposure: 1 } });
    await act(async () => { expect(setBefore(originalId, snapshotId)).toBe(true); expect(resetBefore(originalId)).toBe(true); });
    await act(async () => { expect(copyAfter(originalId)).toBe(true); expect(copyHistory(originalId, historyId)).toBe(true); });
    expect(current.photos[0].beforeSettings!.exposure).toBe(0);
  });

  it('blocks maintenance throughout the restore write transaction', async () => {
    const { originalId, snapshotId } = await mountVersions();
    const writing = deferred<void>(); vi.mocked(storage.saveCatalogChanges).mockReturnValueOnce(writing.promise);
    let operation!: ReturnType<typeof current.restoreCatalog>;
    await act(async () => { operation = current.restoreCatalog(new Blob(['archive'])); await new Promise(resolve => setTimeout(resolve, 0)); });
    const before = current.photos;
    await act(async () => {
      expect(current.renameSnapshot(originalId, snapshotId, 'Blocked')).toBe(false); expect(current.updateSnapshot(originalId, snapshotId)).toBe(false);
      expect(current.setSnapshotAsBefore(originalId, snapshotId)).toBe(false); expect(current.resetBeforeSettings(originalId)).toBe(false);
      expect(current.copyAfterToBefore(originalId)).toBe(false); expect(current.setHistoryAsBefore(originalId, current.photos[0].history[0].id)).toBe(false);
      expect(current.copyBeforeToAfter(originalId)).toBe(false);
    });
    expect(current.photos).toBe(before); expect(current.canWrite).toBe(false); expect(current.error).toContain('正在恢复目录');
    await act(async () => { writing.resolve(); await operation; });
    expect(current.photos[0].snapshots![0].name).toBe('Saved');
  });

  it.each(['success', 'failure'] as const)('blocks old callbacks during an import and unlocks after %s', async outcome => {
    const { originalId, snapshotId } = await mountVersions();
    const rename = current.renameSnapshot; const update = current.updateSnapshot;
    const setBefore = current.setSnapshotAsBefore; const resetBefore = current.resetBeforeSettings;
    const copyAfter = current.copyAfterToBefore; const copyBefore = current.copyBeforeToAfter; const copyHistory = current.setHistoryAsBefore; const historyId = current.photos[0].history[0].id;
    const decoding = deferred<Photo>();
    vi.spyOn(catalog, 'importPhotoFile').mockImplementationOnce(() => {
      expect(rename(originalId, snapshotId, 'Blocked')).toBe(false);
      expect(update(originalId, snapshotId)).toBe(false);
      expect(setBefore(originalId, snapshotId)).toBe(false);
      expect(resetBefore(originalId)).toBe(false);
      expect(copyAfter(originalId)).toBe(false);
      expect(copyBefore(originalId)).toBe(false);
      expect(copyHistory(originalId, historyId)).toBe(false);
      return decoding.promise;
    });
    let operation!: Promise<void>;
    await act(async () => { operation = current.importFiles([new File(['image'], 'new.png', { type: 'image/png' })]); await Promise.resolve(); });
    expect(current.busy).toBe(true); expect(current.photos[0].snapshots![0].name).toBe('Saved');
    await act(async () => { if (outcome === 'success') decoding.resolve(photo('imported')); else decoding.reject(new Error('Bad image')); await operation; });
    expect(current.busy).toBe(false);
    await act(async () => { expect(rename(originalId, snapshotId, 'Allowed')).toBe(true); expect(update(originalId, snapshotId)).toBe(true); });
    expect(current.photos[0].snapshots![0]).toMatchObject({ name: 'Allowed', settings: { exposure: 1 } });
    await act(async () => { expect(setBefore(originalId, snapshotId)).toBe(true); expect(resetBefore(originalId)).toBe(true); });
    await act(async () => { expect(copyAfter(originalId)).toBe(true); expect(copyHistory(originalId, historyId)).toBe(true); });
    expect(current.photos[0].beforeSettings!.exposure).toBe(0);
  });
});

describe('photo import revision conflicts', () => {
  it.each(['resolve', 'reject'] as const)('abandons an unpublished decoded batch when an automatic write conflicts before the next decode %s', async outcome => {
    vi.useFakeTimers();
    try {
      await mount();
      const first = photo('decoded-first'); const second = photo('decoded-second');
      const reading = deferred<Photo>();
      const decoder = vi.spyOn(catalog, 'importPhotoFile').mockResolvedValueOnce(first).mockReturnValueOnce(reading.promise);
      const release = vi.spyOn(catalog, 'releasePhoto');
      vi.mocked(storage.saveCatalogChanges).mockRejectedValueOnce(Object.assign(new Error('Changed by another tab'), { name: 'CatalogConflictError' }));
      let operation!: Promise<void>;
      await act(async () => {
        operation = current.importFiles([new File(['first'], 'first.png'), new File(['second'], 'second.png'), new File(['third'], 'third.png')]);
        await Promise.resolve(); await Promise.resolve();
      });
      expect(decoder).toHaveBeenCalledTimes(2);
      await act(async () => { current.updateEdits({ exposure: 1.5 }, 'Unsaved edit'); await vi.advanceTimersByTimeAsync(350); });
      expect(current.canWrite).toBe(false);
      await act(async () => { if (outcome === 'resolve') reading.resolve(second); else reading.reject(new Error('Invalid image')); await operation; });
      expect(current.photos.map(photo => photo.id)).toEqual(['existing']);
      expect(current.selectedId).toBe('existing');
      expect(current.activePhoto?.edits.exposure).toBe(1.5);
      expect(current.error).toContain('另一个标签页');
      expect(current.busy).toBe(false);
      expect(decoder).toHaveBeenCalledTimes(2);
      const released = release.mock.calls.map(([photo]) => photo);
      expect(released).toEqual(outcome === 'resolve' ? [second, first] : [first]);
      expect(released.some(photo => photo.id === 'existing')).toBe(false);
      expect(storage.saveCatalogChanges).toHaveBeenCalledOnce();
      if (outcome === 'reject') catalog.releasePhoto(second);
    } finally { vi.useRealTimers(); }
  });

  it('keeps already-published imported photos exportable and preserves the conflict error instead of duplicate or GIF notes', async () => {
    await mount();
    const duplicate = photo('existing');
    const imported = { ...photo('new-gif'), name: 'new.gif', mime: 'image/gif' };
    vi.spyOn(catalog, 'importPhotoFile').mockResolvedValueOnce(duplicate).mockResolvedValueOnce(imported);
    const release = vi.spyOn(catalog, 'releasePhoto');
    vi.mocked(storage.saveCatalogChanges).mockRejectedValueOnce(Object.assign(new Error('Changed by another tab'), { name: 'CatalogConflictError' }));
    await act(async () => { await current.importFiles([new File(['same'], 'same.png'), new File(['gif'], 'new.gif')]); });
    expect(current.photos.map(photo => photo.id)).toEqual(['existing', 'new-gif']);
    expect(current.activePhoto?.id).toBe('new-gif');
    expect(current.activePhoto?.url).toBe(imported.url);
    expect(current.activePhoto?.blob).toBe(imported.blob);
    expect(current.canWrite).toBe(false);
    expect(current.error).toContain('另一个标签页');
    expect(current.error).not.toContain('已跳过');
    expect(current.error).not.toContain('GIF');
    expect(release).toHaveBeenCalledWith(duplicate);
    expect(release).not.toHaveBeenCalledWith(imported);
    const renderer = vi.spyOn(imageEngine, 'exportPhoto').mockResolvedValue(new Blob(['rendered pixels'], { type: 'image/png' }));
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    await exportPhotos([current.activePhoto!], { format: 'png', quality: 1, maxDimension: 0, suffix: '-edited', watermark: '' }, vi.fn());
    expect(renderer).toHaveBeenCalledOnce();
    expect(renderer.mock.calls[0][0].url).toBe(imported.url);
    expect(storage.saveCatalogChanges).toHaveBeenCalledOnce();
  });
});

describe('failed photo deletion recovery', () => {
  it.each(['bitmap', 'raw'] as const)('restores %s originals, unsaved edits and usable export URLs after a conflict without another write', async format => {
    vi.useFakeTimers();
    try {
      const urls = new Map<string, Blob>();
      let sequence = 0;
      vi.spyOn(URL, 'createObjectURL').mockImplementation(blob => {
        const url = `blob:conflict-test-${++sequence}`;
        urls.set(url, blob as Blob); return url;
      });
      vi.spyOn(URL, 'revokeObjectURL').mockImplementation(url => { urls.delete(url); });
      const record = catalog.createPhotoRecord({ id: 'removed', name: `removed.${format === 'raw' ? 'dng' : 'png'}`, blob: new Blob(['original bytes'], { type: format === 'raw' ? 'image/x-adobe-dng' : 'image/png' }), source: '', thumbnail: '', width: 320, height: 240, bytes: 14, mime: format === 'raw' ? 'image/x-adobe-dng' : 'image/png' });
      if (format === 'raw') {
        record.previewBlob = new Blob(['decoded preview'], { type: 'image/png' });
        record.raw = { decoder: 'LibRaw', sensorWidth: 320, sensorHeight: 240, outputBitDepth: 8, colorSpace: 'srgb' };
      }
      const original = catalog.hydratePhoto(record);
      const oldUrl = original.url;
      vi.mocked(storage.loadCatalog).mockResolvedValueOnce({ photos: [original, photo('retained')], albums: [], presets: [], revision: 4 });
      vi.mocked(storage.saveCatalogChanges).mockRejectedValueOnce(Object.assign(new Error('Stale revision'), { name: 'CatalogConflictError' }));
      await mount();
      await act(async () => {
        current.updateEdits({ exposure: 1.7, temperature: 20 }, 'Unsaved exposure');
        current.updatePhoto('removed', { rating: 5, keywords: ['Keep this edit'] });
        expect(await current.removePhotos(['removed'])).toBe(false);
      });
      expect(current.photos.map(photo => photo.id)).toEqual(['removed', 'retained']);
      expect(current.selectedId).toBe('removed');
      const restored = current.activePhoto!;
      expect(restored.edits).toMatchObject({ exposure: 1.7, temperature: 20 });
      expect(restored.history.at(-1)?.settings.exposure).toBe(1.7);
      expect(restored.rating).toBe(5);
      expect(restored.keywords).toEqual(['Keep this edit']);
      expect(restored.blob).toBe(original.blob);
      expect(restored.previewBlob).toBe(original.previewBlob);
      expect(restored.url).not.toBe(oldUrl);
      expect(urls.has(oldUrl)).toBe(false);
      expect(await urls.get(restored.url)!.text()).toBe(format === 'raw' ? 'decoded preview' : 'original bytes');
      expect(current.canWrite).toBe(false);
      expect(current.saveState).toBe('error');
      expect(current.error).toContain('另一个标签页');

      const renderer = vi.spyOn(imageEngine, 'exportPhoto').mockImplementation(async photo => {
        expect(urls.get(photo.url)).toBe(photo.previewBlob ?? photo.blob);
        expect(photo.edits.exposure).toBe(1.7);
        return new Blob(['rendered edited pixels'], { type: 'image/png' });
      });
      const downloads: { name: string; blob: Blob | undefined }[] = [];
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function(this: HTMLAnchorElement) {
        downloads.push({ name: this.download, blob: urls.get(this.href) });
      });
      const progress = vi.fn();
      await exportPhotos([restored], { format: 'png', quality: 1, maxDimension: 0, suffix: '-edited', watermark: '' }, progress);
      expect(renderer).toHaveBeenCalledOnce();
      expect(progress).toHaveBeenCalledWith(1);
      expect(downloads[0].name).toBe('removed-edited.png');
      expect(await downloads[0].blob?.text()).toBe('rendered edited pixels');
      await act(async () => {
        current.updateEdits({ exposure: 3 }, 'Blocked edit');
        expect(await current.removePhotos(['removed'])).toBe(false);
        window.dispatchEvent(new Event('pagehide'));
        await vi.advanceTimersByTimeAsync(1000);
      });
      expect(current.activePhoto?.edits.exposure).toBe(1.7);
      expect(storage.saveCatalogChanges).toHaveBeenCalledOnce();
      expect(vi.mocked(storage.saveCatalogChanges).mock.calls[0][0]).toMatchObject({ deleteIds: ['removed'], expectedRevision: 4 });
      await act(async () => { root!.unmount(); root = undefined; });
      expect(storage.saveCatalogChanges).toHaveBeenCalledOnce();
      expect(urls.has(restored.url)).toBe(false);
    } finally { vi.useRealTimers(); }
  });

  it('retains the existing retry behavior after an ordinary storage failure', async () => {
    await mount();
    vi.mocked(storage.saveCatalogChanges).mockRejectedValueOnce(new Error('Quota exceeded'));
    await act(async () => {
      current.updateEdits({ exposure: 0.8 }, 'Unsaved exposure');
      expect(await current.removePhotos(['existing'])).toBe(false);
    });
    expect(current.canWrite).toBe(true);
    expect(current.activePhoto?.edits.exposure).toBe(0.8);
    expect(current.error).toContain('本地保存失败');
    await act(async () => { expect(await current.removePhotos(['existing'])).toBe(true); });
    expect(current.photos).toEqual([]);
    expect(storage.saveCatalogChanges).toHaveBeenCalledTimes(2);
    expect(vi.mocked(storage.saveCatalogChanges).mock.calls[1][0].deleteIds).toEqual(['existing']);
  });
});

describe('smart collections and user presets', () => {
  const smart = { mode: 'all' as const, rules: [{ id: 'stars', field: 'rating' as const, operator: 'gte' as const, value: 4 }] };
  const preset = { id: 'user-preset', name: 'Warm', group: 'Portraits', settings: { temperature: 15 } };

  it('creates, edits and deletes rules without adding or deleting photo membership', async () => {
    await mount();
    let id = '';
    await act(async () => {
      const album = current.saveSmartCollection('Favorites', smart)!; id = album.id;
      current.addToAlbum(['existing'], id);
      expect(current.saveSmartCollection('favorites', smart)).toBeNull();
    });
    expect(current.photos[0].albumIds).toEqual([]);
    expect(current.albums.find(album => album.id === id)?.smart).toEqual(smart);
    await act(async () => {
      expect(current.saveSmartCollection('Renamed', { ...smart, mode: 'any' }, id)?.id).toBe(id);
      await current.backupCatalog();
    });
    expect(vi.mocked(storage.saveCatalogChanges).mock.calls.at(-1)?.[0].albums?.at(-1)?.name).toBe('Renamed');
    await act(async () => { expect(current.removeSmartCollection('existing-album')).toBe(false); expect(current.removeSmartCollection(id)).toBe(true); });
    expect(current.photos).toHaveLength(1);
    expect(current.albums).toHaveLength(1);
  });

  it('rejects malformed rules and unknown edit targets without changing albums', async () => {
    await mount(); const before = current.albums;
    await act(async () => {
      expect(current.saveSmartCollection(' ', smart)).toBeNull();
      expect(current.saveSmartCollection('Broken', { mode: 'all', rules: [] })).toBeNull();
      expect(current.saveSmartCollection('Missing', smart, 'unknown')).toBeNull();
      expect(current.removeSmartCollection('unknown')).toBe(false);
    });
    expect(current.albums).toBe(before);
  });

  it('keeps preset parameters isolated, updates by ID and imports with new IDs', async () => {
    await mount();
    const candidate = structuredClone(preset);
    await act(async () => { expect(current.savePreset(candidate)).toBe(true); });
    candidate.settings.temperature = 99;
    expect(current.presets[0].settings).toEqual({ temperature: 15 });
    await act(async () => {
      expect(current.savePreset({ ...preset, name: 'Renamed' })).toBe(true);
      expect(current.importPresets([preset])).toBe(true);
      await current.backupCatalog();
    });
    expect(current.presets).toHaveLength(2);
    expect(current.presets[0].name).toBe('Renamed');
    expect(current.presets[1].id).not.toBe(preset.id);
    expect(vi.mocked(archive.createCatalogArchive).mock.calls.at(-1)?.[2]).toEqual(current.presets);
    expect(vi.mocked(storage.saveCatalogChanges).mock.calls.at(-1)?.[0].presets).toEqual(current.presets);
    await act(async () => { expect(current.removePreset(preset.id)).toBe(true); expect(current.removePreset(preset.id)).toBe(false); });
    expect(current.presets).toHaveLength(1);
  });

  it('validates every imported preset before publishing and enforces the combined limit', async () => {
    vi.mocked(storage.loadCatalog).mockResolvedValueOnce({ photos: [photo()], albums: [], presets: Array.from({ length: 200 }, (_, index) => ({ ...preset, id: `p-${index}` })) });
    await mount(); const before = current.presets;
    await act(async () => {
      expect(current.savePreset(preset)).toBe(false);
      expect(current.importPresets([preset])).toBe(false);
      expect(current.importPresets([{ ...preset, name: ' ' }])).toBe(false);
    });
    expect(current.presets).toBe(before);
    await act(async () => { expect(current.savePreset({ ...preset, id: 'p-0', name: 'Updated' })).toBe(true); });
    expect(current.presets).toHaveLength(200);
    expect(current.presets[0].name).toBe('Updated');
  });

  it('rejects saving or importing into a full byte budget without changing the session or storage', async () => {
    const existing = detailedPreset('existing-large'); const incoming = detailedPreset('incoming-large');
    expect(serializeUserPresets([existing]).size).toBeLessThan(MAX_PRESET_FILE_BYTES);
    expect(serializeUserPresets([incoming]).size).toBeLessThan(MAX_PRESET_FILE_BYTES);
    vi.mocked(storage.loadCatalog).mockResolvedValueOnce({ photos: [photo()], albums: [], presets: [existing] });
    await mount(); const before = current.presets;
    await act(async () => { expect(current.savePreset(incoming)).toBe(false); });
    expect(current.error).toContain('总容量不能超过 2 MB');
    expect(current.presets).toBe(before);
    await act(async () => { expect(current.importPresets([incoming])).toBe(false); });
    expect(current.error).toContain('总容量不能超过 2 MB');
    expect(current.presets).toBe(before);
    expect(storage.saveCatalogChanges).not.toHaveBeenCalled();
    expect(current.saveState).toBe('saved');
  });

  it('rejects an oversized update or direct library replacement atomically', async () => {
    const existing = detailedPreset('existing-large');
    vi.mocked(storage.loadCatalog).mockResolvedValueOnce({ photos: [photo()], albums: [], presets: [existing, preset] });
    await mount(); const before = current.presets;
    await act(async () => { expect(current.savePreset(detailedPreset(preset.id))).toBe(false); });
    expect(current.presets).toBe(before);
    expect(current.presets.find(item => item.id === preset.id)).toEqual(preset);
    await act(async () => { expect(() => current.setPresets([...current.presets, detailedPreset('direct')])).toThrow(PresetLibrarySizeError); });
    expect(current.presets).toBe(before);
    expect(storage.saveCatalogChanges).not.toHaveBeenCalled();
  });

  it('checks combined archive preset bytes before publishing photos or starting a write', async () => {
    const existing = detailedPreset('existing-large'); const incoming = detailedPreset('incoming-large');
    vi.mocked(storage.loadCatalog).mockResolvedValueOnce({ photos: [photo()], albums: [], presets: [existing] });
    vi.mocked(archive.readCatalogArchive).mockResolvedValueOnce({ photos: [photo('incoming')], albums: [{ id: 'new-album', name: 'Incoming', createdAt: 1 }], presets: [incoming] });
    await mount(); const before = { presets: current.presets, photos: current.photos, albums: current.albums };
    await act(async () => { await expect(current.restoreCatalog(new Blob())).rejects.toThrow('总容量不能超过 2 MB'); });
    expect(current.presets).toBe(before.presets);
    expect(current.photos).toBe(before.photos);
    expect(current.albums).toBe(before.albums);
    expect(storage.saveCatalogChanges).not.toHaveBeenCalled();
    expect(current.canWrite).toBe(true);
    expect(current.saveState).toBe('saved');
  });

  it('keeps a large unsaved preset exportable after a revision conflict blocks all writes', async () => {
    const incoming = detailedPreset('unsaved');
    await mount();
    vi.mocked(storage.saveCatalogChanges).mockRejectedValueOnce(Object.assign(new Error('Stale revision'), { name: 'CatalogConflictError' }));
    await act(async () => {
      expect(current.savePreset(incoming)).toBe(true);
      await expect(current.backupCatalog()).rejects.toThrow('pending');
    });
    expect(current.canWrite).toBe(false);
    expect(current.saveState).toBe('error');
    expect(current.presets).toEqual([incoming]);
    const bytes = serializeUserPresets(current.presets);
    expect(bytes.size).toBeLessThanOrEqual(MAX_PRESET_FILE_BYTES);
    expect(await parseUserPresets(bytes)).toEqual([incoming]);
    expect(storage.saveCatalogChanges).toHaveBeenCalledOnce();
  });

  it('retries failed preset saves with the latest content before backup', async () => {
    await mount();
    vi.mocked(storage.saveCatalogChanges).mockRejectedValueOnce(new Error('Quota'));
    await act(async () => {
      current.savePreset(preset);
      await expect(current.backupCatalog()).rejects.toThrow('pending');
    });
    expect(current.saveState).toBe('error');
    expect(current.presets).toHaveLength(1);
    await act(async () => { current.savePreset({ ...preset, name: 'Newest' }); await current.backupCatalog(); });
    expect(current.saveState).toBe('saved');
    expect(vi.mocked(storage.saveCatalogChanges).mock.calls.at(-1)?.[0].presets?.[0].name).toBe('Newest');
  });

  it('publishes presets only after an archive transaction and rolls back on failure', async () => {
    vi.mocked(archive.readCatalogArchive).mockResolvedValue({ photos: [], albums: [], presets: [preset] });
    const saving = deferred<void>(); vi.mocked(storage.saveCatalogChanges).mockReturnValueOnce(saving.promise);
    await mount();
    let operation!: Promise<archive.CatalogRestoreResult>;
    await act(async () => { operation = current.restoreCatalog(new Blob()); await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(current.presets).toEqual([]);
    await act(async () => { saving.resolve(); expect(await operation).toEqual({ photos: 0, albums: 0, presets: 1 }); });
    const before = current.presets;
    expect(before[0].id).not.toBe(preset.id);
    vi.mocked(storage.saveCatalogChanges).mockRejectedValueOnce(new Error('Quota'));
    await act(async () => { await expect(current.restoreCatalog(new Blob())).rejects.toThrow('Quota'); });
    expect(current.presets).toBe(before);
  });

  it('rejects archive merges that exceed the preset limit before starting a write', async () => {
    vi.mocked(storage.loadCatalog).mockResolvedValueOnce({ photos: [photo()], albums: [], presets: Array.from({ length: 200 }, (_, index) => ({ ...preset, id: `p-${index}` })) });
    vi.mocked(archive.readCatalogArchive).mockResolvedValueOnce({ photos: [], albums: [], presets: [preset] });
    await mount();
    await act(async () => { await expect(current.restoreCatalog(new Blob())).rejects.toThrow('200 preset'); });
    expect(storage.saveCatalogChanges).not.toHaveBeenCalled();
    expect(current.presets).toHaveLength(200);
    expect(current.photos).toHaveLength(1);
  });

  it('passes the loaded revision through ordered writes and stops after a cross-tab conflict', async () => {
    vi.mocked(storage.loadCatalog).mockResolvedValueOnce({ photos: [photo()], albums: [], presets: [], revision: 7 });
    await mount();
    await act(async () => { current.savePreset(preset); await current.backupCatalog(); });
    expect(vi.mocked(storage.saveCatalogChanges).mock.calls[0][0].expectedRevision).toBe(7);
    vi.mocked(storage.saveCatalogChanges).mockRejectedValueOnce(Object.assign(new Error('Changed in another tab'), { name: 'CatalogConflictError' }));
    await act(async () => {
      current.updateEdits({ exposure: 2 }, 'Exposure');
      await expect(current.backupCatalog()).rejects.toThrow('pending');
    });
    expect(vi.mocked(storage.saveCatalogChanges).mock.calls[1][0].expectedRevision).toBe(8);
    expect(current.canWrite).toBe(false);
    expect(current.saveState).toBe('error');
    expect(current.error).toContain('另一个标签页');
    expect(current.activePhoto?.edits.exposure).toBe(2);
    await act(async () => {
      current.updateEdits({ exposure: 3 }, 'Blocked');
      expect(current.savePreset({ ...preset, name: 'Blocked' })).toBe(false);
      await expect(current.backupCatalog()).rejects.toThrow('not ready');
    });
    expect(current.activePhoto?.edits.exposure).toBe(2);
    expect(storage.saveCatalogChanges).toHaveBeenCalledTimes(2);
  });

  it('leaves the original view intact and read-only if archive restoration detects a stale revision', async () => {
    vi.mocked(storage.loadCatalog).mockResolvedValueOnce({ photos: [photo()], albums: [], presets: [preset], revision: 3 });
    vi.mocked(storage.saveCatalogChanges).mockRejectedValueOnce(Object.assign(new Error('Stale revision'), { name: 'CatalogConflictError' }));
    await mount(); const before = current.photos;
    await act(async () => { await expect(current.restoreCatalog(new Blob())).rejects.toThrow('Stale'); });
    expect(vi.mocked(storage.saveCatalogChanges).mock.calls[0][0].expectedRevision).toBe(3);
    expect(current.photos).toBe(before);
    expect(current.presets).toEqual([preset]);
    expect(current.canWrite).toBe(false);
    expect(current.saveState).toBe('error');
    expect(current.busy).toBe(false);
    expect(current.error).toContain('另一个标签页');
  });

  it('blocks preset mutations while a pending catalog write is being flushed for restore', async () => {
    const saving = deferred<void>();
    await mount();
    vi.mocked(storage.saveCatalogChanges).mockReturnValueOnce(saving.promise);
    let operation!: Promise<archive.CatalogRestoreResult>;
    await act(async () => {
      current.savePreset(preset);
      operation = current.restoreCatalog(new Blob());
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(current.canWrite).toBe(false);
    await act(async () => { expect(current.importPresets([{ ...preset, id: 'late' }])).toBe(false); });
    await act(async () => { saving.resolve(); await operation; });
    expect(current.presets).toEqual([preset]);
    expect(vi.mocked(storage.saveCatalogChanges).mock.calls.at(-1)?.[0].presets).toEqual([preset]);
    expect(current.canWrite).toBe(true);
  });
});
