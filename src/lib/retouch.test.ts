import { describe, expect, it } from 'vitest';
import { applyRetouches, DEFAULT_RETOUCH_BRUSH, MAX_RETOUCH_POINTS, MAX_RETOUCH_STROKES, type RetouchStroke } from './retouch';

function picture(width: number, height: number, pixel: (x: number, y: number) => number[]) {
  const result = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const color = pixel(x, y);
    result.set([color[0], color[1], color[2], color[3] ?? 255], (y * width + x) * 4);
  }
  return result;
}
const gray = (value: number, alpha = 255) => [value, value, value, alpha];
const at = (image: Uint8ClampedArray, width: number, x: number, y: number) => [...image.slice((y * width + x) * 4, (y * width + x) * 4 + 4)];
const stroke = (patch: Partial<RetouchStroke> = {}): RetouchStroke => ({
  ...DEFAULT_RETOUCH_BRUSH, id: 'test', mode: 'clone', feather: 0, radius: 0.1,
  source: { x: 0.2, y: 0.5 }, points: [{ x: 0.7, y: 0.5 }], ...patch,
});

describe('retouch image processing', () => {
  it('leaves unedited images unchanged and always returns a new buffer', () => {
    const image = picture(10, 10, (x, y) => [x * 20, y * 20, 80, x + y]);
    const result = applyRetouches(image, 10, 10, []);
    expect(result).toEqual(image);
    expect(result).not.toBe(image);
    expect(applyRetouches(new Uint8ClampedArray(), 0, 0, [])).toHaveLength(0);
  });

  it('copies a clean patch over a dark blemish without changing outside pixels or the input', () => {
    const image = picture(101, 101, (x, y) => Math.hypot(x - 70, y - 50) < 6 ? gray(10) : [90, 140, 180]);
    const original = image.slice();
    const result = applyRetouches(image, 101, 101, [stroke()]);
    expect(at(result, 101, 70, 50)).toEqual([90, 140, 180, 255]);
    expect(at(result, 101, 70, 70)).toEqual(at(original, 101, 70, 70));
    expect(image).toEqual(original);
  });

  it('heals a blemish by preserving sampled texture while matching the target surrounding brightness', () => {
    const image = picture(101, 101, (x, y) => {
      if (Math.hypot(x - 70, y - 50) < 5) return gray(15);
      const base = x < 45 ? 80 : 150;
      return gray(base + (y % 2 ? 12 : -12));
    });
    const clone = applyRetouches(image, 101, 101, [stroke()]);
    const healed = applyRetouches(image, 101, 101, [stroke({ mode: 'heal' })]);
    expect(at(clone, 101, 70, 50)[0]).toBe(68);
    expect(at(healed, 101, 70, 50)[0]).toBeCloseTo(138, 0);
    expect(at(healed, 101, 70, 51)[0]).toBeCloseTo(162, 0);
    expect(at(healed, 101, 70, 51)[0] - at(healed, 101, 70, 50)[0]).toBe(24);
  });

  it('samples a continuous line without gaps and preserves a stable source offset', () => {
    const image = picture(101, 101, (x) => x < 40 ? [x * 5, 100, 60] : gray(0));
    const result = applyRetouches(image, 101, 101, [stroke({ radius: 0.025, source: { x: 0.1, y: 0.5 }, points: [{ x: 0.6, y: 0.5 }, { x: 0.8, y: 0.5 }] })]);
    for (let x = 60; x <= 80; x++) expect(at(result, 101, x, 50)[0]).toBe((x - 50) * 5);
    expect(at(result, 101, 70, 60)[0]).toBe(0);
  });

  it('reads each stroke from its own snapshot instead of feeding copied pixels back into the same stroke', () => {
    const image = picture(101, 11, (x) => gray(x));
    const result = applyRetouches(image, 101, 11, [stroke({ radius: 0.05, source: { x: 0.2, y: 0.5 }, points: [{ x: 0.3, y: 0.5 }, { x: 0.7, y: 0.5 }] })]);
    expect(at(result, 101, 50, 5)[0]).toBe(40);
    expect(at(result, 101, 70, 5)[0]).toBe(60);
  });

  it('applies later strokes to the completed result of earlier strokes', () => {
    const image = picture(101, 101, (x) => x < 30 ? gray(180) : gray(30));
    const first = stroke({ source: { x: 0.2, y: 0.5 }, points: [{ x: 0.5, y: 0.5 }] });
    const second = stroke({ id: 'second', source: { x: 0.5, y: 0.5 }, points: [{ x: 0.8, y: 0.5 }] });
    expect(at(applyRetouches(image, 101, 101, [first, second]), 101, 80, 50)[0]).toBe(180);
  });

  it('honors opacity once per stroke even when stamps or duplicate points overlap', () => {
    const image = picture(101, 101, (x) => x < 40 ? gray(200) : gray(0));
    const result = applyRetouches(image, 101, 101, [stroke({ opacity: 50, points: [{ x: 0.7, y: 0.5 }, { x: 0.7, y: 0.5 }, { x: 0.71, y: 0.5 }, { x: 0.7, y: 0.5 }] })]);
    expect(at(result, 101, 70, 50)[0]).toBeCloseTo(100, 0);
    expect(applyRetouches(image, 101, 101, [stroke({ opacity: 0 })])).toEqual(image);
  });

  it('feathers the brush smoothly and leaves the exterior untouched', () => {
    const image = picture(101, 101, (x) => x < 40 ? gray(200) : gray(0));
    const result = applyRetouches(image, 101, 101, [stroke({ feather: 100 })]);
    expect(at(result, 101, 70, 50)[0]).toBe(200);
    expect(at(result, 101, 75, 50)[0]).toBeGreaterThan(90);
    expect(at(result, 101, 75, 50)[0]).toBeLessThan(110);
    expect(at(result, 101, 79, 50)[0]).toBeLessThan(10);
    expect(at(result, 101, 81, 50)[0]).toBe(0);
  });

  it('uses bilinear source sampling for fractional source offsets', () => {
    const image = picture(101, 11, (x) => gray(x));
    const result = applyRetouches(image, 101, 11, [stroke({ source: { x: 0.205, y: 0.5 }, points: [{ x: 0.7, y: 0.5 }], radius: 0.05 })]);
    expect(at(result, 101, 70, 5)[0]).toBe(20);
    expect(at(result, 101, 69, 5)[0]).toBe(69);
  });

  it('skips out-of-bounds source pixels rather than smearing the image border', () => {
    const image = picture(101, 101, (x) => gray(x * 2));
    const result = applyRetouches(image, 101, 101, [stroke({ source: { x: 0, y: 0.5 }, points: [{ x: 0.7, y: 0.5 }] })]);
    expect(at(result, 101, 65, 50)).toEqual(at(image, 101, 65, 50));
    expect(at(result, 101, 70, 50)[0]).toBe(0);
    expect(at(result, 101, 75, 50)[0]).toBe(10);
  });

  it('preserves destination alpha and ignores fully transparent samples and destinations', () => {
    const image = picture(101, 101, (x, y) => {
      if (x < 30) return gray(200, y === 50 ? 0 : 128);
      return gray(20, y === 49 ? 0 : 170);
    });
    const result = applyRetouches(image, 101, 101, [stroke()]);
    expect(at(result, 101, 70, 50)).toEqual(gray(20, 170));
    expect(at(result, 101, 70, 49)).toEqual(gray(20, 0));
    expect(at(result, 101, 70, 51)[0]).toBeCloseTo(110, 0);
    expect(at(result, 101, 70, 51)[3]).toBe(170);
  });

  it('handles edge healing and clamps invalid numeric brush settings', () => {
    const image = picture(20, 20, (x) => gray(x < 10 ? 160 : 70));
    const settings = stroke({ radius: Infinity, feather: NaN, opacity: Infinity, source: { x: -3, y: 2 }, points: [{ x: 2, y: -3 }] });
    const result = applyRetouches(image, 20, 20, [{ ...settings, mode: 'heal' }]);
    expect(result).toHaveLength(image.length);
    expect([...result].every(Number.isFinite)).toBe(true);
    expect(applyRetouches(image, 20, 20, [stroke({ radius: 99 })])).toEqual(applyRetouches(image, 20, 20, [stroke({ radius: 0.25 })]));
    expect(applyRetouches(image, 20, 20, [stroke({ radius: -5 })])).toEqual(applyRetouches(image, 20, 20, [stroke({ radius: 0.005 })]));
  });

  it('ignores malformed empty strokes, points and source locations safely', () => {
    const image = picture(10, 10, () => gray(80));
    const invalid = [
      stroke({ points: [] }),
      stroke({ points: [{ x: NaN, y: 0.5 }] }),
      stroke({ source: { x: NaN, y: 0.5 } }),
      stroke({ mode: 'invalid' as 'clone' }),
      null as unknown as RetouchStroke,
    ];
    expect(applyRetouches(image, 10, 10, invalid)).toEqual(image);
  });

  it('rejects invalid dimensions and malformed stroke collections explicitly', () => {
    const data = new Uint8ClampedArray(16);
    expect(() => applyRetouches(data, 4, 4, [])).toThrow('dimensions');
    expect(() => applyRetouches(data, 2.5, 1.6, [])).toThrow('dimensions');
    expect(() => applyRetouches(new Uint8ClampedArray(), -1, 0, [])).toThrow('dimensions');
    expect(() => applyRetouches(data, 2, 2, null as unknown as RetouchStroke[])).toThrow('strokes');
  });

  it('bounds oversized histories and input paths before processing', () => {
    const image = picture(2, 2, () => gray(80));
    expect(() => applyRetouches(image, 2, 2, Array.from({ length: MAX_RETOUCH_STROKES + 1 }, () => stroke()))).toThrow('100');
    expect(() => applyRetouches(image, 2, 2, [stroke({ points: Array.from({ length: MAX_RETOUCH_POINTS + 1 }, () => ({ x: 0.5, y: 0.5 })) })])).toThrow('points');
    const longPath = Array.from({ length: 1000 }, (_, index) => ({ x: index % 2, y: 0.5 }));
    expect(() => applyRetouches(picture(30, 30, () => gray(80)), 30, 30, [stroke({ radius: 0.005, points: longPath })])).toThrow('too long');
  });
});
