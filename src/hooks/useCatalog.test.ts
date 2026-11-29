// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useCatalog } from './useCatalog';
import * as storage from '../lib/storage';
import * as archive from '../lib/catalog-archive';
import * as catalog from '../lib/catalog';
import type { Photo } from '../types';

vi.mock('../lib/storage', () => ({ loadCatalog: vi.fn(), saveCatalogChanges: vi.fn() }));
vi.mock('../lib/catalog-archive', async importOriginal => ({ ...await importOriginal<typeof import('../lib/catalog-archive')>(), readCatalogArchive: vi.fn(), createCatalogArchive: vi.fn() }));

function photo(id = 'existing'): Photo {
  return catalog.hydratePhoto(catalog.createPhotoRecord({ id, name: `${id}.png`, blob: new Blob(['image'], { type: 'image/png' }), source: '', thumbnail: '', width: 320, height: 240, bytes: 5, mime: 'image/png', importedAt: 1 }));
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
  vi.mocked(storage.loadCatalog).mockReset().mockResolvedValue({ photos: [photo()], albums: [{ id: 'existing-album', name: 'Existing', createdAt: 1 }] });
  vi.mocked(storage.saveCatalogChanges).mockReset().mockResolvedValue(undefined);
  vi.mocked(archive.readCatalogArchive).mockReset().mockResolvedValue({ photos: [photo('incoming')], albums: [{ id: 'new-album', name: 'Incoming', createdAt: 2 }] });
  vi.mocked(archive.createCatalogArchive).mockReset().mockResolvedValue(new Blob(['backup']));
});
afterEach(async () => { if (root) await act(async () => root!.unmount()); root = undefined; container?.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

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
    vi.mocked(storage.loadCatalog).mockResolvedValueOnce({ photos: [restored], albums: [] });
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
