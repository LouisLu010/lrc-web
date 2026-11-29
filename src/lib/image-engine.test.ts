import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EditSettings, Photo } from '../types';
import { defaultEdits } from './defaults';
import { computeHistogram, exportPhoto, loadImage, processPixels, renderPhoto, suggestAutoEdits } from './image-engine';

const rgba = (...values: number[][]) => new Uint8ClampedArray(values.flatMap((value) => [...value.slice(0, 3), value[3] ?? 255]));
const process = (data: Uint8ClampedArray, changes: Partial<EditSettings>, width = data.length / 4, height = 1) => processPixels(data, width, height, { ...defaultEdits(), ...changes });

describe('pixel processing', () => {
  it('preserves every channel byte and never mutates the original with neutral settings', () => {
    const source = new Uint8ClampedArray(256 * 4);
    for (let i = 0; i < 256; i++) source.set([i, 255 - i, (i * 37) % 256, i], i * 4);
    const original = source.slice();
    const result = process(source, {});
    expect(result).toEqual(original);
    expect(source).toEqual(original);
    expect(result).not.toBe(source);
  });

  it('rejects inconsistent and invalid dimensions', () => {
    expect(() => processPixels(rgba([0, 0, 0]), 2, 1, defaultEdits())).toThrow('dimensions');
    expect(() => processPixels(rgba([0, 0, 0]), 0.5, 2, defaultEdits())).toThrow('dimensions');
    expect(() => processPixels(new Uint8ClampedArray(), -1, 0, defaultEdits())).toThrow('dimensions');
    expect(processPixels(new Uint8ClampedArray(), 0, 0, defaultEdits())).toHaveLength(0);
  });

  it('raises and lowers exposure while retaining alpha and the original', () => {
    const source = rgba([90, 130, 180, 170]);
    expect(process(source, { exposure: 1 })[0]).toBeGreaterThan(90);
    expect(process(source, { exposure: -1 })[2]).toBeLessThan(180);
    expect(process(source, { exposure: 1 })[3]).toBe(170);
    expect(source).toEqual(rgba([90, 130, 180, 170]));
  });

  it('does not change hidden color bytes of a fully transparent pixel', () => {
    expect(process(rgba([100, 125, 150, 0]), { exposure: 2, temperature: 50 })).toEqual(rgba([100, 125, 150, 0]));
  });

  it('increases tonal separation with contrast', () => {
    const result = process(rgba([60, 60, 60], [200, 200, 200]), { contrast: 50 });
    expect(result[0]).toBeLessThan(60);
    expect(result[4]).toBeGreaterThan(200);
  });

  it('weights shadows toward dark pixels and highlights toward bright pixels', () => {
    const source = rgba([50, 50, 50], [200, 200, 200]);
    const shadows = process(source, { shadows: 50 });
    const highlights = process(source, { highlights: -50 });
    expect(shadows[0] - 50).toBeGreaterThan(shadows[4] - 200);
    expect(200 - highlights[4]).toBeGreaterThan(50 - highlights[0]);
  });

  it('moves white and black points independently', () => {
    const source = rgba([25, 25, 25], [230, 230, 230]);
    const whites = process(source, { whites: 50 });
    const blacks = process(source, { blacks: 50 });
    expect(whites[4] - 230).toBeGreaterThan(whites[0] - 25);
    expect(blacks[0] - 25).toBeGreaterThan(blacks[4] - 230);
  });

  it('warms neutrals and can shift them toward magenta', () => {
    const warm = process(rgba([120, 120, 120]), { temperature: 60 });
    const magenta = process(rgba([120, 120, 120]), { tint: 60 });
    expect(warm[0]).toBeGreaterThan(warm[2]);
    expect(magenta[0]).toBeGreaterThan(magenta[1]);
    expect(magenta[2]).toBeGreaterThan(magenta[1]);
  });

  it('removes all color at saturation -100 and in monochrome mode', () => {
    for (const settings of [{ saturation: -100 }, { monochrome: true }]) {
      const result = process(rgba([190, 120, 40]), settings);
      expect(result[0]).toBe(result[1]);
      expect(result[1]).toBe(result[2]);
    }
  });

  it('increases muted color separation with vibrance', () => {
    const result = process(rgba([150, 130, 110]), { vibrance: 70 });
    expect(result[0] - result[2]).toBeGreaterThan(40);
  });

  it('applies a custom curve and handles duplicate or invalid curve points safely', () => {
    const lift = process(rgba([100, 100, 100]), { curve: [{ x: 0, y: 0.2 }, { x: 1, y: 1 }] });
    expect(lift[0]).toBeGreaterThan(100);
    const duplicate = process(rgba([100, 100, 100]), { curve: [{ x: 0, y: 0 }, { x: 0, y: 0.2 }, { x: 1, y: 1 }, { x: NaN, y: 0 }] });
    expect(duplicate).toEqual(lift);
    const constant = process(rgba([100, 160, 200]), { curve: [{ x: 0.5, y: 0.3 }] });
    expect(constant[0]).toBe(constant[1]);
    expect(constant[1]).toBe(constant[2]);
    const missing = process(rgba([100, 100, 100]), { contrast: 10, curve: [] });
    expect(missing[0]).toBeGreaterThan(0);
  });

  it('changes only the targeted hue family in HSL', () => {
    const hsl = defaultEdits().hsl;
    hsl.red.saturation = -100;
    const result = process(rgba([220, 40, 40], [40, 40, 220]), { hsl });
    expect(result[0]).toBe(result[1]);
    expect(result[1]).toBe(result[2]);
    expect(result.slice(4)).toEqual(rgba([40, 40, 220]));
  });

  it('supports all hue sectors and preserves neutral pixels under HSL', () => {
    const colors = rgba([220, 40, 40], [220, 160, 40], [170, 220, 40], [40, 220, 150], [40, 150, 220], [150, 40, 220], [150, 150, 150]);
    const hsl = defaultEdits().hsl;
    for (const channel of Object.values(hsl)) { channel.hue = 15; channel.luminance = 15; }
    const result = process(colors, { hsl });
    expect(result).not.toEqual(colors);
    expect(result.slice(-4)).toEqual(rgba([150, 150, 150]));
  });

  it('keeps every output channel bounded at extreme or invalid settings', () => {
    const result = process(rgba([255, 0, 100], [0, 255, 100]), {
      exposure: 100, contrast: 1000, temperature: NaN, tint: Infinity,
      saturation: 1000, highlights: -1000, whites: 1000, shadows: 1000,
    });
    expect([...result].every((channel) => Number.isFinite(channel) && channel >= 0 && channel <= 255)).toBe(true);
  });

  it('darkens corners without darkening the center under a negative vignette', () => {
    const source = new Uint8ClampedArray(9 * 9 * 4).fill(180);
    for (let i = 3; i < source.length; i += 4) source[i] = 255;
    const result = process(source, { vignette: -100 }, 9, 9);
    expect(result[0]).toBeLessThan(180);
    expect(result[(4 * 9 + 4) * 4]).toBe(180);
    expect(process(source, { vignette: 100 }, 9, 9)[0]).toBeGreaterThan(180);
  });

  it('adds repeatable grain while preserving alpha', () => {
    const source = rgba(...Array.from({ length: 16 }, () => [120, 120, 120]));
    const first = process(source, { grain: 50 });
    expect(first).not.toEqual(source);
    expect(process(source, { grain: 50 })).toEqual(first);
    expect([...first].filter((_, index) => index % 4 === 3).every((alpha) => alpha === 255)).toBe(true);
  });

  it('increases local contrast with clarity and softens it with negative clarity', () => {
    const source = rgba(...Array.from({ length: 25 }, (_, index) => index === 12 ? [180, 180, 180] : [100, 100, 100]));
    expect(process(source, { clarity: 70 }, 5, 5)[12 * 4]).toBeGreaterThan(180);
    expect(process(source, { clarity: -70 }, 5, 5)[12 * 4]).toBeLessThan(180);
  });

  it('sharpens edges but leaves the border and alpha intact', () => {
    const source = rgba(...Array.from({ length: 9 }, (_, index) => index === 4 ? [180, 180, 180] : [100, 100, 100]));
    const result = process(source, { sharpness: 60 }, 3, 3);
    expect(result[16]).toBeGreaterThan(180);
    expect(result[0]).toBe(100);
    expect(result[19]).toBe(255);
    expect(process(rgba([100, 100, 100]), { sharpness: 60 })).toEqual(rgba([100, 100, 100]));
  });

  it('reduces the common haze floor while retaining color separation', () => {
    const result = process(rgba([190, 160, 140]), { dehaze: 60 });
    expect(result).not.toEqual(rgba([190, 160, 140]));
    expect(result[0] - result[2]).toBeGreaterThan(50);
  });

  it('limits a radial mask to the selected region and supports inversion', () => {
    const source = rgba(...Array.from({ length: 9 }, () => [100, 100, 100]));
    const mask = { id: 'mask', type: 'radial' as const, x: 0.5, y: 0.5, radius: 0.3, exposure: 1, temperature: 0, saturation: 0, inverted: false };
    const normal = process(source, { masks: [mask] }, 3, 3);
    expect(normal[16]).toBeGreaterThan(100);
    expect(normal[0]).toBe(100);
    const inverted = process(source, { masks: [{ ...mask, inverted: true }] }, 3, 3);
    expect(inverted[0]).toBeGreaterThan(100);
    expect(inverted[16]).toBe(100);
  });

  it('grades a linear mask from the top down and applies local color changes', () => {
    const source = rgba([120, 100, 80], [120, 100, 80], [120, 100, 80]);
    const result = process(source, { masks: [{ id: 'mask', type: 'linear', x: 0.5, y: 0.5, radius: 0.3, exposure: 0.5, temperature: 30, saturation: -30, inverted: false }] }, 1, 3);
    expect(result[0]).toBeGreaterThan(result[8]);
    expect(result.slice(8)).toEqual(source.slice(8));
  });
});

describe('histograms and automatic adjustments', () => {
  it('applies color grading after monochrome conversion and retains alpha', () => {
    const edits = defaultEdits();
    edits.colorGrading.global = { hue: 30, saturation: 60, luminance: 0 };
    const result = process(rgba([80, 120, 160, 160]), { monochrome: true, colorGrading: edits.colorGrading });
    expect(result[0]).toBeGreaterThan(result[2]);
    expect(result[3]).toBe(160);
  });

  it('counts visible pixels in all channels and ignores transparency', () => {
    const result = computeHistogram(rgba([255, 0, 0], [0, 255, 0], [1, 2, 3, 0]));
    expect(result.red[255]).toBe(1);
    expect(result.green[255]).toBe(1);
    expect(result.blue[0]).toBe(2);
    expect(result.luminance.reduce((sum, count) => sum + count, 0)).toBe(2);
    expect(result.luminance[54]).toBe(1);
    expect(result.luminance[182]).toBe(1);
  });

  it('returns an empty histogram for empty input and no automatic edit for transparent images', () => {
    expect(computeHistogram(new Uint8ClampedArray()).red.every((value) => value === 0)).toBe(true);
    expect(suggestAutoEdits(rgba([100, 100, 100, 0]))).toEqual({});
  });

  it('brightens a dark image and darkens an overly bright one conservatively', () => {
    const dark = suggestAutoEdits(rgba([45, 45, 45], [60, 60, 60]));
    const bright = suggestAutoEdits(rgba([230, 230, 230], [250, 250, 250]));
    expect(dark.exposure).toBeGreaterThan(0);
    expect(bright.exposure).toBeLessThan(0);
    expect(Math.abs(dark.exposure!)).toBeLessThanOrEqual(1.5);
    expect(bright.highlights).toBeLessThan(0);
    expect(suggestAutoEdits(rgba([0, 0, 0])).exposure).toBe(0);
  });
});

class FakeImage {
  static failNext = false;
  static emptyNext = false;
  static shouldWait = false;
  naturalWidth = 1200;
  naturalHeight = 800;
  decoding = '';
  crossOrigin = '';
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  set src(_value: string) {
    if (FakeImage.shouldWait) return;
    if (FakeImage.emptyNext) { FakeImage.emptyNext = false; this.naturalWidth = 0; }
    const fail = FakeImage.failNext;
    FakeImage.failNext = false;
    queueMicrotask(() => fail ? this.onerror?.() : this.onload?.());
  }
}

describe('image loading', () => {
  beforeEach(() => { vi.stubGlobal('Image', FakeImage); });
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); FakeImage.shouldWait = false; });

  it('decodes and shares in-flight loads', async () => {
    const first = loadImage('https://example.test/cache-image.jpg');
    const second = loadImage('https://example.test/cache-image.jpg');
    expect(first).toBe(second);
    const image = await first;
    expect(image.naturalWidth).toBe(1200);
    expect(image.crossOrigin).toBe('anonymous');
  });

  it('rejects an empty URL, decoding failure, and unreadable image dimensions', async () => {
    await expect(loadImage('')).rejects.toThrow('URL');
    FakeImage.failNext = true;
    await expect(loadImage('blob:bad-image')).rejects.toThrow('decoded');
    await expect(loadImage('blob:bad-image')).resolves.toBeTruthy();
    FakeImage.emptyNext = true;
    await expect(loadImage('blob:empty-image')).rejects.toThrow('pixels');
  });

  it('expires a stuck request instead of leaving the editor busy indefinitely', async () => {
    vi.useFakeTimers();
    FakeImage.shouldWait = true;
    const task = loadImage('blob:slow-image');
    const check = expect(task).rejects.toThrow('too long');
    await vi.advanceTimersByTimeAsync(30_000);
    await check;
  });
});

function mockCanvas(encoding: 'ok' | 'null' | 'fallback' = 'ok', hasContext = true) {
  const contexts: ReturnType<typeof contextFactory>[] = [];
  const contextFactory = () => ({
    translate: vi.fn(), scale: vi.fn(), rotate: vi.fn(), drawImage: vi.fn(), setTransform: vi.fn(),
    putImageData: vi.fn(), fillRect: vi.fn(), fillText: vi.fn(),
    getImageData: vi.fn((_x: number, _y: number, width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4).fill(128) })),
    imageSmoothingEnabled: false, imageSmoothingQuality: '', globalCompositeOperation: '', fillStyle: '',
    font: '', textAlign: '', textBaseline: '', shadowColor: '', shadowBlur: 0,
  });
  vi.stubGlobal('document', {
    createElement: () => {
      const context = contextFactory();
      contexts.push(context);
      return {
        width: 0, height: 0,
        getContext: () => hasContext ? context : null,
        toBlob: (callback: (blob: Blob | null) => void, mime: string) => callback(encoding === 'null' ? null : new Blob(['image'], { type: encoding === 'fallback' ? 'image/png' : mime })),
      };
    },
  });
  return contexts;
}

describe('canvas rendering and image export', () => {
  beforeEach(() => { vi.stubGlobal('Image', FakeImage); });
  afterEach(() => { vi.unstubAllGlobals(); });
  const image = { width: 1200, height: 800 } as HTMLCanvasElement;
  const photo = { url: 'blob:export-image', edits: defaultEdits() } as Photo;

  it('keeps original resolution when maxDimension is zero and caps preview resolution', () => {
    mockCanvas();
    const original = renderPhoto(image, defaultEdits(), { maxDimension: 0, before: true });
    expect([original.width, original.height]).toEqual([1200, 800]);
    const preview = renderPhoto(image, defaultEdits(), { maxDimension: 600, before: true });
    expect([preview.width, preview.height]).toEqual([600, 400]);
  });

  it('swaps dimensions for a quarter turn and crops within the rotated frame', () => {
    mockCanvas();
    const canvas = renderPhoto(image, { ...defaultEdits(), rotation: 90, crop: { x: 0.25, y: 0.1, width: 0.5, height: 0.75 } }, { maxDimension: 0, before: true });
    expect([canvas.width, canvas.height]).toEqual([400, 900]);
  });

  it('matches comparison geometry while skipping pixel grading', () => {
    const contexts = mockCanvas();
    const edits = { ...defaultEdits(), exposure: 1, straighten: 12, flipHorizontal: true };
    const before = renderPhoto(image, edits, { maxDimension: 120, before: true });
    const after = renderPhoto(image, edits, { maxDimension: 120 });
    expect([before.width, before.height]).toEqual([after.width, after.height]);
    expect(contexts[0].getImageData).not.toHaveBeenCalled();
    expect(contexts[1].putImageData).toHaveBeenCalledOnce();
    expect(contexts[0].scale.mock.calls[0][0]).toBeLessThan(0);
    expect(contexts[0].scale.mock.calls[1][0]).toBeGreaterThan(1);
  });

  it('clamps invalid crop edges to a nonempty region', () => {
    mockCanvas();
    const canvas = renderPhoto(image, { ...defaultEdits(), crop: { x: 100, y: 100, width: -1, height: -1 } }, { before: true });
    expect(canvas.width).toBeGreaterThanOrEqual(1);
    expect(canvas.height).toBeGreaterThanOrEqual(1);
  });

  it('retains perspective geometry in before/after while only retouching the after view', () => {
    const contexts = mockCanvas();
    const edits = defaultEdits();
    edits.perspective.vertical = 25;
    edits.crop = { x: 0.2, y: 0.1, width: 0.6, height: 0.7 };
    edits.retouches = [{ id: 'stroke', mode: 'clone', points: [{ x: 0.6, y: 0.5 }], source: { x: 0.3, y: 0.5 }, radius: 0.04, feather: 30, opacity: 100 }];
    const before = renderPhoto(image, edits, { before: true, maxDimension: 120 });
    const beforeContextCount = contexts.length;
    const after = renderPhoto(image, edits, { maxDimension: 120 });
    expect([before.width, before.height]).toEqual([after.width, after.height]);
    expect(beforeContextCount).toBe(2);
    expect(contexts.length - beforeContextCount).toBe(3);
    expect(contexts[beforeContextCount + 1].putImageData).toHaveBeenCalledOnce();
    expect(contexts[beforeContextCount].putImageData).toHaveBeenCalledTimes(2);
  });

  it('limits full source buffers for cropped perspective exports', () => {
    mockCanvas();
    const edits = defaultEdits();
    edits.perspective.vertical = 20;
    edits.crop = { x: 0, y: 0, width: 0.1, height: 0.1 };
    expect(() => renderPhoto({ width: 10000, height: 10000 } as HTMLCanvasElement, edits, { maxDimension: 0 })).toThrow('Full-resolution');
    const canvas = renderPhoto({ width: 10000, height: 10000 } as HTMLCanvasElement, edits, { maxDimension: 50 });
    expect([canvas.width, canvas.height]).toEqual([50, 50]);
  });

  it('reports invalid dimensions and canvas allocation errors', () => {
    mockCanvas();
    expect(() => renderPhoto({ width: 0, height: 0 } as HTMLCanvasElement, defaultEdits())).toThrow('dimensions');
    expect(() => renderPhoto(image, defaultEdits(), { maxDimension: -1 })).toThrow('dimension');
    expect(() => renderPhoto({ width: 10000, height: 10000 } as HTMLCanvasElement, defaultEdits(), { maxDimension: 0 })).toThrow('32 megapixel');
    mockCanvas('ok', false);
    expect(() => renderPhoto(image, defaultEdits())).toThrow('allocate');
  });

  it('encodes JPEG, PNG, and WebP, adding a JPEG backing and optional watermark', async () => {
    const contexts = mockCanvas();
    for (const format of ['jpeg', 'png', 'webp'] as const) {
      const blob = await exportPhoto(photo, { format, quality: 0.9, maxDimension: 60, suffix: '-edited', watermark: 'My photos' });
      expect(blob.type).toBe(`image/${format}`);
    }
    expect(contexts[0].fillRect).toHaveBeenCalledOnce();
    expect(contexts[1].fillRect).not.toHaveBeenCalled();
    expect(contexts.every((context) => context.fillText.mock.calls[0][0] === 'My photos')).toBe(true);
  });

  it('reports failed encoding and silent browser format fallback', async () => {
    const options = { format: 'webp' as const, quality: 0.9, maxDimension: 60, suffix: '', watermark: '' };
    mockCanvas('null');
    await expect(exportPhoto(photo, options)).rejects.toThrow('encode');
    mockCanvas('fallback');
    await expect(exportPhoto(photo, options)).rejects.toThrow('does not support');
    await expect(exportPhoto(photo, { ...options, format: 'gif' as 'jpeg' })).rejects.toThrow('not supported');
  });
});
