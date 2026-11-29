import { describe, expect, it } from 'vitest';
import type { PhotoRecord } from '../types';
import { createPhotoRecord } from './catalog';
import { createSmartCollectionMatcher, MAX_SMART_RULES, normalizeSmartCollectionDefinition, photoMatchesSmartCollection, validateSmartCollectionDefinition, type SmartCollectionDefinition, type SmartCollectionRule } from './smart-collections';

function photo(patch: Partial<PhotoRecord> = {}): PhotoRecord {
  return { ...createPhotoRecord({ id: 'scene', name: 'Alpine Scene.JPG', blob: null, source: '', thumbnail: '', width: 20, height: 10, bytes: 0, mime: 'image/jpeg', importedAt: Date.parse('2024-03-01T15:30:00Z') }), rating: 4, flag: 'picked', color: 'blue', keywords: ['Mountain', 'Green valley'], metadata: { camera: 'Sony Alpha', lens: 'FE 35mm F1.8', capturedAt: '2024-02-29T23:59:59.999Z' }, ...patch };
}
function definition(rule: SmartCollectionRule, mode: SmartCollectionDefinition['mode'] = 'all'): SmartCollectionDefinition { return { mode, rules: [rule] }; }
function matches(rule: SmartCollectionRule, patch?: Partial<PhotoRecord>) { return photoMatchesSmartCollection(photo(patch), definition(rule)); }
const ratingRule: SmartCollectionRule = { id: 'rating', field: 'rating', operator: 'gte', value: 4 };

describe('smart collection definitions', () => {
  it('normalizes a defensive copy, trims text and IDs, and drops unknown fields', () => {
    const input = { mode: 'all', extra: true, rules: [{ id: ' name ', field: 'name', operator: 'contains', value: ' Alpine ', extra: true }] };
    const result = normalizeSmartCollectionDefinition(input);
    expect(result).toEqual({ mode: 'all', rules: [{ id: 'name', field: 'name', operator: 'contains', value: 'Alpine' }] });
    expect(input.rules[0].value).toBe(' Alpine ');
    result.rules[0].value = 'Changed';
    expect(input.rules[0].value).toBe(' Alpine ');
    expect(validateSmartCollectionDefinition(input)).toBe(true);
  });

  it.each([null, undefined, [], {}, { mode: 'xor', rules: [ratingRule] }, { mode: { toString: (): string => 'all' }, rules: [ratingRule] }, { mode: 'all', rules: null }, { mode: 'none', rules: [] }, { mode: 'all', rules: [null] }])('rejects invalid definition %j without matching any photo', invalid => {
    expect(validateSmartCollectionDefinition(invalid)).toBe(false);
    expect(() => normalizeSmartCollectionDefinition(invalid)).toThrow();
    expect(photoMatchesSmartCollection(photo(), invalid)).toBe(false);
  });

  it.each([
    { ...ratingRule, id: '' }, { ...ratingRule, id: ' ' }, { ...ratingRule, id: 'x'.repeat(101) },
    { ...ratingRule, operator: 'contains' }, { ...ratingRule, operator: { toString: () => 'gte' } },
    ...[-1, 6, 1.5, NaN, Infinity, '4', null].map(value => ({ ...ratingRule, value })),
    { id: 'flag', field: 'flag', operator: 'eq', value: 'unknown' },
    { id: 'color', field: 'color', operator: 'eq', value: 'orange' },
    { id: 'format', field: 'format', operator: 'eq', value: 'jpeg' },
    { id: 'flag', field: 'flag', operator: 'gte', value: 'picked' },
    { id: 'name', field: 'name', operator: 'contains', value: ' ' },
    { id: 'name', field: 'name', operator: 'contains', value: 'x'.repeat(201) },
    { id: 'name', field: 'name', operator: 'contains', value: 3 },
    { id: 'name', field: 'name', operator: 'eq', value: 'scene' },
    { id: 'date', field: 'capturedAt', operator: 'eq', value: '2024-01-01' },
    ...['2023-02-29', '2024-02-30', '2024-13-01', '2024-1-1', '2024-01-01T00:00:00Z', ''].map(value => ({ id: 'date', field: 'capturedAt', operator: 'onOrAfter', value })),
    { id: 'date', field: 'capturedAt', operator: 'between', value: '2024-03-01' },
    { id: 'date', field: 'capturedAt', operator: 'between', value: '2024-03-01', endValue: '2024-02-29' },
    { id: 'date', field: 'capturedAt', operator: 'between', value: '2024-03-01', endValue: 'invalid' },
    { id: 'group', field: 'group', mode: 'all', rules: [ratingRule] },
  ])('rejects malformed or unsupported rule %j', rule => {
    const invalid = { mode: 'none', rules: [rule] };
    expect(() => normalizeSmartCollectionDefinition(invalid)).toThrow();
    expect(createSmartCollectionMatcher(invalid)(photo())).toBe(false);
  });

  it('requires distinct IDs and 1–20 rules, including in none mode', () => {
    expect(validateSmartCollectionDefinition({ mode: 'all', rules: [ratingRule, { ...ratingRule, id: ' rating ' }] })).toBe(false);
    const rules = Array.from({ length: MAX_SMART_RULES }, (_, index) => ({ ...ratingRule, id: String(index) }));
    expect(validateSmartCollectionDefinition({ mode: 'all', rules })).toBe(true);
    expect(validateSmartCollectionDefinition({ mode: 'none', rules: [...rules, { ...ratingRule, id: 'extra' }] })).toBe(false);
    for (const mode of ['all', 'any', 'none']) expect(createSmartCollectionMatcher({ mode, rules: [] })(photo())).toBe(false);
  });
});

describe('smart collection photo matching', () => {
  it.each([
    ['eq', 4, true], ['eq', 3, false], ['ne', 4, false], ['ne', 3, true],
    ['gte', 4, true], ['gte', 5, false], ['lte', 4, true], ['lte', 3, false],
    ['gt', 4, false], ['gt', 3, true], ['lt', 4, false], ['lt', 5, true],
  ] as const)('compares rating %s %s', (operator, value, expected) => {
    expect(matches({ id: 'rating', field: 'rating', operator, value })).toBe(expected);
  });

  it('matches unrated photos and rejects malformed photo ratings', () => {
    expect(matches({ id: 'rating', field: 'rating', operator: 'eq', value: 0 }, { rating: 0 })).toBe(true);
    for (const rating of [NaN, Infinity, -1, 6, 1.5]) expect(matches(ratingRule, { rating })).toBe(false);
  });

  it('matches known flags and color labels with equality and inequality', () => {
    expect(matches({ id: 'flag', field: 'flag', operator: 'eq', value: 'picked' })).toBe(true);
    expect(matches({ id: 'flag', field: 'flag', operator: 'ne', value: 'picked' })).toBe(false);
    expect(matches({ id: 'flag', field: 'flag', operator: 'ne', value: 'rejected' })).toBe(true);
    expect(matches({ id: 'color', field: 'color', operator: 'eq', value: 'blue' })).toBe(true);
    expect(matches({ id: 'color', field: 'color', operator: 'ne', value: 'red' })).toBe(true);
    expect(matches({ id: 'color', field: 'color', operator: 'eq', value: 'none' }, { color: 'none' })).toBe(true);
    expect(matches({ id: 'flag', field: 'flag', operator: 'ne', value: 'none' }, { flag: 'invalid' as PhotoRecord['flag'] })).toBe(false);
  });

  it('recognizes RAW originals independently of their preview MIME and excludes unknown formats', () => {
    const raw: PhotoRecord['raw'] = { decoder: 'LibRaw', sensorWidth: 20, sensorHeight: 10, outputBitDepth: 8, colorSpace: 'srgb' };
    const rule: SmartCollectionRule = { id: 'format', field: 'format', operator: 'eq', value: 'raw' };
    expect(matches(rule, { raw, mime: 'image/png' })).toBe(true);
    expect(matches({ ...rule, value: 'bitmap' }, { raw, mime: 'image/png' })).toBe(false);
    expect(matches({ ...rule, operator: 'ne' })).toBe(true);
    expect(matches({ ...rule, value: 'bitmap' }, { mime: '', name: 'SCENE.WEBP' })).toBe(true);
    expect(matches({ ...rule, operator: 'ne' }, { mime: 'application/octet-stream', name: 'scene.unknown' })).toBe(false);
  });

  it('matches text case insensitively and keywords individually', () => {
    expect(matches({ id: 'name', field: 'name', operator: 'contains', value: ' ALPINE ' })).toBe(true);
    expect(matches({ id: 'name', field: 'name', operator: 'equals', value: 'alpine scene.jpg' })).toBe(true);
    expect(matches({ id: 'name', field: 'name', operator: 'equals', value: 'Alpine' })).toBe(false);
    expect(matches({ id: 'camera', field: 'camera', operator: 'contains', value: 'SONY' })).toBe(true);
    expect(matches({ id: 'lens', field: 'lens', operator: 'equals', value: 'fe 35mm f1.8' })).toBe(true);
    expect(matches({ id: 'words', field: 'keywords', operator: 'equals', value: 'mountain' })).toBe(true);
    expect(matches({ id: 'words', field: 'keywords', operator: 'contains', value: 'valley' })).toBe(true);
    expect(matches({ id: 'words', field: 'keywords', operator: 'contains', value: 'Mountain Green' })).toBe(false);
    expect(matches({ id: 'words', field: 'keywords', operator: 'equals', value: 'green' })).toBe(false);
    expect(matches({ id: 'camera', field: 'camera', operator: 'contains', value: 'Sony' }, { metadata: {} })).toBe(false);
    expect(matches({ id: 'words', field: 'keywords', operator: 'contains', value: 'x' }, { keywords: undefined as unknown as string[] })).toBe(false);
    expect(matches({ id: 'words', field: 'keywords', operator: 'contains', value: 'x' }, { keywords: ['', null] as unknown as string[] })).toBe(false);
  });

  it('includes both date endpoints and compares offset timestamps by their UTC day', () => {
    const rule: SmartCollectionRule = { id: 'date', field: 'capturedAt', operator: 'between', value: '2024-02-29', endValue: '2024-02-29' };
    expect(matches(rule)).toBe(true);
    expect(matches(rule, { metadata: { capturedAt: '2024-02-29T00:00:00Z' } })).toBe(true);
    expect(matches(rule, { metadata: { capturedAt: '2024-03-01T00:30:00+01:00' } })).toBe(true);
    expect(matches(rule, { metadata: { capturedAt: '2024-02-29T23:30:00-01:00' } })).toBe(false);
    expect(matches({ ...rule, operator: 'onOrAfter' })).toBe(true);
    expect(matches({ ...rule, operator: 'onOrBefore' })).toBe(true);
    expect(matches({ id: 'date', field: 'importedAt', operator: 'between', value: '2024-03-01', endValue: '2024-03-01' })).toBe(true);
    expect(matches({ id: 'date', field: 'importedAt', operator: 'onOrBefore', value: '2024-02-29' })).toBe(false);
    expect(matches({ ...rule, operator: 'onOrAfter', value: '2024-03-01' })).toBe(false);
  });

  it('treats missing, malformed, and impossible photo dates as not satisfying a date condition', () => {
    const rule: SmartCollectionRule = { id: 'date', field: 'capturedAt', operator: 'onOrAfter', value: '2024-01-01' };
    for (const capturedAt of [undefined, '', 'not-a-date', '2024-02-30T00:00:00Z', '03/01/2024', '2024-03-01T99:00:00Z']) expect(matches(rule, { metadata: { capturedAt } })).toBe(false);
    expect(matches({ ...rule, field: 'importedAt' }, { importedAt: NaN })).toBe(false);
    expect(matches({ ...rule, field: 'importedAt' }, { importedAt: Number.MAX_VALUE })).toBe(false);
  });

  it('combines all, any, and none conditions and reevaluates changed metadata', () => {
    const rules: SmartCollectionRule[] = [ratingRule, { id: 'flag', field: 'flag', operator: 'eq', value: 'rejected' }];
    expect(photoMatchesSmartCollection(photo(), { mode: 'all', rules })).toBe(false);
    expect(photoMatchesSmartCollection(photo(), { mode: 'any', rules })).toBe(true);
    expect(photoMatchesSmartCollection(photo(), { mode: 'none', rules })).toBe(false);
    expect(photoMatchesSmartCollection(photo({ rating: 1 }), { mode: 'none', rules })).toBe(true);
    const input = definition({ ...ratingRule });
    const matcher = createSmartCollectionMatcher(input);
    input.rules[0].value = 5;
    expect(matcher(photo())).toBe(true);
    expect(matcher(photo({ rating: 3 }))).toBe(false);
    expect(matcher(photo({ rating: 5 }))).toBe(true);
  });
});
