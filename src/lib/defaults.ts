import type { EditSettings, HslChannel, Preset } from '../types';
import { defaultColorGrading } from './color-grading';
import { defaultPerspective } from './perspective';
import { defaultCurve, defaultChannelCurves } from './tone-curves';
import { defaultDetailSettings } from './detail';
import { defaultParametricCurve, normalizeParametricCurve } from './parametric-curve';

export const HSL_CHANNELS: HslChannel[] = ['red', 'orange', 'yellow', 'green', 'aqua', 'blue', 'purple', 'magenta'];

export function defaultEdits(): EditSettings {
  return {
    exposure: 0, contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0,
    temperature: 0, tint: 0, vibrance: 0, saturation: 0, clarity: 0, dehaze: 0,
    sharpness: 0, vignette: 0, grain: 0, monochrome: false, rotation: 0,
    detail: defaultDetailSettings(),
    straighten: 0, flipHorizontal: false, crop: null,
    curve: defaultCurve(),
    parametricCurve: defaultParametricCurve(),
    channelCurves: defaultChannelCurves(),
    hsl: Object.fromEntries(HSL_CHANNELS.map((channel) => [channel, { hue: 0, saturation: 0, luminance: 0 }])) as EditSettings['hsl'],
    masks: [],
    colorGrading: defaultColorGrading(),
    perspective: defaultPerspective(),
    retouches: [],
  };
}

/** 旧目录和历史步骤在读取时补齐新参数，不改变原有处理值。 */
export function normalizeEdits(settings: Partial<EditSettings> | undefined): EditSettings {
  const defaults = defaultEdits();
  const grading = settings?.colorGrading;
  return structuredClone({
    ...defaults,
    ...settings,
    detail: { ...defaults.detail, ...settings?.detail },
    parametricCurve: normalizeParametricCurve(settings?.parametricCurve),
    channelCurves: { ...defaults.channelCurves, ...settings?.channelCurves },
    hsl: Object.fromEntries(HSL_CHANNELS.map(channel => [channel, { ...defaults.hsl[channel], ...settings?.hsl?.[channel] }])) as EditSettings['hsl'],
    colorGrading: {
      ...defaults.colorGrading,
      ...grading,
      shadows: { ...defaults.colorGrading.shadows, ...grading?.shadows },
      midtones: { ...defaults.colorGrading.midtones, ...grading?.midtones },
      highlights: { ...defaults.colorGrading.highlights, ...grading?.highlights },
      global: { ...defaults.colorGrading.global, ...grading?.global },
    },
    perspective: { ...defaults.perspective, ...settings?.perspective },
    retouches: settings?.retouches ?? [],
  });
}

export const PRESETS: Preset[] = [
  { id: 'natural', name: '自然 · 清透', group: '风景', settings: { contrast: 8, highlights: -25, shadows: 20, vibrance: 18, clarity: 8 } },
  { id: 'alpine', name: '山野 · 冷翠', group: '风景', settings: { temperature: -10, contrast: 16, highlights: -35, shadows: 28, vibrance: 24, dehaze: 10, vignette: -8 } },
  { id: 'golden', name: '日落 · 金色时刻', group: '风景', settings: { temperature: 22, tint: 6, contrast: 10, highlights: -18, shadows: 12, vibrance: 15 } },
  { id: 'film', name: '胶片 · 经典 400', group: '创意', settings: { temperature: 8, contrast: -12, blacks: 20, highlights: -25, saturation: -12, grain: 18, vignette: -15 } },
  { id: 'cinema', name: '电影 · 青橙', group: '创意', settings: { contrast: 22, highlights: -28, shadows: 15, temperature: -8, tint: 8, saturation: -8, vignette: -22 } },
  { id: 'bw', name: '黑白 · 银盐', group: '黑白', settings: { monochrome: true, contrast: 30, highlights: -20, shadows: 12, grain: 12, vignette: -10 } },
  { id: 'soft', name: '人像 · 柔光', group: '人像', settings: { temperature: 6, contrast: -8, highlights: -20, shadows: 15, clarity: -12, vibrance: 8 } },
];
