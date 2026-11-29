import type { Album, Photo, PhotoRecord, Preset } from '../types';
import { hydratePhoto } from './catalog';
import { createSeedCatalog } from './seed';

export const CATALOG_DB_NAME = 'classic-web-darkroom';
// 旧版本不理解双端历史；升级后拒绝旧标签页重新打开并覆盖这些字段。
const DB_VERSION = 2;
type StoredPhoto = Omit<PhotoRecord, 'blob' | 'previewBlob'>;
interface OriginalRecord { id: string; blob: Blob; previewBlob?: Blob }
interface CatalogValue<T> { key: string; value: T }
export interface CatalogChanges { upserts?: PhotoRecord[]; deleteIds?: string[]; albums?: Album[]; presets?: Preset[]; expectedRevision?: number }
export class CatalogConflictError extends Error {
  constructor() {
    super('The catalog was changed in another tab. Reload before saving further changes.');
    this.name = 'CatalogConflictError';
  }
}
let connection: Promise<IDBDatabase> | undefined;
let initialization: Promise<void> | undefined;

function readRevision(record: CatalogValue<unknown> | undefined): number {
  if (record === undefined) return 0;
  const revision = record.value;
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0) throw new Error('The catalog revision is invalid.');
  return revision;
}

function openDatabase(): Promise<IDBDatabase> {
  if (connection) return connection;
  connection = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this browser.'));
      return;
    }
    let rejected = false;
    const request = indexedDB.open(CATALOG_DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      if (rejected) { request.transaction?.abort(); return; }
      const db = request.result;
      if (!db.objectStoreNames.contains('photos')) db.createObjectStore('photos', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('originals')) db.createObjectStore('originals', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('catalog')) db.createObjectStore('catalog', { keyPath: 'key' });
    };
    request.onsuccess = () => {
      const db = request.result;
      if (rejected) { db.close(); return; }
      db.onversionchange = () => { db.close(); connection = undefined; initialization = undefined; };
      resolve(db);
    };
    request.onerror = () => reject(request.error ?? new Error('Could not open the photo catalog.'));
    request.onblocked = () => { rejected = true; reject(new Error('Another tab is blocking the catalog upgrade. Close other tabs and try again.')); };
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
    ...(photo.beforeSettings !== undefined ? { beforeSettings: photo.beforeSettings } : {}),
    ...(photo.beforeHistory !== undefined ? { beforeHistory: photo.beforeHistory } : {}),
  };
}

export async function saveCatalogChanges(changes: CatalogChanges): Promise<void> {
  if (changes.expectedRevision !== undefined && (!Number.isSafeInteger(changes.expectedRevision) || changes.expectedRevision < 0)) throw new Error('The expected catalog revision is invalid.');
  const db = await openDatabase();
  const transaction = db.transaction(['photos', 'originals', 'catalog'], 'readwrite');
  const done = transactionDone(transaction);
  const photos = transaction.objectStore('photos');
  const originals = transaction.objectStore('originals');
  const catalog = transaction.objectStore('catalog');
  let failed = false;
  let failure: unknown;
  const abort = (cause: unknown) => {
    if (!failed) { failed = true; failure = cause; }
    try { transaction.abort(); } catch { /* 事务可能已由浏览器终止。 */ }
  };
  try {
    // 版本检查和全部写入位于同一事务；通过检查前不发送任何修改请求。
    const revisionRequest = catalog.get('revision') as IDBRequest<CatalogValue<unknown> | undefined>;
    revisionRequest.onsuccess = () => {
      try {
        const revision = readRevision(revisionRequest.result);
        if (changes.expectedRevision !== undefined && changes.expectedRevision !== revision) throw new CatalogConflictError();
        if (revision === Number.MAX_SAFE_INTEGER) throw new Error('The catalog revision has reached its safe limit.');
        const deleted = new Set(changes.deleteIds ?? []);
        for (const id of deleted) { photos.delete(id); originals.delete(id); }
        for (const photo of changes.upserts ?? []) {
          if (deleted.has(photo.id)) continue;
          photos.put(stripRuntimePhoto(photo));
          if (photo.blob) {
            // 原图不可变，仅首次写入，调整参数不反复复制大文件。
            const request = originals.getKey(photo.id);
            request.onsuccess = () => {
              try { if (request.result === undefined) originals.put({ id: photo.id, blob: photo.blob, ...(photo.previewBlob ? { previewBlob: photo.previewBlob } : {}) }); }
              catch (cause) { abort(cause); }
            };
          }
        }
        if (changes.albums !== undefined) catalog.put({ key: 'albums', value: changes.albums });
        if (changes.presets !== undefined) catalog.put({ key: 'presets', value: changes.presets });
        catalog.put({ key: 'initialized', value: true });
        catalog.put({ key: 'revision', value: revision + 1 });
      } catch (cause) { abort(cause); }
    };
  } catch (cause) { abort(cause); }
  try { await done; }
  catch (cause) { throw failed ? failure : cause; }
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
    catalog.put({ key: 'revision', value: 1 });
  };
  await done;
}

export async function loadCatalog(): Promise<{ photos: Photo[]; albums: Album[]; presets: Preset[]; revision?: number }> {
  if (!initialization) initialization = initializeCatalog().finally(() => { initialization = undefined; });
  await initialization;
  const db = await openDatabase();
  const transaction = db.transaction(['photos', 'originals', 'catalog'], 'readonly');
  const [storedPhotos, originals, storedAlbums, storedPresets, storedRevision] = await Promise.all([
    requestResult(transaction.objectStore('photos').getAll() as IDBRequest<StoredPhoto[]>),
    requestResult(transaction.objectStore('originals').getAll() as IDBRequest<OriginalRecord[]>),
    requestResult(transaction.objectStore('catalog').get('albums') as IDBRequest<CatalogValue<Album[]> | undefined>),
    requestResult(transaction.objectStore('catalog').get('presets') as IDBRequest<CatalogValue<Preset[]> | undefined>),
    requestResult(transaction.objectStore('catalog').get('revision') as IDBRequest<CatalogValue<unknown> | undefined>),
  ]);
  const revision = readRevision(storedRevision);
  const blobs = new Map(originals.map((original) => [original.id, original]));
  const photos = storedPhotos
    .sort((a, b) => a.importedAt - b.importedAt || a.id.localeCompare(b.id))
    .map((photo) => {
      const original = blobs.get(photo.id);
      return hydratePhoto({ ...photo, blob: original?.blob ?? null, ...(original?.previewBlob ? { previewBlob: original.previewBlob } : {}) });
    });
  return { photos, albums: storedAlbums?.value ?? [], presets: storedPresets?.value ?? [], revision };
}

export async function closeCatalog(): Promise<void> {
  if (connection) (await connection).close();
  connection = undefined;
  initialization = undefined;
}
