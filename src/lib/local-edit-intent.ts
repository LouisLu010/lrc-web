import type { EditSettings, LocalMask } from '../types';
import { DEFAULT_MASK_BRUSH, MAX_LOCAL_MASKS, MAX_MASK_STROKES, type MaskBrushSettings, type MaskBrushStroke } from './local-masks';
import { MAX_RETOUCH_STROKES, type RetouchStroke } from './retouch';

export type LocalMaskChange = Omit<Partial<LocalMask>, 'id' | 'type' | 'coordinateSpace' | 'brush' | 'luminanceRange' | 'colorRange'> & {
  brush?: Partial<MaskBrushSettings>;
  luminanceRange?: Partial<NonNullable<LocalMask['luminanceRange']>>;
  colorRange?: Partial<NonNullable<LocalMask['colorRange']>>;
};

export type LocalEditIntent =
  | { kind: 'mask-add'; mask: LocalMask }
  | { kind: 'mask-update'; source: LocalMask; change: LocalMaskChange }
  | { kind: 'mask-stroke'; source: LocalMask; stroke: MaskBrushStroke }
  | { kind: 'mask-remove'; id: string }
  | { kind: 'retouch-add'; stroke: RetouchStroke }
  | { kind: 'retouch-remove'; id: string };

export function isLocalEditIntent(intent?: { kind: string }): intent is LocalEditIntent {
  return !!intent && ['mask-add', 'mask-update', 'mask-stroke', 'mask-remove', 'retouch-add', 'retouch-remove'].includes(intent.kind);
}

/** 对应图层使用共同 ID；新目标保留已有图层，只添加缺失的源蒙版。 */
export function applyLocalMaskChange(mask: LocalMask, change: LocalMaskChange): LocalMask {
  const result = { ...mask, ...structuredClone(change) } as LocalMask;
  if (change.brush) result.brush = { ...DEFAULT_MASK_BRUSH, ...mask.brush, ...change.brush };
  if (change.luminanceRange) {
    const range = { min: 40, max: 100, smoothness: 20, ...mask.luminanceRange, ...change.luminanceRange };
    if (change.luminanceRange.min !== undefined) range.max = Math.max(range.min, range.max);
    else if (change.luminanceRange.max !== undefined) range.min = Math.min(range.min, range.max);
    result.luminanceRange = range;
  }
  if (change.colorRange) result.colorRange = { color: [160, 100, 60], tolerance: 25, smoothness: 30, ...mask.colorRange, ...structuredClone(change.colorRange) };
  if ((result.strokes?.length ?? 0) > MAX_MASK_STROKES) throw new Error('所选照片的蒙版超过 100 笔上限，此次调整未应用。');
  return structuredClone(result);
}

export function resolveLocalEditPatch(current: EditSettings, intent: LocalEditIntent): Partial<EditSettings> {
  if (intent.kind === 'retouch-remove') return { retouches: current.retouches.filter(stroke => stroke.id !== intent.id) };
  if (intent.kind === 'retouch-add') {
    if (current.retouches.some(stroke => stroke.id === intent.stroke.id)) return {};
    if (current.retouches.length >= MAX_RETOUCH_STROKES) throw new Error('所选照片已达到 100 条修复笔触上限，此次调整未应用。');
    return { retouches: [...current.retouches, structuredClone(intent.stroke)] };
  }
  if (intent.kind === 'mask-remove') return { masks: current.masks.filter(mask => mask.id !== intent.id) };
  const source = intent.kind === 'mask-add' ? intent.mask : intent.source;
  const existing = current.masks.find(mask => mask.id === source.id);
  if (intent.kind === 'mask-add' && existing) return {};
  if (!existing && current.masks.length >= MAX_LOCAL_MASKS) throw new Error('所选照片已达到 32 个蒙版上限，此次调整未应用。');
  const base = existing ?? source;
  let mask: LocalMask;
  if (intent.kind === 'mask-update') mask = applyLocalMaskChange(base, intent.change);
  else if (intent.kind === 'mask-stroke') {
    const strokes = base.strokes ?? [];
    mask = applyLocalMaskChange(base, { strokes: strokes.some(stroke => stroke.id === intent.stroke.id) ? strokes : [...strokes, intent.stroke] });
  } else mask = structuredClone(source);
  return { masks: existing ? current.masks.map(item => item.id === mask.id ? mask : item) : [...current.masks, mask] };
}

export function localEditIntentKey(intent: LocalEditIntent): string {
  if (intent.kind === 'mask-update') {
    const paths = Object.entries(intent.change).flatMap(([key, value]) =>
      value && ['brush', 'luminanceRange', 'colorRange'].includes(key) ? Object.keys(value).map(leaf => `${key}.${leaf}`) : [key]);
    return `${intent.kind}:${intent.source.id}:${paths.sort().join(',')}`;
  }
  if (intent.kind === 'mask-add') return `${intent.kind}:${intent.mask.id}`;
  if (intent.kind === 'mask-stroke') return `${intent.kind}:${intent.source.id}:${intent.stroke.id}`;
  if (intent.kind === 'retouch-add') return `${intent.kind}:${intent.stroke.id}`;
  return `${intent.kind}:${intent.id}`;
}
