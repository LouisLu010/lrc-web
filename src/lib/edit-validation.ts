import type { EditSettings } from '../types';
import { defaultEdits, normalizeEdits, HSL_CHANNELS } from './defaults';
import { MAX_CURVE_POINTS, RGB_CURVE_CHANNELS } from './tone-curves';
import { DETAIL_RANGES, type DetailSettings } from './detail';
import { PARAMETRIC_REGIONS, PARAMETRIC_SPLITS } from './parametric-curve';

type JsonObject = Record<string, unknown>;
function invalid(message = 'Invalid catalog archive.'): never { throw new Error(message); }
function object(value: unknown): JsonObject {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid();
  return value as JsonObject;
}
function string(value: unknown, maximum = 500): string {
  if (typeof value !== 'string' || !value.trim() || value.length > maximum) invalid();
  return value;
}
function number(value: unknown, minimum = 0, maximum = Number.MAX_SAFE_INTEGER): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum || value > maximum) invalid();
  return value;
}
function array(value: unknown, maximum: number): unknown[] {
  if (!Array.isArray(value) || value.length > maximum) invalid();
  return value;
}
function numericFields(value: unknown, keys: string[]): void {
  const record = object(value);
  for (const key of keys) number(record[key], -1e9, 1e9);
}
function point(value: unknown): void { numericFields(value, ['x', 'y']); }
function stroke(value: unknown, retouch: boolean): void {
  const record = object(value);
  string(record.id); numericFields(record, ['radius', 'feather', 'opacity']);
  if (!(retouch ? ['clone', 'heal'] : ['paint', 'erase']).includes(String(record.mode))) invalid();
  const points = array(record.points, 2048);
  if (!points.length) invalid();
  points.forEach(point);
  if (retouch) point(record.source);
}

/** 严格校验渲染需要的数据形状；旧目录缺失的新参数由默认值补齐。 */
export function validateArchiveEdits(value: unknown): EditSettings {
  const record = object(value);
  const defaults = defaultEdits();
  const result: JsonObject = {};
  for (const [key, fallback] of Object.entries(defaults)) {
    if (!(key in record)) continue;
    const candidate = record[key];
    if (typeof fallback === 'number') number(candidate, -1e9, 1e9);
    if (typeof fallback === 'boolean' && typeof candidate !== 'boolean') invalid();
    result[key] = candidate;
  }
  if (record.crop !== undefined && record.crop !== null) numericFields(record.crop, ['x', 'y', 'width', 'height']);
  if (record.detail !== undefined) {
    const detail = object(record.detail);
    if (Object.keys(detail).some(key => !Object.hasOwn(DETAIL_RANGES, key))) invalid();
    for (const key of Object.keys(DETAIL_RANGES) as (keyof DetailSettings)[]) if (key in detail) number(detail[key], ...DETAIL_RANGES[key]);
  }
  if (record.curve !== undefined) {
    const points = array(record.curve, 256);
    if (points.length < 2) invalid();
    points.forEach(point);
  }
  if (record.parametricCurve !== undefined) {
    const curve = object(record.parametricCurve);
    if (Object.keys(curve).some(key => !Object.hasOwn(defaults.parametricCurve, key))) invalid();
    for (const key of PARAMETRIC_REGIONS) if (key in curve) number(curve[key], -100, 100);
    const splits = PARAMETRIC_SPLITS.map(key => key in curve ? number(curve[key], 1, 99) : defaults.parametricCurve[key]);
    if (splits[1] - splits[0] < 1 - 1e-9 || splits[2] - splits[1] < 1 - 1e-9) invalid();
  }
  if (record.channelCurves !== undefined) {
    const curves = object(record.channelCurves);
    if (Object.keys(curves).some(channel => !RGB_CURVE_CHANNELS.includes(channel as typeof RGB_CURVE_CHANNELS[number]))) invalid();
    for (const channel of RGB_CURVE_CHANNELS) if (curves[channel] !== undefined) {
      const points = array(curves[channel], MAX_CURVE_POINTS);
      if (points.length < 2) invalid();
      let previous = -1;
      points.forEach((value, index) => {
        const point = object(value);
        const x = number(point.x, 0, 1); number(point.y, 0, 1);
        if (x <= previous || (index === 0 && x !== 0) || (index === points.length - 1 && x !== 1)) invalid();
        previous = x;
      });
    }
  }
  if (record.hsl !== undefined) {
    const hsl = object(record.hsl);
    for (const channel of HSL_CHANNELS) if (hsl[channel] !== undefined) numericFields(hsl[channel], ['hue', 'saturation', 'luminance']);
  }
  if (record.perspective !== undefined) {
    const perspective = object(record.perspective);
    for (const key of Object.keys(defaults.perspective)) if (perspective[key] !== undefined) number(perspective[key], -1e9, 1e9);
  }
  if (record.colorGrading !== undefined) {
    const grading = object(record.colorGrading);
    for (const key of ['shadows', 'midtones', 'highlights', 'global']) if (grading[key] !== undefined) numericFields(grading[key], ['hue', 'saturation', 'luminance']);
    for (const key of ['blending', 'balance']) if (grading[key] !== undefined) number(grading[key], -100, 100);
  }
  if (record.retouches !== undefined) array(record.retouches, 100).forEach(item => stroke(item, true));
  if (record.masks !== undefined) for (const item of array(record.masks, 32)) {
    const mask = object(item);
    string(mask.id);
    if (!['radial', 'linear', 'brush', 'luminance', 'color'].includes(String(mask.type))) invalid();
    numericFields(mask, ['x', 'y', 'radius', 'exposure', 'temperature', 'saturation']);
    if (typeof mask.inverted !== 'boolean') invalid();
    if (mask.coordinateSpace !== undefined && !['output', 'original'].includes(String(mask.coordinateSpace))) invalid();
    if (mask.enabled !== undefined && typeof mask.enabled !== 'boolean') invalid();
    for (const key of ['radiusY', 'angle', 'feather']) if (mask[key] !== undefined) number(mask[key], -1e9, 1e9);
    if (mask.brush !== undefined) {
      const brush = object(mask.brush); numericFields(brush, ['radius', 'feather', 'opacity']);
      if (!['paint', 'erase'].includes(String(brush.mode))) invalid();
    }
    if (mask.strokes !== undefined) array(mask.strokes, 100).forEach(item => stroke(item, false));
    if (mask.luminanceRange !== undefined) numericFields(mask.luminanceRange, ['min', 'max', 'smoothness']);
    if (mask.colorRange !== undefined) {
      const range = object(mask.colorRange); numericFields(range, ['tolerance', 'smoothness']);
      const color = array(range.color, 3); if (color.length !== 3) invalid(); color.forEach(value => number(value, 0, 255));
    }
  }
  return normalizeEdits(result as Partial<EditSettings>);
}
