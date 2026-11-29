// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Crop } from '../types';
import { TransformPanel } from '../components/TransformPanel';
import { defaultPerspective, hasPerspective, warpPerspective, type PerspectiveSettings } from './perspective';

const rgba = (...pixels: number[][]) => new Uint8ClampedArray(pixels.flatMap((pixel) => [...pixel.slice(0, 3), pixel[3] ?? 255]));
const settings = (patch: Partial<PerspectiveSettings> = {}) => ({ ...defaultPerspective(), ...patch });
const pixelAt = (data: Uint8ClampedArray, width: number, x: number, y: number) => [...data.slice((y * width + x) * 4, (y * width + x + 1) * 4)];

function coordinateImage(width: number, height: number): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    data.set([Math.round(x / Math.max(1, width - 1) * 240), Math.round(y / Math.max(1, height - 1) * 240), 100, 255], (y * width + x) * 4);
  }
  return data;
}

describe('manual perspective settings', () => {
  it('returns independent neutral settings and detects active transforms', () => {
    expect(defaultPerspective()).toEqual({ vertical: 0, horizontal: 0, aspect: 0, scale: 100, offsetX: 0, offsetY: 0 });
    expect(defaultPerspective()).not.toBe(defaultPerspective());
    expect(hasPerspective()).toBe(false);
    expect(hasPerspective(null)).toBe(false);
    expect(hasPerspective({})).toBe(false);
    expect(hasPerspective(defaultPerspective())).toBe(false);
    for (const patch of [{ vertical: 1 }, { horizontal: 1 }, { aspect: 1 }, { scale: 101 }, { offsetX: 1 }, { offsetY: 1 }]) expect(hasPerspective(patch)).toBe(true);
    expect(hasPerspective({ vertical: NaN, horizontal: Infinity, scale: NaN })).toBe(false);
  });
});

describe('inverse perspective sampling', () => {
  it('preserves every neutral pixel exactly including hidden RGB and never changes the input', () => {
    const source = rgba([10, 20, 30], [40, 50, 60, 100], [70, 80, 90, 0], [100, 110, 120, 254]);
    const original = source.slice();
    const result = warpPerspective(source, 2, 2, 2, 2, settings());
    expect(result).toEqual(original);
    expect(result).not.toBe(source);
    expect(source).toEqual(original);
    warpPerspective(source, 2, 2, 2, 2, settings({ vertical: 60, aspect: 20 }));
    expect(source).toEqual(original);
  });

  it('samples the center crop from the output frame rather than scaling its coordinates twice', () => {
    const source = coordinateImage(4, 4);
    const cropped = warpPerspective(source, 4, 4, 2, 2, settings(), { x: 0.25, y: 0.25, width: 0.5, height: 0.5 });
    expect(pixelAt(cropped, 2, 0, 0)).toEqual(pixelAt(source, 4, 1, 1));
    expect(pixelAt(cropped, 2, 1, 1)).toEqual(pixelAt(source, 4, 2, 2));
  });

  it('bilinearly averages color when resizing without a transform', () => {
    const source = rgba([0, 0, 0], [200, 0, 0], [0, 200, 0], [200, 200, 200]);
    expect(warpPerspective(source, 2, 2, 1, 1, settings())).toEqual(rgba([100, 100, 50]));
  });

  it('interpolates premultiplied alpha without bleeding hidden transparent colors', () => {
    const source = rgba([255, 0, 0, 0], [0, 0, 255, 255]);
    expect(warpPerspective(source, 2, 1, 1, 1, settings())).toEqual(rgba([0, 0, 255, 128]));
    const partial = rgba([255, 0, 0, 64], [0, 0, 255, 192]);
    expect(warpPerspective(partial, 2, 1, 1, 1, settings())).toEqual(rgba([64, 0, 191, 128]));
  });

  it('returns transparent black for entirely invisible samples', () => {
    const source = rgba([120, 30, 10, 0], [30, 200, 50, 0]);
    expect(warpPerspective(source, 2, 1, 1, 1, settings())).toEqual(new Uint8ClampedArray(4));
  });

  it('translates by frame percentage with transparent uncovered pixels', () => {
    const source = rgba([255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 255]);
    const right = warpPerspective(source, 4, 1, 4, 1, settings({ offsetX: 25 }));
    expect(right).toEqual(rgba([0, 0, 0, 0], [255, 0, 0], [0, 255, 0], [0, 0, 255]));
    const down = warpPerspective(source, 1, 4, 1, 4, settings({ offsetY: 25 }));
    expect(down).toEqual(right);
    const left = warpPerspective(source, 4, 1, 4, 1, settings({ offsetX: -25 }));
    expect(left).toEqual(rgba([0, 255, 0], [0, 0, 255], [255, 255, 255], [0, 0, 0, 0]));
  });

  it('keeps transformed edges colored correctly while mixing them with transparent space', () => {
    const source = rgba([0, 160, 240]);
    expect(warpPerspective(source, 1, 1, 1, 1, settings({ offsetX: 50 }))).toEqual(rgba([0, 160, 240, 128]));
    expect(warpPerspective(source, 1, 1, 1, 1, settings({ offsetY: -50 }))).toEqual(rgba([0, 160, 240, 128]));
    expect(warpPerspective(source, 1, 1, 1, 1, settings({ offsetX: -50, offsetY: 50 }))).toEqual(rgba([0, 160, 240, 64]));
  });

  it('zooms around the center and adjusts aspect in opposite axis directions', () => {
    const source = coordinateImage(9, 9);
    const zoomed = warpPerspective(source, 9, 9, 9, 9, settings({ scale: 200 }));
    expect(pixelAt(zoomed, 9, 4, 4)).toEqual(pixelAt(source, 9, 4, 4));
    expect(pixelAt(zoomed, 9, 2, 2)).toEqual(pixelAt(source, 9, 3, 3));
    const wide = warpPerspective(source, 9, 9, 9, 9, settings({ aspect: 100 }));
    expect(pixelAt(wide, 9, 2, 3)).toEqual(pixelAt(source, 9, 3, 2));
    const narrow = warpPerspective(source, 9, 9, 9, 9, settings({ aspect: -100 }));
    expect(pixelAt(narrow, 9, 3, 2)).toEqual(pixelAt(source, 9, 2, 3));
  });

  it('applies vertical keystone across rows while leaving the center stationary', () => {
    const source = coordinateImage(21, 21);
    const result = warpPerspective(source, 21, 21, 21, 21, settings({ vertical: 80 }));
    expect(pixelAt(result, 21, 10, 10)).toEqual(pixelAt(source, 21, 10, 10));
    expect(pixelAt(result, 21, 15, 5)[0]).toBeLessThan(pixelAt(source, 21, 15, 5)[0]);
    expect(pixelAt(result, 21, 15, 15)[0]).toBeGreaterThan(pixelAt(source, 21, 15, 15)[0]);
    const reverse = warpPerspective(source, 21, 21, 21, 21, settings({ vertical: -80 }));
    expect(pixelAt(reverse, 21, 15, 5)[0]).toBeGreaterThan(pixelAt(source, 21, 15, 5)[0]);
  });

  it('applies horizontal keystone across columns independently of vertical controls', () => {
    const source = coordinateImage(21, 21);
    const result = warpPerspective(source, 21, 21, 21, 21, settings({ horizontal: 80 }));
    expect(pixelAt(result, 21, 10, 10)).toEqual(pixelAt(source, 21, 10, 10));
    expect(pixelAt(result, 21, 5, 15)[1]).toBeLessThan(pixelAt(source, 21, 5, 15)[1]);
    expect(pixelAt(result, 21, 15, 15)[1]).toBeGreaterThan(pixelAt(source, 21, 15, 15)[1]);
  });

  it('composes output cropping after keystone, offset, and scaling', () => {
    const source = coordinateImage(12, 8);
    const transform = settings({ vertical: 35, horizontal: -20, aspect: 12, scale: 130, offsetX: 5, offsetY: -3 });
    const full = warpPerspective(source, 12, 8, 12, 8, transform);
    const cropped = warpPerspective(source, 12, 8, 6, 4, transform, { x: 0.25, y: 0.25, width: 0.5, height: 0.5 });
    for (let y = 0; y < 4; y++) for (let x = 0; x < 6; x++) {
      expect(pixelAt(cropped, 6, x, y)).toEqual(pixelAt(full, 12, x + 3, y + 2));
    }
  });

  it('treats nonfinite controls as defaults and bounds extreme parameters', () => {
    const source = coordinateImage(6, 4);
    expect(warpPerspective(source, 6, 4, 6, 4, settings({ vertical: NaN, horizontal: Infinity, aspect: NaN, scale: NaN, offsetX: -Infinity }))).toEqual(source);
    const extreme = settings({ vertical: 1000, horizontal: -1000, aspect: 1000, scale: -10, offsetX: 1000, offsetY: -1000 });
    const bounded = settings({ vertical: 100, horizontal: -100, aspect: 100, scale: 25, offsetX: 100, offsetY: -100 });
    expect(warpPerspective(source, 6, 4, 6, 4, extreme)).toEqual(warpPerspective(source, 6, 4, 6, 4, bounded));
  });

  it('handles projective horizons safely without mirrored pixels or NaN', () => {
    const source = coordinateImage(9, 9);
    const result = warpPerspective(source, 9, 9, 9, 9, settings({ vertical: 100, horizontal: 100, scale: 25, offsetX: -100, offsetY: -100 }));
    expect(result).toEqual(new Uint8ClampedArray(9 * 9 * 4));
  });

  it('rejects invalid dimensions, mismatched buffers, and excessive allocations', () => {
    const source = rgba([0, 0, 0]);
    for (const [width, height] of [[0, 1], [1, 0], [-1, 1], [1.5, 1], [NaN, 1], [Infinity, 1]]) {
      expect(() => warpPerspective(source, width, height, 1, 1, settings())).toThrow('dimensions');
      expect(() => warpPerspective(source, 1, 1, width, height, settings())).toThrow('dimensions');
    }
    expect(() => warpPerspective(source, 2, 1, 1, 1, settings())).toThrow('buffer');
    expect(() => warpPerspective(source, 1, 1, 8000, 5000, settings())).toThrow('32 megapixels');
    expect(() => warpPerspective(source, 1, 1, 17000, 1, settings())).toThrow('16384');
    expect(() => warpPerspective(source, 17000, 1, 1, 1, settings())).toThrow('16384');
  });

  it.each([
    { x: -0.1, y: 0, width: 1, height: 1 },
    { x: 0, y: -0.1, width: 1, height: 1 },
    { x: 0, y: 0, width: 0, height: 1 },
    { x: 0, y: 0, width: 1, height: -1 },
    { x: 0.5, y: 0, width: 0.6, height: 1 },
    { x: 0, y: 0.5, width: 1, height: 0.6 },
    { x: NaN, y: 0, width: 1, height: 1 },
  ])('rejects an invalid output crop: %j', (crop: Crop) => {
    expect(() => warpPerspective(rgba([0, 0, 0]), 1, 1, 1, 1, settings(), crop)).toThrow('crop');
  });
});

describe('manual transform panel', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('exposes six manual controls, sends edit labels, and resets to neutral values', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const onChange = vi.fn();
    try {
      await act(async () => { root.render(createElement(TransformPanel, { value: settings({ vertical: 20 }), onChange })); });
      expect(host.querySelectorAll('input[type="range"]')).toHaveLength(0);
      await act(async () => { (host.querySelector('.panel-toggle') as HTMLButtonElement).click(); });
      expect(host.querySelectorAll('input[type="range"]')).toHaveLength(6);
      expect(host.textContent).toContain('透明边缘');
      expect(host.textContent).not.toContain('Upright');
      await act(async () => { host.querySelector('label[for="slider-垂直透视"]')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); });
      expect(onChange).toHaveBeenCalledWith(settings(), '垂直透视', { kind: 'paths', paths: ['perspective.vertical'] });
      await act(async () => { (host.querySelector('[aria-label="重置透视变换"]') as HTMLButtonElement).click(); });
      expect(onChange).toHaveBeenLastCalledWith(settings(), '重置透视变换', { kind: 'paths', paths: ['perspective'] });
      await act(async () => { root.render(createElement(TransformPanel, { value: settings(), onChange })); });
      expect((host.querySelector('[aria-label="重置透视变换"]') as HTMLButtonElement).disabled).toBe(false);
      expect((host.querySelector('[aria-label="变换缩放"]') as HTMLInputElement).value).toBe('100');
    } finally {
      await act(async () => { root.unmount(); });
      host.remove();
    }
  });
});
