import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyPhotoEdits, createPhotoRecord, hydratePhoto, releasePhoto, restorePhotoHistory } from './catalog';
import { defaultEdits } from './defaults';
import { copyPhotoEditsToBefore, resetPhotoBeforeSettings, resolvePhotoBeforeEdits, swapPhotoBeforeAfter } from './photo-versions';
import { applySessionEdit, createEditSession } from './edit-session';
import { createSeedCatalog } from './seed';
import { CATALOG_DB_NAME, CatalogConflictError, closeCatalog, deletePhoto, loadCatalog, saveAlbums, saveCatalogChanges, savePhoto } from './storage';
import type { PhotoRecord } from '../types';

vi.mock('./seed', () => ({ createSeedCatalog: vi.fn() }));

function photo(id = 'test'): PhotoRecord {
  return createPhotoRecord({ id, name: `${id}.jpg`, blob: new Blob(['original pixels'], { type: 'image/jpeg' }), source: '', thumbnail: 'data:image/jpeg;base64,aGVsbG8=', width: 600, height: 400, bytes: 15, mime: 'image/jpeg', importedAt: 1000 });
}

function deleteDatabase(): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(CATALOG_DB_NAME);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Database remained open'));
  });
}

async function setStoredRevision(value: unknown): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const opening = indexedDB.open(CATALOG_DB_NAME);
    opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      const db = opening.result;
      const transaction = db.transaction('catalog', 'readwrite');
      transaction.objectStore('catalog').put({ key: 'revision', value });
      transaction.oncomplete = () => { db.close(); resolve(); };
      transaction.onerror = transaction.onabort = () => { db.close(); reject(transaction.error); };
    };
  });
}

beforeEach(async () => {
  await closeCatalog();
  await deleteDatabase();
  vi.mocked(createSeedCatalog).mockReset();
  vi.mocked(createSeedCatalog).mockResolvedValue({ photos: [], albums: [] });
});

afterEach(async () => { await closeCatalog(); vi.restoreAllMocks(); });

describe('local catalog persistence', () => {
  it.each([false, true])('persists %s custom Swap endpoints, default origin and consecutive swap modes across reconnects', async custom => {
    const original = applyPhotoEdits(hydratePhoto(photo()), { exposure: 2, rotation: 90, crop: { x: 0.1, y: 0.2, width: 0.7, height: 0.6 } }, 'Initial', 10);
    if (custom) original.beforeSettings = { ...defaultEdits(), exposure: -1, rotation: 270, crop: { x: 0.2, y: 0.1, width: 0.5, height: 0.7 } };
    const swapped = swapPhotoBeforeAfter(original, 20);
    await savePhoto(swapped); await closeCatalog();
    const first = await loadCatalog(); const loaded = first.photos[0];
    expect(loaded.beforeHistory).toEqual(swapped.beforeHistory); expect(loaded.history).toEqual(swapped.history);
    expect(loaded.edits).toEqual(resolvePhotoBeforeEdits(original)); expect(loaded.beforeSettings).toEqual(original.edits);
    const undone = restorePhotoHistory(loaded, loaded.historyIndex - 1);
    expect(undone.edits).toEqual(original.edits); expect(undone.beforeSettings).toEqual(original.beforeSettings);
    if (!custom) expect(undone).not.toHaveProperty('beforeSettings');
    await savePhoto(undone); first.photos.forEach(releasePhoto); await closeCatalog();
    const second = await loadCatalog(); const redone = restorePhotoHistory(second.photos[0], second.photos[0].historyIndex + 1);
    expect(redone.edits).toEqual(swapped.edits); expect(redone.beforeSettings).toEqual(swapped.beforeSettings);
    const twice = swapPhotoBeforeAfter(redone, 30);
    expect(twice.edits).toEqual(original.edits); expect(twice.beforeSettings).toEqual(original.beforeSettings);
    await savePhoto(twice); second.photos.forEach(releasePhoto); await closeCatalog();
    const third = await loadCatalog();
    expect(third.photos[0].beforeSettings).toEqual(original.beforeSettings);
    if (!custom) expect(third.photos[0]).not.toHaveProperty('beforeSettings');
    expect(restorePhotoHistory(third.photos[0], 2).beforeSettings).toEqual(original.edits);
    third.photos.forEach(releasePhoto); releasePhoto(original);
  });

  it('persists the independently replaced baseline without reactivating old Swap checkpoints', async () => {
    const original = applyPhotoEdits(hydratePhoto(photo()), { exposure: 2 }, 'Initial', 10);
    const swapped = swapPhotoBeforeAfter(original, 20);
    const maintained = copyPhotoEditsToBefore(applyPhotoEdits(swapped, { exposure: 1 }, 'After swap', 30));
    expect(maintained).not.toHaveProperty('beforeHistory');
    await savePhoto(maintained); await closeCatalog();
    const result = await loadCatalog(); const loaded = result.photos[0];
    expect(loaded).not.toHaveProperty('beforeHistory'); expect(loaded.history[2].beforeCheckpoint).toBeDefined();
    expect(restorePhotoHistory(loaded, 0).beforeSettings).toEqual(maintained.beforeSettings);
    result.photos.forEach(releasePhoto); releasePhoto(original);
  });

  it('upgrades a real version 1 catalog without losing originals or revisions and rejects old-version clients', async () => {
    const original = photo();
    await new Promise<void>((resolve, reject) => {
      const opening = indexedDB.open(CATALOG_DB_NAME, 1);
      opening.onupgradeneeded = () => {
        for (const store of ['photos', 'originals']) opening.result.createObjectStore(store, { keyPath: 'id' });
        opening.result.createObjectStore('catalog', { keyPath: 'key' });
      };
      opening.onerror = () => reject(opening.error);
      opening.onsuccess = () => {
        const db = opening.result; const tx = db.transaction(['photos', 'originals', 'catalog'], 'readwrite');
        const { blob, ...record } = original; tx.objectStore('photos').put(record); tx.objectStore('originals').put({ id: original.id, blob });
        tx.objectStore('catalog').put({ key: 'initialized', value: true }); tx.objectStore('catalog').put({ key: 'revision', value: 7 });
        tx.oncomplete = () => { db.close(); resolve(); }; tx.onerror = tx.onabort = () => { db.close(); reject(tx.error); };
      };
    });
    const loaded = await loadCatalog();
    expect(loaded.revision).toBe(7); expect(loaded.photos[0].history).toEqual(original.history);
    expect(await loaded.photos[0].blob!.text()).toBe('original pixels'); expect(loaded.photos[0]).not.toHaveProperty('beforeHistory');
    const swapped = swapPhotoBeforeAfter(applyPhotoEdits(loaded.photos[0], { exposure: 1 }, 'Exposure', 10), 20);
    await saveCatalogChanges({ expectedRevision: 7, upserts: [swapped] }); loaded.photos.forEach(releasePhoto); await closeCatalog();
    await expect(new Promise<void>((resolve, reject) => {
      const opening = indexedDB.open(CATALOG_DB_NAME, 1); opening.onerror = () => reject(opening.error); opening.onsuccess = () => { opening.result.close(); resolve(); };
    })).rejects.toMatchObject({ name: 'VersionError' });
    const restored = await loadCatalog(); expect(restored.revision).toBe(8); expect(restored.photos[0].beforeHistory).toEqual(swapped.beforeHistory); restored.photos.forEach(releasePhoto);
  });

  it('rejects blocked upgrades and closes the abandoned request before allowing a clean retry', async () => {
    const old = await new Promise<IDBDatabase>((resolve, reject) => {
      const opening = indexedDB.open(CATALOG_DB_NAME, 1); opening.onsuccess = () => resolve(opening.result); opening.onerror = () => reject(opening.error);
    });
    await expect(loadCatalog()).rejects.toThrow('blocking the catalog upgrade'); old.close();
    await expect(loadCatalog()).resolves.toMatchObject({ photos: [], revision: 0 });
    await closeCatalog(); await deleteDatabase();
  });

  it.each([false, true])('persists %s custom Before applications and their complete undo and redo across reconnects', async custom => {
    const original = applyPhotoEdits(hydratePhoto(photo()), { exposure: 2, rotation: 90, straighten: 8, flipHorizontal: true, crop: { x: 0.1, y: 0.2, width: 0.7, height: 0.6 } }, 'Initial', 10);
    if (custom) original.beforeSettings = { ...defaultEdits(), exposure: -1, rotation: 270, crop: { x: 0.2, y: 0.1, width: 0.5, height: 0.7 } };
    const applied = applySessionEdit([original], createEditSession(), [original.id], (_edits, target) => resolvePhotoBeforeEdits(target), '应用修改前设置', { coalesceKey: false }, 20).photos[0];
    const baseline = structuredClone(original.beforeSettings);
    await savePhoto(applied); releasePhoto(original); await closeCatalog();
    const first = await loadCatalog(); const restored = first.photos[0];
    expect(restored.edits).toEqual(applied.edits); expect(restored.history).toEqual(applied.history); expect(restored.beforeSettings).toEqual(baseline);
    const undone = restorePhotoHistory(restored, restored.historyIndex - 1);
    expect(undone.edits).toEqual(original.edits); expect(undone.beforeSettings).toBe(restored.beforeSettings);
    await savePhoto(undone); first.photos.forEach(releasePhoto); await closeCatalog();
    const second = await loadCatalog(); const redone = restorePhotoHistory(second.photos[0], second.photos[0].historyIndex + 1);
    expect(redone.edits).toEqual(applied.edits); expect(redone.beforeSettings).toEqual(baseline);
    expect(redone.history.at(-1)!.label).toBe('应用修改前设置');
    if (!custom) expect(redone).not.toHaveProperty('beforeSettings');
    else { redone.edits.crop!.x = 0.4; expect(redone.beforeSettings!.crop!.x).toBe(0.2); }
    second.photos.forEach(releasePhoto);
  });

  it('persists independent Before overrides across reconnects and removes a reset override', async () => {
    const original = photo(); original.beforeSettings = { ...defaultEdits(), exposure: 1, crop: { x: 0.1, y: 0.2, width: 0.7, height: 0.6 } };
    original.beforeSettings.channelCurves.blue[0].y = 0.2;
    await saveCatalogChanges({ upserts: [original, { ...photo('copy'), virtualCopyOf: original.id, beforeSettings: structuredClone(original.beforeSettings) }, photo('legacy')] });
    await closeCatalog();
    let result = await loadCatalog(); const restored = result.photos.find(item => item.id === original.id)!;
    expect(restored.beforeSettings).toEqual(original.beforeSettings);
    expect(restored.edits).toEqual(original.edits); expect(restored.history).toEqual(original.history);
    restored.beforeSettings!.channelCurves.blue[0].y = 0.8;
    expect(original.beforeSettings.channelCurves.blue[0].y).toBe(0.2);
    expect(result.photos.find(item => item.id === 'copy')!.beforeSettings!.channelCurves.blue[0].y).toBe(0.2);
    expect(result.photos.find(item => item.id === 'legacy')!.beforeSettings).toBeUndefined();
    await savePhoto(resetPhotoBeforeSettings(restored)); result.photos.forEach(releasePhoto);
    await closeCatalog(); result = await loadCatalog();
    expect(result.photos.find(item => item.id === original.id)!).not.toHaveProperty('beforeSettings');
    expect(result.photos.find(item => item.id === 'copy')!.beforeSettings!.exposure).toBe(1);
    result.photos.forEach(releasePhoto);
  });

  it('stores original bytes and edit metadata across a connection restart', async () => {
    const original = photo();
    original.edits.exposure = 1.25;
    original.rating = 4;
    original.keywords = ['山'];
    await savePhoto(original);
    await closeCatalog();
    const result = await loadCatalog();
    expect(result.photos).toHaveLength(1);
    expect(result.photos[0].edits.exposure).toBe(1.25);
    expect(result.photos[0].rating).toBe(4);
    expect(result.photos[0].keywords).toEqual(['山']);
    expect(await result.photos[0].blob?.text()).toBe('original pixels');
    expect(result.photos[0].url).toMatch(/^blob:/);
    expect(createSeedCatalog).not.toHaveBeenCalled();
    result.photos.forEach(releasePhoto);
  });
  it('keeps the immutable original when only edit metadata is saved again', async () => {
    const original = photo();
    await savePhoto(original);
    await savePhoto({ ...original, blob: new Blob(['replacement']), rating: 5 });
    const result = await loadCatalog();
    expect(result.photos[0].rating).toBe(5);
    expect(await result.photos[0].blob?.text()).toBe('original pixels');
    result.photos.forEach(releasePhoto);
  });
  it('restores RAW originals, decoded previews, virtual copies and named snapshots independently', async () => {
    const original = photo('raw');
    original.blob = new Blob(['sensor samples'], { type: 'image/x-adobe-dng' });
    original.previewBlob = new Blob(['decoded pixels'], { type: 'image/png' });
    original.raw = { decoder: 'LibRaw', sensorWidth: 600, sensorHeight: 400, outputBitDepth: 8, colorSpace: 'srgb' };
    original.snapshots = [{ id: 'snapshot', name: 'Before warmth', createdAt: 1100, settings: structuredClone(original.edits) }];
    const copy = { ...original, id: 'copy', virtualCopyOf: original.id, copyName: 'Copy 1', edits: { ...original.edits, exposure: 2 } };
    await saveCatalogChanges({ upserts: [original, copy] });
    await closeCatalog();
    let result = await loadCatalog();
    const restored = result.photos.find(item => item.id === 'raw')!;
    expect(await restored.blob?.text()).toBe('sensor samples');
    expect(await restored.previewBlob?.text()).toBe('decoded pixels');
    expect(restored.raw).toEqual(original.raw);
    expect(restored.snapshots).toEqual(original.snapshots);
    expect(await (await fetch(restored.url)).text()).toBe('decoded pixels');
    expect(result.photos.find(item => item.id === 'copy')).toMatchObject({ virtualCopyOf: 'raw', copyName: 'Copy 1', edits: { exposure: 2 } });
    result.photos.forEach(releasePhoto);
    await deletePhoto('raw');
    result = await loadCatalog();
    expect(result.photos).toHaveLength(1);
    expect(await result.photos[0].blob?.text()).toBe('sensor samples');
    expect(await result.photos[0].previewBlob?.text()).toBe('decoded pixels');
    result.photos.forEach(releasePhoto);
  });
  it('does not persist runtime object URLs', async () => {
    await savePhoto({ ...photo(), url: 'blob:expired-runtime-url' } as PhotoRecord);
    const result = await loadCatalog();
    expect(result.photos[0].url).not.toBe('blob:expired-runtime-url');
    result.photos.forEach(releasePhoto);
  });
  it('stores source-only records without requiring a blob', async () => {
    await savePhoto({ ...photo(), blob: null, source: '/samples/alpine.jpg' });
    const result = await loadCatalog();
    expect(result.photos[0].blob).toBeNull();
    expect(result.photos[0].url).toBe('/samples/alpine.jpg');
  });
  it('seeds only once even under concurrent initial loads', async () => {
    const album = { id: 'demo', name: '山野与海', createdAt: 1000 };
    vi.mocked(createSeedCatalog).mockResolvedValue({ photos: [photo('demo')], albums: [album] });
    const results = await Promise.all([loadCatalog(), loadCatalog()]);
    expect(createSeedCatalog).toHaveBeenCalledOnce();
    expect(results[0].photos).toHaveLength(1);
    expect(results[1].albums).toEqual([album]);
    expect(results[0].photos[0].url).not.toBe(results[1].photos[0].url);
    expect(results.map(result => result.revision)).toEqual([1, 1]);
    results.forEach((result) => result.photos.forEach(releasePhoto));
    const again = await loadCatalog();
    expect(createSeedCatalog).toHaveBeenCalledOnce();
    again.photos.forEach(releasePhoto);
  });
  it('does not recreate examples after the user empties the catalog', async () => {
    vi.mocked(createSeedCatalog).mockResolvedValue({ photos: [photo('demo')], albums: [] });
    const initial = await loadCatalog();
    initial.photos.forEach(releasePhoto);
    await deletePhoto('demo');
    await closeCatalog();
    expect((await loadCatalog()).photos).toEqual([]);
    expect(createSeedCatalog).toHaveBeenCalledOnce();
  });
  it('retries unavailable seed assets without preventing user imports', async () => {
    expect((await loadCatalog()).photos).toEqual([]);
    await savePhoto(photo('user-photo'));
    vi.mocked(createSeedCatalog).mockResolvedValue({ photos: [photo('demo')], albums: [] });
    const result = await loadCatalog();
    expect(result.photos.map((item) => item.id)).toEqual(['user-photo']);
    expect(createSeedCatalog).toHaveBeenCalledOnce();
    result.photos.forEach(releasePhoto);
  });
  it('persists collections and batch changes atomically with deletion taking precedence', async () => {
    const albums = [{ id: 'a', name: '收藏', createdAt: 1000 }];
    await saveAlbums(albums);
    await saveCatalogChanges({ upserts: [photo('a'), photo('b')], deleteIds: ['b'] });
    const result = await loadCatalog();
    expect(result.photos.map((item) => item.id)).toEqual(['a']);
    expect(result.albums).toEqual(albums);
    result.photos.forEach(releasePhoto);
  });
  it('persists smart rules and partial user preset settings across restart', async () => {
    const albums = [{ id: 'smart', name: 'Top photos', createdAt: 1000, smart: { mode: 'all' as const, rules: [{ id: 'r', field: 'rating' as const, operator: 'gte' as const, value: 4 }] } }];
    const presets = [{ id: 'warm', name: 'Warm', group: 'Color', settings: { temperature: 20 } }];
    await saveCatalogChanges({ upserts: [photo()], albums, presets });
    await closeCatalog();
    const result = await loadCatalog();
    expect(result.albums).toEqual(albums);
    expect(result.presets).toEqual(presets);
    expect(result.presets[0].settings).not.toHaveProperty('exposure');
    result.photos.forEach(releasePhoto);
    await saveCatalogChanges({ presets: [] });
    expect((await loadCatalog()).presets).toEqual([]);
  });
  it('rolls back photos, smart collections and presets together after a synchronous write failure', async () => {
    const original = photo();
    const presets = [{ id: 'old', name: 'Old', group: 'Color', settings: { temperature: 5 } }];
    await saveCatalogChanges({ upserts: [original], presets });
    const bad = { id: 'bad', name: 'Bad', createdAt: 1, smart: (() => undefined) as unknown };
    await expect(saveCatalogChanges({ upserts: [{ ...original, rating: 5 }], albums: [bad] as never, presets: [] })).rejects.toThrow();
    const result = await loadCatalog();
    expect(result.photos[0].rating).toBe(0);
    expect(result.presets).toEqual(presets);
    expect(result.albums).toEqual([]);
    expect(result.revision).toBe(1);
    result.photos.forEach(releasePhoto);
  });
  it('preserves an import arriving while the initial examples are being fetched', async () => {
    let resolveSeed: ((value: Awaited<ReturnType<typeof createSeedCatalog>>) => void) | undefined;
    vi.mocked(createSeedCatalog).mockImplementation(() => new Promise((resolve) => { resolveSeed = resolve; }));
    const loading = loadCatalog();
    await vi.waitFor(() => expect(resolveSeed).toBeDefined());
    await savePhoto(photo('user'));
    resolveSeed?.({ photos: [photo('demo')], albums: [] });
    const result = await loading;
    expect(result.photos.map((item) => item.id)).toEqual(['user']);
    result.photos.forEach(releasePhoto);
  });
  it('fails clearly when IndexedDB is unavailable', async () => {
    vi.stubGlobal('indexedDB', undefined);
    await expect(savePhoto(photo())).rejects.toThrow('IndexedDB is unavailable');
    vi.unstubAllGlobals();
  });
});

describe('catalog revision conflict protection', () => {
  it('allows one writer per revision and preserves all committed data when another writer conflicts', async () => {
    const original = photo('original');
    await saveCatalogChanges({ upserts: [original] });
    const first = await loadCatalog();
    const second = await loadCatalog();
    expect(first.revision).toBe(1);
    expect(second.revision).toBe(first.revision);
    first.photos.forEach(releasePhoto); second.photos.forEach(releasePhoto);
    const albums = [{ id: 'smart', name: 'Top photos', createdAt: 1000, smart: { mode: 'all' as const, rules: [{ id: 'r', field: 'rating' as const, operator: 'gte' as const, value: 4 }] } }];
    const presets = [{ id: 'warm', name: 'Warm', group: 'Color', settings: { temperature: 20 } }];
    const results = await Promise.allSettled([
      saveCatalogChanges({ expectedRevision: first.revision, upserts: [{ ...original, rating: 4 }, photo('winner')], albums, presets }),
      saveCatalogChanges({ expectedRevision: second.revision, deleteIds: ['original', 'winner'], upserts: [photo('loser')], albums: [], presets: [] }),
    ]);
    expect(results[0].status).toBe('fulfilled');
    expect(results[1].status).toBe('rejected');
    expect((results[1] as PromiseRejectedResult).reason).toBeInstanceOf(CatalogConflictError);
    await closeCatalog();
    const stored = await loadCatalog();
    expect(stored.revision).toBe(2);
    expect(stored.photos.map(photo => photo.id)).toEqual(['original', 'winner']);
    expect(stored.photos[0].rating).toBe(4);
    expect(await stored.photos[0].blob?.text()).toBe('original pixels');
    expect(stored.albums).toEqual(albums);
    expect(stored.presets).toEqual(presets);
    stored.photos.forEach(releasePhoto);
  });

  it('keeps legacy save helpers compatible and increments revisions for every successful write', async () => {
    expect((await loadCatalog()).revision).toBe(0);
    await savePhoto(photo());
    await saveAlbums([{ id: 'album', name: 'Album', createdAt: 1 }]);
    await saveCatalogChanges({ presets: [{ id: 'preset', name: 'Preset', group: 'Group', settings: { exposure: 1 } }] });
    await deletePhoto('test');
    const stored = await loadCatalog();
    expect(stored.revision).toBe(4);
    expect(stored.photos).toEqual([]);
    expect(stored.albums[0].id).toBe('album');
    expect(stored.presets[0].id).toBe('preset');
    await saveCatalogChanges({ expectedRevision: 4 });
    expect((await loadCatalog()).revision).toBe(5);
  });

  it('aborts and rejects a synchronous failure inside the asynchronous original-image callback', async () => {
    await loadCatalog();
    const originalPut = IDBObjectStore.prototype.put;
    const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function(this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
      if (this.name === 'originals') throw new DOMException('Original bytes could not be cloned.', 'DataCloneError');
      return key === undefined ? originalPut.call(this, value) : originalPut.call(this, value, key);
    });
    await expect(saveCatalogChanges({ expectedRevision: 0, upserts: [photo()], albums: [{ id: 'album', name: 'Album', createdAt: 1 }] })).rejects.toThrow('Original bytes');
    spy.mockRestore();
    const stored = await loadCatalog();
    expect(stored.revision).toBe(0);
    expect(stored.photos).toEqual([]);
    expect(stored.albums).toEqual([]);
    await saveCatalogChanges({ expectedRevision: 0, upserts: [photo()] });
    const saved = await loadCatalog();
    expect(saved.revision).toBe(1);
    saved.photos.forEach(releasePhoto);
  });

  it.each([-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])('rejects an invalid expected revision %s before writing', async expectedRevision => {
    await expect(saveCatalogChanges({ expectedRevision, upserts: [photo()] })).rejects.toThrow('expected catalog revision');
    const stored = await loadCatalog();
    expect(stored.photos).toEqual([]);
    expect(stored.revision).toBe(0);
  });

  it.each([-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, '1', null])('rejects a corrupt stored revision %s without modifying existing data', async revision => {
    await savePhoto(photo());
    await setStoredRevision(revision);
    await expect(loadCatalog()).rejects.toThrow('catalog revision');
    await expect(saveCatalogChanges({ upserts: [photo('new')] })).rejects.toThrow('catalog revision');
    await setStoredRevision(1);
    const stored = await loadCatalog();
    expect(stored.photos.map(photo => photo.id)).toEqual(['test']);
    expect(stored.revision).toBe(1);
    stored.photos.forEach(releasePhoto);
  });

  it('does not overflow the largest safe revision or partially apply the rejected write', async () => {
    await savePhoto(photo());
    await setStoredRevision(Number.MAX_SAFE_INTEGER);
    await expect(saveCatalogChanges({ expectedRevision: Number.MAX_SAFE_INTEGER, deleteIds: ['test'], presets: [] })).rejects.toThrow('safe limit');
    const stored = await loadCatalog();
    expect(stored.revision).toBe(Number.MAX_SAFE_INTEGER);
    expect(stored.photos.map(photo => photo.id)).toEqual(['test']);
    stored.photos.forEach(releasePhoto);
  });
});
