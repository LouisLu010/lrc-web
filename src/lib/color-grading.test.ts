import { describe, expect, it } from 'vitest';
import {
  applyColorGrading,
  createColorGradingLookup,
  defaultColorGrading,
  type ColorGradeTone,
  type ColorGradingSettings,
} from './color-grading';

type ToneName = 'shadows' | 'midtones' | 'highlights' | 'global';
const withTone = (name: ToneName, tone: Partial<ColorGradeTone>) => {
  const settings = defaultColorGrading();
  settings[name] = { ...settings[name], ...tone };
  return settings;
};
const gray = (value: number, settings: ColorGradingSettings) => applyColorGrading(value, value, value, createColorGradingLookup(settings));
const chroma = (rgb: number[]) => Math.max(...rgb) - Math.min(...rgb);
const luminance = ([r, g, b]: number[]) => r * 0.2126 + g * 0.7152 + b * 0.0722;

describe('neutral color grading', () => {
  it('returns separate tone objects for every call and region', () => {
    const first = defaultColorGrading();
    const second = defaultColorGrading();
    first.shadows.saturation = 75;
    first.global.luminance = -20;
    expect(second.shadows.saturation).toBe(0);
    expect(second.global.luminance).toBe(0);
    expect(first.midtones.saturation).toBe(0);
    expect(first.highlights.saturation).toBe(0);
    expect(second.blending).toBe(50);
    expect(second.balance).toBe(0);
  });

  it('uses no LUT for missing, default, or hue-only settings', () => {
    expect(createColorGradingLookup()).toBeNull();
    expect(createColorGradingLookup(defaultColorGrading())).toBeNull();
    const settings = defaultColorGrading();
    settings.shadows.hue = 220;
    settings.midtones.hue = 120;
    settings.global.hue = 45;
    settings.blending = 100;
    settings.balance = -100;
    expect(createColorGradingLookup(settings)).toBeNull();
  });

  it('preserves all RGB values exactly with no grading', () => {
    for (let value = 0; value < 256; value++) {
      const color: [number, number, number] = [value / 255, (255 - value) / 255, (value % 19) / 19];
      expect(applyColorGrading(...color, null)).toEqual(color);
    }
  });

  it('does not mutate source settings or return a shared lookup', () => {
    const settings = withTone('shadows', { hue: 220, saturation: 60 });
    const original = structuredClone(settings);
    const first = createColorGradingLookup(settings)!;
    const second = createColorGradingLookup(settings)!;
    expect(settings).toEqual(original);
    expect(first.red).toEqual(second.red);
    expect(first.red).not.toBe(second.red);
    expect(first.red).not.toBe(first.green);
    expect(first.red).toHaveLength(1025);
  });
});

describe('tonal regions', () => {
  it('tints shadows more than an equally distant highlight', () => {
    const settings = withTone('shadows', { hue: 220, saturation: 75 });
    const shadow = gray(0.15, settings);
    const highlight = gray(0.85, settings);
    expect(shadow[2]).toBeGreaterThan(shadow[0]);
    expect(chroma(shadow)).toBeGreaterThan(chroma(highlight) * 5);
  });

  it('tints highlights more than an equally distant shadow', () => {
    const settings = withTone('highlights', { hue: 35, saturation: 75 });
    const shadow = gray(0.15, settings);
    const highlight = gray(0.85, settings);
    expect(highlight[0]).toBeGreaterThan(highlight[2]);
    expect(chroma(highlight)).toBeGreaterThan(chroma(shadow) * 5);
  });

  it('concentrates midtone grading in the middle of the tonal range', () => {
    const settings = withTone('midtones', { hue: 120, saturation: 60 });
    const middle = gray(0.5, settings);
    expect(middle[1]).toBeGreaterThan(middle[0]);
    expect(chroma(middle)).toBeGreaterThan(chroma(gray(0.1, settings)) * 5);
    expect(chroma(middle)).toBeGreaterThan(chroma(gray(0.9, settings)) * 5);
  });

  it('applies global grading across shadows, midtones, and highlights', () => {
    const settings = withTone('global', { hue: 200, saturation: 40 });
    for (const brightness of [0.15, 0.5, 0.85]) {
      const result = gray(brightness, settings);
      expect(result[2]).toBeGreaterThan(result[0]);
      expect(chroma(result)).toBeGreaterThan(0.03);
    }
    const changedWeighting = { ...settings, balance: 100, blending: 0 };
    expect(gray(0.5, changedWeighting)).toEqual(gray(0.5, settings));
  });

  it('supports all six hue sectors', () => {
    const expectedDominant = [0, 1, 1, 2, 2, 0];
    [20, 80, 140, 200, 260, 320].forEach((hue, index) => {
      const color = gray(0.5, withTone('global', { hue, saturation: 50 }));
      expect(color.indexOf(Math.max(...color))).toBe(expectedDominant[index]);
      expect(chroma(color)).toBeGreaterThan(0.1);
    });
  });

  it('supports monochrome toning without requiring any existing chroma', () => {
    const graySource: [number, number, number] = [0.45, 0.45, 0.45];
    const settings = withTone('global', { hue: 32, saturation: 30 });
    const result = applyColorGrading(...graySource, createColorGradingLookup(settings));
    expect(result[0]).toBeGreaterThan(result[1]);
    expect(result[1]).toBeGreaterThan(result[2]);
    expect(graySource).toEqual([0.45, 0.45, 0.45]);
  });

  it('preserves pure black and white when only adding color', () => {
    const settings = defaultColorGrading();
    for (const key of ['shadows', 'midtones', 'highlights', 'global'] as const) {
      settings[key] = { hue: 250, saturation: 100, luminance: 0 };
    }
    expect(gray(0, settings)).toEqual([0, 0, 0]);
    expect(gray(1, settings)).toEqual([1, 1, 1]);
  });

  it('preserves luminance before gamut clipping when changing hue', () => {
    for (const hue of [0, 60, 120, 180, 240, 300]) {
      const result = gray(0.5, withTone('global', { hue, saturation: 25 }));
      expect(luminance(result)).toBeCloseTo(0.5, 6);
    }
  });
});

describe('blending, balance, and luminosity', () => {
  it('broadens a shadow color into midtones when blending increases', () => {
    const settings = withTone('shadows', { hue: 220, saturation: 80 });
    const narrow = gray(0.5, { ...settings, blending: 0 });
    const wide = gray(0.5, { ...settings, blending: 100 });
    expect(chroma(wide)).toBeGreaterThan(chroma(narrow) * 5);
  });

  it('moves the balance toward warm highlights or cool shadows', () => {
    const settings = defaultColorGrading();
    settings.shadows = { hue: 240, saturation: 80, luminance: 0 };
    settings.highlights = { hue: 30, saturation: 80, luminance: 0 };
    const cool = gray(0.5, { ...settings, balance: -100 });
    const warm = gray(0.5, { ...settings, balance: 100 });
    expect(cool[2]).toBeGreaterThan(cool[0]);
    expect(warm[0]).toBeGreaterThan(warm[2]);
  });

  it('can brighten and darken each region without introducing a color cast', () => {
    for (const [region, brightness] of [['shadows', 0.15], ['midtones', 0.5], ['highlights', 0.85], ['global', 0.5]] as const) {
      const brighter = gray(brightness, withTone(region, { luminance: 20 }));
      const darker = gray(brightness, withTone(region, { luminance: -20 }));
      expect(brighter[0]).toBeGreaterThan(brightness);
      expect(darker[0]).toBeLessThan(brightness);
      expect(brighter[0]).toBe(brighter[1]);
      expect(brighter[1]).toBe(brighter[2]);
      expect(darker[0]).toBe(darker[2]);
    }
  });

  it('allows shadow luminosity to raise black and highlight luminosity to lower white', () => {
    expect(gray(0, withTone('shadows', { luminance: 40 }))[0]).toBeGreaterThan(0);
    expect(gray(1, withTone('highlights', { luminance: -40 }))[0]).toBeLessThan(1);
  });

  it('combines a local grade with the global grade', () => {
    const settings = withTone('midtones', { hue: 220, saturation: 40 });
    const local = gray(0.5, settings);
    settings.global = { hue: 220, saturation: 40, luminance: 0 };
    const combined = gray(0.5, settings);
    expect(chroma(combined)).toBeGreaterThan(chroma(local));
  });
});

describe('robustness and pixel-loop integration', () => {
  it('interpolates smoothly across lookup boundaries', () => {
    const settings = withTone('global', { hue: 240, saturation: 80 });
    const below = gray(511.999 / 1024, settings);
    const above = gray(512.001 / 1024, settings);
    for (let channel = 0; channel < 3; channel++) expect(Math.abs(above[channel] - below[channel])).toBeLessThan(0.00001);
  });

  it('reuses an output tuple in the pixel loop', () => {
    const output: [number, number, number] = [0, 0, 0];
    const lookup = createColorGradingLookup(withTone('global', { hue: 45, saturation: 50 }));
    expect(applyColorGrading(0.3, 0.3, 0.3, lookup, output)).toBe(output);
    expect(output[0]).toBeGreaterThan(output[2]);
    expect(applyColorGrading(0.3, 0.4, 0.5, null, output)).toBe(output);
    expect(output).toEqual([0.3, 0.4, 0.5]);
  });

  it('keeps RGBA alpha and skipped transparent pixels unchanged in the caller', () => {
    const pixels = new Uint8ClampedArray([80, 80, 80, 0, 128, 128, 128, 90]);
    const original = pixels.slice();
    const lookup = createColorGradingLookup(withTone('global', { hue: 40, saturation: 60 }));
    const output: [number, number, number] = [0, 0, 0];
    for (let index = 0; index < pixels.length; index += 4) {
      if (pixels[index + 3] === 0) continue;
      applyColorGrading(pixels[index] / 255, pixels[index + 1] / 255, pixels[index + 2] / 255, lookup, output);
      pixels[index] = output[0] * 255;
      pixels[index + 1] = output[1] * 255;
      pixels[index + 2] = output[2] * 255;
    }
    expect(pixels.slice(0, 4)).toEqual(original.slice(0, 4));
    expect(pixels[7]).toBe(90);
    expect(pixels[4]).toBeGreaterThan(pixels[6]);
  });

  it('wraps hue and clamps out-of-range settings to supported values', () => {
    const excessive = withTone('global', { hue: 765, saturation: 500, luminance: -500 });
    excessive.balance = 500;
    excessive.blending = -100;
    const bounded = withTone('global', { hue: 45, saturation: 100, luminance: -100 });
    bounded.balance = 100;
    bounded.blending = 0;
    expect(gray(0.5, excessive)).toEqual(gray(0.5, bounded));
    expect(gray(0.5, withTone('global', { hue: -120, saturation: 20 }))).toEqual(gray(0.5, withTone('global', { hue: 240, saturation: 20 })));
  });

  it('degrades incomplete and nonfinite settings to neutral defaults', () => {
    expect(createColorGradingLookup({} as ColorGradingSettings)).toBeNull();
    const invalid = defaultColorGrading();
    invalid.shadows = { hue: NaN, saturation: Infinity, luminance: -Infinity };
    expect(createColorGradingLookup(invalid)).toBeNull();
    const settings = withTone('midtones', { hue: 120, saturation: 30 });
    expect(gray(0.5, { ...settings, blending: NaN, balance: Infinity })).toEqual(gray(0.5, settings));
  });

  it('clamps corrupted input channels and extreme grades to finite output', () => {
    expect(applyColorGrading(NaN, Infinity, -Infinity, null)).toEqual([0, 0, 0]);
    expect(applyColorGrading(-2, 3, 0.5, null)).toEqual([0, 1, 0.5]);
    const settings = defaultColorGrading();
    for (const key of ['shadows', 'midtones', 'highlights', 'global'] as const) settings[key] = { hue: 20, saturation: 100, luminance: 100 };
    const lookup = createColorGradingLookup(settings);
    for (const color of [[0, 0, 0], [1, 1, 1], [0, 1, 1], [1, 0, 0], [NaN, Infinity, -Infinity]]) {
      const result = applyColorGrading(color[0], color[1], color[2], lookup);
      expect(result.every((value) => Number.isFinite(value) && value >= 0 && value <= 1)).toBe(true);
    }
  });
});
