import { describe, expect, it, vi } from 'vitest';
import { defaultEdits } from './defaults';
import { createLocalMask } from './local-masks';
import { createUserPreset, DEFAULT_PRESET_GROUP, MAX_PRESET_FILE_BYTES, MAX_PRESET_GROUP_LENGTH, MAX_PRESET_NAME_LENGTH, MAX_USER_PRESETS, parseUserPresets, PresetLibrarySizeError, presetSettingGroups, serializeUserPresets, updateUserPreset, validateUserPresetLibrary, validateUserPresets } from './user-presets';
import type { Preset } from '../types';

const preset = (patch: Partial<Preset> = {}): Preset => ({ id: 'preset-test', name: 'Warm', group: DEFAULT_PRESET_GROUP, settings: { exposure: 1 }, ...patch });
const document = (presets: unknown = [preset()], patch = {}) => ({ format: 'classic-web-darkroom-presets', version: 1, createdAt: 1, presets, ...patch });
const file = (value: unknown) => new Blob([JSON.stringify(value)], { type: 'application/json' });
function detailedPreset(id: string): Preset {
  const mask = createLocalMask('brush');
  mask.strokes = Array.from({ length: 24 }, (_, index) => ({ id: `stroke-${index}`, mode: 'paint' as const, radius: 0.02, feather: 0, opacity: 100, points: Array.from({ length: 1024 }, () => ({ x: 0.12345678901234567, y: 0.8765432109876543 })) }));
  return preset({ id, settings: { masks: [mask] } });
}

describe('user preset validation', () => {
  it('allows an empty stored library and enforces the 200 preset limit', () => {
    expect(validateUserPresets([])).toEqual([]);
    const maximum = Array.from({ length: MAX_USER_PRESETS }, (_, index) => preset({ id: `preset-${index}` }));
    expect(validateUserPresets(maximum)).toHaveLength(200);
    expect(() => validateUserPresets([...maximum, preset()])).toThrow('at most 200');
    expect(() => validateUserPresets({})).toThrow('at most 200');
  });
  it('keeps only provided known settings, without filling unrelated adjustments', () => {
    const value = validateUserPresets([{ ...preset(), ignored: 'not persisted', settings: { exposure: 1, unknown: 40 } }])[0];
    expect(value).toEqual(preset());
    expect(value.settings).not.toHaveProperty('crop');
    expect(value).not.toHaveProperty('ignored');
  });
  it('returns independent copies of nested curves and masks', () => {
    const source = preset({ settings: { curve: defaultEdits().curve, masks: [createLocalMask('radial')] } });
    const exposure = source.settings.masks![0].exposure;
    const result = validateUserPresets([source])[0];
    result.settings.curve![0].y = 0.2;
    result.settings.masks![0].exposure = 3;
    expect(source.settings.curve![0].y).toBe(0);
    expect(source.settings.masks![0].exposure).toBe(exposure);
  });
  it.each([null, [], 'preset', 4])('rejects malformed preset records: %s', value => {
    expect(() => validateUserPresets([value])).toThrow('Invalid preset');
  });
  it('rejects duplicate IDs and trims user labels', () => {
    expect(() => validateUserPresets([preset(), preset()])).toThrow('duplicate');
    expect(validateUserPresets([preset({ id: ' id ', name: ' warm ', group: ' film ' })])[0]).toMatchObject({ id: 'id', name: 'warm', group: 'film' });
    expect(() => validateUserPresets([preset({ id: ' id' }), preset({ id: 'id ' })])).toThrow('duplicate');
  });
  it.each([
    { id: '' }, { id: 'a'.repeat(161) }, { name: ' ' }, { name: 'a'.repeat(MAX_PRESET_NAME_LENGTH + 1) },
    { group: ' ' }, { group: 'a'.repeat(MAX_PRESET_GROUP_LENGTH + 1) }, { name: 4 },
  ])('rejects invalid names, groups and IDs: %s', patch => {
    expect(() => validateUserPresets([{ ...preset(), ...patch }])).toThrow('nonempty');
  });
  it.each([{}, { unknown: 1 }, { exposure: undefined }])('rejects an empty usable settings patch: %s', settings => {
    expect(() => validateUserPresets([{ ...preset(), settings }])).toThrow('supported adjustment');
  });
  it.each([null, [], 'settings'])('rejects a malformed settings object: %s', settings => {
    expect(() => validateUserPresets([{ ...preset(), settings }])).toThrow('Invalid preset');
  });
  it.each([{ exposure: NaN }, { contrast: Infinity }, { monochrome: 1 }, { curve: [{ x: 0, y: 0 }] }, { masks: [{ type: 'invalid' }] }])('rejects invalid adjustment contents: %s', settings => {
    expect(() => validateUserPresets([{ ...preset(), settings }])).toThrow();
  });
  it('validates RGB curves while preserving selective settings', () => {
    const red = [{ x: 0, y: 0 }, { x: 0.5, y: 0.6 }, { x: 1, y: 1 }];
    const validated = validateUserPresets([preset({ settings: { channelCurves: { red, green: defaultEdits().curve, blue: defaultEdits().curve } } })])[0];
    expect(validated.settings.channelCurves?.red).toEqual(red);
    expect(validated.settings).not.toHaveProperty('exposure');
    expect(() => validateUserPresets([{ ...preset(), settings: { channelCurves: { red: [{ x: 0.1, y: 0 }, { x: 1, y: 1 }] } } }])).toThrow();
  });
  it('rejects the whole batch if a later preset is invalid', () => {
    const source = [preset(), preset({ id: 'bad', settings: { exposure: NaN } })];
    expect(() => validateUserPresets(source)).toThrow();
    expect(source[0]).toEqual(preset());
  });
  it('validates total library size rather than limiting only each incoming batch', () => {
    const first = detailedPreset('first'); const second = detailedPreset('second');
    expect(validateUserPresetLibrary([])).toEqual([]);
    expect(serializeUserPresets([first]).size).toBeLessThan(MAX_PRESET_FILE_BYTES);
    expect(serializeUserPresets([second]).size).toBeLessThan(MAX_PRESET_FILE_BYTES);
    expect(() => validateUserPresetLibrary([first, second])).toThrow(PresetLibrarySizeError);
    expect(() => validateUserPresetLibrary([first, second])).toThrow('complete preset library exceeds 2 MB');
  });
  it('accounts for UTF-8 bytes and reserves timestamp space for future exports', () => {
    const original = preset({ name: '旅行风格', group: '人像作品' });
    const checked = validateUserPresetLibrary([original]);
    const now = vi.spyOn(Date, 'now').mockReturnValue(Number.MAX_SAFE_INTEGER);
    try {
      const encoded = serializeUserPresets(checked);
      expect(encoded.size).toBeGreaterThan(JSON.stringify(document(checked)).length);
      expect(encoded.size).toBeLessThanOrEqual(MAX_PRESET_FILE_BYTES);
    } finally { now.mockRestore(); }
  });
});

describe('creating and editing user presets', () => {
  it('creates unique presets with only chosen groups and independent nested settings', () => {
    const edits = { ...defaultEdits(), exposure: 2, temperature: 20 };
    const first = createUserPreset('Warm', 'Portrait', edits, ['tone', 'curve']);
    const second = createUserPreset('Warm', 'Portrait', edits, ['tone']);
    expect(first.id).not.toBe(second.id);
    expect(first.settings).toMatchObject({ exposure: 2, curve: edits.curve, channelCurves: edits.channelCurves });
    expect(first.settings).not.toHaveProperty('temperature');
    first.settings.curve![0].y = 0.2;
    expect(edits.curve[0].y).toBe(0);
    expect(presetSettingGroups(first)).toEqual(['tone', 'curve']);
  });
  it('rejects creating an empty selection', () => {
    expect(() => createUserPreset('Empty', 'Tests', defaultEdits(), [])).toThrow('supported adjustment');
  });
  it('renames and regroups without changing settings or original object', () => {
    const source = preset({ settings: { curve: defaultEdits().curve } });
    const updated = updateUserPreset(source, 'Updated', 'New group');
    expect(updated).toEqual({ ...source, name: 'Updated', group: 'New group' });
    updated.settings.curve![0].y = 0.5;
    expect(source.settings.curve![0].y).toBe(0);
    expect(source.name).toBe('Warm');
  });
  it('replaces settings using the current image and chosen groups with stable ID', () => {
    const source = preset();
    const updated = updateUserPreset(source, 'Cool', 'Tests', { ...defaultEdits(), temperature: -30 }, ['whiteBalance']);
    expect(updated).toEqual({ id: source.id, name: 'Cool', group: 'Tests', settings: { temperature: -30, tint: 0 } });
    expect(source.settings.exposure).toBe(1);
    expect(presetSettingGroups(updated)).toEqual(['whiteBalance']);
  });
  it('requires both photo settings and group selection when updating settings', () => {
    expect(() => updateUserPreset(preset(), 'A', 'B', defaultEdits())).toThrow('requires an image');
    expect(() => updateUserPreset(preset(), 'A', 'B', undefined, ['tone'])).toThrow('requires an image');
  });
  it('recognizes empty and partial preset parameter groups', () => {
    expect(presetSettingGroups(preset({ settings: {} }))).toEqual([]);
    expect(presetSettingGroups(preset({ settings: { contrast: 1, masks: [] } }))).toEqual(['tone', 'masks']);
  });
});

describe('preset JSON import and export', () => {
  it('roundtrips a versioned schema with only selected fields', async () => {
    const source = [preset(), preset({ id: 'two', name: '第二个预设', settings: { crop: null, masks: [] } })];
    const blob = serializeUserPresets(source);
    expect(blob.type).toBe('application/json');
    const parsed = JSON.parse(await blob.text());
    expect(parsed).toMatchObject({ format: 'classic-web-darkroom-presets', version: 1, presets: source });
    expect(parsed.createdAt).toBeGreaterThan(0);
    expect(await parseUserPresets(blob)).toEqual(source);
  });
  it('reexports a compact large import without expanding it past the 2 MB file limit', async () => {
    const source = detailedPreset('compact');
    const compact = file(document([source]));
    const pretty = new Blob([JSON.stringify(document([source]), null, 2)]);
    expect(compact.size).toBeLessThan(MAX_PRESET_FILE_BYTES);
    expect(pretty.size).toBeGreaterThan(MAX_PRESET_FILE_BYTES);
    const imported = await parseUserPresets(compact);
    const output = serializeUserPresets(imported);
    expect(output.size).toBeLessThan(MAX_PRESET_FILE_BYTES);
    expect(await output.text()).not.toContain('\n');
    expect(await parseUserPresets(output)).toEqual(imported);
  });
  it('exports an empty internal library but rejects empty user imports', async () => {
    await expect(parseUserPresets(serializeUserPresets([]))).rejects.toThrow('contains no presets');
  });
  it('rejects empty or oversized files before reading them', async () => {
    const huge = new Blob([new Uint8Array(MAX_PRESET_FILE_BYTES + 1)]);
    const reader = vi.spyOn(huge, 'arrayBuffer');
    await expect(parseUserPresets(huge)).rejects.toThrow('2 MB');
    expect(reader).not.toHaveBeenCalled();
    await expect(parseUserPresets(new Blob())).rejects.toThrow('2 MB');
  });
  it.each(['{broken', '{"__proto__":{}}', '{"constructor":{}}', '{"prototype":{}}'])('rejects malformed or unsafe JSON: %s', async text => {
    await expect(parseUserPresets(new Blob([text]))).rejects.toThrow('damaged or invalid');
  });
  it('rejects invalid UTF-8 and read failures', async () => {
    await expect(parseUserPresets(new Blob([new Uint8Array([0xff, 0xfe])]))).rejects.toThrow('damaged or invalid');
    const unreadable = file(document());
    vi.spyOn(unreadable, 'arrayBuffer').mockRejectedValue(new Error('I/O failure'));
    await expect(parseUserPresets(unreadable)).rejects.toThrow('damaged or invalid');
  });
  it.each([{ format: 'adobe-xmp' }, { version: 2 }])('rejects unknown schema/version: %s', async patch => {
    await expect(parseUserPresets(file(document([preset()], patch)))).rejects.toThrow('Unsupported preset format');
  });
  it.each([-1, null, 'yesterday'])('rejects invalid timestamps: %s', async createdAt => {
    await expect(parseUserPresets(file(document([preset()], { createdAt })))).rejects.toThrow('timestamp');
  });
  it('rejects a mixed valid and invalid import atomically', async () => {
    await expect(parseUserPresets(file(document([preset(), { ...preset({ id: 'bad' }), settings: { exposure: null } }])))).rejects.toThrow();
  });
  it('refuses to export a preset library larger than 2 MB', () => {
    expect(() => serializeUserPresets([detailedPreset('first'), detailedPreset('second')])).toThrow('exceeds 2 MB');
  });
});
