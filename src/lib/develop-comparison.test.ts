import { describe, expect, it } from 'vitest';
import { developComparisonGeometry } from './develop-comparison';
import { FIT_VIEWPORT } from './library-views';

describe('develop comparison geometry', () => {
  it('contains both full outputs without stretching and centers Fit', () => {
    const result = developComparisonGeometry(2, 0.5, { width: 400, height: 300 }, FIT_VIEWPORT);
    expect(result.before).toEqual({ width: 400, height: 200 }); expect(result.after).toEqual({ width: 150, height: 300 });
    expect(result.reference).toEqual({ width: 400, height: 300 }); expect(result.limits).toEqual({ x: 0, y: 0 }); expect(result.offset).toEqual({ x: 0, y: 0 });
  });

  it('uses identical screen translation for outputs with different aspect ratios', () => {
    const result = developComparisonGeometry(2, 0.5, { width: 400, height: 300 }, { zoom: 2, x: 0.5, y: -0.5 });
    expect(result.before).toEqual({ width: 800, height: 400 }); expect(result.after).toEqual({ width: 300, height: 600 });
    expect(result.limits).toEqual({ x: 200, y: 150 }); expect(result.offset).toEqual({ x: 100, y: -75 });
    expect(result.before.width / result.before.height).toBe(2); expect(result.after.width / result.after.height).toBe(0.5);
  });

  it('uses the complete shared viewport for split rather than fitting into a half', () => {
    const split = developComparisonGeometry(2, 2, { width: 800, height: 400 }, FIT_VIEWPORT);
    const sideBySide = developComparisonGeometry(2, 2, { width: 400, height: 400 }, FIT_VIEWPORT);
    expect(split.before).toEqual({ width: 800, height: 400 }); expect(split.after).toEqual(split.before);
    expect(sideBySide.before).toEqual({ width: 400, height: 200 });
  });

  it('bounds zoom and pan and keeps a fitting axis centered', () => {
    const result = developComparisonGeometry(4, 4, { width: 400, height: 300 }, { zoom: 2, x: 5, y: -5 });
    expect(result.before).toEqual({ width: 800, height: 200 }); expect(result.limits).toEqual({ x: 200, y: 0 }); expect(result.offset.x).toBe(200); expect(result.offset.y).toBe(0);
    const maximum = developComparisonGeometry(1, 1, { width: 300, height: 300 }, { zoom: 99, x: -1, y: 1 });
    expect(maximum.before).toEqual({ width: 1200, height: 1200 }); expect(maximum.offset).toEqual({ x: -450, y: 450 });
  });

  it('handles tiny or invalid viewport dimensions and ratios', () => {
    const result = developComparisonGeometry(Number.NaN, Number.POSITIVE_INFINITY, { width: 0, height: Number.NaN }, { zoom: Number.NaN, x: Number.NaN, y: Infinity });
    expect(result.stage).toEqual({ width: 1, height: 1 }); expect(result.before).toEqual({ width: 1, height: 1 }); expect(result.after).toEqual({ width: 1, height: 1 }); expect(result.offset).toEqual({ x: 0, y: 0 });
  });
});
