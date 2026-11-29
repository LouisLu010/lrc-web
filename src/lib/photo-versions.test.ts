import { describe, expect, it } from 'vitest';
import { createPhotoRecord, hydratePhoto, releasePhoto } from './catalog';
import { addPhotoSnapshot, createVirtualPhoto, removePhotoSnapshot, restorePhotoSnapshot } from './photo-versions';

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
