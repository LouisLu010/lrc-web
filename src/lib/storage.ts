import type { Album, Photo, PhotoRecord } from '../types';
import { hydratePhoto } from './catalog';
import { createSeedCatalog } from './seed';

export const CATALOG_DB_NAME = 'classic-web-darkroom';
const DB_VERSION = 1;
type StoredPhoto = Omit<PhotoRecord, 'blob' | 'previewBlob'>;
interface OriginalRecord { id: string; blob: Blob; previewBlob?: Blob }
interface CatalogValue<T> { key: string; value: T }
export interface CatalogChanges { upserts?: PhotoRecord[]; deleteIds?: string[]; albums?: Album[] }
let connection: Promise<IDBDatabase> | undefined;
let initialization: Promise<void> | undefined;

function openDatabase(): Promise<IDBDatabase> {
  if (connection) return connection;
  connection = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this browser.'));
      return;
    }
    const request = indexedDB.open(CATALOG_DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('photos')) db.createObjectStore('photos', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('originals')) db.createObjectStore('originals', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('catalog')) db.createObjectStore('catalog', { keyPath: 'key' });
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => { db.close(); connection = undefined; initialization = undefined; };
      resolve(db);
    };
    request.onerror = () => reject(request.error ?? new Error('Could not open the photo catalog.'));
    request.onblocked = () => reject(new Error('Another tab is blocking the catalog upgrade. Close other tabs and try again.'));
  });
  connection.catch(() => { connection = undefined; });
  return connection;
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Catalog operation failed.'));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('Catalog transaction failed.'));
    transaction.onabort = () => reject(transaction.error ?? new Error('Catalog transaction was aborted.'));
  });
}

function stripRuntimePhoto(photo: PhotoRecord): StoredPhoto {
  // 显式白名单防止将临时 blob URL 或其他运行时字段持久化。
  return {
    id: photo.id, ...(photo.contentId ? { contentId: photo.contentId } : {}), name: photo.name, source: photo.source, thumbnail: photo.thumbnail,
    width: photo.width, height: photo.height, bytes: photo.bytes, mime: photo.mime,
    importedAt: photo.importedAt, metadata: photo.metadata, rating: photo.rating,
    flag: photo.flag, color: photo.color, keywords: photo.keywords, albumIds: photo.albumIds,
    edits: photo.edits, history: photo.history, historyIndex: photo.historyIndex,
    ...(photo.raw ? { raw: photo.raw } : {}),
    ...(photo.virtualCopyOf ? { virtualCopyOf: photo.virtualCopyOf } : {}),
    ...(photo.copyName ? { copyName: photo.copyName } : {}),
    ...(photo.snapshots ? { snapshots: photo.snapshots } : {}),
  };
}

export async function saveCatalogChanges(changes: CatalogChanges): Promise<void> {
  const db = await openDatabase();
  const transaction = db.transaction(['photos', 'originals', 'catalog'], 'readwrite');
  const done = transactionDone(transaction);
  const photos = transaction.objectStore('photos');
  const originals = transaction.objectStore('originals');
  try {
    const deleted = new Set(changes.deleteIds ?? []);
    for (const id of deleted) { photos.delete(id); originals.delete(id); }
    for (const photo of changes.upserts ?? []) {
      if (deleted.has(photo.id)) continue;
      photos.put(stripRuntimePhoto(photo));
      if (photo.blob) {
        // 原图不可变，仅首次写入，调整参数不反复复制大文件。
        const request = originals.getKey(photo.id);
        request.onsuccess = () => { if (request.result === undefined) originals.put({ id: photo.id, blob: photo.blob, ...(photo.previewBlob ? { previewBlob: photo.previewBlob } : {}) }); };
      }
    }
    const catalog = transaction.objectStore('catalog');
    if (changes.albums !== undefined) catalog.put({ key: 'albums', value: changes.albums });
    catalog.put({ key: 'initialized', value: true });
  } catch (error) {
    try { transaction.abort(); } catch { /* 事务可能已由浏览器终止。 */ }
    await done.catch(() => undefined);
    throw error;
  }
  await done;
}

export async function savePhoto(photo: PhotoRecord): Promise<void> {
  await saveCatalogChanges({ upserts: [photo] });
}

export async function deletePhoto(id: string): Promise<void> {
  await saveCatalogChanges({ deleteIds: [id] });
}

export async function saveAlbums(albums: Album[]): Promise<void> {
  await saveCatalogChanges({ albums });
}

async function initializeCatalog(): Promise<void> {
  const db = await openDatabase();
  const transaction = db.transaction(['catalog', 'photos'], 'readonly');
  const [initialized, existingCount] = await Promise.all([
    requestResult(transaction.objectStore('catalog').get('initialized') as IDBRequest<CatalogValue<boolean> | undefined>),
    requestResult(transaction.objectStore('photos').count()),
  ]);
  if (initialized?.value) return;
  if (existingCount > 0) { await saveCatalogChanges({}); return; }
  const seed = await createSeedCatalog();
  if (!seed.photos.length) return;
  // 在同一写事务内检查和创建，避免多个标签页覆盖用户目录。
  const seedTransaction = db.transaction(['photos', 'originals', 'catalog'], 'readwrite');
  const done = transactionDone(seedTransaction);
  const catalog = seedTransaction.objectStore('catalog');
  const check = catalog.get('initialized') as IDBRequest<CatalogValue<boolean> | undefined>;
  check.onsuccess = () => {
    if (check.result?.value) return;
    for (const photo of seed.photos) {
      seedTransaction.objectStore('photos').put(stripRuntimePhoto(photo));
      if (photo.blob) seedTransaction.objectStore('originals').put({ id: photo.id, blob: photo.blob });
    }
    catalog.put({ key: 'albums', value: seed.albums });
    catalog.put({ key: 'initialized', value: true });
  };
  await done;
}

export async function loadCatalog(): Promise<{ photos: Photo[]; albums: Album[] }> {
  if (!initialization) initialization = initializeCatalog().finally(() => { initialization = undefined; });
  await initialization;
  const db = await openDatabase();
  const transaction = db.transaction(['photos', 'originals', 'catalog'], 'readonly');
  const [storedPhotos, originals, storedAlbums] = await Promise.all([
    requestResult(transaction.objectStore('photos').getAll() as IDBRequest<StoredPhoto[]>),
    requestResult(transaction.objectStore('originals').getAll() as IDBRequest<OriginalRecord[]>),
    requestResult(transaction.objectStore('catalog').get('albums') as IDBRequest<CatalogValue<Album[]> | undefined>),
  ]);
  const blobs = new Map(originals.map((original) => [original.id, original]));
  const photos = storedPhotos
    .sort((a, b) => a.importedAt - b.importedAt || a.id.localeCompare(b.id))
    .map((photo) => {
      const original = blobs.get(photo.id);
      return hydratePhoto({ ...photo, blob: original?.blob ?? null, ...(original?.previewBlob ? { previewBlob: original.previewBlob } : {}) });
    });
  return { photos, albums: storedAlbums?.value ?? [] };
}

export async function closeCatalog(): Promise<void> {
  if (connection) (await connection).close();
  connection = undefined;
  initialization = undefined;
}
