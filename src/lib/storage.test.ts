import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPhotoRecord, releasePhoto } from './catalog';
import { createSeedCatalog } from './seed';
import { CATALOG_DB_NAME, closeCatalog, deletePhoto, loadCatalog, saveAlbums, saveCatalogChanges, savePhoto } from './storage';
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

beforeEach(async () => {
  await closeCatalog();
  await deleteDatabase();
  vi.mocked(createSeedCatalog).mockReset();
  vi.mocked(createSeedCatalog).mockResolvedValue({ photos: [], albums: [] });
});

afterEach(async () => { await closeCatalog(); vi.restoreAllMocks(); });

describe('local catalog persistence', () => {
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
