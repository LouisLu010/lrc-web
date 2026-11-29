import { describe, expect, it } from 'vitest';
import { defaultEdits, normalizeEdits } from './defaults';
import type { EditSettings } from '../types';

describe('edit settings compatibility', () => {
  it('creates independent defaults for each photo', () => {
    const first = defaultEdits();
    const second = defaultEdits();
    first.colorGrading.shadows.saturation = 80;
    first.perspective.vertical = 35;
    first.hsl.blue.hue = 10;
    first.masks.push({ id: 'mask', type: 'radial', x: 0.5, y: 0.5, radius: 0.3, exposure: 1, temperature: 0, saturation: 0, inverted: false });
    expect(second).toEqual(defaultEdits());
  });

  it('upgrades legacy edits without changing their existing adjustments', () => {
    const legacy: Partial<EditSettings> = { ...defaultEdits(), exposure: 1.2, crop: { x: 0.1, y: 0.2, width: 0.4, height: 0.6 } };
    delete legacy.colorGrading;
    delete legacy.perspective;
    delete legacy.retouches;
    const result = normalizeEdits(legacy);
    expect(result.exposure).toBe(1.2);
    expect(result.crop).toEqual(legacy.crop);
    expect(result.colorGrading).toEqual(defaultEdits().colorGrading);
    expect(result.perspective).toEqual(defaultEdits().perspective);
    expect(result.retouches).toEqual([]);
    expect(legacy).not.toHaveProperty('colorGrading');
  });

  it('fills partial nested values and detaches restored history snapshots', () => {
    const stored = {
      colorGrading: { shadows: { hue: 240, saturation: 45 }, balance: 20 },
      perspective: { vertical: 12 }, hsl: { red: { hue: 15 } },
      retouches: [{ id: 'stroke', mode: 'clone', points: [{ x: 0.5, y: 0.5 }], source: { x: 0.2, y: 0.5 }, radius: 0.04, feather: 60, opacity: 100 }],
    } as EditSettings;
    const restored = normalizeEdits(stored);
    expect(restored.colorGrading.shadows).toEqual({ hue: 240, saturation: 45, luminance: 0 });
    expect(restored.colorGrading.midtones).toEqual(defaultEdits().colorGrading.midtones);
    expect(restored.colorGrading.blending).toBe(50);
    expect(restored.perspective.scale).toBe(100);
    expect(restored.hsl.red).toEqual({ hue: 15, saturation: 0, luminance: 0 });
    restored.retouches[0].points[0].x = 0.7;
    restored.colorGrading.shadows.hue = 0;
    expect(stored.retouches[0].points[0].x).toBe(0.5);
    expect(stored.colorGrading.shadows.hue).toBe(240);
  });

  it('supplies complete settings for missing history data', () => {
    expect(normalizeEdits(undefined)).toEqual(defaultEdits());
  });
});
