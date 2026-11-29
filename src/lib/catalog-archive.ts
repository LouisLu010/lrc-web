import JSZip, { type JSZipObject } from 'jszip';
import type { Album, BeforeHistoryState, EditHistoryEntry, PhotoRecord, Preset } from '../types';
import { createId, fingerprintBlob, makeThumbnail } from './catalog';
import { validateArchiveEdits } from './edit-validation';
import { normalizeEdits } from './defaults';
import { normalizeSmartCollectionDefinition } from './smart-collections';
import { validateUserPresets } from './user-presets';
export { validateArchiveEdits } from './edit-validation';

export const MAX_ARCHIVE_BYTES = 512 * 1024 * 1024;
export const MAX_ARCHIVE_PHOTOS = 1000;
const MAX_ASSET_BYTES = 150 * 1024 * 1024;
const MAX_MANIFEST_BYTES = 16 * 1024 * 1024;
const FORMAT = 'classic-web-darkroom';
const VERSION = 2;
const ASSET_PATH = /^assets\/[a-f0-9]{64}\.bin$/;
const IMAGE_MIMES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
type JsonObject = Record<string, unknown>;
interface Asset { path: string; size: number; sha256: string; mime: string }
interface ArchivedPhoto extends Omit<PhotoRecord, 'blob' | 'previewBlob' | 'source' | 'thumbnail'> { asset: Asset; previewAsset?: Asset }
interface Manifest { format: string; version: number; createdAt: number; photos: ArchivedPhoto[]; albums: Album[]; presets: Preset[] }
export interface CatalogArchive { photos: PhotoRecord[]; albums: Album[]; presets?: Preset[] }
export interface CatalogRestoreResult { photos: number; albums: number; presets?: number }

function invalid(message = 'Invalid catalog archive.'): never { throw new Error(message); }
function object(value: unknown): JsonObject {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid();
  return value as JsonObject;
}
function string(value: unknown, maximum = 500): string {
  if (typeof value !== 'string' || !value.trim() || value.length > maximum) invalid();
  return value;
}
function number(value: unknown, minimum = 0, maximum = Number.MAX_SAFE_INTEGER): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum || value > maximum) invalid();
  return value;
}
function array(value: unknown, maximum: number): unknown[] {
  if (!Array.isArray(value) || value.length > maximum) invalid();
  return value;
}

function validateBeforeState(value: unknown): BeforeHistoryState {
  return value === null ? null : validateArchiveEdits(value);
}

function validateBeforeHistory(value: unknown): NonNullable<PhotoRecord['beforeHistory']> {
  const record = object(value);
  return { epoch: string(record.epoch), base: validateBeforeState(record.base) };
}

function validateBeforeCheckpoint(value: unknown): NonNullable<EditHistoryEntry['beforeCheckpoint']> {
  const record = object(value);
  return { epoch: string(record.epoch), state: validateBeforeState(record.state) };
}

function validateAfterBeforeOrigin(value: unknown, checkpoint: EditHistoryEntry['beforeCheckpoint']): NonNullable<EditHistoryEntry['afterBeforeOrigin']> {
  const record = object(value);
  const epoch = string(record.epoch);
  if (record.kind !== 'default' || checkpoint?.epoch !== epoch) invalid('Invalid Before history origin.');
  return { kind: 'default', epoch };
}

function validateAsset(value: unknown): Asset {
  const record = object(value);
  const path = string(record.path);
  const sha256 = string(record.sha256, 64);
  if (!ASSET_PATH.test(path) || !/^[a-f0-9]{64}$/.test(sha256) || path !== `assets/${sha256}.bin`) invalid();
  const size = number(record.size, 1, MAX_ASSET_BYTES);
  if (!Number.isInteger(size)) invalid();
  return { path, sha256, size, mime: string(record.mime, 100) };
}

function validateManifest(value: unknown): Manifest {
  const record = object(value);
  if (record.format !== FORMAT || (record.version !== 1 && record.version !== VERSION)) invalid('This is not a supported Classic Web Darkroom backup. Adobe .lrcat files are not supported.');
  const albums = array(record.albums, MAX_ARCHIVE_PHOTOS).map(value => {
    const album = object(value); return { id: string(album.id), name: string(album.name, 200), createdAt: number(album.createdAt), ...(album.smart === undefined ? {} : { smart: normalizeSmartCollectionDefinition(album.smart) }) };
  });
  const albumIds = new Set(albums.map(album => album.id));
  if (albumIds.size !== albums.length) invalid();
  const photos = array(record.photos, MAX_ARCHIVE_PHOTOS).map(value => {
    const photo = object(value);
    const history = array(photo.history, 100).map(value => {
      const entry = object(value);
      const beforeCheckpoint = entry.beforeCheckpoint === undefined ? undefined : validateBeforeCheckpoint(entry.beforeCheckpoint);
      return {
        id: string(entry.id), label: string(entry.label), timestamp: number(entry.timestamp), settings: validateArchiveEdits(entry.settings),
        ...(beforeCheckpoint ? { beforeCheckpoint } : {}),
        ...(entry.afterBeforeOrigin === undefined ? {} : { afterBeforeOrigin: validateAfterBeforeOrigin(entry.afterBeforeOrigin, beforeCheckpoint) }),
      };
    });
    const historyIndex = number(photo.historyIndex, 0, history.length - 1);
    if (!history.length || !Number.isInteger(historyIndex) || new Set(history.map(entry => entry.id)).size !== history.length) invalid();
    if (record.version === 1 && (photo.beforeHistory !== undefined || history.some(entry => entry.beforeCheckpoint || entry.afterBeforeOrigin))) invalid('Before history requires catalog backup version 2.');
    const beforeSettings = photo.beforeSettings === undefined ? undefined : validateArchiveEdits(photo.beforeSettings);
    const beforeHistory = photo.beforeHistory === undefined ? undefined : validateBeforeHistory(photo.beforeHistory);
    if (beforeHistory) {
      const checkpoint = history[historyIndex].beforeCheckpoint;
      const expected = checkpoint?.epoch === beforeHistory.epoch ? checkpoint.state : beforeHistory.base;
      if (JSON.stringify(beforeSettings ?? null) !== JSON.stringify(expected)) invalid('The current Before settings do not match their history.');
    }
    const snapshots = array(photo.snapshots ?? [], 100).map(value => {
      const snapshot = object(value); return { id: string(snapshot.id), name: string(snapshot.name, 100), createdAt: number(snapshot.createdAt), settings: validateArchiveEdits(snapshot.settings) };
    });
    if (new Set(snapshots.map(snapshot => snapshot.id)).size !== snapshots.length) invalid();
    const metadata: PhotoRecord['metadata'] = {};
    const rawMetadata = object(photo.metadata);
    for (const key of ['camera', 'lens', 'shutter', 'capturedAt'] as const) if (rawMetadata[key] !== undefined) metadata[key] = string(rawMetadata[key]);
    for (const key of ['iso', 'aperture', 'focalLength'] as const) if (rawMetadata[key] !== undefined) metadata[key] = number(rawMetadata[key], 0, 1e9);
    if (!['none', 'picked', 'rejected'].includes(String(photo.flag)) || !['none', 'red', 'yellow', 'green', 'blue', 'purple'].includes(String(photo.color))) invalid();
    const memberships = array(photo.albumIds, MAX_ARCHIVE_PHOTOS).map(value => string(value));
    if (memberships.some(id => !albumIds.has(id))) invalid('The backup contains a missing collection reference.');
    const asset = validateAsset(photo.asset);
    const previewAsset = photo.previewAsset === undefined ? undefined : validateAsset(photo.previewAsset);
    const renderAsset = previewAsset ?? asset;
    if (!IMAGE_MIMES.includes(renderAsset.mime)) invalid('The backup has no supported image preview.');
    let raw: PhotoRecord['raw'];
    if (photo.raw !== undefined) {
      const value = object(photo.raw);
      if (value.outputBitDepth !== 8 || value.colorSpace !== 'srgb' || !previewAsset) invalid();
      raw = { decoder: string(value.decoder, 100), sensorWidth: number(value.sensorWidth, 1, 100000), sensorHeight: number(value.sensorHeight, 1, 100000), outputBitDepth: 8, colorSpace: 'srgb' };
    }
    const width = number(photo.width, 1, 100000); const height = number(photo.height, 1, 100000);
    if (!Number.isInteger(width) || !Number.isInteger(height) || width * height > 1e9) invalid();
    return {
      id: string(photo.id), name: string(photo.name), width, height, bytes: number(photo.bytes, 1, MAX_ASSET_BYTES), mime: string(photo.mime, 100),
      importedAt: number(photo.importedAt), metadata, rating: number(photo.rating, 0, 5), flag: photo.flag as PhotoRecord['flag'], color: photo.color as PhotoRecord['color'],
      keywords: array(photo.keywords, 1000).map(value => string(value, 200)), albumIds: [...new Set(memberships)], edits: validateArchiveEdits(photo.edits),
      history, historyIndex, snapshots, asset, ...(previewAsset ? { previewAsset } : {}), ...(raw ? { raw } : {}),
      ...(beforeSettings === undefined ? {} : { beforeSettings }),
      ...(beforeHistory === undefined ? {} : { beforeHistory }),
      ...(photo.virtualCopyOf !== undefined ? { virtualCopyOf: string(photo.virtualCopyOf) } : {}), ...(photo.copyName !== undefined ? { copyName: string(photo.copyName, 100) } : {}),
    };
  });
  if (new Set(photos.map(photo => photo.id)).size !== photos.length) invalid('The backup contains duplicate photo IDs.');
  return { format: FORMAT, version: VERSION, createdAt: number(record.createdAt), photos, albums, presets: validateUserPresets(record.presets ?? []) };
}

/** 在解压前检查 ZIP 目录大小；拒绝路径穿越、重复文件、加密和 ZIP64。 */
function inspectZip(bytes: Uint8Array): Set<string> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let offset = bytes.length - 22; offset >= Math.max(0, bytes.length - 65557); offset--) {
    if (view.getUint32(offset, true) === 0x06054b50 && offset + 22 + view.getUint16(offset + 20, true) === bytes.length) { end = offset; break; }
  }
  if (end < 0) invalid('The ZIP file is damaged or incomplete.');
  const count = view.getUint16(end + 10, true);
  const size = view.getUint32(end + 12, true);
  let cursor = view.getUint32(end + 16, true);
  if (view.getUint32(end + 4, true) !== 0 || view.getUint16(end + 8, true) !== count || count > MAX_ARCHIVE_PHOTOS * 2 + 2 || cursor + size !== end) invalid('Unsupported or oversized ZIP archive.');
  const names = new Set<string>(); let total = 0;
  for (let index = 0; index < count; index++) {
    if (cursor + 46 > end || view.getUint32(cursor, true) !== 0x02014b50) invalid();
    const flags = view.getUint16(cursor + 8, true); const method = view.getUint16(cursor + 10, true);
    const unpacked = view.getUint32(cursor + 24, true);
    const nameLength = view.getUint16(cursor + 28, true); const extra = view.getUint16(cursor + 30, true); const comment = view.getUint16(cursor + 32, true);
    const next = cursor + 46 + nameLength + extra + comment;
    if (next > end || (flags & 1) || ![0, 8].includes(method) || view.getUint16(cursor + 34, true) !== 0) invalid();
    const name = new TextDecoder().decode(bytes.subarray(cursor + 46, cursor + 46 + nameLength));
    if (names.has(name) || (name !== 'manifest.json' && name !== 'assets/' && !ASSET_PATH.test(name))) invalid('The ZIP contains an unsafe or unexpected file path.');
    if (unpacked > (name === 'manifest.json' ? MAX_MANIFEST_BYTES : MAX_ASSET_BYTES)) invalid('A backup entry exceeds the supported size limit.');
    total += unpacked; if (total > MAX_ARCHIVE_BYTES) invalid('The expanded backup exceeds 512 MB.');
    names.add(name); cursor = next;
  }
  if (cursor !== end || !names.has('manifest.json')) invalid('The ZIP is missing its catalog manifest.');
  return names;
}

function readEntry(entry: JSZipObject, limit: number): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const chunks: Uint8Array[] = []; let size = 0;
    // JSZip 运行时提供有界流读取，但其声明文件尚未列出此公开方法。
    const stream = (entry as JSZipObject & { internalStream(type: 'uint8array'): JSZip.JSZipStreamHelper<Uint8Array> }).internalStream('uint8array');
    stream.on('data', (chunk: Uint8Array) => {
      size += chunk.length;
      if (size > limit) { stream.pause(); reject(new Error('A ZIP entry exceeds its declared size limit.')); return; }
      chunks.push(chunk);
    }).on('error', reject).on('end', () => {
      const output = new Uint8Array(size); let offset = 0;
      for (const chunk of chunks) { output.set(chunk, offset); offset += chunk.length; }
      resolve(output);
    }).resume();
  });
}

export async function createCatalogArchive(photos: PhotoRecord[], albums: Album[], presets: Preset[] = []): Promise<Blob> {
  if (photos.length > MAX_ARCHIVE_PHOTOS) invalid('A backup supports at most 1000 photos.');
  const zip = new JSZip(); const assets = new Map<string, Asset>(); let total = 0;
  const addAsset = async (blob: Blob, fallbackMime?: string): Promise<Asset> => {
    if (!blob.size || blob.size > MAX_ASSET_BYTES) invalid('An image exceeds the 150 MB backup limit.');
    const mime = fallbackMime && IMAGE_MIMES.includes(fallbackMime)
      ? fallbackMime
      : blob.type && blob.type !== 'application/octet-stream' ? blob.type : fallbackMime || blob.type || 'application/octet-stream';
    const sha256 = (await fingerprintBlob(blob)).slice('photo-'.length);
    const path = `assets/${sha256}.bin`;
    const existing = assets.get(path); if (existing) return { ...existing, mime };
    total += blob.size; if (total > MAX_ARCHIVE_BYTES) invalid('The backup exceeds 512 MB.');
    const asset = { path, sha256, size: blob.size, mime };
    zip.file(path, await blob.arrayBuffer(), { createFolders: false }); assets.set(path, asset); return asset;
  };
  const archived: ArchivedPhoto[] = [];
  for (const photo of photos) {
    let blob = photo.blob;
    if (!blob) {
      if (!photo.source) invalid('A photo is missing its original image.');
      const location = new URL(photo.source, window.location.href);
      if (location.origin !== window.location.origin) invalid('A remote original must be imported before backing up.');
      const response = await fetch(location.href); if (!response.ok) invalid('An original image could not be read.');
      blob = await response.blob();
    }
    // 文件选择器可能提供空 MIME 或通用二进制类型；沿用导入时的位图扩展名识别。
    const extensionMime = /\.png$/i.test(photo.name) ? 'image/png' : /\.jpe?g$/i.test(photo.name) ? 'image/jpeg' : /\.webp$/i.test(photo.name) ? 'image/webp' : /\.gif$/i.test(photo.name) ? 'image/gif' : undefined;
    const originalMime = photo.raw || IMAGE_MIMES.includes(photo.mime) ? photo.mime : IMAGE_MIMES.includes(blob.type) ? blob.type : extensionMime ?? photo.mime;
    archived.push({
      id: photo.id, name: photo.name, width: photo.width, height: photo.height, bytes: photo.bytes, mime: originalMime, importedAt: photo.importedAt,
      metadata: photo.metadata, rating: photo.rating, flag: photo.flag, color: photo.color, keywords: photo.keywords, albumIds: photo.albumIds,
      edits: photo.edits, history: photo.history, historyIndex: photo.historyIndex, snapshots: photo.snapshots ?? [],
      ...(photo.beforeSettings !== undefined ? { beforeSettings: photo.beforeSettings } : {}),
      ...(photo.beforeHistory !== undefined ? { beforeHistory: photo.beforeHistory } : {}),
      ...(photo.virtualCopyOf ? { virtualCopyOf: photo.virtualCopyOf } : {}), ...(photo.copyName ? { copyName: photo.copyName } : {}), ...(photo.raw ? { raw: photo.raw } : {}),
      asset: await addAsset(blob, originalMime), ...(photo.previewBlob ? { previewAsset: await addAsset(photo.previewBlob) } : {}),
    });
  }
  const manifest: Manifest = validateManifest({ format: FORMAT, version: VERSION, createdAt: Date.now(), photos: archived, albums, presets });
  const json = JSON.stringify(manifest);
  if (new TextEncoder().encode(json).length > MAX_MANIFEST_BYTES) invalid('The catalog metadata exceeds 16 MB.');
  zip.file('manifest.json', json);
  const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'STORE' });
  if (bytes.length > MAX_ARCHIVE_BYTES) invalid('The backup exceeds 512 MB.');
  return new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/zip' });
}

export async function readCatalogArchive(file: Blob): Promise<CatalogArchive> {
  if (!file.size || file.size > MAX_ARCHIVE_BYTES) invalid('Choose a catalog ZIP backup no larger than 512 MB.');
  const bytes = new Uint8Array(await file.arrayBuffer()); const names = inspectZip(bytes);
  const zip = await JSZip.loadAsync(bytes);
  for (const entry of Object.values(zip.files)) if (!names.has(entry.name) || (entry.unsafeOriginalName && entry.unsafeOriginalName !== entry.name)) invalid();
  const manifestEntry = zip.file('manifest.json'); if (!manifestEntry) invalid();
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await readEntry(manifestEntry, MAX_MANIFEST_BYTES)), (key, value) => {
      if (['__proto__', 'constructor', 'prototype'].includes(key)) invalid('The manifest contains an unsafe property.');
      return value;
    });
  } catch { invalid('The catalog manifest is damaged or invalid.'); }
  const manifest = validateManifest(parsed);
  const used = new Set(['manifest.json', 'assets/']); const cache = new Map<string, Blob>();
  const assetBlob = async (asset: Asset): Promise<Blob> => {
    used.add(asset.path);
    const existing = cache.get(asset.path);
    if (existing) { if (existing.size !== asset.size) invalid(); return existing.slice(0, existing.size, asset.mime); }
    const entry = zip.file(asset.path); if (!entry) invalid('An original image is missing from the backup.');
    const data = await readEntry(entry, asset.size);
    if (data.length !== asset.size) invalid('An image size does not match the backup manifest.');
    const blob = new Blob([data as Uint8Array<ArrayBuffer>], { type: asset.mime });
    if ((await fingerprintBlob(blob)).slice('photo-'.length) !== asset.sha256) invalid('An image checksum failed. The backup is damaged.');
    cache.set(asset.path, blob); return blob;
  };
  const photos: PhotoRecord[] = [];
  for (const archived of manifest.photos) {
    const { asset, previewAsset, ...record } = archived;
    const blob = await assetBlob(asset); const previewBlob = previewAsset ? await assetBlob(previewAsset) : undefined;
    let preview: Awaited<ReturnType<typeof makeThumbnail>>;
    try { preview = await makeThumbnail(previewBlob ?? blob); } catch { invalid('A backed-up image cannot be decoded.'); }
    if (preview.width !== record.width || preview.height !== record.height) invalid('An image dimension does not match the backup manifest.');
    photos.push({ ...record, ...preview, contentId: `photo-${asset.sha256}`, source: '', blob, ...(previewBlob ? { previewBlob } : {}) });
  }
  if ([...names].some(name => !used.has(name))) invalid('The backup contains unreferenced files.');
  return { photos, albums: manifest.albums, presets: manifest.presets };
}

/** 为整个导入批次重建引用，已有照片与收藏夹永不覆盖。 */
export function prepareArchiveMerge(archive: CatalogArchive): CatalogArchive {
  const photoIds = new Map(archive.photos.map(photo => [photo.id, createId('restored')]));
  const albumIds = new Map(archive.albums.map(album => [album.id, createId('album')]));
  const orphanIds = new Map<string, string>();
  return {
    albums: archive.albums.map(album => ({ ...album, id: albumIds.get(album.id)! })),
    presets: (archive.presets ?? []).map(preset => ({ ...structuredClone(preset), id: createId('preset') })),
    photos: archive.photos.map(photo => {
      let root: string | undefined;
      if (photo.virtualCopyOf) {
        root = photoIds.get(photo.virtualCopyOf) ?? orphanIds.get(photo.virtualCopyOf);
        if (!root) { root = createId('restored-master'); orphanIds.set(photo.virtualCopyOf, root); }
      }
      return {
        ...photo, id: photoIds.get(photo.id)!, albumIds: photo.albumIds.map(id => albumIds.get(id)!),
        history: structuredClone(photo.history),
        ...(root ? { virtualCopyOf: root } : {}),
        ...(photo.beforeSettings !== undefined ? { beforeSettings: normalizeEdits(photo.beforeSettings) } : {}),
        ...(photo.beforeHistory !== undefined ? { beforeHistory: { epoch: photo.beforeHistory.epoch, base: photo.beforeHistory.base === null ? null : normalizeEdits(photo.beforeHistory.base) } } : {}),
      };
    }),
  };
}
