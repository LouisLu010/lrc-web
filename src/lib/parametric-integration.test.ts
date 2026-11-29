import { describe, expect, it } from 'vitest';
import type { EditSettings } from '../types';
import { defaultEdits, normalizeEdits } from './defaults';
import { defaultParametricCurve, parametricCurveLookup } from './parametric-curve';
import { processPixels } from './image-engine';
import { selectEditSettings } from './edit-transfer';
import { validateArchiveEdits } from './edit-validation';
import { createUserPreset, parseUserPresets, serializeUserPresets, validateUserPresets } from './user-presets';
import { applyPhotoEdits, createPhotoRecord, hydratePhoto, restorePhotoHistory } from './catalog';
import { addPhotoSnapshot, restorePhotoSnapshot } from './photo-versions';

const configured = () => ({ ...defaultEdits(), parametricCurve: {
  shadows: 35, darks: -20, lights: 50, highlights: -35,
  shadowSplit: 18, midtoneSplit: 48, highlightSplit: 82,
} });
const gradient = () => new Uint8ClampedArray(Array.from({ length: 256 }, (_, index) => [index, index, index, index % 7 ? 255 : 0]).flat());

describe('parametric curve integration', () => {
  it('fills legacy settings and isolates defaults without changing prior pixels', () => {
    const legacy: Partial<EditSettings> = { ...defaultEdits(), exposure: 0.4, contrast: 15, monochrome: true };
    delete legacy.parametricCurve;
    const migrated = normalizeEdits(legacy);
    expect(migrated.parametricCurve).toEqual(defaultParametricCurve());
    expect(processPixels(gradient(), 256, 1, migrated)).toEqual(processPixels(gradient(), 256, 1, legacy as EditSettings));
    expect(processPixels(gradient(), 256, 1, defaultEdits())).toEqual(gradient());
    migrated.parametricCurve.shadows = 80;
    expect(defaultEdits().parametricCurve.shadows).toBe(0);
    const partial = normalizeEdits({ parametricCurve: { lights: 40 } } as EditSettings);
    expect(partial.parametricCurve).toEqual({ ...defaultParametricCurve(), lights: 40 });
  });
  it.each(['shadows', 'darks', 'lights', 'highlights'] as const)('renders %s without skipping the neutral fast path', region => {
    const source = gradient(); const edits = defaultEdits(); edits.parametricCurve[region] = 70;
    const result = processPixels(source, 256, 1, edits);
    expect(result).not.toEqual(source);
    expect(source).toEqual(gradient());
    for (let index = 0; index < 256; index++) {
      const offset = index * 4;
      expect(result[offset + 3]).toBe(source[offset + 3]);
      if (!source[offset + 3]) expect(result.slice(offset, offset + 4)).toEqual(source.slice(offset, offset + 4));
      else {
        expect(result[offset]).toBeGreaterThanOrEqual(source[offset]);
        expect(result[offset]).toBe(result[offset + 1]);
        expect(result[offset]).toBe(result[offset + 2]);
      }
    }
  });
  it('composes parametric tone before the master point curve and independent RGB channels', () => {
    const edits = configured();
    edits.curve = [{ x: 0, y: 0.1 }, { x: 1, y: 0.9 }];
    edits.channelCurves.red = [{ x: 0, y: 0.2 }, { x: 1, y: 0.8 }];
    const source = new Uint8ClampedArray([64, 128, 192, 170]);
    const result = processPixels(source, 1, 1, edits);
    const table = parametricCurveLookup(edits.parametricCurve);
    expect(result[0]).toBeCloseTo(Math.round((0.2 + 0.6 * (0.1 + table[64] * 0.8)) * 255), 0);
    expect(result[1]).toBeCloseTo(Math.round((0.1 + table[128] * 0.8) * 255), 0);
    expect(result[2]).toBeCloseTo(Math.round((0.1 + table[192] * 0.8) * 255), 0);
    expect(result[3]).toBe(170);
    const gray = processPixels(source, 1, 1, { ...edits, monochrome: true });
    expect(gray[1]).toBe(gray[2]); expect(gray[0]).not.toBe(gray[1]);
  });
  it('transfers all three curve types without changing tone, geometry or the source', async () => {
    const source = configured(); source.channelCurves.blue[2].y = 0.8;
    const patch = selectEditSettings(source, ['curve']);
    expect(Object.keys(patch).sort()).toEqual(['channelCurves', 'curve', 'parametricCurve']);
    expect(patch.parametricCurve).toEqual(source.parametricCurve);
    patch.parametricCurve!.lights = 1; expect(source.parametricCurve.lights).toBe(50);
    const target = { ...defaultEdits(), exposure: 2, crop: { x: 0.1, y: 0.2, width: 0.7, height: 0.6 } };
    const merged = { ...target, ...selectEditSettings(source, ['curve']) };
    expect(merged.exposure).toBe(2); expect(merged.crop).toEqual(target.crop);
    const preset = createUserPreset('Regions', 'Curves', source, ['curve']);
    expect((await parseUserPresets(serializeUserPresets([preset])))[0]).toEqual(preset);
    const [partial] = validateUserPresets([{ id: 'partial', name: 'Light', group: 'Curves', settings: { parametricCurve: { lights: 30 } } }]);
    expect(partial.settings).toEqual({ parametricCurve: { ...defaultParametricCurve(), lights: 30 } });
  });
  it('keeps separate graph gestures undoable and restores snapshots independently', () => {
    const record = createPhotoRecord({ id: 'regions', name: 'gradient.png', source: '/gradient.png', blob: null, thumbnail: '', width: 256, height: 1, bytes: 1024, mime: 'image/png' });
    delete (record.edits as Partial<EditSettings>).parametricCurve;
    delete (record.history[0].settings as Partial<EditSettings>).parametricCurve;
    const original = hydratePhoto(record);
    const first = applyPhotoEdits(original, { parametricCurve: configured().parametricCurve }, '绘制参数曲线', 10);
    const saved = addPhotoSnapshot(first, 'Regions', 11);
    const second = applyPhotoEdits(saved, { parametricCurve: { ...first.edits.parametricCurve, lights: -40 } }, '绘制参数曲线', 12);
    expect(second.history).toHaveLength(3);
    expect(restorePhotoHistory(second, 1).edits.parametricCurve).toEqual(first.edits.parametricCurve);
    expect(restorePhotoHistory(second, 0).edits.parametricCurve).toEqual(defaultParametricCurve());
    const restored = restorePhotoSnapshot(second, saved.snapshots![0].id, 20);
    expect(restored.edits.parametricCurve).toEqual(first.edits.parametricCurve);
    restored.edits.parametricCurve.lights = 0;
    expect(saved.snapshots![0].settings.parametricCurve.lights).toBe(50);
    expect(first.history[1].settings.parametricCurve.lights).toBe(50);
  });
});

describe('parametric curve archive validation', () => {
  it('accepts partial regions and fills old records while keeping valid split values', () => {
    expect(validateArchiveEdits({}).parametricCurve).toEqual(defaultParametricCurve());
    expect(validateArchiveEdits(configured())).toEqual(configured());
    expect(validateArchiveEdits({ parametricCurve: { shadows: 100 } }).parametricCurve.shadows).toBe(100);
    expect(validateArchiveEdits({ parametricCurve: { shadowSplit: 1, midtoneSplit: 2, highlightSplit: 99 } }).parametricCurve.midtoneSplit).toBe(2);
    expect(() => validateArchiveEdits({ parametricCurve: { shadowSplit: 15.9, midtoneSplit: 16.9, highlightSplit: 17.9 } })).not.toThrow();
  });
  it.each([
    null, [], 'curve', 3, { unexpected: 0 }, { shadows: -101 }, { lights: 101 }, { darks: NaN }, { highlights: Infinity },
    { shadows: '30' }, { lights: undefined }, { highlights: null }, { shadowSplit: 0 }, { highlightSplit: 100 },
    { shadowSplit: 60 }, { midtoneSplit: 75 }, { highlightSplit: 40 }, { shadowSplit: 49.5, midtoneSplit: 50 },
    { shadowSplit: 10, midtoneSplit: 70, highlightSplit: 69 },
  ])('rejects malformed values before a preset or archive merge: %j', parametricCurve => {
    expect(() => validateArchiveEdits({ parametricCurve })).toThrow();
    expect(() => validateUserPresets([{ id: 'bad', name: 'Bad', group: 'Curves', settings: { parametricCurve } }])).toThrow();
  });
});
