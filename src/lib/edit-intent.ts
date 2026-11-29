import type { EditSettings, HslAdjustment, HslChannel } from '../types';
import type { ColorGradeTone } from './color-grading';
import { defaultEdits, HSL_CHANNELS } from './defaults';
import { isLocalEditIntent, localEditIntentKey, resolveLocalEditPatch, type LocalEditIntent } from './local-edit-intent';
import { moveParametricSplit, PARAMETRIC_REGIONS, type ParametricRegion, type ParametricSplit } from './parametric-curve';

type GradingTone = 'shadows' | 'midtones' | 'highlights' | 'global';
export type EditPath = keyof EditSettings
  | `detail.${keyof EditSettings['detail']}`
  | `hsl.${HslChannel}.${keyof HslAdjustment}`
  | `channelCurves.${keyof EditSettings['channelCurves']}`
  | `colorGrading.${GradingTone}.${keyof ColorGradeTone}`
  | 'colorGrading.blending' | 'colorGrading.balance'
  | `perspective.${keyof EditSettings['perspective']}`
  | `parametricCurve.${ParametricRegion}`;

export type EditIntent =
  | { kind: 'paths'; paths: readonly EditPath[] }
  | { kind: 'parametricSplit'; split: ParametricSplit; value: number }
  | LocalEditIntent;

const defaults = defaultEdits();
const allowedPaths = new Set<string>([
  ...Object.keys(defaults),
  ...Object.keys(defaults.detail).map(key => `detail.${key}`),
  ...HSL_CHANNELS.flatMap(channel => Object.keys(defaults.hsl[channel]).map(key => `hsl.${channel}.${key}`)),
  ...Object.keys(defaults.channelCurves).map(key => `channelCurves.${key}`),
  ...(['shadows', 'midtones', 'highlights', 'global'] as const).flatMap(tone => Object.keys(defaults.colorGrading[tone]).map(key => `colorGrading.${tone}.${key}`)),
  'colorGrading.blending', 'colorGrading.balance',
  ...Object.keys(defaults.perspective).map(key => `perspective.${key}`),
  ...PARAMETRIC_REGIONS.map(key => `parametricCurve.${key}`),
]);

function normalizedPaths(paths: readonly string[]): string[] {
  if (paths.some(path => !allowedPaths.has(path))) throw new Error('Unsupported edit parameter path.');
  const sorted = [...new Set(paths)].sort();
  // 整组替换已包含该组的叶子；消除冗余后，同一次操作得到稳定的历史标识。
  return sorted.filter(path => !sorted.some(parent => path.startsWith(`${parent}.`)));
}

function readPath(value: unknown, parts: readonly string[]): unknown {
  let current = value;
  for (const part of parts) {
    if (!current || typeof current !== 'object' || !Object.hasOwn(current, part)) return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

/**
 * 按明确的编辑意图逐图生成补丁，不从活动图的新旧值推断变化。
 * 因此活动图的同值重置仍可作用于其他照片，嵌套参数也不会覆盖目标图的兄弟字段。
 * 未指定意图时，补丁中的顶层字段按整组替换，供预设、粘贴与整组重置使用。
 */
export function resolveEditPatch(current: EditSettings, patch: Partial<EditSettings>, intent?: EditIntent): Partial<EditSettings> {
  if (!intent) return structuredClone(patch);
  if (isLocalEditIntent(intent)) return resolveLocalEditPatch(current, intent);
  if (intent.kind === 'parametricSplit') return { parametricCurve: moveParametricSplit(current.parametricCurve, intent.split, intent.value) };
  const result: Record<string, unknown> = {};
  for (const path of normalizedPaths(intent.paths)) {
    const parts = path.split('.');
    const value = readPath(patch, parts);
    if (value === undefined) continue;
    const top = parts[0] as keyof EditSettings;
    if (parts.length === 1) { result[top] = structuredClone(value); continue; }
    if (!Object.hasOwn(result, top)) result[top] = structuredClone(current[top] ?? defaults[top]);
    let parent = result[top] as Record<string, unknown>;
    for (let index = 1; index < parts.length - 1; index++) {
      const part = parts[index];
      if (!parent[part] || typeof parent[part] !== 'object') parent[part] = structuredClone(readPath(defaults, parts.slice(0, index + 1)));
      parent = parent[part] as Record<string, unknown>;
    }
    parent[parts.at(-1)!] = structuredClone(value);
  }
  return result as Partial<EditSettings>;
}

/** 只记录参数范围，不记录参数值；连续操作同一范围才能合并历史。 */
export function editIntentKey(patch: Partial<EditSettings>, intent?: EditIntent): string {
  if (intent && isLocalEditIntent(intent)) return localEditIntentKey(intent);
  if (intent?.kind === 'parametricSplit') return `parametricSplit:${intent.split}`;
  return `paths:${JSON.stringify(normalizedPaths(intent?.paths ?? Object.keys(patch)))}`;
}
