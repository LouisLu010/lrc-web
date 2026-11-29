import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultEdits } from './defaults';
import { getRenderGeometry } from './render-geometry';

const size = (geometry: { width: number; height: number }) => [geometry.width, geometry.height];

afterEach(() => vi.unstubAllGlobals());

describe('render geometry', () => {
  it('keeps the native output size at zero and caps previews without upscaling', () => {
    expect(size(getRenderGeometry(6000, 4000, defaultEdits(), 0))).toEqual([6000, 4000]);
    expect(size(getRenderGeometry(6000, 4000, defaultEdits()))).toEqual([1400, 933]);
    expect(size(getRenderGeometry(6000, 4000, defaultEdits(), 600))).toEqual([600, 400]);
    expect(size(getRenderGeometry(120, 80, defaultEdits()))).toEqual([120, 80]);
    expect(size(getRenderGeometry(1, 1, defaultEdits(), 0.1))).toEqual([1, 1]);
  });

  it.each([
    [-450, 270, 800, 1200], [-360, 0, 1200, 800], [-90, 270, 800, 1200],
    [-45, 0, 1200, 800], [44, 0, 1200, 800], [45, 90, 800, 1200],
    [90, 90, 800, 1200], [180, 180, 1200, 800], [270, 270, 800, 1200],
    [315, 0, 1200, 800], [450, 90, 800, 1200], [NaN, 0, 1200, 800], [Infinity, 0, 1200, 800],
  ])('normalizes rotation %s to %s before cropping', (rotation, expected, width, height) => {
    const geometry = getRenderGeometry(1200, 800, { ...defaultEdits(), rotation }, 0);
    expect(geometry.rotation).toBe(expected); expect(size(geometry)).toEqual([width, height]);
    expect([geometry.fullWidth, geometry.fullHeight]).toEqual([width, height]);
  });

  it('crops within the rotated image and keeps offsets out of output size', () => {
    const edits = { ...defaultEdits(), rotation: 90, crop: { x: 0.25, y: 0.1, width: 0.5, height: 0.75 } };
    const geometry = getRenderGeometry(1200, 800, edits, 0);
    expect(size(geometry)).toEqual([400, 900]);
    expect(geometry).toMatchObject({ fullWidth: 800, fullHeight: 1200, cropX: 0.25, cropY: 0.1, cropWidth: 0.5, cropHeight: 0.75, scale: 1 });
    expect(size(getRenderGeometry(1200, 800, { ...edits, crop: { ...edits.crop, x: 0, y: 0 } }, 0))).toEqual([400, 900]);
  });

  it('rounds only after scaling the unrounded crop dimensions', () => {
    const edits = { ...defaultEdits(), crop: { x: 0, y: 0, width: 0.05, height: 0.05 } };
    expect(size(getRenderGeometry(2008, 1010, edits, 0))).toEqual([100, 51]);
    expect(size(getRenderGeometry(2008, 1010, edits, 100))).toEqual([100, 50]);
    expect(size(getRenderGeometry(3001, 2001, { ...defaultEdits(), crop: { x: 0, y: 0, width: 0.5, height: 0.5 } }, 0))).toEqual([1501, 1001]);
  });

  it('preserves canvas dimensions for straighten, flip and perspective geometry', () => {
    const edits = { ...defaultEdits(), rotation: 90, crop: { x: 0.1, y: 0.2, width: 0.7, height: 0.6 } };
    const reference = getRenderGeometry(6000, 4000, edits, 0);
    const transformed = { ...edits, straighten: 43, flipHorizontal: true, perspective: { vertical: 100, horizontal: -100, scale: 400, aspect: 100, offsetX: 100, offsetY: -100 } };
    expect(getRenderGeometry(6000, 4000, transformed, 0)).toEqual(reference);
    expect(size(reference)).toEqual([2800, 3600]);
  });

  it('keeps a tiny nonempty region when crop edges or extents are invalid', () => {
    const outside = getRenderGeometry(1200, 800, { ...defaultEdits(), crop: { x: 100, y: 100, width: -1, height: -1 } }, 0);
    expect(size(outside)).toEqual([1, 1]);
    expect(outside.cropX).toBe(0.999); expect(outside.cropY).toBe(0.999);
    const overflow = getRenderGeometry(1200, 800, { ...defaultEdits(), crop: { x: 0.75, y: 0.5, width: 2, height: 3 } }, 0);
    expect(size(overflow)).toEqual([300, 400]);
    expect(overflow.cropWidth).toBe(0.25); expect(overflow.cropHeight).toBe(0.5);
    expect(size(getRenderGeometry(1200, 800, { ...defaultEdits(), crop: { x: NaN, y: -Infinity, width: Infinity, height: NaN } }, 0))).toEqual([1200, 800]);
  });

  it('calculates 48 MP native dimensions without creating a canvas or applying allocation limits', () => {
    const createElement = vi.fn(() => { throw new Error('Unexpected canvas allocation.'); });
    vi.stubGlobal('document', { createElement });
    expect(size(getRenderGeometry(8000, 6000, defaultEdits(), 0))).toEqual([8000, 6000]);
    expect(size(getRenderGeometry(24000, 1000, defaultEdits(), 0))).toEqual([24000, 1000]);
    expect(createElement).not.toHaveBeenCalled();
  });

  it('does not mutate frozen geometry settings', () => {
    const edits = Object.freeze({ rotation: 90, crop: Object.freeze({ x: 0.1, y: 0.2, width: 0.7, height: 0.6 }) });
    expect(size(getRenderGeometry(6000, 4000, edits, 0))).toEqual([2800, 3600]);
    expect(edits.crop).toEqual({ x: 0.1, y: 0.2, width: 0.7, height: 0.6 });
  });

  it.each([[0, 1], [1, 0], [-1, 1], [1, -1], [NaN, 1], [1, NaN], [Infinity, 1], [1, Infinity]])('rejects an invalid source size %s by %s', (width, height) => {
    expect(() => getRenderGeometry(width, height, defaultEdits())).toThrow('The source image has invalid dimensions.');
  });

  it.each([-1, NaN, Infinity, -Infinity])('rejects an invalid maximum %s', maximum => {
    expect(() => getRenderGeometry(1200, 800, defaultEdits(), maximum)).toThrow('The maximum output dimension must be zero or a positive number.');
  });
});
