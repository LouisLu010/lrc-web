import JSZip from 'jszip';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { applyPhotoEdits, createPhotoRecord, hydratePhoto, makeThumbnail, releasePhoto, restorePhotoHistory } from './catalog';
import { createCatalogArchive, MAX_ARCHIVE_BYTES, prepareArchiveMerge, readCatalogArchive, validateArchiveEdits } from './catalog-archive';
import { defaultEdits } from './defaults';
import { copyPhotoEditsToBefore, resolvePhotoBeforeEdits, swapPhotoBeforeAfter } from './photo-versions';
import { applySessionEdit, createEditSession } from './edit-session';
import type { EditSettings, PhotoRecord } from '../types';

vi.mock('./catalog', async importOriginal => ({ ...await importOriginal<typeof import('./catalog')>(), makeThumbnail: vi.fn() }));

function photo(id = 'photo-original'): PhotoRecord {
  const blob = new Blob(['image pixels'], { type: 'image/png' });
  return createPhotoRecord({ id, name: 'photo.png', blob, source: '', thumbnail: 'data:image/png;base64,old', width: 320, height: 240, bytes: blob.size, mime: blob.type, importedAt: 100 });
}
const album = { id: 'album-a', name: 'Travel', createdAt: 1 };
async function changeArchive(blob: Blob, change: (manifest: any, zip: JSZip) => void): Promise<Blob> {
  const zip = await JSZip.loadAsync(await blob.arrayBuffer());
  const manifest = JSON.parse(await zip.file('manifest.json')!.async('string'));
  change(manifest, zip);
  zip.file('manifest.json', JSON.stringify(manifest));
  return new Blob([await zip.generateAsync({ type: 'uint8array' }) as Uint8Array<ArrayBuffer>], { type: 'application/zip' });
}
beforeEach(() => { vi.mocked(makeThumbnail).mockReset(); vi.mocked(makeThumbnail).mockResolvedValue({ width: 320, height: 240, thumbnail: 'data:image/jpeg;base64,new' }); });

describe('complete catalog archives', () => {
  it.each([false, true])('round trips %s custom Swap endpoints and restores both sides after merging and another backup', async custom => {
    const original = applyPhotoEdits(hydratePhoto(photo()), { exposure: 2, rotation: 90, crop: { x: 0.1, y: 0.2, width: 0.7, height: 0.6 } }, 'Initial', 10);
    if (custom) original.beforeSettings = { ...defaultEdits(), exposure: -1, rotation: 270, crop: { x: 0.2, y: 0.1, width: 0.5, height: 0.7 } };
    const swapped = swapPhotoBeforeAfter(original, 20); const archive = await createCatalogArchive([swapped], []);
    const zip = await JSZip.loadAsync(await archive.arrayBuffer()); expect(JSON.parse(await zip.file('manifest.json')!.async('string')).version).toBe(2);
    const restored = await readCatalogArchive(archive); const firstMerge = prepareArchiveMerge(restored); const otherMerge = prepareArchiveMerge(restored);
    const target = hydratePhoto(firstMerge.photos[0]); expect(target.beforeHistory).toEqual(swapped.beforeHistory); expect(target.history).toEqual(swapped.history);
    expect(target.id).not.toBe(original.id); expect(target.edits).toEqual(resolvePhotoBeforeEdits(original)); expect(target.beforeSettings).toEqual(original.edits);
    const undone = restorePhotoHistory(target, target.historyIndex - 1);
    expect(undone.edits).toEqual(original.edits); expect(undone.beforeSettings).toEqual(original.beforeSettings);
    const undoneArchive = await readCatalogArchive(await createCatalogArchive([undone], [])); const loaded = hydratePhoto(undoneArchive.photos[0]);
    const redone = restorePhotoHistory(loaded, loaded.historyIndex + 1);
    expect(redone.edits).toEqual(swapped.edits); expect(redone.beforeSettings).toEqual(swapped.beforeSettings);
    const twice = swapPhotoBeforeAfter(redone, 30); expect(twice.edits).toEqual(original.edits); expect(twice.beforeSettings).toEqual(original.beforeSettings);
    if (!custom) expect(twice).not.toHaveProperty('beforeSettings');
    firstMerge.photos[0].history.at(-1)!.beforeCheckpoint!.state!.crop!.x = 0.4;
    for (const source of [swapped, restored.photos[0], otherMerge.photos[0], target]) expect(source.history.at(-1)!.beforeCheckpoint!.state!.crop!.x).toBe(0.1);
    if (custom) {
      firstMerge.photos[0].beforeHistory!.base!.crop!.x = 0.4;
      for (const source of [swapped, restored.photos[0], otherMerge.photos[0], target]) expect(source.beforeHistory!.base!.crop!.x).toBe(0.2);
    }
    [original, target, loaded].forEach(releasePhoto);
  });

  it('preserves a newer independent baseline and inactive Swap checkpoints in version 2 backups', async () => {
    const original = applyPhotoEdits(hydratePhoto(photo()), { exposure: 2 }, 'Initial', 10);
    const maintained = copyPhotoEditsToBefore(applyPhotoEdits(swapPhotoBeforeAfter(original, 20), { exposure: 1 }, 'After swap', 30));
    const archive = await readCatalogArchive(await createCatalogArchive([maintained], [])); const target = hydratePhoto(archive.photos[0]);
    expect(target).not.toHaveProperty('beforeHistory'); expect(target.history[2].beforeCheckpoint).toBeDefined();
    expect(restorePhotoHistory(target, 0).beforeSettings).toEqual(maintained.beforeSettings);
    [original, target].forEach(releasePhoto);
  });

  it('accepts a genuine version 1 backup and refuses falsely downgraded Swap metadata', async () => {
    const legacy = await changeArchive(await createCatalogArchive([photo()], []), manifest => { manifest.version = 1; });
    const restored = await readCatalogArchive(legacy); expect(restored.photos[0]).not.toHaveProperty('beforeHistory');
    const original = applyPhotoEdits(hydratePhoto(photo()), { exposure: 1 }, 'Initial', 10);
    const current = await createCatalogArchive([swapPhotoBeforeAfter(original, 20)], []);
    vi.mocked(makeThumbnail).mockClear();
    await expect(readCatalogArchive(await changeArchive(current, manifest => { manifest.version = 1; }))).rejects.toThrow('version 2');
    expect(makeThumbnail).not.toHaveBeenCalled(); releasePhoto(original);
  });

  it.each([
    { epoch: '', base: null }, { epoch: 'e' }, { epoch: 'e', base: [] },
    { epoch: 'e', base: { exposure: 'invalid' } }, { epoch: 'e'.repeat(501), base: null }, null,
  ])('rejects malformed Before history %j before decoding', async beforeHistory => {
    const archive = await createCatalogArchive([photo()], []);
    await expect(readCatalogArchive(await changeArchive(archive, manifest => { manifest.photos[0].beforeHistory = beforeHistory; }))).rejects.toThrow();
    expect(makeThumbnail).not.toHaveBeenCalled();
  });

  it.each([
    { epoch: '', state: null }, { epoch: 'e' }, { epoch: 'e', state: 'invalid' },
    { epoch: 'e', state: { crop: { x: 0 } } }, { epoch: 'e'.repeat(501), state: null }, null,
  ])('rejects malformed Before checkpoint %j before decoding', async beforeCheckpoint => {
    const archive = await createCatalogArchive([photo()], []);
    await expect(readCatalogArchive(await changeArchive(archive, manifest => { manifest.photos[0].history[0].beforeCheckpoint = beforeCheckpoint; }))).rejects.toThrow();
    expect(makeThumbnail).not.toHaveBeenCalled();
  });

  it.each([null, { kind: 'custom', epoch: 'e' }, { kind: 'default', epoch: '' }, { kind: 'default', epoch: 'other' }, { kind: 'default' }])('rejects malformed default origin %j before decoding', async afterBeforeOrigin => {
    const archive = await createCatalogArchive([photo()], []);
    await expect(readCatalogArchive(await changeArchive(archive, manifest => { Object.assign(manifest.photos[0].history[0], { beforeCheckpoint: { epoch: 'e', state: null }, afterBeforeOrigin }); }))).rejects.toThrow();
    expect(makeThumbnail).not.toHaveBeenCalled();
  });

  it('rejects inconsistent active baselines while accepting inactive epochs and normalized older parameters', async () => {
    const archive = await createCatalogArchive([photo()], []);
    await expect(readCatalogArchive(await changeArchive(archive, manifest => { manifest.photos[0].beforeHistory = { epoch: 'e', base: { exposure: 1 } }; }))).rejects.toThrow('do not match');
    await expect(readCatalogArchive(await changeArchive(archive, manifest => {
      manifest.photos[0].beforeHistory = { epoch: 'e', base: null }; manifest.photos[0].history[0].beforeCheckpoint = { epoch: 'e', state: { exposure: 1 } };
    }))).rejects.toThrow('do not match');
    expect(makeThumbnail).not.toHaveBeenCalled();
    const restored = await readCatalogArchive(await changeArchive(archive, manifest => {
      const photo = manifest.photos[0]; photo.beforeSettings = { exposure: 1 }; photo.beforeHistory = { epoch: 'new', base: { exposure: 1 } };
      photo.history[0].beforeCheckpoint = { epoch: 'old', state: null };
    }));
    expect(restored.photos[0].beforeHistory!.base).toEqual({ ...defaultEdits(), exposure: 1 });
    expect(restored.photos[0].history[0].beforeCheckpoint).toEqual({ epoch: 'old', state: null });
  });

  it.each([false, true])('round trips %s custom Before applications with undoable After history and an unchanged baseline', async custom => {
    const original = applyPhotoEdits(hydratePhoto(photo()), { exposure: 2, rotation: 90, straighten: 8, flipHorizontal: true, crop: { x: 0.1, y: 0.2, width: 0.7, height: 0.6 } }, 'Initial', 10);
    if (custom) original.beforeSettings = { ...defaultEdits(), exposure: -1, rotation: 270, crop: { x: 0.2, y: 0.1, width: 0.5, height: 0.7 } };
    const applied = applySessionEdit([original], createEditSession(), [original.id], (_edits, target) => resolvePhotoBeforeEdits(target), '应用修改前设置', { coalesceKey: false }, 20).photos[0];
    const restored = await readCatalogArchive(await createCatalogArchive([applied], []));
    const merged = prepareArchiveMerge(restored); const target = hydratePhoto(merged.photos[0]);
    expect(target.id).not.toBe(original.id); expect(target.edits).toEqual(applied.edits); expect(target.history).toEqual(applied.history);
    expect(target.beforeSettings).toEqual(original.beforeSettings);
    const undone = restorePhotoHistory(target, target.historyIndex - 1);
    expect(undone.edits).toEqual(original.edits); expect(undone.beforeSettings).toBe(target.beforeSettings);
    const restoredUndo = await readCatalogArchive(await createCatalogArchive([undone], [])); const loaded = hydratePhoto(restoredUndo.photos[0]);
    const redone = restorePhotoHistory(loaded, loaded.historyIndex + 1);
    expect(redone.edits).toEqual(applied.edits); expect(redone.beforeSettings).toEqual(original.beforeSettings);
    expect(redone.history.at(-1)!.label).toBe('应用修改前设置');
    if (!custom) expect(redone).not.toHaveProperty('beforeSettings');
    else { redone.edits.crop!.x = 0.4; expect(redone.beforeSettings!.crop!.x).toBe(0.2); expect(original.beforeSettings!.crop!.x).toBe(0.2); }
    [original, target, loaded].forEach(releasePhoto);
  });

  it('round trips complete Before overrides independently of snapshots and repeated merged restores', async () => {
    const original = photo(); original.beforeSettings = { ...defaultEdits(), exposure: 1.5, rotation: 90, crop: { x: 0.1, y: 0.2, width: 0.7, height: 0.6 } };
    original.beforeSettings.channelCurves.red[0].y = 0.1;
    original.beforeSettings.parametricCurve.shadows = 20;
    original.beforeSettings.retouches = [{ id: 'retouch', mode: 'clone', radius: 0.02, feather: 30, opacity: 90, source: { x: 0.2, y: 0.3 }, points: [{ x: 0.7, y: 0.8 }] }];
    original.snapshots = [{ id: 'snapshot', name: 'Unrelated', createdAt: 1, settings: defaultEdits() }];
    const restored = await readCatalogArchive(await createCatalogArchive([original, { ...original, id: 'copy', virtualCopyOf: original.id }], []));
    expect(restored.photos[0].beforeSettings).toEqual(original.beforeSettings);
    expect(restored.photos[0].edits).toEqual(original.edits); expect(restored.photos[0].history).toEqual(original.history);
    const first = prepareArchiveMerge(restored); const second = prepareArchiveMerge(restored);
    first.photos[0].beforeSettings!.channelCurves.red[0].y = 0.7;
    first.photos[0].beforeSettings!.retouches[0].source.x = 0.9;
    for (const target of [original, restored.photos[0], restored.photos[1], first.photos[1], second.photos[0]]) {
      expect(target.beforeSettings!.channelCurves.red[0].y).toBe(0.1);
      expect(target.beforeSettings!.retouches[0].source.x).toBe(0.2);
    }
    expect(first.photos[0].snapshots![0].settings.exposure).toBe(0);
  });

  it('loads backups without Before and normalizes older Before parameters', async () => {
    const archive = await createCatalogArchive([photo()], []);
    expect((await readCatalogArchive(archive)).photos[0]).not.toHaveProperty('beforeSettings');
    const legacy = await readCatalogArchive(await changeArchive(archive, manifest => { manifest.photos[0].beforeSettings = { exposure: 2 }; }));
    expect(legacy.photos[0].beforeSettings).toEqual({ ...defaultEdits(), exposure: 2 });
  });

  it.each([null, [], 'invalid', { exposure: 'invalid' }, { curve: [] }, { crop: { x: 0 } }, { masks: [null] }, { channelCurves: { red: [{ x: 0.2, y: 0 }, { x: 1, y: 1 }] } }])('rejects malformed Before settings %j before decoding or yielding records', async beforeSettings => {
    const archive = await createCatalogArchive([photo()], []);
    await expect(readCatalogArchive(await changeArchive(archive, manifest => { manifest.photos[0].beforeSettings = beforeSettings; }))).rejects.toThrow();
    expect(makeThumbnail).not.toHaveBeenCalled();
    await expect(createCatalogArchive([{ ...photo(), beforeSettings: beforeSettings as unknown as EditSettings }], [])).rejects.toThrow();
  });

  it('round trips originals, RAW previews, edits, histories, snapshots, metadata, albums, and virtual relationships', async () => {
    const original = photo(); original.albumIds = [album.id]; original.edits.exposure = 1.3;
    original.metadata = { camera: 'Camera', iso: 200 }; original.keywords = ['travel']; original.rating = 4;
    original.snapshots = [{ id: 'snapshot', name: 'Before', createdAt: 1, settings: defaultEdits() }];
    original.blob = new Blob(['raw sensor data'], { type: 'image/x-adobe-dng' }); original.bytes = original.blob.size; original.mime = original.blob.type;
    original.previewBlob = new Blob(['image pixels'], { type: 'image/png' });
    original.raw = { decoder: 'LibRaw', sensorWidth: 640, sensorHeight: 480, outputBitDepth: 8, colorSpace: 'srgb' };
    const copy = { ...original, id: 'copy', virtualCopyOf: original.id, copyName: '副本 1' };
    const archive = await createCatalogArchive([original, copy], [album]);
    const zip = await JSZip.loadAsync(await archive.arrayBuffer());
    expect(Object.keys(zip.files)).toHaveLength(3);
    expect(await zip.file('manifest.json')!.async('string')).not.toContain('blob:');
    const restored = await readCatalogArchive(archive);
    expect(restored.albums).toEqual([album]);
    expect(restored.photos).toHaveLength(2);
    expect(restored.photos[0]).toMatchObject({ edits: original.edits, history: original.history, snapshots: original.snapshots, metadata: original.metadata, albumIds: [album.id], raw: original.raw, thumbnail: 'data:image/jpeg;base64,new', source: '' });
    expect(await restored.photos[0].blob!.text()).toBe('raw sensor data');
    expect(await restored.photos[0].previewBlob!.text()).toBe('image pixels');
    expect(restored.photos[1].virtualCopyOf).toBe(original.id);
  });
  it('round trips an empty catalog', async () => {
    expect(await readCatalogArchive(await createCatalogArchive([], []))).toEqual({ photos: [], albums: [], presets: [] });
  });
  it('round trips detail parameters in current edits, history, snapshots and presets', async () => {
    const original = photo();
    const detail = { ...defaultEdits().detail, sharpeningRadius: 2.3, sharpeningMasking: 45, luminanceNoise: 70, colorNoise: 80 };
    original.edits = { ...original.edits, sharpness: 85, detail };
    original.history.push({ id: 'detail-history', label: 'Detail', timestamp: 10, settings: structuredClone(original.edits) }); original.historyIndex = 1;
    original.snapshots = [{ id: 'detail-snapshot', name: 'Detail', createdAt: 11, settings: structuredClone(original.edits) }];
    const presets = [{ id: 'detail-preset', name: 'Detail', group: 'Tests', settings: { sharpness: 85, detail } }];
    const restored = await readCatalogArchive(await createCatalogArchive([original], [], presets));
    expect(restored.photos[0].edits.detail).toEqual(detail); expect(restored.photos[0].history[1].settings.detail).toEqual(detail); expect(restored.photos[0].snapshots![0].settings.detail).toEqual(detail); expect(restored.presets).toEqual(presets);
    restored.photos[0].edits.detail.colorNoise = 0; expect(restored.photos[0].history[1].settings.detail.colorNoise).toBe(80);
  });
  it('round trips smart rules and selective user presets, giving imported presets independent IDs', async () => {
    const smart = { ...album, smart: { mode: 'all' as const, rules: [{ id: 'r', field: 'rating' as const, operator: 'gte' as const, value: 4 }] } };
    const presets = [{ id: 'preset', name: 'Warm', group: 'Color', settings: { temperature: 20, channelCurves: defaultEdits().channelCurves } }];
    const archive = await createCatalogArchive([photo()], [smart], presets);
    const restored = await readCatalogArchive(archive);
    expect(restored.albums).toEqual([smart]);
    expect(restored.presets).toEqual(presets);
    expect(restored.presets![0].settings).not.toHaveProperty('exposure');
    const merged = prepareArchiveMerge(restored);
    expect(merged.albums[0].id).not.toBe(smart.id);
    expect(merged.albums[0].smart).toEqual(smart.smart);
    expect(merged.presets![0].id).not.toBe(presets[0].id);
    merged.presets![0].settings.channelCurves!.red[0].y = 0.1;
    expect(restored.presets![0].settings.channelCurves!.red[0].y).toBe(0);
  });
  it('round trips parametric curves across edits, history, snapshots and presets', async () => {
    const original = photo();
    const parametricCurve = { ...defaultEdits().parametricCurve, shadows: 35, lights: -25, shadowSplit: 18, highlightSplit: 82 };
    original.edits.parametricCurve = parametricCurve;
    original.history.push({ id: 'curve-history', label: 'Curve', timestamp: 10, settings: structuredClone(original.edits) }); original.historyIndex = 1;
    original.snapshots = [{ id: 'curve-snapshot', name: 'Curve', createdAt: 11, settings: structuredClone(original.edits) }];
    const presets = [{ id: 'regions', name: 'Regions', group: 'Curves', settings: { parametricCurve } }];
    const archive = await createCatalogArchive([original], [], presets);
    const restored = await readCatalogArchive(archive);
    expect(restored.photos[0].edits.parametricCurve).toEqual(parametricCurve);
    expect(restored.photos[0].history[1].settings.parametricCurve).toEqual(parametricCurve);
    expect(restored.photos[0].snapshots![0].settings.parametricCurve).toEqual(parametricCurve);
    expect(restored.presets).toEqual(presets);
    await expect(readCatalogArchive(await changeArchive(archive, manifest => { manifest.photos[0].edits.parametricCurve.midtoneSplit = 5; }))).rejects.toThrow();
    restored.photos[0].edits.parametricCurve.shadows = 0;
    expect(restored.photos[0].history[1].settings.parametricCurve.shadows).toBe(35);
  });
  it('loads older backups that predate user presets and rejects malformed new catalog fields', async () => {
    const archive = await createCatalogArchive([photo()], [album]);
    expect((await readCatalogArchive(await changeArchive(archive, manifest => { delete manifest.presets; }))).presets).toEqual([]);
    await expect(readCatalogArchive(await changeArchive(archive, manifest => { manifest.albums[0].smart = { mode: 'all', rules: [] }; }))).rejects.toThrow('rules');
    await expect(readCatalogArchive(await changeArchive(archive, manifest => { manifest.presets = [{ id: 'bad', name: 'Bad', group: 'Test', settings: { exposure: 'oops' } }]; }))).rejects.toThrow();
  });
  it.each([
    ['', 'image/png'],
    ['application/octet-stream', 'image/png'],
    ['application/octet-stream', 'application/octet-stream'],
  ])('backs up real PNG bytes with Blob MIME %j and legacy record MIME %j', async (blobMime, recordMime) => {
    const bytes = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='), character => character.charCodeAt(0));
    const file = new File([bytes], 'no-mime.png', { type: blobMime });
    const original = { ...photo(), name: file.name, blob: file, bytes: file.size, width: 1, height: 1, mime: recordMime };
    vi.mocked(makeThumbnail).mockResolvedValue({ width: 1, height: 1, thumbnail: 'data:image/png;base64,preview' });
    const archive = await createCatalogArchive([original, { ...original, id: 'virtual-copy', virtualCopyOf: original.id }], []);
    const zip = await JSZip.loadAsync(await archive.arrayBuffer());
    expect(Object.keys(zip.files)).toHaveLength(2);
    const manifest = JSON.parse(await zip.file('manifest.json')!.async('string'));
    expect(manifest.photos.map((photo: { asset: { mime: string } }) => photo.asset.mime)).toEqual(['image/png', 'image/png']);
    const restored = await readCatalogArchive(archive);
    expect(restored.photos[0].mime).toBe('image/png');
    expect(restored.photos[0].blob!.type).toBe('image/png');
    expect(new Uint8Array(await restored.photos[0].blob!.arrayBuffer())).toEqual(bytes);
    expect(new Uint8Array(await restored.photos[1].blob!.arrayBuffer())).toEqual(bytes);
    expect(file.type).toBe(blobMime);
  });
  it('remaps all IDs on merge, including shared orphan roots, without modifying source records', () => {
    const original = photo(); original.albumIds = [album.id];
    const archive = { photos: [original, { ...original, id: 'copy', virtualCopyOf: original.id }, { ...original, id: 'orphan-a', virtualCopyOf: 'missing' }, { ...original, id: 'orphan-b', virtualCopyOf: 'missing' }], albums: [album] };
    const merged = prepareArchiveMerge(archive);
    expect(merged.photos[0].id).not.toBe(original.id);
    expect(merged.photos[1].virtualCopyOf).toBe(merged.photos[0].id);
    expect(merged.photos[2].virtualCopyOf).toBe(merged.photos[3].virtualCopyOf);
    expect(merged.photos[0].albumIds).toEqual([merged.albums[0].id]);
    expect(archive.photos[0].id).toBe('photo-original');
  });
  it('preserves the advanced mask shapes and fills absent legacy editing fields', () => {
    const settings = defaultEdits();
    settings.masks = [{ id: 'mask', type: 'brush', coordinateSpace: 'original', enabled: true, x: 0.5, y: 0.5, radius: 0.3, radiusY: 0.2, angle: 30, feather: 50, exposure: 1, temperature: 0, saturation: 0, inverted: false, brush: { radius: 0.05, feather: 50, opacity: 100, mode: 'paint' }, strokes: [{ id: 'stroke', radius: 0.05, feather: 50, opacity: 100, mode: 'erase', points: [{ x: 0.3, y: 0.4 }] }], luminanceRange: { min: 10, max: 90, smoothness: 20 }, colorRange: { color: [80, 100, 160], tolerance: 20, smoothness: 20 } }];
    expect(validateArchiveEdits(settings)).toEqual(settings);
    expect(validateArchiveEdits({ exposure: 2 }).exposure).toBe(2);
    expect(validateArchiveEdits({ exposure: 2 }).perspective.scale).toBe(100);
  });
});

describe('untrusted backup validation', () => {
  it('rejects empty, oversized, truncated, and non-catalog files', async () => {
    await expect(readCatalogArchive(new Blob())).rejects.toThrow('512 MB');
    await expect(readCatalogArchive({ size: MAX_ARCHIVE_BYTES + 1 } as Blob)).rejects.toThrow('512 MB');
    await expect(readCatalogArchive(new Blob(['not a zip']))).rejects.toThrow('damaged');
    const zip = new JSZip(); zip.file('notes.txt', 'hello');
    await expect(readCatalogArchive(new Blob([await zip.generateAsync({ type: 'uint8array' }) as Uint8Array<ArrayBuffer>]))).rejects.toThrow('unsafe or unexpected');
  });
  it('rejects path traversal before decoding any images', async () => {
    const zip = new JSZip(); zip.file('manifest.json', '{}'); zip.file('../outside.bin', 'bad', { createFolders: false });
    await expect(readCatalogArchive(new Blob([await zip.generateAsync({ type: 'uint8array' }) as Uint8Array<ArrayBuffer>]))).rejects.toThrow('unsafe');
    expect(makeThumbnail).not.toHaveBeenCalled();
  });
  it.each([
    ['wrong version', (m: any) => { m.version = 99; }],
    ['duplicate IDs', (m: any) => { m.photos.push(m.photos[0]); }],
    ['missing collection', (m: any) => { m.photos[0].albumIds = ['missing']; }],
    ['invalid history', (m: any) => { m.photos[0].historyIndex = 50; }],
    ['invalid edits', (m: any) => { m.photos[0].edits.exposure = 'oops'; }],
    ['invalid masks', (m: any) => { m.photos[0].edits.masks = [null]; }],
    ['invalid curve', (m: any) => { m.photos[0].edits.curve = []; }],
    ['invalid HSL', (m: any) => { m.photos[0].edits.hsl = null; }],
    ['invalid grading', (m: any) => { m.photos[0].edits.colorGrading.shadows = null; }],
    ['invalid retouch', (m: any) => { m.photos[0].edits.retouches = [{ mode: 'clone', points: [] }]; }],
    ['invalid original type', (m: any) => { m.photos[0].asset.mime = 'text/html'; }],
  ])('rejects %s without yielding partial results', async (_name, mutate) => {
    const archive = await createCatalogArchive([photo()], []);
    await expect(readCatalogArchive(await changeArchive(archive, mutate))).rejects.toThrow();
  });
  it('rejects checksum damage, missing files, false size claims, and undecodable images', async () => {
    const archive = await createCatalogArchive([photo()], []);
    await expect(readCatalogArchive(await changeArchive(archive, (m, zip) => zip.file(m.photos[0].asset.path, 'broken data!')))).rejects.toThrow('checksum');
    await expect(readCatalogArchive(await changeArchive(archive, (m, zip) => zip.remove(m.photos[0].asset.path)))).rejects.toThrow('missing');
    await expect(readCatalogArchive(await changeArchive(archive, m => { m.photos[0].asset.size = 1; }))).rejects.toThrow('size');
    vi.mocked(makeThumbnail).mockRejectedValueOnce(new Error('decode failed'));
    await expect(readCatalogArchive(archive)).rejects.toThrow('cannot be decoded');
    vi.mocked(makeThumbnail).mockResolvedValueOnce({ width: 1, height: 1, thumbnail: '' });
    await expect(readCatalogArchive(archive)).rejects.toThrow('dimension');
  });
  it('rejects prototype properties and unreferenced assets', async () => {
    const archive = await createCatalogArchive([photo()], []);
    const poisoned = await changeArchive(archive, m => { m.photos[0].metadata = JSON.parse('{"__proto__":{"polluted":true}}'); });
    await expect(readCatalogArchive(poisoned)).rejects.toThrow('manifest');
    const extra = await changeArchive(archive, (_m, zip) => zip.file(`assets/${'a'.repeat(64)}.bin`, 'extra', { createFolders: false }));
    await expect(readCatalogArchive(extra)).rejects.toThrow('unreferenced');
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
  it('rejects expansion bombs based on the central directory before inflation', async () => {
    const archive = await createCatalogArchive([photo()], []);
    const bytes = new Uint8Array(await archive.arrayBuffer()); const view = new DataView(bytes.buffer);
    for (let offset = 0; offset < bytes.length - 46; offset++) if (view.getUint32(offset, true) === 0x02014b50) { view.setUint32(offset + 24, 0x7fffffff, true); break; }
    await expect(readCatalogArchive(new Blob([bytes]))).rejects.toThrow('size limit');
    expect(makeThumbnail).not.toHaveBeenCalled();
  });
  it('rejects oversized backups and missing originals before generation', async () => {
    await expect(createCatalogArchive(Array.from({ length: 1001 }, () => photo()), [])).rejects.toThrow('1000');
    await expect(createCatalogArchive([{ ...photo(), blob: null, source: '' }], [])).rejects.toThrow('missing');
    await expect(createCatalogArchive([{ ...photo(), blob: new Blob() }], [])).rejects.toThrow('150 MB');
  });
});
