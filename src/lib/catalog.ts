import * as exifr from 'exifr';
import { defaultEdits, normalizeEdits } from './defaults';
import { isRawFile, rawMimeType } from './raw/raw-formats';
import type { EditSettings, Photo, PhotoMetadata, PhotoRecord } from '../types';

const SUPPORTED_EXTENSIONS = /\.(jpe?g|png|webp|gif)$/i;
const UNSUPPORTED_CAMERA_FORMATS = /\.(heic|heif|tiff?)$/i;
const SUPPORTED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const MAX_IMPORT_BYTES = 150 * 1024 * 1024;
const MAX_HISTORY_LENGTH = 100;

export function createId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID()}`;
}

export function validateImportFile(file: Pick<File, 'name' | 'size' | 'type'>): void {
  if (UNSUPPORTED_CAMERA_FORMATS.test(file.name)) {
    throw new Error('TIFF and HEIC are not supported. Export JPEG, PNG or WebP first.');
  }
  if (!isRawFile(file) && !SUPPORTED_MIME_TYPES.has(file.type) && !SUPPORTED_EXTENSIONS.test(file.name)) {
    throw new Error('Unsupported image format. Use JPEG, PNG, WebP, GIF or a supported camera RAW format.');
  }
  if (file.size === 0) throw new Error('The image file is empty.');
  if (file.size > MAX_IMPORT_BYTES) throw new Error('The image exceeds the 150 MB import limit.');
}

export async function fingerprintBlob(blob: Blob): Promise<string> {
  const bytes = await blob.arrayBuffer();
  if (!crypto.subtle) throw new Error('A secure browser context is required to import photos.');
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return `photo-${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function optionalNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}

export function normalizeExif(raw: Record<string, unknown> | undefined): PhotoMetadata {
  if (!raw) return {};
  const make = optionalString(raw.Make);
  const model = optionalString(raw.Model);
  const camera = make && model ? (model.toLowerCase().startsWith(make.toLowerCase()) ? model : `${make} ${model}`) : model ?? make;
  const exposure = optionalNumber(raw.ExposureTime);
  const date = raw.DateTimeOriginal instanceof Date ? raw.DateTimeOriginal : undefined;
  return Object.fromEntries(Object.entries({
    camera,
    lens: optionalString(raw.LensModel),
    iso: optionalNumber(raw.ISO),
    aperture: optionalNumber(raw.FNumber),
    focalLength: optionalNumber(raw.FocalLength),
    shutter: exposure ? (exposure < 1 ? `1/${Math.round(1 / exposure)}` : `${Number(exposure.toFixed(2))}s`) : undefined,
    capturedAt: date && !Number.isNaN(date.getTime()) ? date.toISOString() : undefined,
  }).filter(([, value]) => value !== undefined));
}

export async function readExif(blob: Blob): Promise<PhotoMetadata> {
  try {
    const data = await exifr.parse(blob, { pick: ['Make', 'Model', 'LensModel', 'ISO', 'FNumber', 'FocalLength', 'ExposureTime', 'DateTimeOriginal'] }) as Record<string, unknown> | undefined;
    return normalizeExif(data);
  } catch {
    // 没有 EXIF 或元数据损坏，不影响照片导入。
    return {};
  }
}

export async function makeThumbnail(blob: Blob): Promise<{ width: number; height: number; thumbnail: string }> {
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    if (!image.naturalWidth || !image.naturalHeight) throw new Error('The browser could not decode this image.');
    const scale = Math.min(1, 480 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas is unavailable in this browser.');
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return { width: image.naturalWidth, height: image.naturalHeight, thumbnail: canvas.toDataURL('image/jpeg', 0.82) };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function createPhotoRecord(
  values: Pick<PhotoRecord, 'id' | 'name' | 'blob' | 'source' | 'thumbnail' | 'width' | 'height' | 'bytes' | 'mime'> & Partial<Pick<PhotoRecord, 'metadata' | 'albumIds' | 'importedAt' | 'previewBlob' | 'raw' | 'contentId'>>,
): PhotoRecord {
  const now = values.importedAt ?? Date.now();
  const edits = defaultEdits();
  return {
    ...values,
    importedAt: now,
    metadata: values.metadata ?? {},
    albumIds: values.albumIds ?? [],
    rating: 0,
    flag: 'none',
    color: 'none',
    keywords: [],
    edits,
    history: [{ id: createId('history'), label: '导入照片', timestamp: now, settings: structuredClone(edits) }],
    historyIndex: 0,
  };
}

export async function importPhotoFile(file: File): Promise<Photo> {
  validateImportFile(file);
  if (isRawFile(file)) {
    const { decodeRawFile } = await import('./raw/raw-decoder');
    const [id, decoded, metadata] = await Promise.all([fingerprintBlob(file), decodeRawFile(file), readExif(file)]);
    const preview = await makeThumbnail(decoded.previewBlob);
    const record = createPhotoRecord({
      id, contentId: id, name: file.name, blob: file, previewBlob: decoded.previewBlob, source: '', ...preview,
      bytes: file.size, mime: rawMimeType(file), raw: decoded.raw, metadata: { ...decoded.metadata, ...metadata },
    });
    return { ...record, url: URL.createObjectURL(decoded.previewBlob) };
  }
  const [id, preview, metadata] = await Promise.all([fingerprintBlob(file), makeThumbnail(file), readExif(file)]);
  const record = createPhotoRecord({
    id, contentId: id, name: file.name, blob: file, source: '', ...preview, bytes: file.size,
    mime: SUPPORTED_MIME_TYPES.has(file.type) ? file.type : (/\.png$/i.test(file.name) ? 'image/png' : /\.webp$/i.test(file.name) ? 'image/webp' : /\.gif$/i.test(file.name) ? 'image/gif' : 'image/jpeg'),
    metadata,
  });
  return { ...record, url: URL.createObjectURL(file) };
}

export function hydratePhoto(record: PhotoRecord): Photo {
  return {
    ...record,
    edits: normalizeEdits(record.edits),
    history: record.history.map(entry => ({
      ...entry, settings: normalizeEdits(entry.settings),
      ...(entry.beforeCheckpoint ? { beforeCheckpoint: { epoch: entry.beforeCheckpoint.epoch, state: entry.beforeCheckpoint.state === null ? null : normalizeEdits(entry.beforeCheckpoint.state) } } : {}),
      ...(entry.afterBeforeOrigin ? { afterBeforeOrigin: { ...entry.afterBeforeOrigin } } : {}),
    })),
    snapshots: record.snapshots?.map(snapshot => ({ ...snapshot, settings: normalizeEdits(snapshot.settings) })),
    ...(record.beforeSettings !== undefined ? { beforeSettings: normalizeEdits(record.beforeSettings) } : {}),
    ...(record.beforeHistory ? { beforeHistory: { epoch: record.beforeHistory.epoch, base: record.beforeHistory.base === null ? null : normalizeEdits(record.beforeHistory.base) } } : {}),
    url: record.previewBlob ? URL.createObjectURL(record.previewBlob) : record.blob ? URL.createObjectURL(record.blob) : record.source,
  };
}

export function releasePhoto(photo: Photo): void {
  if (photo.url.startsWith('blob:')) URL.revokeObjectURL(photo.url);
}

export function applyPhotoEdits(photo: Photo, patch: Partial<EditSettings>, label: string, now = Date.now(), options: { coalesce?: boolean } = {}): Photo {
  const edits = structuredClone({ ...photo.edits, ...patch });
  if (JSON.stringify(edits) === JSON.stringify(photo.edits)) return photo;
  const history = photo.history.slice(0, photo.historyIndex + 1);
  const last = history.at(-1);
  const completedGesture = label === '绘制蒙版' || label === '移动蒙版' || label === '绘制参数曲线' || label.startsWith('绘制曲线：');
  const canCoalesce = (options.coalesce ?? !completedGesture) && photo.historyIndex === photo.history.length - 1 && history.length > 1 && last?.label === label && last.label !== '交换修改前后设置' && now - last.timestamp <= 800 && now >= last.timestamp;
  const entry = {
    id: canCoalesce && last ? last.id : createId('history'), label, timestamp: now, settings: structuredClone(edits),
    ...(photo.beforeHistory ? { beforeCheckpoint: { epoch: photo.beforeHistory.epoch, state: photo.beforeSettings === undefined ? null : normalizeEdits(photo.beforeSettings) } } : {}),
  };
  if (canCoalesce) history[history.length - 1] = entry;
  else history.push(entry);
  // 原始导入状态始终可恢复，其余仅保留最近的 99 个步骤。
  if (history.length > MAX_HISTORY_LENGTH) history.splice(1, history.length - MAX_HISTORY_LENGTH);
  return { ...photo, edits, history, historyIndex: history.length - 1 };
}

export function restorePhotoHistory(photo: Photo, index: number): Photo {
  if (!Number.isInteger(index) || index < 0 || index >= photo.history.length || index === photo.historyIndex) return photo;
  const entry = photo.history[index];
  const restored = { ...photo, edits: normalizeEdits(entry.settings), historyIndex: index };
  if (photo.beforeHistory) {
    // 同一交换基准内直接恢复双端；更早或被裁剪的历史使用该基准的起点。
    const state = entry.beforeCheckpoint?.epoch === photo.beforeHistory.epoch ? entry.beforeCheckpoint.state : photo.beforeHistory.base;
    if (state === null) delete restored.beforeSettings;
    else restored.beforeSettings = normalizeEdits(state);
  }
  return restored;
}

export function normalizePhotoPatch(patch: Partial<PhotoRecord>): Partial<PhotoRecord> {
  const normalized = { ...patch };
  if (patch.rating !== undefined) normalized.rating = Math.max(0, Math.min(5, Math.round(Number.isFinite(patch.rating) ? patch.rating : 0)));
  if (patch.keywords) normalized.keywords = [...new Set(patch.keywords.map((word) => word.trim()).filter(Boolean))];
  if (patch.albumIds) normalized.albumIds = [...new Set(patch.albumIds)];
  return normalized;
}
