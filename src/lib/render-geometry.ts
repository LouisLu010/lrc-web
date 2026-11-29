import type { EditSettings } from '../types';

export interface RenderGeometry {
  rotation: number;
  fullWidth: number;
  fullHeight: number;
  cropX: number;
  cropY: number;
  cropWidth: number;
  cropHeight: number;
  scale: number;
  width: number;
  height: number;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const finite = (value: number, fallback = 0) => Number.isFinite(value) ? value : fallback;

/** 只计算输出几何，不分配像素；maximum 为 0 时保留裁剪后的全尺寸。 */
export function getRenderGeometry(sourceWidth: number, sourceHeight: number, edits: Pick<EditSettings, 'rotation' | 'crop'>, maximum = 1400): RenderGeometry {
  if (!Number.isFinite(sourceWidth) || !Number.isFinite(sourceHeight) || sourceWidth <= 0 || sourceHeight <= 0) throw new Error('The source image has invalid dimensions.');
  if (!Number.isFinite(maximum) || maximum < 0) throw new Error('The maximum output dimension must be zero or a positive number.');
  const rotation = ((Math.round(finite(edits.rotation) / 90) * 90) % 360 + 360) % 360;
  const swapped = rotation === 90 || rotation === 270;
  const fullWidth = swapped ? sourceHeight : sourceWidth;
  const fullHeight = swapped ? sourceWidth : sourceHeight;
  const crop = edits.crop;
  const cropX = crop ? clamp(finite(crop.x), 0, 0.999) : 0;
  const cropY = crop ? clamp(finite(crop.y), 0, 0.999) : 0;
  const cropWidth = crop ? clamp(finite(crop.width, 1), 0.001, 1 - cropX) : 1;
  const cropHeight = crop ? clamp(finite(crop.height, 1), 0.001, 1 - cropY) : 1;
  // 保留渲染器的运算顺序：先用未取整的裁剪尺寸计算比例，最后分别取整。
  const scale = maximum ? Math.min(1, maximum / Math.max(fullWidth * cropWidth, fullHeight * cropHeight)) : 1;
  const width = Math.max(1, Math.round(fullWidth * cropWidth * scale));
  const height = Math.max(1, Math.round(fullHeight * cropHeight * scale));
  return { rotation, fullWidth, fullHeight, cropX, cropY, cropWidth, cropHeight, scale, width, height };
}
