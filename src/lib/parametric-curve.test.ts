import { describe, expect, it } from 'vitest';
import { defaultParametricCurve, isNeutralParametricCurve, moveParametricSplit, normalizeParametricCurve, PARAMETRIC_REGIONS, PARAMETRIC_SPLITS, parametricCurveLookup, type ParametricCurve, type ParametricSplit } from './parametric-curve';

const identity = Float32Array.from({ length: 256 }, (_, index) => index / 255);
const difference = (first: Float32Array, second: Float32Array) => Math.max(...first.map((value, index) => Math.abs(value - second[index])));

describe('parametric curve settings', () => {
  it('creates independent neutral settings with three ordered default splits', () => {
    const first = defaultParametricCurve(); const second = defaultParametricCurve();
    expect(first).toEqual({ shadows: 0, darks: 0, lights: 0, highlights: 0, shadowSplit: 25, midtoneSplit: 50, highlightSplit: 75 });
    first.shadows = 30; first.shadowSplit = 10;
    expect(second.shadows).toBe(0); expect(second.shadowSplit).toBe(25);
  });

  it.each([undefined, null, {}, [], 'invalid', 42])('fills absent or malformed settings without producing invalid values: %j', value => {
    expect(normalizeParametricCurve(value as Partial<ParametricCurve> | null)).toEqual(defaultParametricCurve());
    expect(isNeutralParametricCurve(value as Partial<ParametricCurve> | null)).toBe(true);
  });

  it('normalizes partial values without mutating or retaining extra fields', () => {
    const input = Object.freeze({ shadows: 12.5, lights: -40, midtoneSplit: 60, extra: 'ignored' });
    const normalized = normalizeParametricCurve(input);
    expect(normalized).toEqual({ ...defaultParametricCurve(), shadows: 12.5, lights: -40, midtoneSplit: 60 });
    normalized.shadows = 70;
    expect(input.shadows).toBe(12.5); expect('extra' in normalized).toBe(false);
  });

  it.each(PARAMETRIC_REGIONS)('clamps %s and replaces non-finite or non-numeric values with neutral', region => {
    expect(normalizeParametricCurve({ [region]: 500 })[region]).toBe(100);
    expect(normalizeParametricCurve({ [region]: -500 })[region]).toBe(-100);
    for (const invalid of [NaN, Infinity, -Infinity, null, '30', {}, []]) {
      const settings = { [region]: invalid } as Partial<ParametricCurve>;
      expect(normalizeParametricCurve(settings)[region]).toBe(0);
      expect(isNeutralParametricCurve(settings)).toBe(true);
    }
    expect(isNeutralParametricCurve({ [region]: 0.001 })).toBe(false);
    expect(isNeutralParametricCurve({ [region]: -0.001 })).toBe(false);
  });

  it.each([
    { shadowSplit: -100, midtoneSplit: -100, highlightSplit: -100 },
    { shadowSplit: 500, midtoneSplit: 500, highlightSplit: 500 },
    { shadowSplit: 90, midtoneSplit: 10, highlightSplit: 20 },
    { shadowSplit: 50, midtoneSplit: 50, highlightSplit: 50 },
    { shadowSplit: NaN, midtoneSplit: Infinity, highlightSplit: -Infinity },
  ])('repairs invalid splits while preserving names and minimum separation: %j', settings => {
    const result = normalizeParametricCurve(settings);
    expect(result.shadowSplit).toBeGreaterThanOrEqual(1);
    expect(result.midtoneSplit - result.shadowSplit).toBeGreaterThanOrEqual(1);
    expect(result.highlightSplit - result.midtoneSplit).toBeGreaterThanOrEqual(1);
    expect(result.highlightSplit).toBeLessThanOrEqual(99);
    expect(normalizeParametricCurve(result)).toEqual(result);
    expect(isNeutralParametricCurve(result)).toBe(true);
    expect(parametricCurveLookup(result)).toEqual(identity);
  });

  it('preserves valid fractional split values and prioritizes the middle split when repairing crossings', () => {
    const settings = { shadowSplit: 15.25, midtoneSplit: 39.5, highlightSplit: 85.75 };
    expect(normalizeParametricCurve(settings)).toMatchObject(settings);
    expect(normalizeParametricCurve({ shadowSplit: 90, midtoneSplit: 10, highlightSplit: 20 })).toMatchObject({ shadowSplit: 9, midtoneSplit: 10, highlightSplit: 20 });
  });
});

describe('parametric split movement', () => {
  it.each([
    ['shadowSplit', -20, 1], ['shadowSplit', 90, 49],
    ['midtoneSplit', 0, 26], ['midtoneSplit', 100, 74],
    ['highlightSplit', -20, 51], ['highlightSplit', 120, 99],
  ] as const)('clamps %s at %i to %i without moving other parameters', (split, requested, expected) => {
    const settings = Object.freeze({ ...defaultParametricCurve(), shadows: 35, lights: -15 });
    const result = moveParametricSplit(settings, split, requested);
    expect(result).toEqual({ ...settings, [split]: expected });
    expect(settings[split]).toBe(defaultParametricCurve()[split]);
  });

  it.each(PARAMETRIC_SPLITS)('preserves %s when the new position is invalid', split => {
    for (const value of [NaN, Infinity, -Infinity]) expect(moveParametricSplit(defaultParametricCurve(), split, value)).toEqual(defaultParametricCurve());
  });

  it('accepts fractional movement, repairs missing input and ignores unknown split names', () => {
    expect(moveParametricSplit(undefined, 'midtoneSplit', 51.75).midtoneSplit).toBe(51.75);
    expect(moveParametricSplit(null, 'shadowSplit', 20).shadowSplit).toBe(20);
    expect(moveParametricSplit(defaultParametricCurve(), 'unknown' as ParametricSplit, 20)).toEqual(defaultParametricCurve());
  });
});

describe('parametric curve lookup', () => {
  it('returns independent 256-entry identity maps for neutral and legacy settings', () => {
    for (const settings of [undefined, null, {}, defaultParametricCurve(), { shadowSplit: 1, midtoneSplit: 98, highlightSplit: 99 }]) {
      expect(parametricCurveLookup(settings)).toEqual(identity);
    }
    const table = parametricCurveLookup(); table[100] = 0;
    expect(parametricCurveLookup()).toEqual(identity);
  });

  it.each([
    ['shadows', 32, 224], ['darks', 96, 240], ['lights', 159, 16], ['highlights', 223, 32],
  ] as const)('makes positive %s lighten and negative values darken its region without affecting distant tones', (region, center, distant) => {
    const positive = parametricCurveLookup({ [region]: 100 });
    const negative = parametricCurveLookup({ [region]: -100 });
    expect(positive[center] - identity[center]).toBeGreaterThan(0.03);
    expect(identity[center] - negative[center]).toBeGreaterThan(0.03);
    expect(positive[distant]).toBe(identity[distant]); expect(negative[distant]).toBe(identity[distant]);
    for (let index = 0; index < 256; index++) {
      expect(positive[index]).toBeGreaterThanOrEqual(identity[index]);
      expect(negative[index]).toBeLessThanOrEqual(identity[index]);
      expect(positive[index] + negative[index]).toBeCloseTo(identity[index] * 2, 6);
    }
  });

  it.each(PARAMETRIC_REGIONS)('responds continuously to small %s changes', region => {
    const lower = parametricCurveLookup({ [region]: 40 });
    const higher = parametricCurveLookup({ [region]: 41 });
    expect(difference(lower, higher)).toBeGreaterThan(0.0001);
    expect(difference(lower, higher)).toBeLessThan(0.001);
  });

  it.each(PARAMETRIC_SPLITS)('moves the affected range continuously when %s changes', split => {
    const settings = { ...defaultParametricCurve(), shadows: 80, darks: -60, lights: 40, highlights: -90 };
    const original = parametricCurveLookup(settings);
    expect(difference(original, parametricCurveLookup(moveParametricSplit(settings, split, settings[split] + 8)))).toBeGreaterThan(0.001);
    expect(difference(original, parametricCurveLookup(moveParametricSplit(settings, split, settings[split] + 0.001)))).toBeLessThan(0.0001);
  });

  it('changes the shadow region extent when its split is moved', () => {
    const small = parametricCurveLookup({ shadows: 100, shadowSplit: 10 });
    const large = parametricCurveLookup({ shadows: 100, shadowSplit: 40 });
    expect(small[90]).toBe(identity[90]);
    expect(large[90]).toBeGreaterThan(identity[90]);
    expect(large[40] - identity[40]).toBeGreaterThan(small[40] - identity[40]);
  });

  it('preserves finite, bounded, strictly increasing values at all extreme combinations and narrow split ranges', () => {
    const splits = [
      { shadowSplit: 25, midtoneSplit: 50, highlightSplit: 75 },
      { shadowSplit: 1, midtoneSplit: 2, highlightSplit: 3 },
      { shadowSplit: 97, midtoneSplit: 98, highlightSplit: 99 },
      { shadowSplit: 1, midtoneSplit: 50, highlightSplit: 99 },
      { shadowSplit: 49, midtoneSplit: 50, highlightSplit: 51 },
      { shadowSplit: 10.25, midtoneSplit: 11.25, highlightSplit: 98.75 },
    ];
    for (const boundaries of splits) for (let combination = 0; combination < 16; combination++) {
      const controls = Object.fromEntries(PARAMETRIC_REGIONS.map((region, index) => [region, combination & (1 << index) ? 100 : -100]));
      const table = parametricCurveLookup({ ...boundaries, ...controls });
      expect(table[0]).toBe(0); expect(table[255]).toBe(1);
      for (let index = 1; index < table.length; index++) {
        expect(Number.isFinite(table[index])).toBe(true);
        expect(table[index]).toBeGreaterThan(table[index - 1]);
        expect(table[index]).toBeLessThanOrEqual(1);
        const slope = (table[index] - table[index - 1]) * 255;
        expect(slope).toBeGreaterThanOrEqual(0.0999);
        expect(slope).toBeLessThanOrEqual(1.9001);
      }
    }
  });

  it('keeps the sampled curve smooth at region centers and overlap boundaries', () => {
    const table = parametricCurveLookup({ shadows: 100, darks: -100, lights: 100, highlights: -100 });
    const slopes = Array.from({ length: 255 }, (_, index) => (table[index + 1] - table[index]) * 255);
    for (let index = 1; index < slopes.length; index++) expect(Math.abs(slopes[index] - slopes[index - 1])).toBeLessThan(0.08);
  });

  it('normalizes invalid values before rendering without mutating source settings', () => {
    const settings = Object.freeze({ shadows: 1000, darks: -1000, lights: NaN, highlights: Infinity, shadowSplit: 80, midtoneSplit: 20, highlightSplit: -1 });
    expect(parametricCurveLookup(settings)).toEqual(parametricCurveLookup(normalizeParametricCurve(settings)));
    expect(settings.shadowSplit).toBe(80); expect(settings.shadows).toBe(1000);
  });
});
