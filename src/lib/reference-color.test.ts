import { describe, expect, it } from 'vitest';
import { defaultEdits } from './defaults';
import { getRenderGeometry } from './render-geometry';
import {
  matchingOutputSizes, outputPixelToBitmapPixel, pointerToOutputPixel, referencePixelToColor, rgbaToReferencePixel,
  type ReferencePixel, type ReferencePoint, type ReferenceRect, type ReferenceSize,
} from './reference-color';

const size = { width: 6000, height: 4000 };
const canvas = { left: 100, top: 50, width: 600, height: 400 };
const frame = { left: 80, top: 30, width: 640, height: 440 };

describe('matching logical output dimensions', () => {
  it('requires identical width and height rather than aspect ratio, area or preview size', () => {
    expect(matchingOutputSizes(size, { ...size })).toBe(true);
    expect(matchingOutputSizes(size, { width: 3000, height: 2000 })).toBe(false);
    expect(matchingOutputSizes(size, { width: 4000, height: 6000 })).toBe(false);
    expect(matchingOutputSizes(size, { width: 6000, height: 3999 })).toBe(false);
    expect(matchingOutputSizes(getRenderGeometry(6000, 4000, defaultEdits()), getRenderGeometry(3000, 2000, defaultEdits()))).toBe(true);
    expect(matchingOutputSizes(getRenderGeometry(6000, 4000, defaultEdits(), 0), getRenderGeometry(3000, 2000, defaultEdits(), 0))).toBe(false);
  });

  it('matches cropped or rotated outputs even when original source dimensions differ', () => {
    const cropped = getRenderGeometry(6000, 4000, { ...defaultEdits(), crop: { x: 0, y: 0, width: 0.5, height: 0.5 } }, 0);
    const rotated = getRenderGeometry(2000, 3000, { ...defaultEdits(), rotation: 90 }, 0);
    expect(matchingOutputSizes(cropped, rotated)).toBe(true);
    expect(matchingOutputSizes({ width: 8000, height: 6000 }, { width: 8000, height: 6000 })).toBe(true);
  });

  it.each([null, undefined, { width: 0, height: 1 }, { width: 1, height: -1 }, { width: 1.5, height: 1 }, { width: NaN, height: 1 }, { width: 1, height: Infinity }, { width: Number.MAX_SAFE_INTEGER + 1, height: 1 }])('rejects invalid dimensions %j on either side', invalid => {
    expect(matchingOutputSizes(invalid, invalid)).toBe(false);
    expect(matchingOutputSizes(size, invalid)).toBe(false);
    expect(matchingOutputSizes(invalid, size)).toBe(false);
  });
});

describe('pointer to logical output coordinates', () => {
  it('maps the displayed canvas to full output pixels including the top-left and final pixel', () => {
    expect(pointerToOutputPixel({ x: 100, y: 50 }, canvas, frame, size)).toEqual({ x: 0, y: 0 });
    expect(pointerToOutputPixel({ x: 400, y: 250 }, canvas, frame, size)).toEqual({ x: 3000, y: 2000 });
    expect(pointerToOutputPixel({ x: 699.99, y: 449.99 }, canvas, frame, size)).toEqual({ x: 5999, y: 3999 });
  });

  it('accounts for CSS zoom and pan while clipping to the visible frame', () => {
    const zoomed = { left: -500, top: -350, width: 1200, height: 800 };
    expect(pointerToOutputPixel({ x: 100, y: 50 }, zoomed, frame, size)).toEqual({ x: 3000, y: 2000 });
    expect(pointerToOutputPixel({ x: -100, y: 50 }, zoomed, frame, size)).toBeNull();
    expect(pointerToOutputPixel({ x: 80, y: 30 }, zoomed, frame, size)).toEqual({ x: 2900, y: 1900 });
    expect(pointerToOutputPixel({ x: 700, y: 300 }, zoomed, frame, size)).toBeNull();
  });

  it.each([{ x: 99, y: 200 }, { x: 700, y: 200 }, { x: 300, y: 49 }, { x: 300, y: 450 }, { x: NaN, y: 200 }, { x: 300, y: Infinity }])('rejects letterboxing, right/bottom boundaries and invalid positions %j', point => {
    expect(pointerToOutputPixel(point, canvas, frame, size)).toBeNull();
  });

  it('rejects invisible canvas regions even if the pointer is inside the image bounds', () => {
    const clip = { left: 200, top: 100, width: 100, height: 100 };
    for (const point of [{ x: 199, y: 150 }, { x: 300, y: 150 }, { x: 250, y: 99 }, { x: 250, y: 200 }]) {
      expect(pointerToOutputPixel(point, canvas, clip, size)).toBeNull();
    }
  });

  it.each([{ width: 0 }, { height: -1 }, { left: NaN }, { top: Infinity }, { width: Infinity }, { left: Number.MAX_VALUE, width: Number.MAX_VALUE }])('rejects invalid canvas or frame bounds %j', patch => {
    expect(pointerToOutputPixel({ x: 200, y: 100 }, { ...canvas, ...patch }, frame, size)).toBeNull();
    expect(pointerToOutputPixel({ x: 200, y: 100 }, canvas, { ...frame, ...patch }, size)).toBeNull();
  });

  it('supports fractional screen rectangles and 48 MP output without allocating pixels', () => {
    const fractional = { left: 10.25, top: 20.75, width: 333.5, height: 200.5 };
    expect(pointerToOutputPixel({ x: 177, y: 121 }, fractional, fractional, { width: 8000, height: 6000 })).toEqual({ x: 4000, y: 3000 });
    expect(pointerToOutputPixel({ x: 200, y: 100 }, canvas, frame, { width: NaN, height: 10 })).toBeNull();
    expect(pointerToOutputPixel(null as unknown as ReferencePoint, canvas, frame, size)).toBeNull();
    expect(pointerToOutputPixel({ x: 200, y: 100 }, null as unknown as ReferenceRect, frame, size)).toBeNull();
  });
});

describe('logical pixel center to bitmap coordinates', () => {
  it('uses pixel centers when mapping between full output and different preview resolutions', () => {
    const full = { width: 4, height: 2 };
    const bitmap = { width: 2, height: 1 };
    expect(outputPixelToBitmapPixel({ x: 0, y: 0 }, full, bitmap)).toEqual({ x: 0, y: 0 });
    expect(outputPixelToBitmapPixel({ x: 1, y: 1 }, full, bitmap)).toEqual({ x: 0, y: 0 });
    expect(outputPixelToBitmapPixel({ x: 2, y: 0 }, full, bitmap)).toEqual({ x: 1, y: 0 });
    expect(outputPixelToBitmapPixel({ x: 3, y: 1 }, full, bitmap)).toEqual({ x: 1, y: 0 });
    expect(outputPixelToBitmapPixel({ x: 0, y: 0 }, { width: 2, height: 1 }, { width: 4, height: 2 })).toEqual({ x: 1, y: 1 });
    expect(outputPixelToBitmapPixel({ x: 5999, y: 3999 }, size, { width: 1400, height: 933 })).toEqual({ x: 1399, y: 932 });
  });

  it('preserves native pixel positions and handles a one-pixel output', () => {
    expect(outputPixelToBitmapPixel({ x: 271, y: 3999 }, size, size)).toEqual({ x: 271, y: 3999 });
    expect(outputPixelToBitmapPixel({ x: 0, y: 0 }, { width: 1, height: 1 }, { width: 1, height: 1 })).toEqual({ x: 0, y: 0 });
  });

  it.each([{ x: -1, y: 0 }, { x: 6000, y: 0 }, { x: 0, y: 4000 }, { x: 0.5, y: 0 }, { x: NaN, y: 0 }, { x: 0, y: Infinity }])('rejects invalid logical pixel %j without clamping', point => {
    expect(outputPixelToBitmapPixel(point, size, { width: 1400, height: 933 })).toBeNull();
  });

  it.each([{ width: 0, height: 1 }, { width: 1, height: NaN }, { width: Infinity, height: 1 }, { width: 1, height: 1.5 }, null])('rejects invalid logical or bitmap dimensions %j', invalid => {
    expect(outputPixelToBitmapPixel({ x: 0, y: 0 }, invalid as ReferenceSize, size)).toBeNull();
    expect(outputPixelToBitmapPixel({ x: 0, y: 0 }, size, invalid as ReferenceSize)).toBeNull();
    expect(outputPixelToBitmapPixel(null as unknown as ReferencePoint, size, size)).toBeNull();
  });
});

describe('opaque reference colors', () => {
  it('reads only one complete opaque 8-bit pixel without retaining its buffer', () => {
    const bytes = new Uint8ClampedArray([118, 84, 205, 255]);
    const color = rgbaToReferencePixel(bytes);
    expect(color).toEqual({ r: 118, g: 84, b: 205 });
    bytes[0] = 0; expect(color?.r).toBe(118);
    expect(rgbaToReferencePixel([0, 0, 0, 255])).toEqual({ r: 0, g: 0, b: 0 });
  });

  it.each([0, 1, 128, 254, 255.1, 256, NaN, Infinity])('does not report colors for alpha %s', alpha => {
    expect(rgbaToReferencePixel([255, 0, 255, alpha])).toBeNull();
  });

  it.each([[], [1, 2, 3], [1, 2, 3, 255, 0], [-1, 0, 0, 255], [0, 256, 0, 255], [0, 0, NaN, 255], [0.5, 0, 0, 255], [Infinity, 0, 0, 255]].map(data => ({ data })))('rejects malformed pixel data $data', ({ data }) => {
    expect(rgbaToReferencePixel(data)).toBeNull();
  });

  it('converts sRGB bytes to unrounded RGB percentages', () => {
    const pixel = Object.freeze({ r: 0, g: 128, b: 255 });
    expect(referencePixelToColor(pixel)?.rgb).toEqual({ r: 0, g: 128 / 255 * 100, b: 100 });
    expect(pixel).toEqual({ r: 0, g: 128, b: 255 });
  });

  it('matches the independent W3C CSS Color 4 section 10.9 #7654CD example', () => {
    // 规范给定的 D50 Lab 示例值：https://www.w3.org/TR/css-color-4/#color-conversion-code
    const color = referencePixelToColor({ r: 118, g: 84, b: 205 })!;
    expect(color.lab.l).toBeCloseTo(44.35772, 4);
    expect(color.lab.a).toBeCloseTo(36.0479, 3);
    expect(color.lab.b).toBeCloseTo(-58.9859, 3);
  });

  it('keeps black and D50-adapted white neutral and treats gray perceptually', () => {
    expect(referencePixelToColor({ r: 0, g: 0, b: 0 })!.lab).toEqual({ l: 0, a: 0, b: 0 });
    const white = referencePixelToColor({ r: 255, g: 255, b: 255 })!.lab;
    expect(white.l).toBeCloseTo(100, 6); expect(white.a).toBeCloseTo(0, 6); expect(white.b).toBeCloseTo(0, 6);
    const gray = referencePixelToColor({ r: 128, g: 128, b: 128 })!.lab;
    expect(gray.l).toBeCloseTo(53.585, 3); expect(gray.a).toBeCloseTo(0, 6); expect(gray.b).toBeCloseTo(0, 6);
  });

  it('handles both sides of the sRGB toe and Lab lightness threshold continuously', () => {
    const gray = (value: number) => referencePixelToColor({ r: value, g: value, b: value })!.lab;
    let previous = -1;
    for (let value = 0; value <= 255; value++) {
      const color = gray(value);
      expect(color.l).toBeGreaterThan(previous); expect(color.a).toBeCloseTo(0, 6); expect(color.b).toBeCloseTo(0, 6);
      previous = color.l;
    }
    expect(gray(10).l).toBeCloseTo(2.74175, 4);
    expect(gray(11).l).toBeCloseTo(3.02291, 4);
    expect(gray(23).l).toBeLessThan(8); expect(gray(24).l).toBeGreaterThan(8);
  });

  it.each([{ r: -1, g: 0, b: 0 }, { r: 0, g: 256, b: 0 }, { r: 0, g: 0, b: NaN }, { r: Infinity, g: 0, b: 0 }, { r: 0, g: 0.5, b: 0 }, null])('rejects invalid RGB input %j', pixel => {
    expect(referencePixelToColor(pixel as ReferencePixel)).toBeNull();
  });
});
