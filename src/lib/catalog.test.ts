// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import * as exifr from 'exifr';
import * as catalogFunctions from './catalog';
import * as storageFunctions from './storage';
import * as rawDecoder from './raw/raw-decoder';
import { useCatalog } from '../hooks/useCatalog';
import {
  applyPhotoEdits, createId, createPhotoRecord, fingerprintBlob, hydratePhoto,
  importPhotoFile, makeThumbnail, normalizeExif, normalizePhotoPatch, readExif,
  releasePhoto, restorePhotoHistory, validateImportFile,
} from './catalog';
import { defaultEdits } from './defaults';
import { swapPhotoBeforeAfter } from './photo-versions';
import type { EditSettings, Photo } from '../types';

vi.mock('exifr', () => ({ parse: vi.fn() }));
vi.mock('./raw/raw-decoder', () => ({ decodeRawFile: vi.fn() }));

function photo(): Photo {
  return {
    ...createPhotoRecord({ id: 'test', name: 'test.jpg', blob: null, source: '/test.jpg', thumbnail: '/thumb.jpg', width: 600, height: 400, bytes: 40, mime: 'image/jpeg', importedAt: 1000 }),
    url: '/test.jpg',
  };
}

function stubImageEnvironment(options: { failDecode?: boolean; noContext?: boolean; width?: number } = {}) {
  const drawImage = vi.fn();
  vi.stubGlobal('Image', class {
    naturalWidth = options.width ?? 1200;
    naturalHeight = 800;
    src = '';
    decode = options.failDecode ? vi.fn().mockRejectedValue(new Error('Corrupt image')) : vi.fn().mockResolvedValue(undefined);
  });
  const canvas = { width: 0, height: 0, getContext: vi.fn(() => options.noContext ? null : { drawImage }), toDataURL: vi.fn(() => 'data:image/jpeg;base64,dGVzdA==') };
  vi.stubGlobal('document', { createElement: vi.fn(() => canvas) });
  return { canvas, drawImage };
}

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe('import validation and identity', () => {
  it.each(['image/jpeg', 'image/png', 'image/webp', 'image/gif'])('accepts %s', (type) => {
    expect(() => validateImportFile({ name: 'photo', size: 20, type })).not.toThrow();
  });
  it('accepts a recognized extension when MIME information is absent', () => {
    expect(() => validateImportFile({ name: 'PHOTO.JPEG', size: 20, type: '' })).not.toThrow();
  });
  it.each(['image.NEF', 'image.DNG', 'image.cr3', 'image.ARW', 'image.RAF'])('accepts camera RAW formats: %s', (name) => {
    expect(() => validateImportFile({ name, size: 20, type: '' })).not.toThrow();
  });
  it.each(['image.HEIC', 'image.tiff', 'image.heif'])('rejects unsupported camera formats: %s', (name) => {
    expect(() => validateImportFile({ name, size: 20, type: 'image/jpeg' })).toThrow('TIFF and HEIC');
  });
  it('rejects empty, oversized, and unrelated files before decoding', () => {
    expect(() => validateImportFile({ name: 'a.png', size: 0, type: 'image/png' })).toThrow('empty');
    expect(() => validateImportFile({ name: 'a.png', size: 151 * 1024 * 1024, type: 'image/png' })).toThrow('150 MB');
    expect(() => validateImportFile({ name: 'a.html', size: 50, type: 'text/html' })).toThrow('Unsupported image');
  });
  it('deduplicates identical bytes independently of file names', async () => {
    const a = await fingerprintBlob(new File(['same content'], 'a.jpg'));
    const b = await fingerprintBlob(new File(['same content'], 'b.png'));
    const c = await fingerprintBlob(new File(['othercontent'], 'a.jpg'));
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).toMatch(/^photo-[a-f0-9]{64}$/);
  });
  it('fails clearly if content hashing is not supported', async () => {
    vi.stubGlobal('crypto', {});
    await expect(fingerprintBlob(new Blob(['x']))).rejects.toThrow('secure browser context');
  });
  it('creates unique prefixed identifiers', () => {
    expect(createId('album')).toMatch(/^album-/);
    expect(createId('album')).not.toBe(createId('album'));
  });
});

describe('metadata and thumbnail import', () => {
  it('keeps real EXIF fields and formats exposure without duplicating the make', () => {
    expect(normalizeExif({ Make: 'Canon', Model: 'Canon EOS R5', LensModel: 'RF24-70mm', ISO: 100, FNumber: 4, FocalLength: 35, ExposureTime: 1 / 250, DateTimeOriginal: new Date('2024-05-01T12:00:00Z') })).toEqual({
      camera: 'Canon EOS R5', lens: 'RF24-70mm', iso: 100, aperture: 4, focalLength: 35, shutter: '1/250', capturedAt: '2024-05-01T12:00:00.000Z',
    });
  });
  it('does not invent missing or invalid metadata', () => {
    expect(normalizeExif(undefined)).toEqual({});
    expect(normalizeExif({ ISO: -1, FNumber: NaN, DateTimeOriginal: new Date('invalid'), LensModel: ' ' })).toEqual({});
    expect(normalizeExif({ Make: 'Sony', Model: 'ILCE-7M4', ExposureTime: 2.5 })).toEqual({ camera: 'Sony ILCE-7M4', shutter: '2.5s' });
    expect(normalizeExif({ Make: 'Sony' })).toEqual({ camera: 'Sony' });
  });
  it('gracefully ignores malformed EXIF', async () => {
    vi.mocked(exifr.parse).mockRejectedValueOnce(new Error('Bad EXIF'));
    await expect(readExif(new Blob(['photo']))).resolves.toEqual({});
    vi.mocked(exifr.parse).mockResolvedValueOnce({ ISO: 640 });
    await expect(readExif(new Blob(['photo']))).resolves.toEqual({ iso: 640 });
  });
  it('downscales thumbnails while preserving original dimensions and releases temporary URLs', async () => {
    const { canvas, drawImage } = stubImageEnvironment();
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    const preview = await makeThumbnail(new Blob(['photo']));
    expect(preview).toEqual({ width: 1200, height: 800, thumbnail: 'data:image/jpeg;base64,dGVzdA==' });
    expect(canvas.width).toBe(480);
    expect(canvas.height).toBe(320);
    expect(drawImage).toHaveBeenCalledOnce();
    expect(revoke).toHaveBeenCalledOnce();
  });
  it('releases temporary URLs when decoding fails', async () => {
    stubImageEnvironment({ failDecode: true });
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    await expect(makeThumbnail(new Blob(['corrupt']))).rejects.toThrow();
    expect(revoke).toHaveBeenCalledOnce();
  });
  it('rejects zero sized images or unavailable canvas contexts', async () => {
    stubImageEnvironment({ width: 0 });
    await expect(makeThumbnail(new Blob(['x']))).rejects.toThrow('decode');
    stubImageEnvironment({ noContext: true });
    await expect(makeThumbnail(new Blob(['x']))).rejects.toThrow('Canvas');
  });
  it('imports a file with a live original URL and independent history snapshot', async () => {
    stubImageEnvironment();
    vi.mocked(exifr.parse).mockResolvedValueOnce({ Model: 'Camera A' });
    const result = await importPhotoFile(new File(['valid image bytes'], 'test.png', { type: 'image/png' }));
    expect(result.name).toBe('test.png');
    expect(result.contentId).toBe(result.id);
    expect(result.blob).toBeInstanceOf(Blob);
    expect(result.url).toMatch(/^blob:/);
    expect(result.metadata.camera).toBe('Camera A');
    expect(result.historyIndex).toBe(0);
    result.edits.curve[0].y = 0.1;
    expect(result.history[0].settings.curve[0].y).toBe(0);
    releasePhoto(result);
  });
  it.each(['', 'application/octet-stream', 'application/binary'])('uses extension-derived MIME when file metadata is %j', async (type) => {
    stubImageEnvironment();
    for (const [name, mime] of [['a.png', 'image/png'], ['a.webp', 'image/webp'], ['a.gif', 'image/gif'], ['a.jpg', 'image/jpeg']]) {
      const imported = await importPhotoFile(new File(['bytes'], name, { type }));
      expect(imported.mime).toBe(mime);
      expect(imported.blob?.type).toBe(type);
      releasePhoto(imported);
    }
  });
  it('preserves the original RAW and uses decoded pixels for its thumbnail and display URL', async () => {
    stubImageEnvironment();
    const original = new File(['sensor mosaic'], 'capture.DNG');
    const previewBlob = new Blob(['decoded full resolution'], { type: 'image/png' });
    const raw = { decoder: 'LibRaw test', sensorWidth: 1200, sensorHeight: 800, outputBitDepth: 8 as const, colorSpace: 'srgb' as const };
    vi.mocked(rawDecoder.decodeRawFile).mockResolvedValueOnce({ previewBlob, width: 1200, height: 800, metadata: { camera: 'RAW Camera', iso: 200 }, raw });
    vi.mocked(exifr.parse).mockResolvedValueOnce({ ISO: 400 });
    const createUrl = vi.spyOn(URL, 'createObjectURL');
    const imported = await importPhotoFile(original);
    expect(rawDecoder.decodeRawFile).toHaveBeenCalledWith(original);
    expect(imported.blob).toBe(original);
    expect(imported.contentId).toBe(imported.id);
    expect(imported.previewBlob).toBe(previewBlob);
    expect(imported.raw).toEqual(raw);
    expect(imported.mime).toBe('image/x-adobe-dng');
    expect(imported.metadata).toMatchObject({ camera: 'RAW Camera', iso: 400 });
    expect(createUrl.mock.calls.every(([blob]) => blob === previewBlob)).toBe(true);
    releasePhoto(imported);
  });
  it('propagates RAW decode errors instead of silently showing embedded previews', async () => {
    vi.mocked(rawDecoder.decodeRawFile).mockRejectedValueOnce(new Error('RAW decoding failed: unsupported compression'));
    await expect(importPhotoFile(new File(['raw data'], 'capture.nef'))).rejects.toThrow('unsupported compression');
  });
  it('hydrates RAW from its persisted PNG preview instead of trying to display the RAW file', () => {
    const previewBlob = new Blob(['png'], { type: 'image/png' });
    const createUrl = vi.spyOn(URL, 'createObjectURL');
    const hydrated = hydratePhoto({ ...photo(), blob: new Blob(['raw']), previewBlob });
    expect(createUrl).toHaveBeenLastCalledWith(previewBlob);
    releasePhoto(hydrated);
  });
  it('hydrates a source URL or blob and only revokes blob URLs', () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    const sourcePhoto = hydratePhoto(photo());
    expect(sourcePhoto.url).toBe('/test.jpg');
    releasePhoto(sourcePhoto);
    expect(revoke).not.toHaveBeenCalled();
    const blobPhoto = hydratePhoto({ ...photo(), blob: new Blob(['x']) });
    expect(blobPhoto.url).toMatch(/^blob:/);
    releasePhoto(blobPhoto);
    expect(revoke).toHaveBeenCalledOnce();
  });
  it('normalizes persisted Before settings independently without adding an override to legacy photos', () => {
    const legacy = photo(); const record = { ...legacy, beforeSettings: { exposure: 1, curve: [{ x: 0, y: 0.1 }, { x: 1, y: 1 }] } as EditSettings };
    const hydrated = hydratePhoto(record);
    expect(hydrated.beforeSettings).toEqual({ ...defaultEdits(), exposure: 1, curve: record.beforeSettings.curve });
    expect(hydrated.beforeSettings).not.toBe(record.beforeSettings);
    hydrated.beforeSettings!.curve[0].y = 0.4;
    expect(record.beforeSettings.curve[0].y).toBe(0.1);
    expect(hydrated.edits.exposure).toBe(0); expect(hydrated.history[0].settings.exposure).toBe(0);
    const oldPhoto = hydratePhoto(legacy);
    expect(Object.hasOwn(oldPhoto, 'beforeSettings')).toBe(false);
    releasePhoto(hydrated); releasePhoto(oldPhoto);
  });
});

describe('non-destructive edit history', () => {
  it('keeps swap history separate even when a later edit reuses its label within a gesture', () => {
    const edited = applyPhotoEdits(photo(), { exposure: 2 }, 'Exposure', 10);
    const swapped = swapPhotoBeforeAfter(edited, 20);
    const changed = applyPhotoEdits(swapped, { contrast: 20 }, '交换修改前后设置', 30, { coalesce: true });
    expect(changed.history).toHaveLength(4); expect(changed.history[2]).toBe(swapped.history[2]);
    expect(changed.history[3]).not.toHaveProperty('afterBeforeOrigin');
    expect(changed.history[3].beforeCheckpoint).toEqual(swapped.history[2].beforeCheckpoint);
    const restored = restorePhotoHistory(changed, 1); expect(restored.edits.exposure).toBe(2); expect(restored).not.toHaveProperty('beforeSettings');
  });

  it('preserves the current baseline checkpoint when ordinary gestures coalesce', () => {
    const swapped = swapPhotoBeforeAfter(applyPhotoEdits(photo(), { exposure: 2 }, 'Exposure', 10), 20);
    const first = applyPhotoEdits(swapped, { contrast: 10 }, 'Contrast', 30);
    const second = applyPhotoEdits(first, { contrast: 20 }, 'Contrast', 40);
    expect(second.history).toHaveLength(4); expect(second.history[3].id).toBe(first.history[3].id);
    expect(second.history[3].beforeCheckpoint!.state).toEqual(swapped.beforeSettings);
    expect(second.history[3].beforeCheckpoint!.state).not.toBe(swapped.beforeSettings);
    const restored = restorePhotoHistory(restorePhotoHistory(second, 0), 3);
    expect(restored.edits.contrast).toBe(20); expect(restored.beforeSettings).toEqual(swapped.beforeSettings);
  });

  it('does not record changes that leave settings unchanged', () => {
    const original = photo();
    expect(applyPhotoEdits(original, { exposure: 0 }, '曝光', 2000)).toBe(original);
  });
  it('coalesces a slider gesture while preserving the import state', () => {
    const first = applyPhotoEdits(photo(), { exposure: 0.5 }, '曝光', 2000);
    const second = applyPhotoEdits(first, { exposure: 1.2 }, '曝光', 2200);
    expect(second.history).toHaveLength(2);
    expect(second.history[0].settings.exposure).toBe(0);
    expect(second.history[1].settings.exposure).toBe(1.2);
    expect(second.historyIndex).toBe(1);
    const nextGesture = applyPhotoEdits(second, { exposure: 2 }, '曝光', 4000);
    expect(nextGesture.history).toHaveLength(3);
  });
  it('restores undo/redo snapshots and drops redo branches after a new edit', () => {
    const first = applyPhotoEdits(photo(), { exposure: 1 }, '曝光', 2000);
    const second = applyPhotoEdits(first, { contrast: 20 }, '对比度', 3000);
    const undone = restorePhotoHistory(second, 1);
    expect(undone.edits.contrast).toBe(0);
    expect(restorePhotoHistory(undone, 2).edits.contrast).toBe(20);
    const branched = applyPhotoEdits(undone, { exposure: 2 }, '曝光', 3100);
    expect(branched.history).toHaveLength(3);
    expect(branched.edits.contrast).toBe(0);
    expect(branched.history[2].label).toBe('曝光');
  });
  it.each(['绘制蒙版', '移动蒙版'])('keeps completed %s gestures as separate undo steps', (label) => {
    const first = applyPhotoEdits(photo(), { exposure: 1 }, label, 2000);
    const second = applyPhotoEdits(first, { exposure: 2 }, label, 2050);
    expect(second.history).toHaveLength(3);
    expect(restorePhotoHistory(second, 1).edits.exposure).toBe(1);
  });
  it('ignores invalid history positions and protects stored snapshots', () => {
    const original = applyPhotoEdits(photo(), { exposure: 1 }, '曝光', 2000);
    for (const index of [-1, 2, 0.2, NaN, 1]) expect(restorePhotoHistory(original, index)).toBe(original);
    const restored = restorePhotoHistory(original, 0);
    restored.edits.hsl.red.hue = 50;
    expect(original.history[0].settings.hsl.red.hue).toBe(0);
  });
  it('bounds history growth and always retains the unedited original', () => {
    let current = photo();
    for (let index = 1; index <= 120; index++) current = applyPhotoEdits(current, { contrast: index % 100 }, '对比度', 1000 + index * 1000);
    expect(current.history).toHaveLength(100);
    expect(current.historyIndex).toBe(99);
    expect(current.history[0].settings.contrast).toBe(0);
    expect(restorePhotoHistory(current, 0).edits.contrast).toBe(0);
  });
  it('normalizes user-entered ratings, keywords, and collection membership', () => {
    expect(normalizePhotoPatch({ rating: 10.4, keywords: ['  山 ', '山', '', '海'], albumIds: ['a', 'a', 'b'] })).toEqual({ rating: 5, keywords: ['山', '海'], albumIds: ['a', 'b'] });
    expect(normalizePhotoPatch({ rating: NaN }).rating).toBe(0);
    expect(normalizePhotoPatch({ rating: -1 }).rating).toBe(0);
  });
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((accept, decline) => { resolve = accept; reject = decline; });
  return { promise, resolve, reject };
}

describe('catalog hook lifecycle and persistence ordering', () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;
  let current!: ReturnType<typeof useCatalog>;

  async function mount(options: { strict?: boolean } = {}) {
    function Harness() { current = useCatalog(); return null; }
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => { root!.render(options.strict ? createElement(StrictMode, null, createElement(Harness)) : createElement(Harness)); });
  }

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.useFakeTimers();
    vi.spyOn(storageFunctions, 'loadCatalog').mockResolvedValue({ photos: [photo()], albums: [], presets: [] });
    vi.spyOn(storageFunctions, 'saveCatalogChanges').mockResolvedValue(undefined);
  });

  afterEach(async () => {
    if (root) await act(async () => { root!.unmount(); });
    root = undefined;
    container?.remove();
    container = undefined;
    vi.useRealTimers();
  });

  it('does not write an apparent empty catalog after initialization fails', async () => {
    vi.mocked(storageFunctions.loadCatalog).mockRejectedValue(new Error('Temporary read failure'));
    vi.spyOn(catalogFunctions, 'importPhotoFile').mockResolvedValue({ ...photo(), id: 'new-photo' });
    await mount();
    expect(current.ready).toBe(true);
    expect(current.canWrite).toBe(false);
    expect(current.error).toContain('无法打开');
    await act(async () => {
      current.createAlbum('new collection');
      await current.importFiles([new File(['x'], 'x.png', { type: 'image/png' })]);
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(storageFunctions.saveCatalogChanges).not.toHaveBeenCalled();
    expect(current.albums).toEqual([]);
  });

  it('waits for an earlier write and the deletion transaction before resolving removePhotos', async () => {
    const savingEdit = deferred<void>();
    const savingRemoval = deferred<void>();
    vi.mocked(storageFunctions.saveCatalogChanges).mockReturnValueOnce(savingEdit.promise).mockReturnValueOnce(savingRemoval.promise);
    await mount();
    await act(async () => { current.updatePhoto('test', { rating: 4 }); await vi.advanceTimersByTimeAsync(350); });
    expect(storageFunctions.saveCatalogChanges).toHaveBeenCalledTimes(1);
    let removalFinished = false;
    let removal: Promise<void> | undefined;
    await act(async () => { removal = current.removePhotos(['test']).then(() => { removalFinished = true; }); });
    expect(removalFinished).toBe(false);
    await act(async () => { savingEdit.resolve(); await Promise.resolve(); });
    expect(storageFunctions.saveCatalogChanges).toHaveBeenCalledTimes(2);
    expect(vi.mocked(storageFunctions.saveCatalogChanges).mock.calls[1][0].deleteIds).toEqual(['test']);
    expect(removalFinished).toBe(false);
    await act(async () => { savingRemoval.resolve(); await removal; });
    expect(removalFinished).toBe(true);
    expect(current.photos).toEqual([]);
    expect(current.saveState).toBe('saved');
  });

  it('waits for the imported original to persist even while an edit is already saving', async () => {
    const savingEdit = deferred<void>();
    const savingImport = deferred<void>();
    vi.mocked(storageFunctions.saveCatalogChanges).mockReturnValueOnce(savingEdit.promise).mockReturnValueOnce(savingImport.promise);
    vi.spyOn(catalogFunctions, 'importPhotoFile').mockResolvedValue({ ...photo(), id: 'new-photo' });
    await mount();
    await act(async () => { current.updatePhoto('test', { rating: 4 }); await vi.advanceTimersByTimeAsync(350); });
    let importFinished = false;
    let importing: Promise<void> | undefined;
    await act(async () => { importing = current.importFiles([new File(['x'], 'x.png')]).then(() => { importFinished = true; }); });
    expect(importFinished).toBe(false);
    expect(current.busy).toBe(true);
    await act(async () => { savingEdit.resolve(); await Promise.resolve(); });
    expect(storageFunctions.saveCatalogChanges).toHaveBeenCalledTimes(2);
    expect(vi.mocked(storageFunctions.saveCatalogChanges).mock.calls[1][0].upserts?.map((item) => item.id)).toEqual(['new-photo']);
    expect(importFinished).toBe(false);
    await act(async () => { savingImport.resolve(); await importing; });
    expect(importFinished).toBe(true);
    expect(current.busy).toBe(false);
  });

  it('releases decoded imports and does not modify storage after the component unmounts', async () => {
    const decoding = deferred<Photo>();
    vi.spyOn(catalogFunctions, 'importPhotoFile').mockReturnValue(decoding.promise);
    const release = vi.spyOn(catalogFunctions, 'releasePhoto');
    await mount();
    let importing: Promise<void> | undefined;
    await act(async () => { importing = current.importFiles([new File(['x'], 'x.png')]); });
    await act(async () => { root!.unmount(); root = undefined; });
    const decoded = { ...photo(), id: 'later-photo', url: 'blob:late' };
    await act(async () => { decoding.resolve(decoded); await importing; });
    expect(storageFunctions.saveCatalogChanges).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledWith(decoded);
  });

  it('ignores a cancelled StrictMode load and keeps the live load usable', async () => {
    const first = deferred<Awaited<ReturnType<typeof storageFunctions.loadCatalog>>>();
    const second = deferred<Awaited<ReturnType<typeof storageFunctions.loadCatalog>>>();
    vi.mocked(storageFunctions.loadCatalog).mockReset().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const release = vi.spyOn(catalogFunctions, 'releasePhoto');
    await mount({ strict: true });
    const live = { ...photo(), id: 'live', url: 'blob:live' };
    await act(async () => { second.resolve({ photos: [live], albums: [], presets: [] }); });
    expect(current.activePhoto?.id).toBe('live');
    const stale = { ...photo(), id: 'stale', url: 'blob:stale' };
    await act(async () => { first.resolve({ photos: [stale], albums: [], presets: [] }); });
    expect(current.activePhoto?.id).toBe('live');
    expect(release.mock.calls.some(([item]) => item === stale)).toBe(true);
    expect(release.mock.calls.some(([item]) => item === live)).toBe(false);
    await act(async () => { current.updatePhoto('live', { rating: 5 }); await vi.advanceTimersByTimeAsync(350); });
    expect(vi.mocked(storageFunctions.saveCatalogChanges).mock.calls[0][0].upserts?.[0].rating).toBe(5);
  });

  it('blocks mutations while initial loading is still in progress', async () => {
    const loading = deferred<Awaited<ReturnType<typeof storageFunctions.loadCatalog>>>();
    vi.mocked(storageFunctions.loadCatalog).mockReturnValue(loading.promise);
    const importing = vi.spyOn(catalogFunctions, 'importPhotoFile');
    await mount();
    expect(current.ready).toBe(false);
    expect(current.canWrite).toBe(false);
    await act(async () => {
      current.setPhotos([photo()]);
      current.setAlbums([{ id: 'a', name: 'a', createdAt: 1 }]);
      await current.importFiles([new File(['x'], 'x.png')]);
      await current.removePhotos(['test']);
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(storageFunctions.saveCatalogChanges).not.toHaveBeenCalled();
    expect(importing).not.toHaveBeenCalled();
    await act(async () => { loading.resolve({ photos: [photo()], albums: [], presets: [] }); });
    expect(current.ready).toBe(true);
    expect(current.canWrite).toBe(true);
    expect(current.photos).toHaveLength(1);
  });

  it('retains the latest edit for retry after a failed save', async () => {
    const firstWrite = deferred<void>();
    vi.mocked(storageFunctions.saveCatalogChanges).mockReturnValueOnce(firstWrite.promise);
    await mount();
    await act(async () => { current.updatePhoto('test', { rating: 2 }); await vi.advanceTimersByTimeAsync(350); });
    await act(async () => { current.updatePhoto('test', { rating: 5 }); firstWrite.reject(new Error('Quota exceeded')); });
    expect(current.saveState).toBe('error');
    expect(current.photos[0].rating).toBe(5);
    await act(async () => { await vi.advanceTimersByTimeAsync(350); });
    expect(storageFunctions.saveCatalogChanges).toHaveBeenCalledTimes(2);
    expect(vi.mocked(storageFunctions.saveCatalogChanges).mock.calls[1][0].upserts?.[0].rating).toBe(5);
    expect(current.saveState).toBe('saved');
    expect(current.error).toBeNull();
  });

  it('reports failed deletion and restores photos so the user can retry', async () => {
    vi.mocked(storageFunctions.saveCatalogChanges).mockRejectedValueOnce(new Error('Disk error'));
    await mount();
    let saved: boolean | undefined;
    await act(async () => { saved = await current.removePhotos(['test']); });
    expect(saved).toBe(false);
    expect(current.photos.map((item) => item.id)).toEqual(['test']);
    expect(current.selectedId).toBe('test');
    expect(current.error).toContain('本地保存失败');
    await act(async () => { saved = await current.removePhotos(['test']); });
    expect(saved).toBe(true);
    expect(current.photos).toEqual([]);
    expect(vi.mocked(storageFunctions.saveCatalogChanges).mock.calls[1][0].deleteIds).toEqual(['test']);
  });

  it('flushes pending changes on pagehide without waiting for the idle timer', async () => {
    await mount();
    await act(async () => { current.updatePhoto('test', { rating: 3 }); });
    expect(storageFunctions.saveCatalogChanges).not.toHaveBeenCalled();
    await act(async () => { window.dispatchEvent(new Event('pagehide')); });
    expect(storageFunctions.saveCatalogChanges).toHaveBeenCalledTimes(1);
    expect(current.saveState).toBe('saved');
  });

  it('flushes on visibility hidden and does not install navigation-blocking handlers', async () => {
    const addListener = vi.spyOn(window, 'addEventListener');
    await mount();
    await act(async () => { current.updatePhoto('test', { rating: 3 }); });
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(storageFunctions.saveCatalogChanges).toHaveBeenCalledTimes(1);
    expect(addListener.mock.calls.some(([name]) => name === 'beforeunload')).toBe(false);
  });

  it('keeps edit, undo, redo, history restore, and reset actions consistent', async () => {
    await mount();
    await act(async () => { current.updateEdits({ exposure: 1.5 }, '曝光'); });
    expect(current.activePhoto?.edits.exposure).toBe(1.5);
    await act(async () => { current.undo(); });
    expect(current.activePhoto?.edits.exposure).toBe(0);
    await act(async () => { current.redo(); });
    expect(current.activePhoto?.edits.exposure).toBe(1.5);
    await act(async () => { current.restoreHistory(0); });
    expect(current.activePhoto?.historyIndex).toBe(0);
    await act(async () => { current.updateEdits({ contrast: 30 }, '对比度'); current.resetEdits(); });
    expect(current.activePhoto?.edits.contrast).toBe(0);
    expect(current.activePhoto?.history.at(-1)?.label).toBe('重置调整');
    await act(async () => { await vi.advanceTimersByTimeAsync(350); });
    expect(vi.mocked(storageFunctions.saveCatalogChanges).mock.calls.at(-1)?.[0].upserts?.[0].edits.contrast).toBe(0);
  });

  it('creates and reuses collections and persists unique membership', async () => {
    await mount();
    let firstAlbumId = '';
    await act(async () => {
      firstAlbumId = current.createAlbum('  Travel  ')!.id;
      expect(current.createAlbum('travel')?.id).toBe(firstAlbumId);
      current.addToAlbum(['test'], firstAlbumId);
      current.addToAlbum(['test'], firstAlbumId);
      current.addToAlbum(['test'], 'missing');
    });
    expect(current.albums).toHaveLength(1);
    expect(current.activePhoto?.albumIds).toEqual([firstAlbumId]);
    await act(async () => {
      current.createAlbum('   ');
      current.setAlbums((albums) => albums);
      current.setSelectedId((id) => id);
      await vi.advanceTimersByTimeAsync(350);
    });
    expect(current.albums[1].name).toBe('未命名收藏夹');
    const saved = vi.mocked(storageFunctions.saveCatalogChanges).mock.calls.at(-1)?.[0];
    expect(saved?.albums).toHaveLength(2);
    expect(saved?.upserts?.[0].albumIds).toEqual([firstAlbumId]);
  });

  it('isolates bad files, skips duplicates, and reports static GIF handling', async () => {
    const importer = vi.spyOn(catalogFunctions, 'importPhotoFile');
    importer.mockRejectedValueOnce(new Error('TIFF and HEIC are not supported.'))
      .mockResolvedValueOnce(photo())
      .mockResolvedValueOnce({ ...photo(), id: 'gif-photo', mime: 'image/gif' });
    await mount();
    await act(async () => { await current.importFiles([new File(['x'], 'camera.nef'), new File(['x'], 'duplicate.jpg'), new File(['x'], 'motion.gif')]); });
    expect(current.photos.map((item) => item.id)).toEqual(['test', 'gif-photo']);
    expect(current.selectedId).toBe('gif-photo');
    expect(current.busy).toBe(false);
    expect(current.error).toContain('暂不支持 TIFF');
    expect(current.error).toContain('重复照片');
    expect(current.error).toContain('不保留动画');
    expect(vi.mocked(storageFunctions.saveCatalogChanges).mock.calls[0][0].upserts?.map((item) => item.id)).toEqual(['gif-photo']);
  });

  it.each([
    ['The image exceeds the 150 MB import limit.', '超过 150 MB'],
    ['The image file is empty.', '文件为空'],
    ['A secure browser context is required.', 'localhost 或 HTTPS'],
    ['Decode failed', '无法读取该照片'],
  ])('reports import failures without modifying the catalog: %s', async (failure, expected) => {
    vi.spyOn(catalogFunctions, 'importPhotoFile').mockRejectedValue(new Error(failure));
    await mount();
    await act(async () => { await current.importFiles([new File(['x'], 'bad.jpg')]); });
    expect(current.error).toContain(expected);
    expect(current.photos).toHaveLength(1);
    expect(current.busy).toBe(false);
    expect(storageFunctions.saveCatalogChanges).not.toHaveBeenCalled();
  });

  it('serializes separate import batches and deduplicates against the committed first batch', async () => {
    const decoding = deferred<Photo>();
    const imported = { ...photo(), id: 'same-content' };
    const importer = vi.spyOn(catalogFunctions, 'importPhotoFile').mockReturnValueOnce(decoding.promise).mockResolvedValueOnce(imported);
    await mount();
    let first: Promise<void> | undefined;
    let second: Promise<void> | undefined;
    await act(async () => {
      first = current.importFiles([new File(['x'], 'one.jpg')]);
      second = current.importFiles([new File(['x'], 'two.jpg')]);
    });
    expect(importer).toHaveBeenCalledTimes(1);
    await act(async () => { decoding.resolve(imported); await Promise.all([first, second]); });
    expect(importer).toHaveBeenCalledTimes(2);
    expect(current.photos.map((item) => item.id)).toEqual(['test', 'same-content']);
    expect(storageFunctions.saveCatalogChanges).toHaveBeenCalledTimes(1);
    expect(current.error).toContain('重复照片');
  });
});
