import { describe, expect, it } from 'vitest';
import { createComparison, dragViewport, FIT_VIEWPORT, fitPhotoSize, nextCandidate, normalizeViewport, panLimits, promoteCandidate, reconcileComparison, removeSurveyPhoto, swapComparison } from './library-views';

describe('comparison candidates', () => {
  it('uses the selected pool and active select without mutating source arrays', () => {
    const visible = ['a', 'b', 'c', 'd']; const selected = ['b', 'd'];
    expect(createComparison(visible, selected, 'd')).toEqual({ selectId: 'd', candidateId: 'b', pool: ['b', 'd'] });
    expect(visible).toEqual(['a', 'b', 'c', 'd']); expect(selected).toEqual(['b', 'd']);
  });
  it('falls back to visible photos for a single or invalid selection and avoids duplicates', () => {
    expect(createComparison(['a', 'a', 'b'], ['a', 'missing'], 'a')).toEqual({ selectId: 'a', candidateId: 'b', pool: ['a', 'b'] });
    expect(createComparison(['a'], [], 'missing')).toEqual({ selectId: 'a', candidateId: null, pool: ['a'] });
    expect(createComparison([], [], null)).toEqual({ selectId: null, candidateId: null, pool: [] });
  });
  it('cycles candidates around the select and wraps in both directions', () => {
    const selection = createComparison(['a', 'b', 'c', 'd'], ['a'], 'a');
    expect(nextCandidate(selection, 1).candidateId).toBe('c');
    expect(nextCandidate(selection, -1).candidateId).toBe('d');
    expect(nextCandidate({ ...selection, candidateId: 'missing' }, 1).candidateId).toBe('b');
    expect(nextCandidate({ ...selection, candidateId: null }, -1).candidateId).toBe('d');
    expect(nextCandidate(createComparison(['a'], [], 'a'), 1).candidateId).toBeNull();
  });
  it('distinguishes swapping from promoting and retains the complete pool', () => {
    const selection = createComparison(['a', 'b', 'c'], ['a'], 'a');
    expect(swapComparison(selection)).toEqual({ selectId: 'b', candidateId: 'a', pool: ['a', 'b', 'c'] });
    expect(promoteCandidate(selection)).toEqual({ selectId: 'b', candidateId: 'c', pool: ['a', 'b', 'c'] });
    const alone = createComparison(['a'], [], 'a');
    expect(swapComparison(alone)).toBe(alone); expect(promoteCandidate(alone)).toBe(alone);
    expect(promoteCandidate({ ...selection, candidateId: 'c' }).candidateId).toBe('a');
  });
  it('reconciles deletion and filtering without bringing unrelated photos into the pool', () => {
    const selection = createComparison(['a', 'b', 'c'], ['a'], 'a');
    expect(reconcileComparison(selection, ['b', 'c', 'new'])).toEqual({ selectId: 'b', candidateId: 'c', pool: ['b', 'c'] });
    expect(reconcileComparison(selection, ['a', 'c'])).toEqual({ selectId: 'a', candidateId: 'c', pool: ['a', 'c'] });
    expect(reconcileComparison(selection, ['c'])).toEqual({ selectId: 'c', candidateId: null, pool: ['c'] });
    expect(reconcileComparison(selection, [])).toEqual({ selectId: null, candidateId: null, pool: [] });
  });
});

describe('survey selection', () => {
  it('removes only the requested selection and preserves an active surviving photo', () => {
    const ids = ['a', 'b', 'c'];
    expect(removeSurveyPhoto(ids, 'c', 'a')).toEqual({ ids: ['b', 'c'], activeId: 'c' });
    expect(ids).toEqual(['a', 'b', 'c']);
    expect(removeSurveyPhoto(ids, 'b', 'b')).toEqual({ ids: ['a', 'c'], activeId: 'c' });
    expect(removeSurveyPhoto(ids, 'c', 'c')).toEqual({ ids: ['a', 'b'], activeId: 'b' });
    expect(removeSurveyPhoto(['a'], 'a', 'a')).toEqual({ ids: [], activeId: null });
    expect(removeSurveyPhoto(ids, null, 'missing')).toEqual({ ids, activeId: 'a' });
  });
});

describe('photo viewport geometry', () => {
  it('fits landscape and portrait images without stretching', () => {
    expect(fitPhotoSize(2, { width: 400, height: 300 })).toEqual({ width: 400, height: 200 });
    expect(fitPhotoSize(0.5, { width: 400, height: 300 })).toEqual({ width: 150, height: 300 });
    expect(fitPhotoSize(Number.NaN, { width: 0, height: Number.NaN })).toEqual({ width: 1, height: 1 });
  });
  it('sanitizes invalid zoom and pan and recenters fit mode', () => {
    expect(normalizeViewport({ zoom: 0, x: 1, y: -1 })).toEqual(FIT_VIEWPORT);
    expect(normalizeViewport({ zoom: 20, x: 10, y: -10 })).toEqual({ zoom: 4, x: 1, y: -1 });
    expect(normalizeViewport({ zoom: Number.NaN, x: Infinity, y: Number.NaN })).toEqual(FIT_VIEWPORT);
    expect(normalizeViewport({ zoom: 2, x: Infinity, y: Number.NaN })).toEqual({ zoom: 2, x: 0, y: 0 });
  });
  it('has no pan on a fitting axis and bounds a drag to available image overflow', () => {
    const image = { width: 400, height: 200 }; const stage = { width: 400, height: 300 };
    expect(panLimits(image, stage, 1)).toEqual({ x: 0, y: 0 });
    expect(panLimits(image, stage, 2)).toEqual({ x: 200, y: 50 });
    expect(dragViewport({ zoom: 2, x: 0, y: 0 }, 100, -25, image, stage)).toEqual({ zoom: 2, x: 0.5, y: -0.5 });
    expect(dragViewport({ zoom: 2, x: 0.5, y: -0.5 }, 1000, -1000, image, stage)).toEqual({ zoom: 2, x: 1, y: -1 });
    expect(dragViewport(FIT_VIEWPORT, 100, 100, image, stage)).toEqual(FIT_VIEWPORT);
    expect(dragViewport({ zoom: 2, x: 0.2, y: 0.3 }, Infinity, Number.NaN, image, stage)).toEqual({ zoom: 2, x: 0.2, y: 0.3 });
  });
});
