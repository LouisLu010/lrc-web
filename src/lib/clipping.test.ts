import { afterEach, describe, expect, it, vi } from 'vitest';
import { analyzeClipping, createClippingOverlay, type ClippingAnalysis, type ClippingImageData, type ClippingOptions } from './clipping';

function image(...pixels: number[][]): ClippingImageData {
  return { width: pixels.length, height: 1, data: new Uint8ClampedArray(pixels.flat()) };
}

afterEach(() => vi.unstubAllGlobals());

describe('preview clipping analysis', () => {
  it('preserves isolated extrema in a two-dimensional preview without downsampling', () => {
    const input = { width: 3, height: 2, data: new Uint8ClampedArray([
      10, 20, 30, 255, 40, 50, 60, 255, 70, 80, 90, 255,
      0, 120, 130, 255, 140, 150, 160, 255, 170, 180, 255, 255,
    ]) };
    const result = analyzeClipping(input)!;
    expect(result).toMatchObject({ width: 3, height: 2, summary: { shadows: 1, highlights: 4 } });
    expect([...result.mask]).toEqual([0, 0, 0, 1, 0, 2]);
  });

  it.each([
    { pixel: [0, 100, 100, 255], shadows: 1, highlights: 0, mask: 1 },
    { pixel: [100, 0, 100, 255], shadows: 2, highlights: 0, mask: 1 },
    { pixel: [100, 100, 0, 255], shadows: 4, highlights: 0, mask: 1 },
    { pixel: [255, 100, 100, 255], shadows: 0, highlights: 1, mask: 2 },
    { pixel: [100, 255, 100, 255], shadows: 0, highlights: 2, mask: 2 },
    { pixel: [100, 100, 255, 255], shadows: 0, highlights: 4, mask: 2 },
    { pixel: [0, 0, 0, 255], shadows: 7, highlights: 0, mask: 1 },
    { pixel: [255, 255, 255, 255], shadows: 0, highlights: 7, mask: 2 },
    { pixel: [0, 255, 0, 255], shadows: 5, highlights: 2, mask: 3 },
  ])('detects each channel independently in $pixel', ({ pixel, shadows, highlights, mask }) => {
    const result = analyzeClipping(image(pixel))!;
    expect(result.summary).toEqual({ shadows, highlights });
    expect([...result.mask]).toEqual([mask]);
  });

  it('accumulates channel flags across different pixels without requiring black or white pixels', () => {
    const result = analyzeClipping(image(
      [0, 50, 60, 255], [50, 0, 60, 255], [50, 60, 0, 255],
      [255, 50, 60, 255], [50, 255, 60, 255], [50, 60, 255, 255],
    ))!;
    expect(result.summary).toEqual({ shadows: 7, highlights: 7 });
    expect([...result.mask]).toEqual([1, 1, 1, 2, 2, 2]);
  });

  it('does not treat near-extreme channels or the opaque alpha channel as clipping', () => {
    const result = analyzeClipping(image([1, 254, 128, 255], [254, 1, 127, 255]))!;
    expect(result.summary).toEqual({ shadows: 0, highlights: 0 });
    expect([...result.mask]).toEqual([0, 0]);
  });

  it.each([0, 1, 128, 254])('excludes alpha %s from masks and summary', alpha => {
    const result = analyzeClipping(image([0, 255, 0, alpha], [100, 100, 255, 255]))!;
    expect(result.summary).toEqual({ shadows: 0, highlights: 4 });
    expect([...result.mask]).toEqual([0, 2]);
  });

  it('distinguishes a valid fully transparent preview from failure', () => {
    const result = analyzeClipping(image([0, 0, 0, 0], [255, 255, 255, 128]))!;
    expect(result).not.toBeNull();
    expect(result.summary).toEqual({ shadows: 0, highlights: 0 });
    expect([...result.mask]).toEqual([0, 0]);
  });

  it.each([
    { width: 0, height: 1 }, { width: 1, height: 0 },
    { width: -1, height: 1 }, { width: 1, height: -1 },
    { width: 1.5, height: 1 }, { width: 1, height: 1.5 },
    { width: NaN, height: 1 }, { width: 1, height: Infinity },
    { width: Number.MAX_SAFE_INTEGER + 1, height: 1 },
    { width: 1, height: Number.MAX_SAFE_INTEGER + 1 },
    { width: 32_000_001, height: 1 }, { width: 8000, height: 4001 },
    { width: Number.MAX_SAFE_INTEGER, height: Number.MAX_SAFE_INTEGER },
  ])('rejects invalid dimensions or more than 32 MP: %j', dimensions => {
    expect(analyzeClipping({ ...dimensions, data: new Uint8ClampedArray(4) })).toBeNull();
  });

  it('accepts exactly 32 MP and rejects one extra pixel even with a correctly sized buffer', () => {
    const data = new Uint8ClampedArray(32_000_001 * 4);
    data.set([0, 100, 100, 255], 0);
    data.set([100, 100, 255, 255], (32_000_000 - 1) * 4);
    const result = analyzeClipping({ width: 8000, height: 4000, data: data.subarray(0, 32_000_000 * 4) })!;
    expect(result.mask.length).toBe(32_000_000);
    expect(result.mask[0]).toBe(1); expect(result.mask[31_999_999]).toBe(2);
    expect(result.summary).toEqual({ shadows: 1, highlights: 4 });
    expect(analyzeClipping({ width: 32_000_001, height: 1, data })).toBeNull();
  });

  it.each([0, 3, 5, 7, 9])('rejects a %s-byte buffer for a two-pixel preview', length => {
    expect(analyzeClipping({ width: 2, height: 1, data: new Uint8ClampedArray(length) })).toBeNull();
  });

  it.each([
    { data: null }, { data: undefined }, { data: [0, 0, 0, 255] },
    { data: new Uint8Array([0, 0, 0, 255]) },
    { data: new Float32Array([0, 0, 0, 255]) },
    { data: { length: 4, 0: 0, 1: 0, 2: 0, 3: 255 } },
  ])('rejects non-ImageData byte buffers: $data', ({ data }) => {
    expect(analyzeClipping({ width: 1, height: 1, data } as unknown as ClippingImageData)).toBeNull();
  });

  it('rejects missing images and inaccessible pixel data without fabricating black', () => {
    expect(analyzeClipping(null)).toBeNull(); expect(analyzeClipping(undefined)).toBeNull();
    const unreadable = { width: 1, height: 1, get data(): Uint8ClampedArray { throw new Error('Unreadable preview.'); } };
    expect(analyzeClipping(unreadable)).toBeNull();
  });

  it('returns null when the independent mask cannot be allocated', () => {
    const input = image([0, 0, 0, 255]);
    vi.stubGlobal('Uint8Array', class { constructor() { throw new RangeError('Allocation failed.'); } });
    expect(analyzeClipping(input)).toBeNull();
  });

  it('does not mutate or retain the input pixels', () => {
    const input = Object.freeze(image([0, 128, 255, 255], [100, 100, 100, 255]));
    const original = input.data.slice();
    const result = analyzeClipping(input)!;
    expect(input.data).toEqual(original);
    input.data.fill(255);
    expect([...result.mask]).toEqual([3, 0]);
    expect(result.summary).toEqual({ shadows: 1, highlights: 4 });
    result.mask.fill(0);
    expect(input.data).toEqual(new Uint8ClampedArray(8).fill(255));
  });

  it('reads only the supplied typed-array view, excluding adjacent buffer bytes', () => {
    const backing = new Uint8ClampedArray([0, 0, 0, 255, 100, 100, 100, 255, 255, 255, 255, 255]);
    const result = analyzeClipping({ width: 1, height: 1, data: backing.subarray(4, 8) })!;
    expect([...result.mask]).toEqual([0]); expect(result.summary).toEqual({ shadows: 0, highlights: 0 });
  });
});

describe('clipping preview overlay', () => {
  const analysis = (): ClippingAnalysis => analyzeClipping(image(
    [100, 100, 100, 255], [0, 100, 100, 255], [100, 255, 100, 255], [0, 255, 100, 255], [0, 255, 0, 0],
  ))!;
  const transparent = [0, 0, 0, 0]; const blue = [0, 0, 255, 255]; const red = [255, 0, 0, 255];

  it.each([
    { shadows: false, highlights: false, expected: [transparent, transparent, transparent, transparent, transparent] },
    { shadows: true, highlights: false, expected: [transparent, blue, transparent, blue, transparent] },
    { shadows: false, highlights: true, expected: [transparent, transparent, red, red, transparent] },
    { shadows: true, highlights: true, expected: [transparent, blue, red, red, transparent] },
  ])('renders independent flags shadows=$shadows highlights=$highlights with red overlap priority', ({ shadows, highlights, expected }) => {
    const result = createClippingOverlay(analysis(), { shadows, highlights });
    expect(result).toBeInstanceOf(Uint8ClampedArray);
    expect([...result]).toEqual(expected.flat());
  });

  it('keeps row-major pixel positions and creates a fresh transparent buffer for every call', () => {
    const input = analyzeClipping({ width: 2, height: 2, data: new Uint8ClampedArray([
      0, 100, 100, 255, 100, 100, 100, 255,
      100, 255, 100, 255, 100, 100, 100, 255,
    ]) })!;
    const first = createClippingOverlay(input, { shadows: true, highlights: true });
    expect([...first]).toEqual([...blue, ...transparent, ...red, ...transparent]);
    first.fill(255);
    const second = createClippingOverlay(input, { shadows: false, highlights: false });
    expect([...second]).toEqual(Array(16).fill(0)); expect(second).not.toBe(first);
  });

  it('does not mutate the analysis, mask, summary, or options', () => {
    const input = analysis(); const originalMask = input.mask.slice();
    Object.freeze(input); Object.freeze(input.summary);
    const options = Object.freeze({ shadows: true, highlights: true });
    const output = createClippingOverlay(input, options); output.fill(0);
    expect(input.mask).toEqual(originalMask); expect(input.summary).toEqual({ shadows: 1, highlights: 2 });
    expect(options).toEqual({ shadows: true, highlights: true });
  });

  it.each([
    { width: 0 }, { height: 0 }, { width: 1.5 }, { height: NaN },
    { width: 32_000_001 }, { mask: new Uint8Array(0) }, { mask: new Uint8Array(6) },
    { mask: new Uint8ClampedArray(5) }, { mask: [0, 1, 2, 3, 0] },
    { mask: new Uint8Array([0, 1, 2, 3, 4]) },
  ])('rejects invalid analysis without returning a misleading overlay: %j', patch => {
    expect(() => createClippingOverlay({ ...analysis(), ...patch } as ClippingAnalysis, { shadows: true, highlights: true })).toThrow('Invalid clipping analysis.');
  });

  it('rejects a missing analysis', () => {
    expect(() => createClippingOverlay(null as unknown as ClippingAnalysis, { shadows: true, highlights: true })).toThrow('Invalid clipping analysis.');
  });

  it.each([null, undefined, {}, { shadows: true }, { shadows: 1, highlights: true }, { shadows: false, highlights: 'true' }])('rejects invalid options %j', options => {
    expect(() => createClippingOverlay(analysis(), options as unknown as ClippingOptions)).toThrow('Invalid clipping options.');
  });

  it('propagates overlay allocation failure for the UI to clear the warning', () => {
    const input = analysis();
    vi.stubGlobal('Uint8ClampedArray', class { constructor() { throw new RangeError('Allocation failed.'); } });
    expect(() => createClippingOverlay(input, { shadows: true, highlights: true })).toThrow('Allocation failed.');
  });
});
