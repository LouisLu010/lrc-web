import type { EditSettings } from '../types';
import { defaultEdits } from './defaults';
import type { LibraryView } from './library-views';

export const QUICK_DEVELOP_FIELDS = Object.freeze([
  'temperature', 'tint', 'exposure', 'contrast', 'highlights', 'shadows',
  'whites', 'blacks', 'clarity', 'vibrance', 'saturation',
] as const);
export type QuickDevelopField = typeof QUICK_DEVELOP_FIELDS[number];
export const QUICK_DEVELOP_LABELS: Readonly<Record<QuickDevelopField, string>> = Object.freeze({
  temperature: '色温', tint: '色调', exposure: '曝光度', contrast: '对比度',
  highlights: '高光', shadows: '阴影', whites: '白色色阶', blacks: '黑色色阶',
  clarity: '清晰度', vibrance: '自然饱和度', saturation: '饱和度',
});
export type QuickDevelopAction =
  | { kind: 'increment'; field: QuickDevelopField; direction: -1 | 1; size: 'small' | 'large'; fine?: boolean }
  | { kind: 'reset-field'; field: QuickDevelopField }
  | { kind: 'treatment'; monochrome: boolean }
  | { kind: 'reset-all' };

const fields = new Set<string>(QUICK_DEVELOP_FIELDS);
type JsonObject = Record<string, unknown>;

function object(value: unknown, message: string): JsonObject {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(message);
  return value as JsonObject;
}

function field(value: unknown): QuickDevelopField {
  if (typeof value !== 'string' || !fields.has(value)) throw new Error('Unsupported Quick Develop field.');
  return value as QuickDevelopField;
}

function validateCurrent(current: EditSettings): void {
  const source = object(current, 'Invalid Quick Develop settings.');
  for (const key of QUICK_DEVELOP_FIELDS) {
    if (!Object.hasOwn(source, key) || typeof source[key] !== 'number' || !Number.isFinite(source[key])) {
      throw new Error('Quick Develop settings must contain finite numeric values.');
    }
  }
  if (!Object.hasOwn(source, 'monochrome') || typeof source.monochrome !== 'boolean') throw new Error('Invalid Quick Develop treatment.');
}

function validateAction(action: QuickDevelopAction): QuickDevelopAction {
  const source = object(action, 'Invalid Quick Develop action.');
  if (!Object.hasOwn(source, 'kind')) throw new Error('Invalid Quick Develop action.');
  const allowed = source.kind === 'increment' ? ['kind', 'field', 'direction', 'size', 'fine']
    : source.kind === 'reset-field' ? ['kind', 'field']
      : source.kind === 'treatment' ? ['kind', 'monochrome']
        : source.kind === 'reset-all' ? ['kind'] : null;
  if (!allowed || Object.keys(source).some(key => !allowed.includes(key))) throw new Error('Invalid Quick Develop action.');
  if (source.kind === 'increment' || source.kind === 'reset-field') {
    if (!Object.hasOwn(source, 'field')) throw new Error('Unsupported Quick Develop field.');
    field(source.field);
  }
  if (source.kind === 'increment') {
    if (!Object.hasOwn(source, 'direction') || (source.direction !== -1 && source.direction !== 1)) throw new Error('Invalid Quick Develop direction.');
    if (!Object.hasOwn(source, 'size') || (source.size !== 'small' && source.size !== 'large')) throw new Error('Invalid Quick Develop step size.');
    if (source.fine !== undefined && (!Object.hasOwn(source, 'fine') || typeof source.fine !== 'boolean')) throw new Error('Invalid Quick Develop fine adjustment.');
  }
  if (source.kind === 'treatment' && (!Object.hasOwn(source, 'monochrome') || typeof source.monochrome !== 'boolean')) throw new Error('Invalid Quick Develop treatment.');
  return action;
}

/**
 * 基于每张目标图自己的参数生成相对补丁，不改变其他字段或输入对象。
 * 曝光保留 1/3 或 1/6 的计算精度，显示层再格式化，避免每次截成 0.33。
 * 清晰度的 5/20 是当前产品约定，尚未验证与 Lightroom 的步长完全一致。
 * 色温和色调作用于当前 sRGB 相对参数，不表示 RAW Kelvin 白平衡。
 */
export function resolveQuickDevelop(current: EditSettings, requested: QuickDevelopAction): Partial<EditSettings> {
  validateCurrent(current);
  const action = validateAction(requested);
  if (action.kind === 'reset-all') return defaultEdits();
  if (action.kind === 'treatment') return { monochrome: action.monochrome };
  if (action.kind === 'reset-field') return { [action.field]: defaultEdits()[action.field] };
  const limit = action.field === 'exposure' ? 5 : 100;
  // 旧目录可包含有限的越界值；先映射到引擎的有效范围，避免计算溢出。
  const value = Math.min(limit, Math.max(-limit, current[action.field]));
  const step = action.field === 'exposure' ? (action.size === 'small' ? 1 / 3 : 1) : (action.size === 'small' ? 5 : 20);
  const result = Math.min(limit, Math.max(-limit, value + action.direction * step / (action.fine ? 2 : 1)));
  return { [action.field]: result === 0 ? 0 : result };
}

/** 调用方传入当前可见的有效选择；非 Grid 视图只编辑仍在该选择内的活动图。 */
export function quickDevelopTargetIds(view: LibraryView, selectedIds: readonly string[], activeId: string | null): string[] {
  if (!['grid', 'loupe', 'compare', 'survey'].includes(view)) throw new Error('Invalid Quick Develop library view.');
  if (!Array.isArray(selectedIds) || Array.from(selectedIds).some(id => typeof id !== 'string' || !id.trim())) throw new Error('Invalid Quick Develop selection.');
  if (activeId !== null && (typeof activeId !== 'string' || !activeId.trim())) throw new Error('Invalid Quick Develop active photo.');
  const ids = [...new Set(selectedIds)];
  return view === 'grid' ? ids : activeId && ids.includes(activeId) ? [activeId] : [];
}
