import { describe, expect, it, vi } from 'vitest';
import { applyPhotoEdits, createPhotoRecord } from './catalog';
import { applySessionEdit, applySessionSwap, createEditSession, moveSessionHistory } from './edit-session';
import { copyPhotoEditsToBefore } from './photo-versions';
import type { Photo } from '../types';

function photo(id: string): Photo {
  return { ...createPhotoRecord({ id, name: `${id}.jpg`, blob: null, source: `/${id}.jpg`, thumbnail: '', width: 600, height: 400, bytes: 40, mime: 'image/jpeg', importedAt: 1 }), url: `/${id}.jpg` };
}

describe('atomic swap session commands', () => {
  it('keeps a swap on one explicit target between batch commands', () => {
    const original = [photo('a'), photo('b'), photo('c')];
    const batch = applySessionEdit(original, createEditSession(), ['a', 'b'], () => ({ exposure: 2 }), 'Batch', {}, 10);
    const swapped = applySessionSwap(batch.photos, batch.session, 'a', 20);
    expect(swapped.photos.map(item => item.edits.exposure)).toEqual([0, 2, 0]);
    expect(swapped.photos[0].beforeSettings!.exposure).toBe(2); expect(swapped.photos[1]).not.toHaveProperty('beforeSettings');
    expect(swapped.session.undo.at(-1)!.targetIds).toEqual(['a']); expect(swapped.session.undo.at(-1)!.coalesceKey).toBe(false);
    const later = applySessionEdit(swapped.photos, swapped.session, ['a', 'b'], () => ({ contrast: 20 }), 'Later', {}, 30);
    const undoLater = moveSessionHistory(later.photos, later.session, 'undo'); const undoSwap = moveSessionHistory(undoLater.photos, undoLater.session, 'undo');
    expect(undoSwap.photos.map(item => item.edits.exposure)).toEqual([2, 2, 0]); expect(undoSwap.photos[0]).not.toHaveProperty('beforeSettings');
    const undoBatch = moveSessionHistory(undoSwap.photos, undoSwap.session, 'undo'); expect(undoBatch.photos.map(item => item.edits.exposure)).toEqual([0, 0, 0]);
    const redoBatch = moveSessionHistory(undoBatch.photos, undoBatch.session, 'redo'); const redoSwap = moveSessionHistory(redoBatch.photos, redoBatch.session, 'redo');
    expect(redoSwap.photos[0].beforeSettings!.exposure).toBe(2); expect(redoSwap.photos[0].edits.exposure).toBe(0);
    expect(moveSessionHistory(redoSwap.photos, redoSwap.session, 'redo').photos.map(item => item.edits.contrast)).toEqual([20, 20, 0]);
  });

  it('preserves later hand-set Before and the batch session when undoing an old swap', () => {
    const batch = applySessionEdit([photo('a'), photo('b')], createEditSession(), ['a', 'b'], () => ({ exposure: 2 }), 'Batch', {}, 10);
    const swapped = applySessionSwap(batch.photos, batch.session, 'a', 20);
    const handSet = swapped.photos.map(item => item.id === 'a' ? copyPhotoEditsToBefore(item) : item);
    const undoSwap = moveSessionHistory(handSet, swapped.session, 'undo');
    expect(undoSwap.status).toBe('applied'); expect(undoSwap.photos[0].beforeSettings!.exposure).toBe(0);
    const undoBatch = moveSessionHistory(undoSwap.photos, undoSwap.session, 'undo');
    expect(undoBatch.photos.map(item => item.edits.exposure)).toEqual([0, 0]); expect(undoBatch.photos[0].beforeSettings!.exposure).toBe(0);
    const redoBatch = moveSessionHistory(undoBatch.photos, undoBatch.session, 'redo'); const redoSwap = moveSessionHistory(redoBatch.photos, redoBatch.session, 'redo');
    expect(redoSwap.photos[0].edits.exposure).toBe(0); expect(redoSwap.photos[0].beforeSettings!.exposure).toBe(0);
  });

  it('preserves redo and breaks coalescing on no-op while missing targets preserve the whole session', () => {
    const first = applySessionEdit([photo('a'), photo('b')], createEditSession(), ['a'], () => ({ exposure: 2 }), 'Exposure', {}, 10);
    const noOp = applySessionSwap(first.photos, first.session, 'b', 20);
    expect(noOp.status).toBe('unchanged'); expect(noOp.photos).toBe(first.photos); expect(noOp.session.undo[0].coalesceKey).toBe(false);
    const next = applySessionEdit(noOp.photos, noOp.session, ['a'], () => ({ exposure: 3 }), 'Exposure', {}, 30);
    expect(next.session.undo).toHaveLength(2);
    const undo = moveSessionHistory(next.photos, next.session, 'undo'); const repeated = applySessionSwap(undo.photos, undo.session, 'b', 40);
    expect(repeated.session.redo).toBe(undo.session.redo); expect(repeated.photos).toBe(undo.photos);
    const missing = applySessionSwap(undo.photos, undo.session, 'missing', 40);
    expect(missing.status).toBe('missing'); expect(missing.session).toBe(undo.session); expect(missing.photos).toBe(undo.photos);
  });

  it('truncates all former batch redo branches only for a real swap', () => {
    const original = [photo('a'), photo('b'), applyPhotoEdits(photo('c'), { exposure: 1 }, 'Initial', 1)];
    const batch = applySessionEdit(original, createEditSession(), ['a', 'b'], () => ({ exposure: 2 }), 'Batch', {}, 10);
    const undone = moveSessionHistory(batch.photos, batch.session, 'undo'); const swapped = applySessionSwap(undone.photos, undone.session, 'c', 20);
    expect(swapped.photos.map(item => item.history.length)).toEqual([1, 1, 3]); expect(swapped.session.redo).toEqual([]);
  });

  it('rejects altered checkpoint metadata even when history id and After still match', () => {
    const original = [applyPhotoEdits(photo('a'), { exposure: 2 }, 'Initial', 1)]; const swapped = applySessionSwap(original, createEditSession(), 'a', 20);
    const tampered = swapped.photos.map(item => ({ ...item, history: item.history.map((entry, index) => index === item.historyIndex ? { ...entry, beforeCheckpoint: { ...entry.beforeCheckpoint!, state: null } } : entry) }));
    const result = moveSessionHistory(tampered, swapped.session, 'undo'); expect(result.status).toBe('blocked'); expect(result.photos).toBe(tampered);
  });

  it('leaves the original photos and redo intact when swap cloning fails', () => {
    const edited = applySessionEdit([photo('a')], createEditSession(), ['a'], () => ({ exposure: 2 }), 'Initial', {}, 1);
    const photos = edited.photos; const session = edited.session; const savedPhotos = structuredClone(photos); const savedSession = structuredClone(session);
    const spy = vi.spyOn(globalThis, 'structuredClone').mockImplementationOnce(() => { throw new Error('Clone failed'); });
    try { expect(() => applySessionSwap(photos, session, 'a', 20)).toThrow('Clone failed'); } finally { spy.mockRestore(); }
    expect(photos).toEqual(savedPhotos); expect(session).toEqual(savedSession);
  });

  it('precomputes all restored batch members before moving the stack if cloning fails', () => {
    const first = applySessionEdit([photo('a'), photo('b')], createEditSession(), ['a', 'b'], () => ({ exposure: 2 }), 'Batch', {}, 10);
    const savedPhotos = structuredClone(first.photos); const savedSession = structuredClone(first.session); const clone = globalThis.structuredClone; let calls = 0;
    const spy = vi.spyOn(globalThis, 'structuredClone').mockImplementation(value => { if (++calls === 2) throw new Error('Clone failed'); return clone(value); });
    try { expect(() => moveSessionHistory(first.photos, first.session, 'undo')).toThrow('Clone failed'); } finally { spy.mockRestore(); }
    expect(first.photos).toEqual(savedPhotos); expect(first.session).toEqual(savedSession);
  });
});

describe('session edit preparation', () => {
  it('deduplicates and freezes targets, preserves no-op members, and resolves against each target', () => {
    const original = [photo('a'), applyPhotoEdits(photo('b'), { exposure: 1 }, 'Initial', 1), photo('c')];
    const ids = ['b', 'a', 'b'];
    const result = applySessionEdit(original, createEditSession(), ids, () => ({ exposure: 0 }), 'Reset exposure', {}, 1000);
    ids.push('c');
    expect(result.status).toBe('applied');
    expect(result.session.undo[0].targetIds).toEqual(['a', 'b']);
    expect(Object.isFrozen(result.session.undo[0].targetIds)).toBe(true);
    expect(result.session.undo[0].members).toHaveLength(2);
    expect(result.photos[0]).toBe(original[0]);
    expect(result.photos[1].edits.exposure).toBe(0);
    expect(result.photos[2]).toBe(original[2]);
    expect(moveSessionHistory(result.photos, result.session, 'undo').photos.map(item => item.edits.exposure)).toEqual([0, 1, 0]);
  });

  it('rejects a missing member before running any resolver', () => {
    const original = [photo('a')]; let calls = 0;
    const result = applySessionEdit(original, createEditSession(), ['a', 'missing'], () => { calls++; return { exposure: 1 }; }, 'Exposure');
    expect(result.status).toBe('missing'); expect(result.photos).toBe(original); expect(calls).toBe(0);
  });

  it('does not publish resolver mutations or earlier results if a later target throws', () => {
    const original = [photo('a'), photo('b')];
    expect(() => applySessionEdit(original, createEditSession(), ['a', 'b'], (edits, target) => {
      edits.hsl.red.hue = 50;
      if (target.id === 'b') throw new Error('Mask limit');
      return { hsl: edits.hsl };
    }, 'Masks')).toThrow('Mask limit');
    expect(original.every(item => item.edits.hsl.red.hue === 0 && item.history.length === 1)).toBe(true);
  });

  it('normalizes values and protects target histories from patch mutations', () => {
    const patch = { exposure: 2, parametricCurve: { ...photo('template').edits.parametricCurve, highlights: 400 }, curve: [{ x: 0, y: 0 }, { x: 1, y: 0.5 }] };
    const result = applySessionEdit([photo('a'), photo('b')], createEditSession(), ['a', 'b'], () => patch, 'Preset');
    patch.curve[1].y = 0;
    expect(result.photos.map(item => item.edits.exposure)).toEqual([2, 2]);
    expect(result.photos[0].edits.parametricCurve.highlights).toBe(100);
    expect(result.photos[0].edits.curve[1].y).toBe(0.5);
    expect(result.photos[0].edits.curve).not.toBe(result.photos[1].edits.curve);
  });

  it('keeps empty and unchanged commands out of history', () => {
    const original = [photo('a')]; const session = createEditSession();
    expect(applySessionEdit(original, session, [], () => ({ exposure: 1 }), 'Exposure').status).toBe('unchanged');
    const result = applySessionEdit(original, session, ['a'], () => ({ exposure: 0 }), 'Exposure');
    expect(result.status).toBe('unchanged'); expect(result.photos).toBe(original); expect(result.session.undo).toEqual([]);
  });
});

describe('session coalescing boundaries', () => {
  it('coalesces one parameter across the same original targets and retains the first before state', () => {
    const original = [photo('a'), applyPhotoEdits(photo('b'), { exposure: 1 }, 'Initial', 1)];
    const first = applySessionEdit(original, createEditSession(), ['a', 'b'], () => ({ exposure: 1 }), 'Exposure', { coalesceKey: 'exposure:a' }, 1000);
    const second = applySessionEdit(first.photos, first.session, ['b', 'a'], () => ({ exposure: 2 }), 'Exposure', { coalesceKey: 'exposure:a' }, 1200);
    expect(second.session.undo).toHaveLength(1);
    expect(second.photos.map(item => item.history.length)).toEqual([2, 3]);
    const undo = moveSessionHistory(second.photos, second.session, 'undo');
    expect(undo.photos.map(item => item.edits.exposure)).toEqual([0, 1]);
    const redo = moveSessionHistory(undo.photos, undo.session, 'redo');
    expect(redo.photos.map(item => item.edits.exposure)).toEqual([2, 2]);
  });

  it.each(['parameter', 'label', 'targets', 'timeout', 'clock', 'gesture'] as const)('starts a new command after a changed %s', difference => {
    const first = applySessionEdit([photo('a'), photo('b')], createEditSession(), ['a', 'b'], () => ({ exposure: 1 }), 'Exposure', { coalesceKey: 'exposure' }, 1000);
    const result = applySessionEdit(first.photos, first.session, difference === 'targets' ? ['a'] : ['a', 'b'], () => ({ exposure: 2 }), difference === 'label' ? 'Preset' : 'Exposure', { coalesceKey: difference === 'parameter' ? 'contrast' : difference === 'gesture' ? false : 'exposure' }, difference === 'timeout' ? 1801 : difference === 'clock' ? 999 : 1100);
    expect(result.session.undo).toHaveLength(2);
    expect(result.photos[0].history).toHaveLength(3);
  });

  it('derives distinct default keys for nested parameters and keeps completed gestures separate', () => {
    const first = applySessionEdit([photo('a')], createEditSession(), ['a'], edits => ({ hsl: { ...edits.hsl, red: { ...edits.hsl.red, hue: 10 } } }), 'HSL', {}, 1000);
    const next = applySessionEdit(first.photos, first.session, ['a'], edits => ({ hsl: { ...edits.hsl, red: { ...edits.hsl.red, saturation: 20 } } }), 'HSL', {}, 1100);
    expect(next.session.undo).toHaveLength(2);
    const draw = applySessionEdit(next.photos, next.session, ['a'], () => ({ exposure: 1 }), '绘制蒙版', {}, 1200);
    const drawAgain = applySessionEdit(draw.photos, draw.session, ['a'], () => ({ exposure: 2 }), '绘制蒙版', {}, 1250);
    expect(drawAgain.session.undo).toHaveLength(4);
  });

  it('ends coalescing on an explicit no-op and clears redo only for a changed edit', () => {
    const first = applySessionEdit([photo('a')], createEditSession(), ['a'], () => ({ exposure: 1 }), 'Exposure', {}, 1000);
    const noOp = applySessionEdit(first.photos, first.session, ['a'], () => ({ contrast: 0 }), 'Reset contrast', {}, 1100);
    const second = applySessionEdit(noOp.photos, noOp.session, ['a'], () => ({ exposure: 2 }), 'Exposure', {}, 1200);
    expect(second.session.undo).toHaveLength(2);
    const undo = moveSessionHistory(second.photos, second.session, 'undo');
    const same = applySessionEdit(undo.photos, undo.session, ['a'], () => ({ exposure: 1 }), 'Exposure');
    expect(same.session.redo).toHaveLength(1);
    const branch = applySessionEdit(undo.photos, undo.session, ['a'], () => ({ exposure: 3 }), 'Exposure');
    expect(branch.session.redo).toHaveLength(0); expect(branch.photos[0].history).toHaveLength(3);
  });

  it('keeps repeated samples in one gesture without changing its first before state', () => {
    const first = applySessionEdit([photo('a'), photo('b')], createEditSession(), ['a', 'b'], () => ({ exposure: 1 }), 'Exposure', { coalesceKey: 'exposure:gesture-1' }, 1000);
    const repeat = applySessionEdit(first.photos, first.session, ['b', 'a'], () => ({ exposure: 1 }), 'Exposure', { coalesceKey: 'exposure:gesture-1' }, 1100);
    expect(repeat.status).toBe('unchanged');
    expect(repeat.session).toBe(first.session);
    const second = applySessionEdit(repeat.photos, repeat.session, ['a', 'b'], () => ({ exposure: 2 }), 'Exposure', { coalesceKey: 'exposure:gesture-1' }, 1200);
    expect(second.session.undo).toHaveLength(1);
    const undone = moveSessionHistory(second.photos, second.session, 'undo');
    expect(undone.photos.map(item => item.edits.exposure)).toEqual([0, 0]);
    expect(moveSessionHistory(undone.photos, undone.session, 'redo').photos.map(item => item.edits.exposure)).toEqual([2, 2]);
  });

  it.each(['gesture', 'label', 'targets', 'discrete'] as const)('ends a gesture when an unchanged operation has another %s', difference => {
    const original = [photo('a'), photo('b')];
    const first = applySessionEdit(original, createEditSession(), ['a', 'b'], () => ({ exposure: 1 }), 'Exposure', { coalesceKey: 'exposure:gesture-1' }, 1000);
    const repeat = applySessionEdit(first.photos, first.session, difference === 'targets' ? ['a'] : ['a', 'b'], () => ({ exposure: 1 }), difference === 'label' ? 'Reset exposure' : 'Exposure', { coalesceKey: difference === 'gesture' ? 'exposure:gesture-2' : difference === 'discrete' ? false : 'exposure:gesture-1' }, 1100);
    expect(repeat.status).toBe('unchanged');
    const second = applySessionEdit(repeat.photos, repeat.session, ['a', 'b'], () => ({ exposure: 2 }), 'Exposure', { coalesceKey: 'exposure:gesture-1' }, 1200);
    expect(second.session.undo).toHaveLength(2);
    expect(moveSessionHistory(second.photos, second.session, 'undo').photos.map(item => item.edits.exposure)).toEqual([1, 1]);
  });

  it('does not extend the merge window with repeated unchanged samples', () => {
    const first = applySessionEdit([photo('a')], createEditSession(), ['a'], () => ({ exposure: 1 }), 'Exposure', { coalesceKey: 'exposure' }, 1000);
    const repeat = applySessionEdit(first.photos, first.session, ['a'], () => ({ exposure: 1 }), 'Exposure', { coalesceKey: 'exposure' }, 1700);
    expect(repeat.session.undo[0].timestamp).toBe(1000);
    const second = applySessionEdit(repeat.photos, repeat.session, ['a'], () => ({ exposure: 2 }), 'Exposure', { coalesceKey: 'exposure' }, 1801);
    expect(second.session.undo).toHaveLength(2);
  });

  it('treats a redo followed by editing as a new command boundary', () => {
    const first = applySessionEdit([photo('a')], createEditSession(), ['a'], () => ({ exposure: 1 }), 'Exposure', { coalesceKey: 'exposure' }, 1000);
    const undone = moveSessionHistory(first.photos, first.session, 'undo');
    const redone = moveSessionHistory(undone.photos, undone.session, 'redo');
    const next = applySessionEdit(redone.photos, redone.session, ['a'], () => ({ exposure: 2 }), 'Exposure', { coalesceKey: 'exposure' }, 1100);
    expect(next.session.undo).toHaveLength(2); expect(next.photos[0].history).toHaveLength(3);
  });

  it('drops every former batch redo branch when a new command edits an unrelated photo', () => {
    const first = applySessionEdit([photo('a'), photo('b'), photo('c')], createEditSession(), ['a', 'b'], () => ({ exposure: 1 }), 'Exposure');
    const undone = moveSessionHistory(first.photos, first.session, 'undo');
    const next = applySessionEdit(undone.photos, undone.session, ['c'], () => ({ contrast: 20 }), 'Contrast');
    expect(next.photos.map(item => item.history.length)).toEqual([1, 1, 2]);
    expect(next.session.redo).toEqual([]);
  });
});

describe('atomic session history traversal', () => {
  it.each(['missing', 'same-id-content', 'cursor', 'no-op-member'] as const)('refuses the complete undo when a target has a changed %s', change => {
    const first = applySessionEdit([photo('a'), photo('b')], createEditSession(), ['a', 'b'], (_edits, target) => ({ exposure: target.id === 'b' && change === 'no-op-member' ? 0 : 1 }), 'Exposure', {}, 1000);
    let photos = first.photos;
    if (change === 'missing') photos = photos.slice(0, 1);
    else if (change === 'cursor') photos = [photos[0], { ...photos[1], historyIndex: 0, edits: photos[1].history[0].settings }];
    else if (change === 'no-op-member') photos = [photos[0], applyPhotoEdits(photos[1], { contrast: 20 }, 'External', 1100)];
    else {
      const updated = applyPhotoEdits(photos[1], { exposure: 2 }, 'Exposure', 1100);
      expect(updated.history.at(-1)?.id).toBe(photos[1].history.at(-1)?.id);
      photos = [photos[0], updated];
    }
    const result = moveSessionHistory(photos, first.session, 'undo');
    expect(result.status).toBe('blocked'); expect(result.photos).toBe(photos); expect(result.photos[0].edits.exposure).toBe(1);
    expect(result.session.legacyHistory).toBe(false);
  });

  it('finds history markers after index shifts and rejects missing endpoints after pruning', () => {
    let photos = [photo('a'), photo('b')]; let session = createEditSession();
    for (let index = 0; index < 103; index++) {
      const result = applySessionEdit(photos, session, ['a', 'b'], () => ({ contrast: index % 2 ? 20 : 10 }), 'Contrast', { coalesceKey: false }, 1000 + index);
      photos = result.photos; session = result.session;
    }
    expect(session.undo).toHaveLength(100); expect(photos[0].history).toHaveLength(100);
    for (let index = 0; index < 98; index++) {
      const result = moveSessionHistory(photos, session, 'undo');
      expect(result.status).toBe('applied'); photos = result.photos; session = result.session;
    }
    const blocked = moveSessionHistory(photos, session, 'undo');
    expect(blocked.status).toBe('blocked'); expect(blocked.photos).toBe(photos);
  });

  it('rejects redo if a target changed and reports empty stacks without touching photos', () => {
    const first = applySessionEdit([photo('a'), photo('b')], createEditSession(), ['a', 'b'], () => ({ exposure: 1 }), 'Exposure');
    const undo = moveSessionHistory(first.photos, first.session, 'undo');
    const altered = [undo.photos[0], applyPhotoEdits(undo.photos[1], { contrast: 20 }, 'External')];
    expect(moveSessionHistory(altered, undo.session, 'redo').status).toBe('blocked');
    expect(moveSessionHistory(altered, createEditSession(), 'undo')).toMatchObject({ photos: altered, status: 'empty' });
  });
});
