import { describe, expect, it } from 'vitest';
import type { EditSettings } from '../types';
import { defaultEdits } from './defaults';
import type { LibraryView } from './library-views';
import { QUICK_DEVELOP_FIELDS, quickDevelopTargetIds, resolveQuickDevelop, type QuickDevelopAction, type QuickDevelopField } from './quick-develop';

function increment(field: QuickDevelopField, direction: -1 | 1 = 1, size: 'small' | 'large' = 'small', fine = false): QuickDevelopAction {
  return { kind: 'increment', field, direction, size, fine };
}

function apply(current: EditSettings, action: QuickDevelopAction): EditSettings {
  return { ...current, ...resolveQuickDevelop(current, action) };
}

describe('Quick Develop relative adjustments', () => {
  it.each(QUICK_DEVELOP_FIELDS)('uses small and large steps for %s in both directions', field => {
    const current = defaultEdits();
    const small = field === 'exposure' ? 1 / 3 : 5;
    const large = field === 'exposure' ? 1 : 20;
    expect(resolveQuickDevelop(current, increment(field))).toEqual({ [field]: small });
    expect(resolveQuickDevelop(current, increment(field, -1))).toEqual({ [field]: -small });
    expect(resolveQuickDevelop(current, increment(field, 1, 'large'))).toEqual({ [field]: large });
    expect(resolveQuickDevelop(current, increment(field, -1, 'large'))).toEqual({ [field]: -large });
  });

  it.each(QUICK_DEVELOP_FIELDS)('halves both step sizes for fine adjustment of %s', field => {
    const current = defaultEdits();
    const small = field === 'exposure' ? 1 / 6 : 2.5;
    const large = field === 'exposure' ? 0.5 : 10;
    expect(resolveQuickDevelop(current, increment(field, 1, 'small', true))).toEqual({ [field]: small });
    expect(resolveQuickDevelop(current, increment(field, -1, 'small', true))).toEqual({ [field]: -small });
    expect(resolveQuickDevelop(current, increment(field, 1, 'large', true))).toEqual({ [field]: large });
    expect(resolveQuickDevelop(current, increment(field, -1, 'large', true))).toEqual({ [field]: -large });
  });

  it('keeps the difference between independent targets instead of copying the active value', () => {
    const first = { ...defaultEdits(), exposure: -1.75, contrast: -12, saturation: 30 };
    const second = { ...defaultEdits(), exposure: 0.8, contrast: 23, saturation: -40 };
    const action = increment('exposure');
    const firstResult = apply(first, action); const secondResult = apply(second, action);
    expect(firstResult.exposure).toBeCloseTo(-1.75 + 1 / 3, 14);
    expect(secondResult.exposure).toBeCloseTo(0.8 + 1 / 3, 14);
    expect(secondResult.exposure - firstResult.exposure).toBeCloseTo(second.exposure - first.exposure, 14);
    expect(firstResult.contrast).toBe(-12); expect(secondResult.contrast).toBe(23);
    expect(firstResult.saturation).toBe(30); expect(secondResult.saturation).toBe(-40);
  });

  it('adds three thirds to one stop without truncating each click to decimal hundredths', () => {
    let current = defaultEdits();
    for (let index = 0; index < 3; index++) current = apply(current, increment('exposure'));
    expect(current.exposure).toBe(1);
    for (let index = 0; index < 3; index++) current = apply(current, increment('exposure'));
    expect(current.exposure).toBeCloseTo(2, 14);
    for (let index = 0; index < 6; index++) current = apply(current, increment('exposure', -1));
    expect(current.exposure).toBeCloseTo(0, 14);
  });

  it('preserves arbitrary fractional initial exposure through fine increments and reversals', () => {
    const initial = 0.123456789012345;
    let current = { ...defaultEdits(), exposure: initial };
    for (let index = 0; index < 6; index++) current = apply(current, increment('exposure', 1, 'small', true));
    expect(current.exposure).toBeCloseTo(initial + 1, 14);
    for (let index = 0; index < 6; index++) current = apply(current, increment('exposure', -1, 'small', true));
    expect(current.exposure).toBeCloseTo(initial, 14);
  });

  it.each(QUICK_DEVELOP_FIELDS)('clamps both edges of %s and permits returning from a boundary', field => {
    const limit = field === 'exposure' ? 5 : 100;
    const step = field === 'exposure' ? 1 / 3 : 5;
    const upper = { ...defaultEdits(), [field]: limit - 0.1 };
    const lower = { ...defaultEdits(), [field]: -limit + 0.1 };
    expect(resolveQuickDevelop(upper, increment(field))).toEqual({ [field]: limit });
    expect(resolveQuickDevelop(lower, increment(field, -1))).toEqual({ [field]: -limit });
    expect(resolveQuickDevelop({ ...upper, [field]: limit }, increment(field))).toEqual({ [field]: limit });
    expect(resolveQuickDevelop({ ...lower, [field]: -limit }, increment(field, -1))).toEqual({ [field]: -limit });
    expect(resolveQuickDevelop({ ...upper, [field]: limit }, increment(field, -1))).toEqual({ [field]: limit - step });
    expect(resolveQuickDevelop({ ...lower, [field]: -limit }, increment(field))).toEqual({ [field]: -limit + step });
  });

  it('still changes another target when the first target is already at its limit', () => {
    const action = increment('contrast', 1, 'large');
    expect(resolveQuickDevelop({ ...defaultEdits(), contrast: 100 }, action)).toEqual({ contrast: 100 });
    expect(resolveQuickDevelop({ ...defaultEdits(), contrast: -10 }, action)).toEqual({ contrast: 10 });
  });

  it.each(QUICK_DEVELOP_FIELDS)('normalizes finite legacy %s values to the current engine bounds before incrementing without overflow', field => {
    const limit = field === 'exposure' ? 5 : 100;
    const step = field === 'exposure' ? 1 / 3 : 5;
    const current = defaultEdits();
    expect(resolveQuickDevelop({ ...current, [field]: Number.MAX_VALUE }, increment(field))).toEqual({ [field]: limit });
    expect(resolveQuickDevelop({ ...current, [field]: Number.MAX_VALUE }, increment(field, -1))).toEqual({ [field]: limit - step });
    expect(resolveQuickDevelop({ ...current, [field]: -Number.MAX_VALUE }, increment(field, -1))).toEqual({ [field]: -limit });
    expect(resolveQuickDevelop({ ...current, [field]: -Number.MAX_VALUE }, increment(field))).toEqual({ [field]: -limit + step });
  });

  it('does not mutate the settings or the requested action', () => {
    const current = defaultEdits(); current.hsl.orange.saturation = 32; current.detail.colorNoise = 40;
    const before = structuredClone(current);
    const action = Object.freeze(increment('contrast', -1, 'large'));
    Object.freeze(current);
    const patch = resolveQuickDevelop(current, action);
    expect(patch).toEqual({ contrast: -20 }); expect(current).toEqual(before);
    patch.contrast = 80; expect(current.contrast).toBe(0);
    expect(action).toEqual({ kind: 'increment', field: 'contrast', direction: -1, size: 'large', fine: false });
  });

  it('treats an omitted fine flag as the regular step and returns positive zero', () => {
    expect(resolveQuickDevelop(defaultEdits(), { kind: 'increment', field: 'contrast', direction: 1, size: 'small' })).toEqual({ contrast: 5 });
    const result = resolveQuickDevelop({ ...defaultEdits(), contrast: -5 }, increment('contrast'));
    expect(result.contrast).toBe(0); expect(Object.is(result.contrast, -0)).toBe(false);
  });
});

describe('Quick Develop explicit resets and treatment', () => {
  it.each(QUICK_DEVELOP_FIELDS)('resets only %s, including an already neutral target', field => {
    const current = defaultEdits(); current[field] = field === 'exposure' ? 2 : 35;
    current.grain = 45; current.hsl.blue.luminance = -20;
    const action: QuickDevelopAction = { kind: 'reset-field', field };
    expect(resolveQuickDevelop(current, action)).toEqual({ [field]: defaultEdits()[field] });
    expect(resolveQuickDevelop(defaultEdits(), action)).toEqual({ [field]: defaultEdits()[field] });
    expect(current[field]).toBe(field === 'exposure' ? 2 : 35);
    expect(current.grain).toBe(45); expect(current.hsl.blue.luminance).toBe(-20);
  });

  it('changes only the requested treatment', () => {
    const current = defaultEdits(); current.saturation = -40;
    expect(resolveQuickDevelop(current, { kind: 'treatment', monochrome: true })).toEqual({ monochrome: true });
    expect(resolveQuickDevelop({ ...current, monochrome: true }, { kind: 'treatment', monochrome: false })).toEqual({ monochrome: false });
    expect(resolveQuickDevelop(current, { kind: 'treatment', monochrome: false })).toEqual({ monochrome: false });
    expect(current.monochrome).toBe(false); expect(current.saturation).toBe(-40);
  });

  it('returns complete independent defaults for every reset-all request', () => {
    const current = defaultEdits(); current.exposure = 2; current.detail.colorNoise = 50; current.hsl.orange.hue = 70;
    const before = structuredClone(current);
    const first = resolveQuickDevelop(current, { kind: 'reset-all' });
    const second = resolveQuickDevelop(current, { kind: 'reset-all' });
    expect(first).toEqual(defaultEdits()); expect(second).toEqual(defaultEdits()); expect(current).toEqual(before);
    first.detail!.colorNoise = 80; first.curve![0].y = 0.5; first.hsl!.orange.hue = 90;
    first.channelCurves!.red[1].y = 0.9; first.colorGrading!.shadows.hue = 100;
    expect(second).toEqual(defaultEdits()); expect(current).toEqual(before);
  });
});

describe('Quick Develop runtime validation', () => {
  it.each([null, undefined, false, 1, 'increment', [], {}, { kind: 'unknown' }, { kind: 'reset-all', exposure: NaN }].map(action => ({ action })))('rejects malformed actions: %j', ({ action }) => {
    expect(() => resolveQuickDevelop(defaultEdits(), action as QuickDevelopAction)).toThrow('Invalid Quick Develop action.');
  });

  it.each([undefined, null, 0, {}, 'dehaze', 'sharpness', 'constructor', '__proto__', 'toString', 'detail.colorNoise'])('rejects unsupported fields: %j', value => {
    for (const action of [{ kind: 'reset-field', field: value }, { kind: 'increment', field: value, direction: 1, size: 'small' }]) {
      expect(() => resolveQuickDevelop(defaultEdits(), action as QuickDevelopAction)).toThrow('Unsupported Quick Develop field.');
    }
  });

  it.each([undefined, null, false, true, 0, 2, -2, '1', '-1', NaN, Infinity, -Infinity])('rejects invalid directions without coercion: %j', direction => {
    const action = { kind: 'increment', field: 'exposure', direction, size: 'small' } as QuickDevelopAction;
    expect(() => resolveQuickDevelop(defaultEdits(), action)).toThrow('Invalid Quick Develop direction.');
  });

  it.each([undefined, null, false, 1, NaN, Infinity, 'medium', 'SMALL'])('rejects invalid step sizes: %j', size => {
    const action = { kind: 'increment', field: 'exposure', direction: 1, size } as QuickDevelopAction;
    expect(() => resolveQuickDevelop(defaultEdits(), action)).toThrow('Invalid Quick Develop step size.');
  });

  it.each([null, 0, 1, 'true', 'false', NaN, Infinity])('rejects invalid fine flags: %j', fine => {
    const action = { kind: 'increment', field: 'exposure', direction: 1, size: 'small', fine } as unknown as QuickDevelopAction;
    expect(() => resolveQuickDevelop(defaultEdits(), action)).toThrow('Invalid Quick Develop fine adjustment.');
  });

  it.each([undefined, null, 0, 1, 'true', 'false', NaN, Infinity])('rejects invalid treatment flags: %j', monochrome => {
    expect(() => resolveQuickDevelop(defaultEdits(), { kind: 'treatment', monochrome } as unknown as QuickDevelopAction)).toThrow('Invalid Quick Develop treatment.');
  });

  it.each([null, undefined, false, 1, 'settings', []].map(current => ({ current })))('rejects malformed settings: %j', ({ current }) => {
    expect(() => resolveQuickDevelop(current as unknown as EditSettings, increment('exposure'))).toThrow('Invalid Quick Develop settings.');
  });

  it.each(QUICK_DEVELOP_FIELDS)('rejects nonfinite or nonnumeric current %s for every action', field => {
    const actions: QuickDevelopAction[] = [increment(field), { kind: 'reset-field', field }, { kind: 'treatment', monochrome: true }, { kind: 'reset-all' }];
    for (const value of [NaN, Infinity, -Infinity, '0', null, undefined, true, {}, []]) {
      const current = { ...defaultEdits(), [field]: value } as EditSettings;
      for (const action of actions) expect(() => resolveQuickDevelop(current, action)).toThrow('Quick Develop settings must contain finite numeric values.');
    }
  });

  it('rejects missing or inherited settings and action fields', () => {
    const missing = defaultEdits(); delete (missing as Partial<EditSettings>).contrast;
    expect(() => resolveQuickDevelop(missing, increment('exposure'))).toThrow('Quick Develop settings must contain finite numeric values.');
    expect(() => resolveQuickDevelop(Object.create(defaultEdits()) as EditSettings, increment('exposure'))).toThrow('Quick Develop settings must contain finite numeric values.');
    expect(() => resolveQuickDevelop(defaultEdits(), Object.create({ kind: 'reset-all' }) as QuickDevelopAction)).toThrow('Invalid Quick Develop action.');
    const action = Object.assign(Object.create({ field: 'exposure' }), { kind: 'reset-field' }) as QuickDevelopAction;
    expect(() => resolveQuickDevelop(defaultEdits(), action)).toThrow('Unsupported Quick Develop field.');
    const inheritedFine = Object.assign(Object.create({ fine: true }), { kind: 'increment', field: 'exposure', direction: 1, size: 'small' }) as QuickDevelopAction;
    expect(() => resolveQuickDevelop(defaultEdits(), inheritedFine)).toThrow('Invalid Quick Develop fine adjustment.');
  });

  it('rejects an invalid current treatment without changing any settings', () => {
    const current = { ...defaultEdits(), monochrome: 'false' } as unknown as EditSettings;
    expect(() => resolveQuickDevelop(current, increment('exposure'))).toThrow('Invalid Quick Develop treatment.');
    expect(current.monochrome).toBe('false'); expect(current.exposure).toBe(0);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe('Quick Develop view selection', () => {
  it('uses every visible selected photo in Grid, deduplicates and preserves selection order', () => {
    const selected = Object.freeze(['third', 'first', 'third', 'second']);
    const result = quickDevelopTargetIds('grid', selected, 'first');
    expect(result).toEqual(['third', 'first', 'second']);
    result.push('another'); expect(selected).toEqual(['third', 'first', 'third', 'second']);
    expect(quickDevelopTargetIds('grid', selected, null)).toEqual(['third', 'first', 'second']);
    expect(quickDevelopTargetIds('grid', selected, 'hidden')).toEqual(['third', 'first', 'second']);
  });

  it.each(['loupe', 'compare', 'survey'] as const)('uses only a selected active photo in %s', view => {
    expect(quickDevelopTargetIds(view, ['first', 'active', 'active', 'third'], 'active')).toEqual(['active']);
    expect(quickDevelopTargetIds(view, ['first', 'third'], 'active')).toEqual([]);
    expect(quickDevelopTargetIds(view, ['first', 'third'], null)).toEqual([]);
    expect(quickDevelopTargetIds(view, [], 'active')).toEqual([]);
  });

  it.each(['grid', 'loupe', 'compare', 'survey'] as const)('keeps an empty visible selection empty in %s', view => {
    expect(quickDevelopTargetIds(view, [], null)).toEqual([]);
    expect(quickDevelopTargetIds(view, [], 'hidden')).toEqual([]);
  });

  it.each([undefined, null, false, 0, 'develop', 'GRID', ''])('rejects invalid library views: %j', view => {
    expect(() => quickDevelopTargetIds(view as LibraryView, ['first'], 'first')).toThrow('Invalid Quick Develop library view.');
  });

  it.each([undefined, null, 'first', {}, [null], [1], [''], ['  '], new Array(1)].map(selection => ({ selection })))('rejects malformed selections: %j', ({ selection }) => {
    expect(() => quickDevelopTargetIds('grid', selection as readonly string[], null)).toThrow('Invalid Quick Develop selection.');
  });

  it.each([undefined, false, 0, NaN, Infinity, {}, '', '  '])('rejects malformed active IDs: %j', activeId => {
    expect(() => quickDevelopTargetIds('loupe', ['first'], activeId as string)).toThrow('Invalid Quick Develop active photo.');
  });
});
