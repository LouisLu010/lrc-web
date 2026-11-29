import type { EditSettings } from '../types';

export const EDIT_GROUPS = [
  { id: 'whiteBalance', label: '白平衡', keys: ['temperature', 'tint'] },
  { id: 'tone', label: '基本色调', keys: ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks'] },
  { id: 'presence', label: '质感与饱和度', keys: ['clarity', 'dehaze', 'vibrance', 'saturation'] },
  { id: 'curve', label: '色调曲线', keys: ['curve', 'channelCurves', 'parametricCurve'] },
  { id: 'color', label: '颜色混合器与黑白', keys: ['hsl', 'monochrome'] },
  { id: 'grading', label: '色彩分级', keys: ['colorGrading'] },
  { id: 'detail', label: '细节', keys: ['sharpness', 'detail'] },
  { id: 'effects', label: '效果', keys: ['vignette', 'grain'] },
  { id: 'crop', label: '裁剪、旋转与拉直', keys: ['crop', 'rotation', 'straighten', 'flipHorizontal'] },
  { id: 'transform', label: '变换', keys: ['perspective'] },
  { id: 'retouch', label: '修复与仿制', keys: ['retouches'] },
  { id: 'masks', label: '局部蒙版', keys: ['masks'] },
] as const satisfies readonly { id: string; label: string; keys: readonly (keyof EditSettings)[] }[];

export type EditGroupId = typeof EDIT_GROUPS[number]['id'];
export const DEFAULT_EDIT_GROUPS: readonly EditGroupId[] = ['whiteBalance', 'tone', 'presence', 'curve', 'color', 'grading', 'detail', 'effects'];

/** 每次传递独立副本，目标图不会与剪贴板共享曲线或笔触对象。 */
export function selectEditSettings(settings: EditSettings, groups: readonly EditGroupId[]): Partial<EditSettings> {
  const selected = new Set<string>(groups);
  const entries = EDIT_GROUPS.filter(group => selected.has(group.id)).flatMap(group => group.keys.map(key => [key, settings[key]]));
  return structuredClone(Object.fromEntries(entries)) as Partial<EditSettings>;
}
