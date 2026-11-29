import { describe, expect, it } from 'vitest';
import type { EditSettings } from '../types';
import { defaultEdits, normalizeEdits } from './defaults';
import { processPixels } from './image-engine';
import { defaultChannelCurves, editableCurve, MAX_CURVE_POINTS, RGB_CURVE_CHANNELS } from './tone-curves';
import { validateArchiveEdits } from './edit-validation';
import { selectEditSettings } from './edit-transfer';
import { createUserPreset, serializeUserPresets } from './user-presets';

const source = new Uint8ClampedArray([80, 120, 160, 170]);
const render = (patch: Partial<EditSettings>) => processPixels(source, 1, 1, { ...defaultEdits(), ...patch });

describe('independent RGB channel curves', () => {
  it.each(RGB_CURVE_CHANNELS)('changes only the %s output channel and preserves alpha', channel => {
    const channelCurves = defaultChannelCurves();
    channelCurves[channel] = [{ x: 0, y: 0.2 }, { x: 1, y: 1 }];
    const result = render({ channelCurves });
    const target = RGB_CURVE_CHANNELS.indexOf(channel);
    for (let i = 0; i < 4; i++) if (i === target) expect(result[i]).toBeCloseTo(Math.round(51 + source[i] * 0.8), 0); else expect(result[i]).toBe(source[i]);
    expect(source).toEqual(new Uint8ClampedArray([80, 120, 160, 170]));
  });
  it('composes the master curve before individual channels', () => {
    const channelCurves = defaultChannelCurves();
    channelCurves.red = [{ x: 0, y: 0.2 }, { x: 1, y: 0.8 }];
    channelCurves.blue = [{ x: 0, y: 0.1 }, { x: 1, y: 0.9 }];
    const result = render({ curve: [{ x: 0, y: 0.1 }, { x: 1, y: 0.9 }], channelCurves });
    expect(result[0]).toBeCloseTo(Math.round((0.2 + 0.6 * (0.1 + 0.8 * 80 / 255)) * 255), 0);
    expect(result[1]).toBeCloseTo(Math.round((0.1 + 0.8 * 120 / 255) * 255), 0);
    expect(result[2]).toBeCloseTo(Math.round((0.1 + 0.8 * (0.1 + 0.8 * 160 / 255)) * 255), 0);
  });
  it('can tint monochrome output while leaving unadjusted channels equal', () => {
    const channelCurves = defaultChannelCurves(); channelCurves.red = [{ x: 0, y: 0.2 }, { x: 1, y: 1 }];
    const neutral = render({ monochrome: true }); const tinted = render({ monochrome: true, channelCurves });
    expect(tinted[0]).toBeGreaterThan(neutral[0]);
    expect(tinted[1]).toBe(neutral[1]); expect(tinted[2]).toBe(neutral[2]); expect(tinted[3]).toBe(170);
  });
  it('keeps old data and neutral new channels byte-identical across all input values', () => {
    const pixels = new Uint8ClampedArray(Array.from({ length: 256 }, (_, i) => [i, 255 - i, (i * 37) % 256, i]).flat());
    const legacy = { ...defaultEdits(), exposure: 0.4, saturation: -15, contrast: 12 } as Partial<EditSettings>;
    delete legacy.channelCurves;
    expect(processPixels(pixels, 256, 1, normalizeEdits(legacy))).toEqual(processPixels(pixels, 256, 1, legacy as EditSettings));
    expect(processPixels(pixels, 256, 1, defaultEdits())).toEqual(pixels);
    const changed = defaultEdits(); changed.channelCurves.red[0].y = 0.5;
    const transparent = new Uint8ClampedArray([120, 60, 30, 0]);
    expect(processPixels(transparent, 1, 1, changed)).toEqual(transparent);
  });
  it('copies the master and channel curves as one isolated parameter group', () => {
    const settings = defaultEdits(); settings.channelCurves.blue[2].y = 0.8;
    const patch = selectEditSettings(settings, ['curve']);
    expect(Object.keys(patch).sort()).toEqual(['channelCurves', 'curve', 'parametricCurve']);
    expect(patch.channelCurves).toEqual(settings.channelCurves);
    patch.channelCurves!.blue[2].y = 0.1;
    expect(settings.channelCurves.blue[2].y).toBe(0.8);
    expect(selectEditSettings(settings, ['tone']).channelCurves).toBeUndefined();
  });
  it.each([255, 256])('keeps every rendered pixel identical after adding endpoints to a legacy %i-point curve', count => {
    const curve = Array.from({ length: count }, (_, index) => ({ x: (index + 1) / (count + 1), y: ((index * 73) % 251) / 250 }));
    const legacy = validateArchiveEdits({ curve, exposure: 0.47, contrast: 13 });
    const normalized = { ...legacy, curve: editableCurve(legacy.curve) };
    const pixels = new Uint8ClampedArray(Array.from({ length: 256 }, (_, index) => [index, 255 - index, (index * 37) % 256, 255]).flat());
    expect(processPixels(pixels, 256, 1, normalized)).toEqual(processPixels(pixels, 256, 1, legacy));
    expect(normalized.curve).toHaveLength(MAX_CURVE_POINTS);
    expect(validateArchiveEdits(normalized).curve).toEqual(normalized.curve);
    const preset = createUserPreset('Legacy curve', 'Tests', normalized, ['curve']);
    expect(preset.settings.curve).toEqual(normalized.curve);
    expect(serializeUserPresets([preset]).size).toBeGreaterThan(0);
  });
});

describe('channel curve archive validation', () => {
  it('preserves channel points and fills absent legacy fields with separate defaults', () => {
    const channels = defaultChannelCurves(); channels.red[2].y = 0.8;
    expect(validateArchiveEdits({ channelCurves: channels }).channelCurves).toEqual(channels);
    expect(validateArchiveEdits({}).channelCurves).toEqual(defaultChannelCurves());
    expect(validateArchiveEdits({ channelCurves: { red: channels.red } }).channelCurves).toEqual(channels);
  });
  it.each([
    null, [], { purple: [{ x: 0, y: 0 }, { x: 1, y: 1 }] }, { red: null }, { red: [] },
    { red: [{ x: 0.2, y: 0.1 }, { x: 1, y: 1 }] },
    { red: [{ x: 0, y: 0 }, { x: 0.8, y: 1 }] },
    { red: [{ x: 0, y: 0 }, { x: 0.4, y: 0.5 }, { x: 0.4, y: 0.6 }, { x: 1, y: 1 }] },
    { red: [{ x: 0, y: 0 }, { x: 0.7, y: 0.5 }, { x: 0.3, y: 0.6 }, { x: 1, y: 1 }] },
    { red: [{ x: 0, y: NaN }, { x: 1, y: 1 }] },
    { red: [{ x: 0, y: 0 }, { x: 1, y: 2 }] },
    { red: Array.from({ length: 257 }, (_, i) => ({ x: i / 256, y: i / 256 })) },
  ])('rejects malformed channel curves before any merge: %j', channelCurves => {
    expect(() => validateArchiveEdits({ channelCurves })).toThrow('Invalid catalog archive');
  });
});
