import type { EditSettings, Preset } from '../types';
import { defaultEdits } from './defaults';
import { EDIT_GROUPS, selectEditSettings, type EditGroupId } from './edit-transfer';
import { validateArchiveEdits } from './edit-validation';

export const MAX_USER_PRESETS = 200;
export const MAX_PRESET_FILE_BYTES = 2 * 1024 * 1024;
export const MAX_PRESET_NAME_LENGTH = 100;
export const MAX_PRESET_GROUP_LENGTH = 80;
export const DEFAULT_PRESET_GROUP = '用户预设';
const FORMAT = 'classic-web-darkroom-presets';
const VERSION = 1;
type JsonObject = Record<string, unknown>;

export class PresetLibrarySizeError extends Error {
  constructor() {
    super('The complete preset library exceeds 2 MB. Remove presets before saving or importing more.');
    this.name = 'PresetLibrarySizeError';
  }
}

function encodePresets(presets: Preset[], createdAt: number): string {
  return JSON.stringify({ format: FORMAT, version: VERSION, createdAt, presets });
}

function object(value: unknown): JsonObject {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid preset data.');
  return value as JsonObject;
}

function text(value: unknown, maximum: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > maximum) throw new Error('Preset names and groups must be nonempty and within their length limits.');
  return value.trim();
}

function settings(value: unknown): Partial<EditSettings> {
  const source = object(value);
  const keys = Object.keys(defaultEdits()).filter(key => Object.hasOwn(source, key)) as (keyof EditSettings)[];
  if (!keys.length || keys.some(key => source[key] === undefined)) throw new Error('A preset must contain at least one supported adjustment.');
  const validated = validateArchiveEdits(source);
  // 完整校验会补齐旧参数，但预设只能保留原本勾选的字段，避免覆盖目标照片。
  return structuredClone(Object.fromEntries(keys.map(key => [key, validated[key]]))) as Partial<EditSettings>;
}

/** 先校验整批，再返回隔离的副本；调用方可原子替换或合并。 */
export function validateUserPresets(value: unknown): Preset[] {
  if (!Array.isArray(value) || value.length > MAX_USER_PRESETS) throw new Error('A preset library supports at most 200 presets.');
  const presets = value.map(value => {
    const preset = object(value);
    return { id: text(preset.id, 160), name: text(preset.name, MAX_PRESET_NAME_LENGTH), group: text(preset.group, MAX_PRESET_GROUP_LENGTH), settings: settings(preset.settings) };
  });
  if (new Set(presets.map(preset => preset.id)).size !== presets.length) throw new Error('The preset file contains duplicate preset IDs.');
  return presets;
}

/** 整库容量按可往返的紧凑 JSON 计算，并为时间戳保留最大安全整数的宽度。 */
export function validateUserPresetLibrary(value: unknown): Preset[] {
  const presets = validateUserPresets(value);
  if (new Blob([encodePresets(presets, Number.MAX_SAFE_INTEGER)]).size > MAX_PRESET_FILE_BYTES) throw new PresetLibrarySizeError();
  return presets;
}

export function presetSettingGroups(preset: Preset): EditGroupId[] {
  return EDIT_GROUPS.filter(group => group.keys.some(key => Object.hasOwn(preset.settings, key))).map(group => group.id);
}

export function createUserPreset(name: string, group: string, edits: EditSettings, groups: readonly EditGroupId[]): Preset {
  return validateUserPresets([{ id: `preset-${crypto.randomUUID()}`, name, group, settings: selectEditSettings(edits, groups) }])[0];
}

/** 不传调整参数时只重命名或移动分组；传参时替换明确选择的参数组。 */
export function updateUserPreset(preset: Preset, name: string, group: string, edits?: EditSettings, groups?: readonly EditGroupId[]): Preset {
  if (!!edits !== !!groups) throw new Error('Updating preset settings requires an image and selected adjustment groups.');
  return validateUserPresets([{ ...preset, name, group, settings: edits && groups ? selectEditSettings(edits, groups) : preset.settings }])[0];
}

export function serializeUserPresets(presets: Preset[]): Blob {
  return new Blob([encodePresets(validateUserPresetLibrary(presets), Date.now())], { type: 'application/json' });
}

export async function parseUserPresets(file: Blob): Promise<Preset[]> {
  if (!file.size || file.size > MAX_PRESET_FILE_BYTES) throw new Error('Choose a preset JSON file no larger than 2 MB.');
  let parsed: unknown;
  try {
    const contents = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
    parsed = JSON.parse(contents, (key, value) => {
      if (['__proto__', 'constructor', 'prototype'].includes(key)) throw new Error('Unsafe preset property.');
      return value;
    });
  } catch { throw new Error('The preset JSON is damaged or invalid.'); }
  const document = object(parsed);
  if (document.format !== FORMAT || document.version !== VERSION) throw new Error('Unsupported preset format or version. Choose a Classic Web Darkroom preset JSON file.');
  if (typeof document.createdAt !== 'number' || !Number.isFinite(document.createdAt) || document.createdAt < 0) throw new Error('Invalid preset file timestamp.');
  const presets = validateUserPresetLibrary(document.presets);
  if (!presets.length) throw new Error('The preset file contains no presets.');
  return presets;
}
