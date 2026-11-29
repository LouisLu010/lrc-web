import { describe, expect, it } from 'vitest';
import type { EditSettings } from '../types';
import { defaultEdits, normalizeEdits } from './defaults';
import { applyNoiseReduction, defaultDetailSettings, DETAIL_RANGES } from './detail';
import { processPixels } from './image-engine';
import { selectEditSettings } from './edit-transfer';
import { validateArchiveEdits } from './edit-validation';
import { createUserPreset, parseUserPresets, serializeUserPresets, validateUserPresets } from './user-presets';
import { applyPhotoEdits, createPhotoRecord, hydratePhoto, restorePhotoHistory } from './catalog';

const configured = () => ({ ...defaultEdits(), sharpness: 70, detail: {
  sharpeningRadius: 2.3, sharpeningDetail: 65, sharpeningMasking: 40,
  luminanceNoise: 55, luminanceDetail: 70, luminanceContrast: 25,
  colorNoise: 80, colorDetail: 60, colorSmoothness: 75,
} });
const noisy = () => new Uint8ClampedArray(Array.from({ length: 81 }, (_, index) => { const value = (index * 37) % 41 - 20; return [128 + value, 128 - value, 120 + value, 255]; }).flat());

describe('detail settings integration', () => {
  it('fills and isolates missing or partial details without altering existing sharpness', () => {
    const legacy = { sharpness: 65, exposure: 1.2 };
    expect(normalizeEdits(legacy)).toMatchObject({ ...legacy, detail: defaultDetailSettings() });
    const stored = { detail: { colorNoise: 45 } } as EditSettings;
    const result = normalizeEdits(stored);
    expect(result.detail).toEqual({ ...defaultDetailSettings(), colorNoise: 45 });
    result.detail.colorNoise = 20;
    expect(stored.detail.colorNoise).toBe(45);
    const a = defaultEdits(); const b = defaultEdits(); a.detail.sharpeningRadius = 3;
    expect(b.detail.sharpeningRadius).toBe(1);
  });
  it('does not bypass pure denoising and applies added grain after noise reduction', () => {
    const source = noisy(); const detail = { ...defaultDetailSettings(), luminanceNoise: 80, colorNoise: 90 };
    const denoised = applyNoiseReduction(source, 9, 9, detail);
    expect(processPixels(source, 9, 9, { ...defaultEdits(), detail })).toEqual(denoised);
    expect(denoised).not.toEqual(source);
    expect(processPixels(source, 9, 9, { ...defaultEdits(), detail, grain: 70 })).toEqual(processPixels(denoised, 9, 9, { ...defaultEdits(), grain: 70 }));
    expect(processPixels(source, 9, 9, { ...defaultEdits(), detail, grain: 70 })).not.toEqual(denoised);
  });
  it('keeps inactive fine controls neutral and supports legacy records that lack detail', () => {
    const source = noisy(); const neutral = configured(); neutral.sharpness = 0; neutral.detail.luminanceNoise = 0; neutral.detail.colorNoise = 0;
    expect(processPixels(source, 9, 9, neutral)).toEqual(source);
    const legacy: Partial<EditSettings> = { ...defaultEdits(), sharpness: 65, exposure: 0.4, grain: 15 }; delete legacy.detail;
    expect(processPixels(source, 9, 9, legacy as EditSettings)).toEqual(processPixels(source, 9, 9, normalizeEdits(legacy)));
  });
  it('transfers all detail parameters together without replacing geometry or tone', () => {
    const source = configured(); const patch = selectEditSettings(source, ['detail']);
    expect(Object.keys(patch).sort()).toEqual(['detail', 'sharpness']);
    expect(patch.detail).toEqual(source.detail); patch.detail!.colorNoise = 20; expect(source.detail.colorNoise).toBe(80);
    const target = { ...defaultEdits(), exposure: 2, crop: { x: 0.1, y: 0.1, width: 0.8, height: 0.8 } };
    const combined = { ...target, ...selectEditSettings(source, ['detail']) };
    expect(combined.exposure).toBe(2); expect(combined.crop).toEqual(target.crop); expect(combined.detail).toEqual(source.detail);
  });
  it('preserves selective presets through JSON and accepts partial detail-only presets', async () => {
    const source = configured(); const preset = createUserPreset('Detail', 'Tests', source, ['detail']);
    expect(preset.settings).toEqual({ sharpness: source.sharpness, detail: source.detail });
    expect((await parseUserPresets(serializeUserPresets([preset])))[0]).toEqual(preset);
    const [partial] = validateUserPresets([{ id: 'partial', name: 'Noise', group: 'Tests', settings: { detail: { colorNoise: 80 } } }]);
    expect(partial.settings).toEqual({ detail: { ...defaultDetailSettings(), colorNoise: 80 } });
    expect(partial.settings).not.toHaveProperty('sharpness');
  });
  it('restores independent current, history and snapshot settings and supports undo/redo', () => {
    const record = createPhotoRecord({ id: 'detail', name: 'image.png', source: '/image.png', blob: null, thumbnail: '', width: 9, height: 9, bytes: 4, mime: 'image/png' });
    delete (record.edits as Partial<EditSettings>).detail; delete (record.history[0].settings as Partial<EditSettings>).detail;
    record.snapshots = [{ id: 'old', name: 'Old', createdAt: 1, settings: { sharpness: 40 } as EditSettings }];
    const restored = hydratePhoto(record);
    expect(restored.edits.detail).toEqual(defaultDetailSettings()); expect(restored.history[0].settings.detail).toEqual(defaultDetailSettings()); expect(restored.snapshots![0].settings.detail).toEqual(defaultDetailSettings());
    const edited = applyPhotoEdits(restored, selectEditSettings(configured(), ['detail']), 'Detail', 10);
    expect(restorePhotoHistory(edited, 0).edits.detail).toEqual(defaultDetailSettings());
    const redone = restorePhotoHistory(restorePhotoHistory(edited, 0), 1);
    expect(redone.edits.detail).toEqual(configured().detail);
    redone.edits.detail.colorNoise = 2; expect(edited.history[1].settings.detail.colorNoise).toBe(80);
  });
  it('validates and fills all supported detail fields for archives and presets', () => {
    expect(validateArchiveEdits(configured())).toEqual(configured());
    expect(validateArchiveEdits({ detail: { colorNoise: 70 } }).detail).toEqual({ ...defaultDetailSettings(), colorNoise: 70 });
    for (const [key, [minimum, maximum]] of Object.entries(DETAIL_RANGES)) {
      expect(() => validateArchiveEdits({ detail: { [key]: minimum } })).not.toThrow();
      expect(() => validateArchiveEdits({ detail: { [key]: maximum } })).not.toThrow();
      for (const value of [minimum - 0.1, maximum + 0.1, NaN, Infinity, '20', null, undefined]) expect(() => validateArchiveEdits({ detail: { [key]: value } })).toThrow();
    }
  });
  it.each([null, [], 'noise', 20, { unexpected: 2 }])('rejects malformed detail groups before import: %j', detail => {
    expect(() => validateArchiveEdits({ detail })).toThrow();
    expect(() => validateUserPresets([{ id: 'bad', name: 'Bad', group: 'Tests', settings: { detail } }])).toThrow();
  });
});
