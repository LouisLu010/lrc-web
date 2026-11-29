import { describe, expect, it, vi } from 'vitest';
import { applyPhotoEdits, createPhotoRecord, hydratePhoto, releasePhoto, restorePhotoHistory } from './catalog';
import { addPhotoSnapshot, copyPhotoEditsToBefore, copyPhotoHistoryToBefore, copyPhotoSnapshotToBefore, createVirtualPhoto, removePhotoSnapshot, renamePhotoSnapshot, resetPhotoBeforeSettings, resolvePhotoBeforeEdits, restorePhotoSnapshot, swapPhotoBeforeAfter, updatePhotoSnapshot } from './photo-versions';
import { defaultEdits } from './defaults';
import { processPixels } from './image-engine';
import { createLocalMask } from './local-masks';
import type { EditSettings } from '../types';

function photo() {
  return hydratePhoto(createPhotoRecord({ id: 'original', name: 'scene.jpg', blob: new Blob(['pixels'], { type: 'image/jpeg' }), source: '', thumbnail: '', width: 20, height: 10, bytes: 6, mime: 'image/jpeg' }));
}

describe('persistent Before and After swaps', () => {
  it('exchanges complete custom parameters with independent nested history checkpoints', () => {
    const original = photo(); const mask = createLocalMask('brush');
    mask.strokes = [{ id: 'stroke', mode: 'paint', radius: 0.02, feather: 20, opacity: 90, points: [{ x: 0.25, y: 0.75 }] }];
    const before = defaultEdits();
    Object.assign(before, { exposure: -1, rotation: 270, straighten: 3, flipHorizontal: true, crop: { x: 0.1, y: 0.2, width: 0.7, height: 0.6 }, masks: [mask] });
    before.retouches = [{ id: 'retouch', mode: 'clone', radius: 0.02, feather: 30, opacity: 90, source: { x: 0.2, y: 0.3 }, points: [{ x: 0.7, y: 0.8 }] }];
    before.channelCurves.blue[0].y = 0.2; before.parametricCurve.shadows = 20;
    before.colorGrading.shadows.hue = 180; before.perspective.vertical = 10; before.detail.luminanceNoise = 20; before.hsl.red.hue = 30;
    const edited = applyPhotoEdits(original, { ...before, exposure: 2, rotation: 90 }, 'Initial', 10); edited.beforeSettings = before;
    const oldAfter = structuredClone(edited.edits); const oldBefore = structuredClone(before);
    const swapped = swapPhotoBeforeAfter(edited, 20);
    expect(swapped.edits).toEqual(oldBefore); expect(swapped.beforeSettings).toEqual(oldAfter);
    expect(swapped.history.at(-1)).toMatchObject({ label: '交换修改前后设置', timestamp: 20, settings: oldBefore, beforeCheckpoint: { epoch: swapped.beforeHistory!.epoch, state: oldAfter } });
    expect(swapped.beforeHistory!.base).toEqual(oldBefore);
    const undone = restorePhotoHistory(swapped, 1); expect(undone.edits).toEqual(oldAfter); expect(undone.beforeSettings).toEqual(oldBefore);
    const redone = restorePhotoHistory(undone, 2); expect(redone.edits).toEqual(oldBefore); expect(redone.beforeSettings).toEqual(oldAfter);
    swapped.edits.masks[0].strokes![0].points[0].x = 0.9; swapped.edits.retouches[0].source.x = 0.9;
    swapped.beforeSettings!.crop!.x = 0.4; swapped.beforeSettings!.channelCurves.blue[0].y = 0.8;
    expect(edited.edits).toEqual(oldAfter); expect(edited.beforeSettings).toEqual(oldBefore);
    expect(swapped.history.at(-1)!.settings).toEqual(oldBefore); expect(swapped.history.at(-1)!.beforeCheckpoint!.state).toEqual(oldAfter);
    releasePhoto(original);
  });

  it.each([false, true])('restores %s custom mode after two swaps and across undo and redo', custom => {
    const original = applyPhotoEdits(photo(), { exposure: 2, rotation: 90, straighten: 4, flipHorizontal: true, crop: { x: 0.1, y: 0.2, width: 0.7, height: 0.6 }, perspective: { ...defaultEdits().perspective, vertical: 20 } }, 'Initial', 10);
    if (custom) original.beforeSettings = { ...defaultEdits(), exposure: -1, rotation: 270 };
    const first = swapPhotoBeforeAfter(original, 20); const second = swapPhotoBeforeAfter(first, 30);
    expect(second.edits).toEqual(original.edits); expect(second.beforeSettings).toEqual(original.beforeSettings);
    if (!custom) { expect(second).not.toHaveProperty('beforeSettings'); expect(first.history.at(-1)!.afterBeforeOrigin).toEqual({ kind: 'default', epoch: first.beforeHistory!.epoch }); }
    const undone = restorePhotoHistory(second, 2); expect(undone.edits).toEqual(first.edits); expect(undone.beforeSettings).toEqual(first.beforeSettings);
    const redone = restorePhotoHistory(undone, 3); expect(redone.beforeSettings).toEqual(original.beforeSettings);
    const originalState = restorePhotoHistory(redone, 1); expect(originalState.edits).toEqual(original.edits); expect(originalState.beforeSettings).toEqual(original.beforeSettings);
    releasePhoto(original);
  });

  it('does not infer default mode after a real edit but keeps provenance for a no-op and a history jump', () => {
    const original = applyPhotoEdits(photo(), { exposure: 2 }, 'Initial', 10); const first = swapPhotoBeforeAfter(original, 20);
    const unchanged = applyPhotoEdits(first, { exposure: 0 }, 'No change', 30);
    expect(unchanged).toBe(first); expect(swapPhotoBeforeAfter(unchanged, 40)).not.toHaveProperty('beforeSettings');
    const edited = applyPhotoEdits(first, { exposure: 1 }, 'Exposure', 30);
    expect(edited.history.at(-1)).not.toHaveProperty('afterBeforeOrigin');
    expect(swapPhotoBeforeAfter(edited, 40).beforeSettings!.exposure).toBe(1);
    expect(swapPhotoBeforeAfter(restorePhotoHistory(edited, 2), 50)).not.toHaveProperty('beforeSettings');
    releasePhoto(original);
  });

  it.each(['geometry', 'settings', 'epoch'] as const)('does not restore default from invalid %s provenance', invalid => {
    const original = applyPhotoEdits(photo(), { exposure: 2, rotation: 90 }, 'Initial', 10); const first = swapPhotoBeforeAfter(original, 20);
    if (invalid === 'geometry') first.beforeSettings = { ...first.beforeSettings!, rotation: 270 };
    else if (invalid === 'settings') first.edits = { ...first.edits, exposure: 0.5 };
    else first.history[first.historyIndex] = { ...first.history[first.historyIndex], afterBeforeOrigin: { kind: 'default', epoch: 'old-epoch' } };
    const second = swapPhotoBeforeAfter(first, 30);
    expect(second.beforeSettings).toEqual(first.edits); expect(second).toHaveProperty('beforeSettings');
    releasePhoto(original);
  });

  it('keeps the exact photo on an equal default or custom swap', () => {
    const original = photo(); expect(swapPhotoBeforeAfter(original)).toBe(original);
    const custom = { ...original, beforeSettings: defaultEdits() }; expect(swapPhotoBeforeAfter(custom)).toBe(custom);
    expect(original).not.toHaveProperty('beforeHistory'); expect(custom).not.toHaveProperty('beforeHistory');
    releasePhoto(original);
  });

  it.each(['after', 'history', 'snapshot', 'reset'] as const)('ends an epoch after independently setting Before using %s', source => {
    const original = addPhotoSnapshot(applyPhotoEdits(photo(), { exposure: 2 }, 'Initial', 10), 'Saved', 15);
    const swapped = swapPhotoBeforeAfter(original, 20);
    const changed = source === 'after' ? copyPhotoEditsToBefore(swapped) : source === 'history' ? copyPhotoHistoryToBefore(swapped, swapped.history[0].id) : source === 'snapshot' ? copyPhotoSnapshotToBefore({ ...swapped, snapshots: [{ ...swapped.snapshots![0], settings: { ...defaultEdits(), exposure: 1 } }] }, swapped.snapshots![0].id) : resetPhotoBeforeSettings(swapped);
    expect(changed).not.toHaveProperty('beforeHistory'); expect(changed.history).toBe(swapped.history);
    const undone = restorePhotoHistory(changed, 1); expect(undone.edits).toEqual(original.edits); expect(undone.beforeSettings).toBe(changed.beforeSettings);
    const redone = restorePhotoHistory(undone, 2); expect(redone.beforeSettings).toBe(changed.beforeSettings);
    releasePhoto(original);
  });

  it('uses the new baseline for old history after a later swap epoch', () => {
    const original = applyPhotoEdits(photo(), { exposure: 2 }, 'Initial', 10); const first = swapPhotoBeforeAfter(original, 20);
    const handSet = copyPhotoHistoryToBefore(first, first.history[0].id);
    const edited = applyPhotoEdits(handSet, { exposure: 1 }, 'Exposure', 30); const second = swapPhotoBeforeAfter(edited, 40);
    expect(second.beforeHistory!.epoch).not.toBe(first.beforeHistory!.epoch);
    const oldSwap = restorePhotoHistory(second, 2); expect(oldSwap.beforeSettings).toEqual(handSet.beforeSettings);
    const imported = restorePhotoHistory(second, 0); expect(imported.beforeSettings).toEqual(handSet.beforeSettings);
    const redone = restorePhotoHistory(imported, 4); expect(redone.edits).toEqual(second.edits); expect(redone.beforeSettings).toEqual(second.beforeSettings);
    releasePhoto(original);
  });

  it('keeps both endpoints recoverable when the swap is removed by the 100-entry cap', () => {
    const original = applyPhotoEdits(photo(), { exposure: 2, rotation: 90 }, 'Initial', 10); let edited = swapPhotoBeforeAfter(original, 20);
    for (let index = 1; index <= 110; index++) edited = applyPhotoEdits(edited, { contrast: index % 50 }, `Step ${index}`, 100 + index, { coalesce: false });
    expect(edited.history).toHaveLength(100); expect(edited.history.some(entry => entry.label === '交换修改前后设置')).toBe(false);
    expect(edited.history[1].beforeCheckpoint!.state).toEqual(original.edits);
    const imported = restorePhotoHistory(edited, 0); expect(imported).not.toHaveProperty('beforeSettings');
    const recent = restorePhotoHistory(imported, 1); expect(recent.beforeSettings).toEqual(original.edits);
    const latest = restorePhotoHistory(imported, 99); expect(latest.beforeSettings).toEqual(original.edits); expect(latest.edits).toEqual(edited.edits);
    releasePhoto(original);
  });

  it('rebuilds virtual history without inheriting old epoch or default provenance', () => {
    const original = applyPhotoEdits(photo(), { exposure: 2 }, 'Initial', 10); const swapped = swapPhotoBeforeAfter(original, 20);
    const copy = createVirtualPhoto(swapped, [original, swapped], 30);
    expect(copy).not.toHaveProperty('beforeHistory'); expect(copy.beforeSettings).toEqual(swapped.beforeSettings);
    expect(copy.history).toHaveLength(1); expect(copy.history[0]).not.toHaveProperty('beforeCheckpoint'); expect(copy.history[0]).not.toHaveProperty('afterBeforeOrigin');
    const next = swapPhotoBeforeAfter(copy, 40); expect(next.beforeSettings).toEqual(copy.edits); expect(next).toHaveProperty('beforeSettings');
    releasePhoto(original); releasePhoto(copy);
  });

  it('deeply hydrates baseline, checkpoint and provenance independently', () => {
    const original = applyPhotoEdits(photo(), { exposure: 2 }, 'Initial', 10); const swapped = swapPhotoBeforeAfter(original, 20);
    const hydrated = hydratePhoto(swapped); hydrated.history.at(-1)!.beforeCheckpoint!.state!.channelCurves.blue[0].y = 0.9;
    hydrated.history.at(-1)!.afterBeforeOrigin!.epoch = 'changed'; hydrated.beforeHistory!.epoch = 'changed';
    expect(swapped.history.at(-1)!.beforeCheckpoint!.state!.channelCurves.blue[0].y).toBe(0);
    expect(swapped.history.at(-1)!.afterBeforeOrigin!.epoch).toBe(swapped.beforeHistory!.epoch);
    const custom = { ...swapped, beforeHistory: { ...swapped.beforeHistory!, base: defaultEdits() } }; const customHydrated = hydratePhoto(custom);
    customHydrated.beforeHistory!.base!.crop = { x: 0, y: 0, width: 0.5, height: 1 }; expect(custom.beforeHistory.base.crop).toBeNull();
    releasePhoto(original); releasePhoto(hydrated); releasePhoto(customHydrated);
  });

  it.each([1, 2, 3, 4, 5, 6])('does not mutate either endpoint when clone %s fails', failAt => {
    const original = applyPhotoEdits(photo(), { exposure: 2 }, 'Initial', 10); const saved = structuredClone(original); const clone = globalThis.structuredClone; let calls = 0;
    const spy = vi.spyOn(globalThis, 'structuredClone').mockImplementation(value => { if (++calls === failAt) throw new Error('Clone failed'); return clone(value); });
    try { expect(() => swapPhotoBeforeAfter(original, 20)).toThrow('Clone failed'); } finally { spy.mockRestore(); }
    expect(original).toEqual(saved); releasePhoto(original);
  });
});

describe('effective Before parameters', () => {
  it('deeply copies every custom parameter without changing the baseline or current photo', () => {
    const original = photo(); const settings = defaultEdits(); const mask = createLocalMask('brush');
    mask.strokes = [{ id: 'stroke', mode: 'paint', radius: 0.02, feather: 20, opacity: 90, points: [{ x: 0.25, y: 0.75 }] }];
    Object.assign(settings, { exposure: 1.5, rotation: 90, straighten: 3, flipHorizontal: true, crop: { x: 0.1, y: 0.2, width: 0.7, height: 0.6 }, masks: [mask] });
    settings.retouches = [{ id: 'retouch', mode: 'clone', radius: 0.02, feather: 30, opacity: 90, source: { x: 0.2, y: 0.3 }, points: [{ x: 0.7, y: 0.8 }] }];
    settings.channelCurves.blue[0].y = 0.2; settings.parametricCurve.shadows = 20;
    settings.colorGrading.shadows.hue = 180; settings.perspective.vertical = 10; settings.detail.luminanceNoise = 20;
    original.beforeSettings = settings; const previous = structuredClone(settings); const edits = original.edits;
    const resolved = resolvePhotoBeforeEdits(original);
    expect(resolved).toEqual(settings); expect(resolved).not.toBe(settings);
    resolved.curve[0].y = 0.3; resolved.channelCurves.blue[0].y = 0.9; resolved.parametricCurve.shadows = -20;
    resolved.masks[0].strokes![0].points[0].x = 0.5; resolved.retouches[0].source.x = 0.4;
    resolved.crop!.x = 0.3; resolved.colorGrading.shadows.hue = 45; resolved.perspective.vertical = 5;
    resolved.detail.luminanceNoise = 40; resolved.hsl.red.hue = 30;
    expect(original.beforeSettings).toBe(settings); expect(settings).toEqual(previous); expect(original.edits).toBe(edits);
    releasePhoto(original);
  });

  it('materializes the current geometry with neutral pixels and no repair or masks, independently of imported history', () => {
    const original = photo(); const settings = defaultEdits();
    Object.assign(settings, { exposure: 2, contrast: 20, temperature: 30, monochrome: true, rotation: 270, straighten: -9, flipHorizontal: true, crop: { x: 0.1, y: 0.2, width: 0.7, height: 0.6 }, masks: [createLocalMask('radial')] });
    settings.perspective.vertical = 15; settings.perspective.horizontal = -20;
    settings.channelCurves.red[0].y = 0.2; settings.parametricCurve.shadows = 30; settings.hsl.red.hue = 40;
    settings.detail.luminanceNoise = 80; settings.colorGrading.global.saturation = 60;
    settings.retouches = [{ id: 'retouch', mode: 'clone', radius: 0.02, feather: 30, opacity: 90, source: { x: 0.2, y: 0.3 }, points: [{ x: 0.7, y: 0.8 }] }];
    original.edits = settings;
    const resolved = resolvePhotoBeforeEdits(original);
    expect(resolved).toEqual({ ...defaultEdits(), rotation: 270, straighten: -9, flipHorizontal: true, crop: settings.crop, perspective: settings.perspective });
    expect(resolved.crop).not.toBe(settings.crop); expect(resolved.perspective).not.toBe(settings.perspective);
    const pixels = new Uint8ClampedArray(256 * 4);
    for (let index = 0; index < 256; index++) pixels.set([index, 255 - index, (index * 37) % 256, index], index * 4);
    expect(processPixels(pixels, 256, 1, resolved)).toEqual(pixels);
    expect(resolved.retouches).toEqual([]); expect(resolved.masks).toEqual([]);
    expect(original.history[0].settings.rotation).toBe(0); expect(original.history[0].settings.crop).toBeNull();
    expect(original).not.toHaveProperty('beforeSettings'); expect(original.edits).toBe(settings);
    releasePhoto(original);
  });

  it('normalizes legacy parameters for both default and custom Before', () => {
    const original = photo(); original.edits = { exposure: 3, rotation: 90 } as EditSettings;
    expect(resolvePhotoBeforeEdits(original)).toEqual({ ...defaultEdits(), rotation: 90 });
    original.beforeSettings = { exposure: -1 } as EditSettings;
    expect(resolvePhotoBeforeEdits(original)).toEqual({ ...defaultEdits(), exposure: -1 });
    releasePhoto(original);
  });

  it('keeps explicit neutral baselines separate from the current geometry', () => {
    const original = photo(); original.edits.rotation = 90; original.edits.crop = { x: 0, y: 0, width: 0.5, height: 1 };
    original.beforeSettings = defaultEdits(); const first = resolvePhotoBeforeEdits(original); const second = resolvePhotoBeforeEdits(original);
    expect(first).toEqual(defaultEdits()); expect(second).toEqual(first); expect(first).not.toBe(second);
    first.curve[0].y = 0.2; expect(second.curve[0].y).toBe(0); expect(original.beforeSettings.curve[0].y).toBe(0);
    releasePhoto(original);
  });
});

describe('independent photo versions', () => {
  it('shares immutable original bytes while isolating settings, metadata, URLs, and history', () => {
    const original = addPhotoSnapshot(photo(), 'Original', 10);
    original.edits.exposure = 1.5;
    original.previewBlob = new Blob(['preview'], { type: 'image/png' });
    original.raw = { decoder: 'LibRaw', sensorWidth: 20, sensorHeight: 10, outputBitDepth: 8, colorSpace: 'srgb' };
    const copy = createVirtualPhoto(original, [original], 100);
    expect(copy.id).not.toBe(original.id);
    expect(copy.name).toBe(original.name);
    expect(copy.copyName).toBe('副本 1');
    expect(copy.virtualCopyOf).toBe(original.id);
    expect(copy.blob).toBe(original.blob);
    expect(copy.previewBlob).toBe(original.previewBlob);
    expect(copy.url).not.toBe(original.url);
    expect(copy.history).toHaveLength(1);
    expect(copy.history[0].settings.exposure).toBe(1.5);
    copy.edits.curve[0].y = 0.2;
    copy.snapshots![0].settings.exposure = 3;
    copy.keywords.push('copy');
    expect(original.edits.curve[0].y).toBe(0);
    expect(original.snapshots![0].settings.exposure).toBe(0);
    expect(original.keywords).toEqual([]);
    releasePhoto(original); releasePhoto(copy);
  });
  it('numbers copies of copies under the same original and handles deleted originals', () => {
    const original = photo();
    const first = createVirtualPhoto(original, [original]);
    const second = createVirtualPhoto(first, [first]);
    expect(second.virtualCopyOf).toBe('original');
    expect(second.copyName).toBe('副本 2');
    expect(second.name).toBe('scene.jpg');
    [original, first, second].forEach(releasePhoto);
  });
  it('saves a named immutable snapshot and restores it as a normal undoable history step', () => {
    const original = photo(); original.edits.exposure = 1;
    const named = addPhotoSnapshot(original, '  Warm  ', 10);
    expect(named.snapshots![0].name).toBe('Warm');
    expect(original.snapshots).toBeUndefined();
    named.edits.exposure = -2;
    const restored = restorePhotoSnapshot(named, named.snapshots![0].id, 20);
    expect(restored.edits.exposure).toBe(1);
    expect(restored.history.at(-1)?.label).toBe('恢复快照：Warm');
    expect(restored.historyIndex).toBe(1);
    expect(named.edits.exposure).toBe(-2);
    expect(restorePhotoSnapshot(named, 'missing')).toBe(named);
    releasePhoto(original);
  });
  it('rejects empty, overlong, duplicate, and excessive snapshot names', () => {
    const original = photo();
    expect(() => addPhotoSnapshot(original, ' ')).toThrow('name');
    expect(() => addPhotoSnapshot(original, 'a'.repeat(101))).toThrow('100 characters');
    const named = addPhotoSnapshot(original, 'Warm');
    expect(() => addPhotoSnapshot(named, 'warm')).toThrow('already exists');
    const full = { ...named, snapshots: Array.from({ length: 100 }, (_, index) => ({ ...named.snapshots![0], id: String(index), name: String(index) })) };
    expect(() => addPhotoSnapshot(full, 'new')).toThrow('100 snapshots');
    releasePhoto(original);
  });
  it('deletes only the requested snapshot and leaves edits and history intact', () => {
    const original = photo(); const first = addPhotoSnapshot(original, 'first'); const second = addPhotoSnapshot(first, 'second');
    const removed = removePhotoSnapshot(second, first.snapshots![0].id);
    expect(removed.snapshots?.map(snapshot => snapshot.name)).toEqual(['second']);
    expect(removed.edits).toBe(second.edits);
    expect(removed.history).toBe(second.history);
    expect(removePhotoSnapshot(second, 'missing')).toBe(second);
    releasePhoto(original);
  });
});

describe('snapshot maintenance', () => {
  it('renames only the requested snapshot while preserving its identity, settings and order', () => {
    const original = addPhotoSnapshot(addPhotoSnapshot(photo(), 'First', 10), 'Second', 20);
    const target = original.snapshots![0];
    Object.freeze(target); Object.freeze(original.snapshots); Object.freeze(original);
    const renamed = renamePhotoSnapshot(original, target.id, '  暖色版本  ');
    expect(renamed).not.toBe(original);
    expect(renamed.snapshots!.map(snapshot => snapshot.name)).toEqual(['暖色版本', 'Second']);
    expect(renamed.snapshots![0]).toEqual({ ...target, name: '暖色版本' });
    expect(renamed.snapshots![0].settings).toBe(target.settings);
    expect(renamed.snapshots![1]).toBe(original.snapshots![1]);
    for (const key of ['edits', 'history', 'historyIndex', 'metadata', 'blob', 'url'] as const) expect(renamed[key]).toBe(original[key]);
    expect(original.snapshots![0].name).toBe('First');
    releasePhoto(original);
  });

  it('excludes the target from duplicate validation, supports case-only edits and returns the same photo for unchanged names', () => {
    const original = addPhotoSnapshot(photo(), 'Warm'); const id = original.snapshots![0].id;
    expect(renamePhotoSnapshot(original, id, '  Warm  ')).toBe(original);
    expect(renamePhotoSnapshot(original, id, 'warm').snapshots![0].name).toBe('warm');
    expect(renamePhotoSnapshot(original, id, '山'.repeat(100)).snapshots![0].name).toHaveLength(100);
    releasePhoto(original);
  });

  it.each(['', ' ', '\n\t', 'a'.repeat(101)])('rejects an invalid rename %j without mutating its source', name => {
    const original = addPhotoSnapshot(photo(), 'Warm'); const before = original.snapshots;
    expect(() => renamePhotoSnapshot(original, before![0].id, name)).toThrow(/name|100 characters/);
    expect(original.snapshots).toBe(before); expect(original.snapshots![0].name).toBe('Warm');
    releasePhoto(original);
  });

  it('rejects duplicate names ignoring case and surrounding whitespace', () => {
    const original = addPhotoSnapshot(addPhotoSnapshot(photo(), 'Warm'), 'Cool');
    expect(() => renamePhotoSnapshot(original, original.snapshots![1].id, ' WARM ')).toThrow('already exists');
    expect(original.snapshots!.map(snapshot => snapshot.name)).toEqual(['Warm', 'Cool']);
    releasePhoto(original);
  });

  it('returns the original object for missing targets, absent snapshots and unchanged update settings', () => {
    const original = photo();
    expect(renamePhotoSnapshot(original, 'missing', 'New')).toBe(original);
    expect(updatePhotoSnapshot(original, 'missing')).toBe(original);
    const saved = addPhotoSnapshot(original, 'Saved');
    expect(renamePhotoSnapshot(saved, 'missing', 'New')).toBe(saved);
    expect(updatePhotoSnapshot(saved, 'missing')).toBe(saved);
    expect(updatePhotoSnapshot(saved, saved.snapshots![0].id)).toBe(saved);
    releasePhoto(original);
  });

  it('replaces only snapshot parameters with an independent normalized copy of current deep settings', () => {
    const original = addPhotoSnapshot(addPhotoSnapshot(photo(), 'First', 10), 'Second', 20);
    const target = original.snapshots![0]; const before = structuredClone(target.settings);
    const mask = createLocalMask('brush');
    mask.strokes = [{ id: 'stroke', mode: 'paint', radius: 0.02, feather: 20, opacity: 90, points: [{ x: 0.25, y: 0.75 }] }];
    original.edits.exposure = 2;
    original.edits.curve = [{ x: 0, y: 0.1 }, { x: 1, y: 0.9 }];
    original.edits.channelCurves.blue[0].y = 0.2;
    original.edits.masks = [mask];
    original.edits.crop = { x: 0.1, y: 0.1, width: 0.8, height: 0.8 };
    Object.freeze(target); Object.freeze(original.snapshots); Object.freeze(original);
    const updated = updatePhotoSnapshot(original, target.id);
    const saved = updated.snapshots![0];
    expect(saved).toEqual({ ...target, settings: original.edits });
    expect(saved.settings).not.toBe(original.edits);
    expect(saved.settings).not.toBe(target.settings);
    expect(updated.snapshots![1]).toBe(original.snapshots![1]);
    for (const key of ['edits', 'history', 'historyIndex', 'metadata', 'blob', 'url'] as const) expect(updated[key]).toBe(original[key]);
    saved.settings.curve[0].y = 0.5; saved.settings.channelCurves.blue[0].y = 0.6;
    saved.settings.masks[0].strokes![0].points[0].x = 0.5; saved.settings.crop!.x = 0.4;
    expect(original.edits.curve[0].y).toBe(0.1); expect(original.edits.channelCurves.blue[0].y).toBe(0.2);
    expect(mask.strokes[0].points[0].x).toBe(0.25); expect(original.edits.crop!.x).toBe(0.1);
    expect(target.settings).toEqual(before);
    releasePhoto(original);
  });

  it('normalizes legacy current edits and treats normalized equivalent settings as unchanged', () => {
    const original = addPhotoSnapshot(photo(), 'Legacy'); const id = original.snapshots![0].id;
    original.edits = { exposure: 2 } as EditSettings;
    const updated = updatePhotoSnapshot(original, id);
    expect(updated.snapshots![0].settings).toEqual({ ...defaultEdits(), exposure: 2 });
    expect(updated.edits).toBe(original.edits);
    expect(updatePhotoSnapshot(updated, id)).toBe(updated);
    releasePhoto(original);
  });

  it('permits renaming and updating at the 100-snapshot limit', () => {
    const original = addPhotoSnapshot(photo(), 'First');
    original.snapshots = Array.from({ length: 100 }, (_, index) => ({ ...original.snapshots![0], id: `snapshot-${index}`, name: `Name ${index}` }));
    original.edits.exposure = 2;
    const renamed = renamePhotoSnapshot(original, 'snapshot-99', 'New name');
    const updated = updatePhotoSnapshot(renamed, 'snapshot-99');
    expect(updated.snapshots).toHaveLength(100);
    expect(updated.snapshots![99]).toMatchObject({ id: 'snapshot-99', name: 'New name', settings: { exposure: 2 } });
    expect(updated.snapshots![0]).toBe(original.snapshots![0]);
    releasePhoto(original);
  });

  it('keeps an original and a virtual copy independent even when they share the snapshot ID', () => {
    const original = addPhotoSnapshot(photo(), 'Shared at creation', 10);
    const copy = createVirtualPhoto(original, [original]); const id = copy.snapshots![0].id;
    copy.edits.exposure = 3;
    const updated = updatePhotoSnapshot(renamePhotoSnapshot(copy, id, 'Copy version'), id);
    expect(updated.snapshots![0]).toMatchObject({ name: 'Copy version', settings: { exposure: 3 } });
    expect(original.snapshots![0]).toMatchObject({ name: 'Shared at creation', settings: { exposure: 0 } });
    expect(copy.snapshots![0]).toMatchObject({ name: 'Shared at creation', settings: { exposure: 0 } });
    releasePhoto(original); releasePhoto(copy);
  });
});

describe('snapshot before settings', () => {
  it('copies complete snapshot settings while preserving current edits, history and source references', () => {
    const original = photo(); const mask = createLocalMask('brush');
    mask.strokes = [{ id: 'stroke', mode: 'paint', radius: 0.02, feather: 20, opacity: 90, points: [{ x: 0.25, y: 0.75 }] }];
    original.edits = {
      ...original.edits, exposure: 1.5, rotation: 90, straighten: 3, flipHorizontal: true,
      crop: { x: 0.1, y: 0.2, width: 0.7, height: 0.6 }, masks: [mask],
      retouches: [{ id: 'retouch', mode: 'clone', radius: 0.02, feather: 30, opacity: 90, source: { x: 0.2, y: 0.3 }, points: [{ x: 0.7, y: 0.8 }] }],
    };
    original.edits.curve[0].y = 0.1; original.edits.channelCurves.blue[0].y = 0.2;
    original.edits.parametricCurve.shadows = 20; original.edits.colorGrading.shadows.hue = 180;
    original.edits.perspective.vertical = 10; original.edits.detail.luminanceNoise = 20;
    const saved = addPhotoSnapshot(original, 'Before'); const target = saved.snapshots![0];
    const changed = { ...saved, edits: { ...defaultEdits(), exposure: -2 } };
    Object.freeze(changed);
    const copied = copyPhotoSnapshotToBefore(changed, target.id);
    expect(copied.beforeSettings).toEqual(target.settings);
    expect(copied.beforeSettings).not.toBe(target.settings);
    for (const key of ['edits', 'history', 'historyIndex', 'snapshots', 'metadata', 'blob', 'url'] as const) expect(copied[key]).toBe(changed[key]);
    copied.beforeSettings!.curve[0].y = 0.8; copied.beforeSettings!.channelCurves.blue[0].y = 0.9;
    copied.beforeSettings!.masks[0].strokes![0].points[0].x = 0.5;
    copied.beforeSettings!.retouches[0].source.x = 0.4; copied.beforeSettings!.crop!.x = 0.3;
    expect(target.settings.curve[0].y).toBe(0.1); expect(target.settings.channelCurves.blue[0].y).toBe(0.2);
    expect(target.settings.masks[0].strokes![0].points[0].x).toBe(0.25);
    expect(target.settings.retouches[0].source.x).toBe(0.2); expect(target.settings.crop!.x).toBe(0.1);
    expect(changed.beforeSettings).toBeUndefined(); releasePhoto(original);
  });

  it('normalizes legacy snapshots and treats only an existing equivalent Before as unchanged', () => {
    const original = addPhotoSnapshot(photo(), 'Legacy'); const id = original.snapshots![0].id;
    original.snapshots![0].settings = { exposure: 2 } as EditSettings;
    const copied = copyPhotoSnapshotToBefore(original, id);
    expect(copied.beforeSettings).toEqual({ ...defaultEdits(), exposure: 2 });
    expect(copyPhotoSnapshotToBefore(copied, id)).toBe(copied);
    const defaultSnapshot = addPhotoSnapshot(photo(), 'Default');
    expect(copyPhotoSnapshotToBefore(defaultSnapshot, defaultSnapshot.snapshots![0].id)).not.toBe(defaultSnapshot);
    releasePhoto(original); releasePhoto(defaultSnapshot);
  });

  it('keeps Before independent after its source snapshot is renamed, updated, restored or deleted', () => {
    const original = addPhotoSnapshot(photo(), 'Saved'); const id = original.snapshots![0].id;
    const copied = copyPhotoSnapshotToBefore(original, id); const before = copied.beforeSettings;
    const changed = { ...copied, edits: { ...copied.edits, exposure: 3 } };
    const renamed = renamePhotoSnapshot(changed, id, 'Changed');
    const updated = updatePhotoSnapshot(renamed, id);
    const restored = restorePhotoSnapshot(updated, id);
    const removed = removePhotoSnapshot(restored, id);
    expect(removed.snapshots).toEqual([]);
    for (const value of [renamed, updated, restored, removed]) expect(value.beforeSettings).toBe(before);
    expect(before!.exposure).toBe(0); expect(removed.edits.exposure).toBe(3); releasePhoto(original);
  });

  it('resets only the Before override and returns unchanged objects for absent targets and overrides', () => {
    const original = photo();
    expect(copyPhotoSnapshotToBefore(original, 'missing')).toBe(original);
    expect(resetPhotoBeforeSettings(original)).toBe(original);
    const saved = addPhotoSnapshot(original, 'Saved');
    expect(copyPhotoSnapshotToBefore(saved, 'missing')).toBe(saved);
    const copied = copyPhotoSnapshotToBefore(saved, saved.snapshots![0].id);
    Object.freeze(copied);
    const reset = resetPhotoBeforeSettings(copied);
    expect(Object.hasOwn(reset, 'beforeSettings')).toBe(false);
    expect(copied.beforeSettings).toEqual(saved.snapshots![0].settings);
    for (const key of ['edits', 'history', 'historyIndex', 'snapshots', 'metadata', 'blob', 'url'] as const) expect(reset[key]).toBe(copied[key]);
    expect(resetPhotoBeforeSettings(reset)).toBe(reset); releasePhoto(original);
  });

  it('deeply isolates Before across virtual copies including copies of copies', () => {
    const saved = addPhotoSnapshot(photo(), 'Saved'); const original = copyPhotoSnapshotToBefore(saved, saved.snapshots![0].id);
    const first = createVirtualPhoto(original, [original]); const second = createVirtualPhoto(first, [original, first]);
    expect(first.beforeSettings).toEqual(original.beforeSettings); expect(second.beforeSettings).toEqual(first.beforeSettings);
    first.beforeSettings!.curve[0].y = 0.4; second.beforeSettings!.channelCurves.red[0].y = 0.6;
    expect(original.beforeSettings!.curve[0].y).toBe(0); expect(second.beforeSettings!.curve[0].y).toBe(0);
    expect(original.beforeSettings!.channelCurves.red[0].y).toBe(0); expect(first.beforeSettings!.channelCurves.red[0].y).toBe(0);
    expect(resetPhotoBeforeSettings(first).beforeSettings).toBeUndefined(); expect(original.beforeSettings).toBeDefined();
    [original, first, second].forEach(releasePhoto);
  });
});

describe('current and historical Before settings', () => {
  it.each(['after', 'history'] as const)('deeply copies all %s parameters without changing current edits or the history pointer', source => {
    const original = photo(); const settings = defaultEdits(); const mask = createLocalMask('brush');
    mask.strokes = [{ id: 'stroke', mode: 'paint', radius: 0.02, feather: 20, opacity: 90, points: [{ x: 0.25, y: 0.75 }] }];
    Object.assign(settings, { exposure: 1.5, rotation: 90, straighten: 3, flipHorizontal: true, crop: { x: 0.1, y: 0.2, width: 0.7, height: 0.6 }, masks: [mask] });
    settings.retouches = [{ id: 'retouch', mode: 'clone', radius: 0.02, feather: 30, opacity: 90, source: { x: 0.2, y: 0.3 }, points: [{ x: 0.7, y: 0.8 }] }];
    settings.channelCurves.blue[0].y = 0.2; settings.parametricCurve.shadows = 20;
    settings.colorGrading.shadows.hue = 180; settings.perspective.vertical = 10; settings.detail.luminanceNoise = 20;
    original.history.push({ id: 'future', label: 'Future', timestamp: 20, settings });
    if (source === 'after') original.edits = settings;
    Object.freeze(original.history); Object.freeze(original);
    const copied = source === 'after' ? copyPhotoEditsToBefore(original) : copyPhotoHistoryToBefore(original, 'future');
    expect(copied.beforeSettings).toEqual(settings); expect(copied.beforeSettings).not.toBe(settings);
    for (const key of ['edits', 'history', 'historyIndex', 'snapshots', 'metadata', 'blob', 'url'] as const) expect(copied[key]).toBe(original[key]);
    copied.beforeSettings!.channelCurves.blue[0].y = 0.9; copied.beforeSettings!.parametricCurve.shadows = -20;
    copied.beforeSettings!.masks[0].strokes![0].points[0].x = 0.5; copied.beforeSettings!.retouches[0].source.x = 0.4;
    copied.beforeSettings!.crop!.x = 0.3; copied.beforeSettings!.colorGrading.shadows.hue = 45;
    copied.beforeSettings!.perspective.vertical = 5; copied.beforeSettings!.detail.luminanceNoise = 40;
    expect(settings.channelCurves.blue[0].y).toBe(0.2); expect(settings.parametricCurve.shadows).toBe(20);
    expect(mask.strokes[0].points[0].x).toBe(0.25); expect(settings.retouches[0].source.x).toBe(0.2);
    expect(settings.crop!.x).toBe(0.1); expect(settings.colorGrading.shadows.hue).toBe(180);
    expect(settings.perspective.vertical).toBe(10); expect(settings.detail.luminanceNoise).toBe(20);
    expect(original.historyIndex).toBe(0); releasePhoto(original);
  });

  it.each(['after', 'history'] as const)('normalizes legacy %s parameters, makes default settings explicit and returns no-ops unchanged', source => {
    const original = photo(); const apply = source === 'after' ? copyPhotoEditsToBefore : (target: typeof original) => copyPhotoHistoryToBefore(target, target.history[0].id);
    const explicit = apply(original);
    expect(explicit).not.toBe(original); expect(explicit.beforeSettings).toEqual(defaultEdits());
    expect(apply(explicit)).toBe(explicit);
    if (source === 'after') original.edits = { exposure: 2 } as EditSettings;
    else original.history[0].settings = { exposure: 2 } as EditSettings;
    const copied = apply(original);
    expect(copied.beforeSettings).toEqual({ ...defaultEdits(), exposure: 2 }); expect(apply(copied)).toBe(copied);
    releasePhoto(original);
  });

  it('looks up a historical step by ID after indices move and does not substitute a missing entry', () => {
    const original = applyPhotoEdits(photo(), { exposure: 1 }, 'First', 1000);
    const target = original.history[1];
    const later = applyPhotoEdits(original, { exposure: 2 }, 'Later', 2000);
    const reordered = { ...later, history: [later.history[0], later.history[2], target] };
    const copied = copyPhotoHistoryToBefore(reordered, target.id);
    expect(copied.beforeSettings!.exposure).toBe(1); expect(copied.historyIndex).toBe(reordered.historyIndex);
    expect(copyPhotoHistoryToBefore(reordered, 'missing')).toBe(reordered);
    const withoutTarget = { ...copied, history: [later.history[0], later.history[2]] };
    expect(copyPhotoHistoryToBefore(withoutTarget, target.id)).toBe(withoutTarget);
    releasePhoto(original);
  });

  it('keeps a copied historical baseline fixed when its source step is coalesced, undone or discarded', () => {
    const original = applyPhotoEdits(photo(), { exposure: 1 }, 'Exposure', 1000); const id = original.history[1].id;
    const copied = copyPhotoHistoryToBefore(original, id); const baseline = copied.beforeSettings;
    const coalesced = applyPhotoEdits(copied, { exposure: 2 }, 'Exposure', 1100);
    expect(coalesced.history[1].id).toBe(id); expect(coalesced.beforeSettings).toBe(baseline);
    expect(copyPhotoHistoryToBefore(coalesced, id).beforeSettings!.exposure).toBe(2);
    const branched = applyPhotoEdits(restorePhotoHistory(coalesced, 0), { contrast: 10 }, 'New branch', 2000);
    expect(branched.history.some(entry => entry.id === id)).toBe(false);
    expect(branched.beforeSettings).toBe(baseline); expect(baseline!.exposure).toBe(1);
    releasePhoto(original);
  });

  it('uses only the supplied photo when originals and virtual copies have the same historical ID', () => {
    const original = photo(); const copy = createVirtualPhoto(original, [original]);
    copy.history[0].id = original.history[0].id; copy.history[0].settings.exposure = 2; copy.edits.exposure = 3;
    const historical = copyPhotoHistoryToBefore(copy, copy.history[0].id); const current = copyPhotoEditsToBefore(historical);
    expect(historical.beforeSettings!.exposure).toBe(2); expect(current.beforeSettings!.exposure).toBe(3);
    expect(original.beforeSettings).toBeUndefined(); expect(original.edits.exposure).toBe(0); expect(original.history[0].settings.exposure).toBe(0);
    expect(copy.beforeSettings).toBeUndefined(); releasePhoto(original); releasePhoto(copy);
  });
});
