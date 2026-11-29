import { describe, expect, it } from 'vitest';
import { defaultEdits } from './defaults';
import { DEFAULT_EDIT_GROUPS, EDIT_GROUPS, selectEditSettings } from './edit-transfer';

describe('selective edit transfer', () => {
  it('copies chosen tone settings without replacing target geometry or local work', () => {
    const source = { ...defaultEdits(), exposure: 2, temperature: 30 };
    const target = { ...defaultEdits(), crop: { x: 0.1, y: 0.2, width: 0.5, height: 0.6 }, temperature: -12 };
    const result = { ...target, ...selectEditSettings(source, ['tone']) };
    expect(result.exposure).toBe(2);
    expect(result.temperature).toBe(-12);
    expect(result.crop).toEqual(target.crop);
  });
  it('keeps default sync limited to global appearance and supports explicitly resetting local work', () => {
    const patch = selectEditSettings(defaultEdits(), DEFAULT_EDIT_GROUPS);
    expect(patch).toHaveProperty('colorGrading');
    for (const key of ['masks', 'crop', 'retouches', 'perspective']) expect(patch).not.toHaveProperty(key);
    expect(selectEditSettings(defaultEdits(), ['masks', 'retouch', 'crop'])).toMatchObject({ masks: [], retouches: [], crop: null });
  });
  it('copies all existing edit settings and returns isolated nested objects', () => {
    const source = defaultEdits();
    source.masks = [{ id: 'mask', type: 'radial', x: 0.5, y: 0.5, radius: 0.2, exposure: 1, temperature: 0, saturation: 0, inverted: false }];
    const result = selectEditSettings(source, EDIT_GROUPS.map(group => group.id));
    expect(result).toEqual(source);
    result.curve![0].y = 0.2;
    result.colorGrading!.shadows.saturation = 70;
    result.masks![0].exposure = 3;
    expect(source.curve[0].y).toBe(0);
    expect(source.colorGrading.shadows.saturation).toBe(0);
    expect(source.masks[0].exposure).toBe(1);
  });
  it('handles empty and repeated groups without mutating source settings', () => {
    const source = defaultEdits();
    expect(selectEditSettings(source, [])).toEqual({});
    expect(selectEditSettings(source, ['tone', 'tone'])).toEqual(selectEditSettings(source, ['tone']));
    expect(source).toEqual(defaultEdits());
  });
});
