import { describe, expect, it } from 'vitest';
import { applyNoiseReduction, applySharpening, defaultDetailSettings, hasNoiseReduction } from './detail';

const image = (width: number, height: number, pixel: (x: number, y: number) => number[]) => new Uint8ClampedArray(Array.from({ length: width * height }, (_, index) => pixel(index % width, Math.floor(index / width))).flat());
const luma = (data: Uint8ClampedArray, index: number) => data[index] * 0.2126 + data[index + 1] * 0.7152 + data[index + 2] * 0.0722;
function variance(data: Uint8ClampedArray) {
  const values = Array.from({ length: data.length / 4 }, (_, index) => luma(data, index * 4));
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  return values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length;
}
function colorEnergy(data: Uint8ClampedArray) {
  let total = 0;
  for (let index = 0; index < data.length; index += 4) total += (data[index] - data[index + 1]) ** 2 + (data[index + 2] - data[index + 1]) ** 2;
  return total / (data.length / 4);
}
const grayNoise = () => image(17, 17, (x, y) => { const value = 128 + ((x * 73 + y * 37) % 41) - 20; return [value, value, value, 255]; });
const colorNoise = () => image(17, 17, (x, y) => { const value = ((x * 73 + y * 37) % 41) - 20; return [128 + value, 128 - Math.round(value * 0.2126 / 0.7152), 128, 255]; });

describe('manual noise reduction', () => {
  it('provides independent defaults and detects only active finite noise amounts', () => {
    const first = defaultDetailSettings(); first.colorNoise = 80;
    expect(defaultDetailSettings().colorNoise).toBe(0);
    expect(hasNoiseReduction()).toBe(false);
    expect(hasNoiseReduction({ sharpeningDetail: 100, colorNoise: NaN, luminanceNoise: -2 })).toBe(false);
    expect(hasNoiseReduction({ luminanceNoise: 0.1 })).toBe(true);
    expect(hasNoiseReduction(first)).toBe(true);
  });
  it('returns independent byte-identical data for neutral, empty and invalid amounts', () => {
    const source = grayNoise(); const result = applyNoiseReduction(source, 17, 17);
    expect(result).toEqual(source); expect(result).not.toBe(source);
    expect(applyNoiseReduction(source, 17, 17, { luminanceNoise: NaN, colorNoise: -50 })).toEqual(source);
    expect(applyNoiseReduction(new Uint8ClampedArray(), 0, 0, { colorNoise: 100 })).toHaveLength(0);
  });
  it('reduces deterministic luminance noise without inventing color or mutating input', () => {
    const source = grayNoise(); const original = source.slice();
    const result = applyNoiseReduction(source, 17, 17, { luminanceNoise: 100 });
    expect(variance(result)).toBeLessThan(variance(source) * 0.5);
    expect(colorEnergy(result)).toBe(0); expect(source).toEqual(original);
    expect(applyNoiseReduction(source, 17, 17, { luminanceNoise: 100 })).toEqual(result);
  });
  it('retains more luminance texture when detail or contrast protection increases', () => {
    const source = grayNoise();
    const smooth = applyNoiseReduction(source, 17, 17, { luminanceNoise: 100, luminanceDetail: 0 });
    const detailed = applyNoiseReduction(source, 17, 17, { luminanceNoise: 100, luminanceDetail: 100 });
    const contrast = applyNoiseReduction(source, 17, 17, { luminanceNoise: 100, luminanceDetail: 0, luminanceContrast: 100 });
    expect(variance(detailed)).toBeGreaterThan(variance(smooth));
    expect(variance(contrast)).toBeGreaterThan(variance(smooth));
  });
  it('reduces chroma speckles while preserving local luminance', () => {
    const source = colorNoise(); const result = applyNoiseReduction(source, 17, 17, { colorNoise: 100 });
    expect(colorEnergy(result)).toBeLessThan(colorEnergy(source) * 0.5);
    for (let index = 0; index < source.length; index += 4) expect(Math.abs(luma(source, index) - luma(result, index))).toBeLessThan(1.5);
  });
  it('uses color detail to protect edges and smoothness to control neighborhood reach', () => {
    const source = colorNoise();
    const smooth = applyNoiseReduction(source, 17, 17, { colorNoise: 100, colorDetail: 0, colorSmoothness: 100 });
    const detailed = applyNoiseReduction(source, 17, 17, { colorNoise: 100, colorDetail: 100, colorSmoothness: 100 });
    const local = applyNoiseReduction(source, 17, 17, { colorNoise: 100, colorDetail: 0, colorSmoothness: 0 });
    expect(colorEnergy(detailed)).toBeGreaterThan(colorEnergy(smooth));
    expect(colorEnergy(local)).toBeGreaterThan(colorEnergy(smooth));
  });
  it.each([[15, 35], [65, 85]])('changes color smoothing continuously between %i and %i', (lower, higher) => {
    const source = colorNoise();
    const a = applyNoiseReduction(source, 17, 17, { colorNoise: 100, colorDetail: 0, colorSmoothness: lower });
    const b = applyNoiseReduction(source, 17, 17, { colorNoise: 100, colorDetail: 0, colorSmoothness: higher });
    expect(colorEnergy(b)).toBeLessThan(colorEnergy(a)); expect(a).not.toEqual(b);
  });
  it('keeps a strong tonal boundary and flat colors intact', () => {
    const source = image(12, 7, x => x < 6 ? [25, 25, 25, 255] : [230, 230, 230, 255]);
    const result = applyNoiseReduction(source, 12, 7, { luminanceNoise: 100, luminanceDetail: 100, colorNoise: 100, colorDetail: 100 });
    expect(result).toEqual(source);
    const flat = image(5, 5, () => [80, 120, 160, 255]);
    expect(applyNoiseReduction(flat, 5, 5, { luminanceNoise: 100, colorNoise: 100 })).toEqual(flat);
  });
  it.each([[1, 1], [1, 7], [7, 1], [2, 2]])('handles narrow %i × %i images and preserves alpha', (width, height) => {
    const source = image(width, height, (x, y) => [80 + x * 10, 120 - y * 5, 160, (x + y) % 2 ? 60 : 255]);
    const result = applyNoiseReduction(source, width, height, { luminanceNoise: 100, colorNoise: 100 });
    expect(result).toHaveLength(source.length);
    for (let index = 3; index < source.length; index += 4) expect(result[index]).toBe(source[index]);
  });
  it('does not let hidden transparent RGB contaminate visible pixels', () => {
    const first = image(5, 5, (x, y) => x === 2 && y === 2 ? [100, 120, 140, 180] : [255, 0, 200, 0]);
    const second = image(5, 5, (x, y) => x === 2 && y === 2 ? [100, 120, 140, 180] : [0, 255, 0, 0]);
    const settings = { luminanceNoise: 100, colorNoise: 100 };
    const a = applyNoiseReduction(first, 5, 5, settings); const b = applyNoiseReduction(second, 5, 5, settings);
    expect(a.slice(48, 52)).toEqual(b.slice(48, 52)); expect(a).toEqual(first); expect(b).toEqual(second);
  });
});

describe('manual sharpening', () => {
  it('retains the legacy four-neighbor result with default radius, detail and mask', () => {
    const source = image(5, 5, (x, y) => [80 + x * 6 + (x === 2 && y === 2 ? 30 : 0), 120 + y * 7, 90 + ((x * y * 17) % 50), 255]);
    const expected = source.slice();
    for (let y = 1; y < 4; y++) for (let x = 1; x < 4; x++) {
      const index = (y * 5 + x) * 4;
      for (let channel = 0; channel < 3; channel++) {
        const mean = (source[index - 4 + channel] + source[index + 4 + channel] + source[index - 20 + channel] + source[index + 20 + channel]) / 4;
        expected[index + channel] = source[index + channel] + (source[index + channel] - mean) * 0.7 * 1.5;
      }
    }
    expect(applySharpening(source, 5, 5, 70)).toEqual(expected);
    expect(applySharpening(source, 5, 5, 70, defaultDetailSettings())).toEqual(expected);
  });
  it('changes edge width with radius and keeps stronger texture with higher detail', () => {
    const source = image(15, 9, (x, y) => { const value = x < 7 ? 85 + (y % 2) * 3 : 165 + (y % 2) * 3; return [value, value, value, 255]; });
    const small = applySharpening(source, 15, 9, 70, { sharpeningRadius: 0.5, sharpeningDetail: 50 });
    const wide = applySharpening(source, 15, 9, 70, { sharpeningRadius: 3, sharpeningDetail: 50 });
    expect(small).not.toEqual(wide); expect(wide).not.toEqual(source);
    const noise = grayNoise();
    expect(variance(applySharpening(noise, 17, 17, 70, { sharpeningDetail: 100 }))).toBeGreaterThan(variance(applySharpening(noise, 17, 17, 70, { sharpeningDetail: 0 })));
  });
  it('masks flat texture while allowing strong edge sharpening', () => {
    const source = image(13, 7, (x, y) => { const value = (x < 6 ? 70 : 190) + ((x + y) % 2) * 3; return [value, value, value, 255]; });
    const masked = applySharpening(source, 13, 7, 80, { sharpeningDetail: 100, sharpeningMasking: 100 });
    const open = applySharpening(source, 13, 7, 80, { sharpeningDetail: 100, sharpeningMasking: 0 });
    expect(masked.slice((3 * 13 + 2) * 4, (3 * 13 + 2) * 4 + 4)).toEqual(source.slice((3 * 13 + 2) * 4, (3 * 13 + 2) * 4 + 4));
    expect(open).not.toEqual(masked);
    expect(masked[(3 * 13 + 5) * 4]).toBeLessThan(source[(3 * 13 + 5) * 4]);
  });
  it.each([{}, { sharpeningRadius: 2, sharpeningDetail: 70 }])('preserves flat regions, hidden pixels and alpha: %j', settings => {
    const source = image(5, 5, (x, y) => x === 2 && y === 2 ? [255, 0, 0, 0] : [80, 120, 160, (x + y) % 2 ? 50 : 255]);
    expect(applySharpening(source, 5, 5, 100, settings)).toEqual(source);
    const invisible = image(3, 3, (x, y) => x === 1 && y === 1 ? [80, 120, 160, 255] : [255, 0, 255, 0]);
    expect(applySharpening(invisible, 3, 3, 100, settings)).toEqual(invisible);
  });
  it.each([[1, 1], [1, 7], [7, 1], [2, 2]])('handles %i × %i images and neutral/invalid amounts', (width, height) => {
    const source = image(width, height, (x, y) => [50 + x * 10, 120 + y * 10, 160, 170]);
    expect(applySharpening(source, width, height, 0, { sharpeningRadius: 3 })).toEqual(source);
    expect(applySharpening(source, width, height, NaN)).toEqual(source);
    const result = applySharpening(source, width, height, 150, { sharpeningRadius: 3, sharpeningDetail: 100 });
    for (let index = 3; index < source.length; index += 4) expect(result[index]).toBe(source[index]);
  });
});

describe('detail input boundaries', () => {
  it.each([applyNoiseReduction, (data: Uint8ClampedArray, width: number, height: number) => applySharpening(data, width, height, 100)])('rejects inconsistent dimensions and oversized empty images', operation => {
    expect(() => operation(new Uint8ClampedArray(4), 2, 1)).toThrow('dimensions');
    expect(() => operation(new Uint8ClampedArray(), -1, 0)).toThrow('dimensions');
    expect(() => operation(new Uint8ClampedArray(), 1.5, 0)).toThrow('dimensions');
    expect(() => operation(new Uint8ClampedArray(), 20000, 0)).toThrow('16384');
  });
});
