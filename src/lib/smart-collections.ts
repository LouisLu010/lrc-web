import type { ColorLabel, Flag, PhotoRecord } from '../types';

export type SmartCollectionMode = 'all' | 'any' | 'none';
export type SmartTextField = 'keywords' | 'name' | 'camera' | 'lens';
export type SmartDateField = 'capturedAt' | 'importedAt';
export type SmartCollectionRule =
  | { id: string; field: 'rating'; operator: 'eq' | 'ne' | 'gte' | 'lte' | 'gt' | 'lt'; value: number }
  | { id: string; field: 'flag'; operator: 'eq' | 'ne'; value: Flag }
  | { id: string; field: 'color'; operator: 'eq' | 'ne'; value: ColorLabel }
  | { id: string; field: 'format'; operator: 'eq' | 'ne'; value: 'raw' | 'bitmap' }
  | { id: string; field: SmartTextField; operator: 'contains' | 'equals'; value: string }
  | { id: string; field: SmartDateField; operator: 'between' | 'onOrAfter' | 'onOrBefore'; value: string; endValue?: string };
export interface SmartCollectionDefinition { mode: SmartCollectionMode; rules: SmartCollectionRule[] }
export const MAX_SMART_RULES = 20;
const TEXT_FIELDS = new Set(['keywords', 'name', 'camera', 'lens']);
const DATE_FIELDS = new Set(['capturedAt', 'importedAt']);
const FLAGS = ['none', 'picked', 'rejected'];
const COLORS = ['none', 'red', 'yellow', 'green', 'blue', 'purple'];
const BITMAP_MIME = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
function fail(message: string): never { throw new Error(message); }

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('Invalid smart collection definition.');
  return value as Record<string, unknown>;
}
function validDay(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const timestamp = Date.parse(`${value}T00:00:00.000Z`);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value;
}
function ruleFromUnknown(value: unknown): SmartCollectionRule {
  const rule = record(value);
  if (typeof rule.id !== 'string' || !rule.id.trim() || rule.id.length > 100) fail('Every smart collection rule needs a valid ID.');
  const id = rule.id.trim();
  const { field, operator } = rule;
  if (typeof operator !== 'string') fail('Invalid smart collection comparison.');
  if (field === 'rating') {
    if (!['eq', 'ne', 'gte', 'lte', 'gt', 'lt'].includes(String(operator))) fail('Invalid rating comparison.');
    if (typeof rule.value !== 'number' || !Number.isInteger(rule.value) || rule.value < 0 || rule.value > 5) fail('Rating must be an integer from 0 to 5.');
    return { id, field, operator, value: rule.value } as SmartCollectionRule;
  }
  if (field === 'flag' || field === 'color' || field === 'format') {
    if (!['eq', 'ne'].includes(String(operator))) fail('Invalid selection comparison.');
    const values = field === 'flag' ? FLAGS : field === 'color' ? COLORS : ['raw', 'bitmap'];
    if (typeof rule.value !== 'string' || !values.includes(rule.value)) fail(`Invalid ${field} selection.`);
    return { id, field, operator, value: rule.value } as SmartCollectionRule;
  }
  if (typeof field === 'string' && TEXT_FIELDS.has(field)) {
    if (!['contains', 'equals'].includes(String(operator))) fail('Invalid text comparison.');
    if (typeof rule.value !== 'string' || !rule.value.trim() || rule.value.trim().length > 200) fail('Text conditions need 1 to 200 characters.');
    return { id, field, operator, value: rule.value.trim() } as SmartCollectionRule;
  }
  if (typeof field === 'string' && DATE_FIELDS.has(field)) {
    if (!['between', 'onOrAfter', 'onOrBefore'].includes(String(operator))) fail('Invalid date comparison.');
    if (!validDay(rule.value)) fail('Choose a valid date in YYYY-MM-DD format.');
    if (operator === 'between') {
      if (!validDay(rule.endValue) || rule.endValue < rule.value) fail('The end date must be valid and on or after the start date.');
      return { id, field, operator, value: rule.value, endValue: rule.endValue } as SmartCollectionRule;
    }
    return { id, field, operator, value: rule.value } as SmartCollectionRule;
  }
  return fail('Unsupported smart collection field.');
}

/** 仅支持一层规则；空规则或错误字段拒绝保存和归档，不能退化为匹配所有照片。 */
export function normalizeSmartCollectionDefinition(value: unknown): SmartCollectionDefinition {
  const definition = record(value);
  if (typeof definition.mode !== 'string' || !['all', 'any', 'none'].includes(definition.mode)) fail('Choose all, any, or none for smart collection matching.');
  if (!Array.isArray(definition.rules) || definition.rules.length < 1 || definition.rules.length > MAX_SMART_RULES) fail('A smart collection needs 1 to 20 rules.');
  const rules = definition.rules.map(ruleFromUnknown);
  if (new Set(rules.map(rule => rule.id)).size !== rules.length) fail('Smart collection rule IDs must be unique.');
  return { mode: definition.mode as SmartCollectionMode, rules };
}

export function validateSmartCollectionDefinition(value: unknown): boolean {
  try { normalizeSmartCollectionDefinition(value); return true; } catch { return false; }
}

function dayForPhoto(photo: PhotoRecord, field: SmartDateField): string | null {
  const value = field === 'importedAt' ? photo.importedAt : photo.metadata?.capturedAt;
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'number' && !Number.isFinite(value)) return null;
  if (typeof value === 'string' && (!/^\d{4}-\d{2}-\d{2}(?:T|$)/.test(value) || !validDay(value.slice(0, 10)))) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : null;
}
function ruleMatcher(rule: SmartCollectionRule): (photo: PhotoRecord) => boolean {
  if (rule.field === 'rating') return photo => {
    const rating = photo.rating;
    if (!Number.isInteger(rating) || rating < 0 || rating > 5) return false;
    switch (rule.operator) {
      case 'eq': return rating === rule.value;
      case 'ne': return rating !== rule.value;
      case 'gte': return rating >= rule.value;
      case 'lte': return rating <= rule.value;
      case 'gt': return rating > rule.value;
      case 'lt': return rating < rule.value;
    }
  };
  if (rule.field === 'flag' || rule.field === 'color' || rule.field === 'format') return photo => {
    const field = rule.field;
    const value = field === 'format'
      ? photo.raw ? 'raw' : BITMAP_MIME.has(photo.mime) || /\.(jpe?g|png|webp|gif)$/i.test(photo.name) ? 'bitmap' : undefined
      : photo[field];
    const allowed = field === 'flag' ? FLAGS : field === 'color' ? COLORS : ['raw', 'bitmap'];
    if (!value || !allowed.includes(value)) return false;
    return rule.operator === 'eq' ? value === rule.value : value !== rule.value;
  };
  if (rule.field === 'capturedAt' || rule.field === 'importedAt') return photo => {
    const day = dayForPhoto(photo, rule.field as SmartDateField);
    if (!day) return false;
    if (rule.operator === 'onOrAfter') return day >= rule.value;
    if (rule.operator === 'onOrBefore') return day <= rule.value;
    return day >= rule.value && day <= rule.endValue!;
  };
  const textRule = rule as Extract<SmartCollectionRule, { field: SmartTextField }>;
  const expected = textRule.value.toLocaleLowerCase();
  return photo => {
    const values = textRule.field === 'keywords' ? photo.keywords : [textRule.field === 'name' ? photo.name : photo.metadata?.[textRule.field]];
    if (!Array.isArray(values)) return false;
    return values.some(value => {
      if (typeof value !== 'string' || !value.trim()) return false;
      const actual = value.trim().toLocaleLowerCase();
      return textRule.operator === 'equals' ? actual === expected : actual.includes(expected);
    });
  };
}

/** 每个集合只校验和编译一次，再供图库与侧栏计数复用。无效集合恒不匹配。 */
export function createSmartCollectionMatcher(value: unknown): (photo: PhotoRecord) => boolean {
  let definition: SmartCollectionDefinition;
  try { definition = normalizeSmartCollectionDefinition(value); } catch { return () => false; }
  const rules = definition.rules.map(ruleMatcher);
  if (definition.mode === 'any') return photo => rules.some(matches => matches(photo));
  if (definition.mode === 'none') return photo => !rules.some(matches => matches(photo));
  return photo => rules.every(matches => matches(photo));
}

export function photoMatchesSmartCollection(photo: PhotoRecord, definition: unknown): boolean {
  return createSmartCollectionMatcher(definition)(photo);
}
