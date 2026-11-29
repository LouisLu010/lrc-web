import { describe, expect, it } from 'vitest';
import { createPhotoRecord, hydratePhoto, releasePhoto } from './catalog';
import { addPhotoSnapshot, createVirtualPhoto, removePhotoSnapshot, renamePhotoSnapshot, restorePhotoSnapshot, updatePhotoSnapshot } from './photo-versions';
import { defaultEdits } from './defaults';
import { createLocalMask } from './local-masks';
import type { EditSettings } from '../types';

function photo() {
  return hydratePhoto(createPhotoRecord({ id: 'original', name: 'scene.jpg', blob: new Blob(['pixels'], { type: 'image/jpeg' }), source: '', thumbnail: '', width: 20, height: 10, bytes: 6, mime: 'image/jpeg' }));
}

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
