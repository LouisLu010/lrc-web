import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPhotoRecord, releasePhoto } from './catalog';
import { prepareArchiveMerge } from './catalog-archive';
import { CATALOG_DB_NAME, closeCatalog, loadCatalog, saveCatalogChanges } from './storage';

vi.mock('./seed', () => ({ createSeedCatalog: vi.fn().mockResolvedValue({ photos: [], albums: [] }) }));

function photo(id: string) {
  return createPhotoRecord({ id, name: `${id}.png`, blob: new Blob(['pixels'], { type: 'image/png' }), source: '', thumbnail: '', width: 320, height: 240, bytes: 6, mime: 'image/png', importedAt: 10 });
}
beforeEach(async () => {
  await closeCatalog();
  await new Promise<void>((resolve, reject) => { const request = indexedDB.deleteDatabase(CATALOG_DB_NAME); request.onsuccess = () => resolve(); request.onerror = () => reject(request.error); });
  await saveCatalogChanges({ upserts: [photo('existing')], albums: [{ id: 'existing-album', name: 'Existing', createdAt: 1 }] });
});
afterEach(async () => { vi.restoreAllMocks(); await closeCatalog(); });

describe('restored catalog atomic persistence', () => {
  it('rolls back originals, records, and collections when a real transaction aborts', async () => {
    const put = IDBObjectStore.prototype.put;
    let abort = true;
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, value, key) {
      const request = key === undefined ? put.call(this, value) : put.call(this, value, key);
      if (abort && this.name === 'catalog' && value.key === 'albums') { abort = false; this.transaction.abort(); }
      return request;
    });
    const incoming = prepareArchiveMerge({ photos: [photo('a'), photo('b')], albums: [{ id: 'new', name: 'Incoming', createdAt: 2 }] });
    await expect(saveCatalogChanges({ upserts: incoming.photos, albums: incoming.albums })).rejects.toThrow();
    const result = await loadCatalog();
    expect(result.photos.map(photo => photo.id)).toEqual(['existing']);
    expect(result.albums.map(album => album.id)).toEqual(['existing-album']);
    expect(await result.photos[0].blob!.text()).toBe('pixels');
    result.photos.forEach(releasePhoto);
  });
  it('does not commit earlier records if request creation throws synchronously', async () => {
    const first = photo('incoming-valid');
    const malformed = { ...photo('incoming-invalid'), metadata: { camera: (() => 'not cloneable') as unknown as string } };
    await expect(saveCatalogChanges({ upserts: [first, malformed] })).rejects.toThrow();
    const result = await loadCatalog();
    expect(result.photos.map(photo => photo.id)).toEqual(['existing']);
    expect(result.albums.map(album => album.id)).toEqual(['existing-album']);
    result.photos.forEach(releasePhoto);
  });
  it('persists remapped records and metadata together without touching existing photos', async () => {
    const incoming = photo('a'); incoming.albumIds = ['new']; incoming.snapshots = [{ id: 'snap', name: 'Before', createdAt: 3, settings: incoming.edits }];
    const merged = prepareArchiveMerge({ photos: [incoming, { ...incoming, id: 'copy', virtualCopyOf: 'a', copyName: '副本 1' }], albums: [{ id: 'new', name: 'Incoming', createdAt: 2 }] });
    await saveCatalogChanges({ upserts: merged.photos, albums: [{ id: 'existing-album', name: 'Existing', createdAt: 1 }, ...merged.albums] });
    await closeCatalog();
    const result = await loadCatalog();
    expect(result.photos).toHaveLength(3);
    const restored = result.photos.find(photo => photo.id === merged.photos[0].id)!;
    expect(restored.albumIds).toEqual([merged.albums[0].id]);
    expect(restored.snapshots?.[0].name).toBe('Before');
    expect(result.photos.find(photo => photo.copyName)?.virtualCopyOf).toBe(restored.id);
    expect(result.albums).toHaveLength(2);
    result.photos.forEach(releasePhoto);
  });
});
