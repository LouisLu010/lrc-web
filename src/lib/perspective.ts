import type { Crop } from '../types';

export interface PerspectiveSettings {
  vertical: number;
  horizontal: number;
  aspect: number;
  scale: number;
  offsetX: number;
  offsetY: number;
}

const MAX_PIXELS = 32_000_000;
const MAX_EDGE = 16_384;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const finite = (value: number | undefined, fallback = 0) => Number.isFinite(value) ? value! : fallback;

export function defaultPerspective(): PerspectiveSettings {
  return { vertical: 0, horizontal: 0, aspect: 0, scale: 100, offsetX: 0, offsetY: 0 };
}

export function hasPerspective(settings?: Partial<PerspectiveSettings> | null): boolean {
  return !!settings && (
    finite(settings.vertical) !== 0 || finite(settings.horizontal) !== 0 ||
    finite(settings.aspect) !== 0 || finite(settings.scale, 100) !== 100 ||
    finite(settings.offsetX) !== 0 || finite(settings.offsetY) !== 0
  );
}

function validateDimensions(width: number, height: number): void {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new RangeError('Perspective image dimensions must be positive integers.');
  }
  if (width > MAX_EDGE || height > MAX_EDGE || width * height > MAX_PIXELS) {
    throw new RangeError('Perspective images must not exceed 32 megapixels or 16384 pixels per edge.');
  }
}

/**
 * 对已旋转、拉直和翻转的全图执行手动透视，再按输出画布坐标裁剪。
 * 偏移单位为画幅百分比；比例以中心等面积伸缩，缩放 100 为原尺寸。
 * 仅分配最终 RGBA 缓冲区；逐像素反向投影，不创建坐标对象或中间图像。
 */
export function warpPerspective(
  data: Uint8ClampedArray,
  inputWidth: number,
  inputHeight: number,
  outputWidth: number,
  outputHeight: number,
  settings: PerspectiveSettings,
  crop?: Crop | null,
): Uint8ClampedArray {
  validateDimensions(inputWidth, inputHeight);
  validateDimensions(outputWidth, outputHeight);
  if (data.length !== inputWidth * inputHeight * 4) {
    throw new RangeError('Perspective pixel buffer does not match input dimensions.');
  }
  const cropX = crop?.x ?? 0;
  const cropY = crop?.y ?? 0;
  const cropWidth = crop?.width ?? 1;
  const cropHeight = crop?.height ?? 1;
  if (![cropX, cropY, cropWidth, cropHeight].every(Number.isFinite) || cropX < 0 || cropY < 0 ||
      cropWidth <= 0 || cropHeight <= 0 || cropX + cropWidth > 1 + 1e-10 || cropY + cropHeight > 1 + 1e-10) {
    throw new RangeError('Perspective crop must be a nonempty normalized rectangle inside the output frame.');
  }
  if (!hasPerspective(settings) && cropX === 0 && cropY === 0 && cropWidth === 1 && cropHeight === 1 &&
      inputWidth === outputWidth && inputHeight === outputHeight) {
    return data.slice();
  }

  const vertical = clamp(finite(settings.vertical), -100, 100) * 0.0045;
  const horizontal = clamp(finite(settings.horizontal), -100, 100) * 0.0045;
  const aspect = 2 ** (clamp(finite(settings.aspect), -100, 100) / 100);
  const scale = clamp(finite(settings.scale, 100), 25, 400) / 100;
  const inverseScaleX = 1 / (scale * aspect);
  const inverseScaleY = aspect / scale;
  const offsetX = clamp(finite(settings.offsetX), -100, 100) / 50;
  const offsetY = clamp(finite(settings.offsetY), -100, 100) / 50;
  const stepX = 2 * cropWidth / outputWidth;
  const stepY = 2 * cropHeight / outputHeight;
  const startX = 2 * cropX + stepX * 0.5 - 1 - offsetX;
  const startY = 2 * cropY + stepY * 0.5 - 1 - offsetY;
  const output = new Uint8ClampedArray(outputWidth * outputHeight * 4);

  for (let y = 0; y < outputHeight; y++) {
    const targetY = (startY + y * stepY) * inverseScaleY;
    const denominatorY = 1 - vertical * targetY;
    for (let x = 0; x < outputWidth; x++) {
      const targetX = (startX + x * stepX) * inverseScaleX;
      // 正向 H = [1,0,0;0,1,0;horizontal,vertical,1]，此处直接求逆。
      const denominator = denominatorY - horizontal * targetX;
      if (denominator <= 1e-8) continue;
      const sourceX = (targetX / denominator + 1) * inputWidth * 0.5 - 0.5;
      const sourceY = (targetY / denominator + 1) * inputHeight * 0.5 - 0.5;
      if (sourceX <= -1 || sourceY <= -1 || sourceX >= inputWidth || sourceY >= inputHeight) continue;

      const left = Math.floor(sourceX);
      const top = Math.floor(sourceY);
      const dx = sourceX - left;
      const dy = sourceY - top;
      const topLeft = top >= 0 && left >= 0 ? (top * inputWidth + left) * 4 : -1;
      const topRight = top >= 0 && left + 1 < inputWidth ? (top * inputWidth + left + 1) * 4 : -1;
      const bottomLeft = top + 1 < inputHeight && left >= 0 ? ((top + 1) * inputWidth + left) * 4 : -1;
      const bottomRight = top + 1 < inputHeight && left + 1 < inputWidth ? ((top + 1) * inputWidth + left + 1) * 4 : -1;
      // 先用 alpha 预乘各采样权重，避免透明像素中的隐藏颜色污染边缘。
      const a00 = topLeft < 0 ? 0 : data[topLeft + 3] * (1 - dx) * (1 - dy);
      const a10 = topRight < 0 ? 0 : data[topRight + 3] * dx * (1 - dy);
      const a01 = bottomLeft < 0 ? 0 : data[bottomLeft + 3] * (1 - dx) * dy;
      const a11 = bottomRight < 0 ? 0 : data[bottomRight + 3] * dx * dy;
      const alpha = a00 + a10 + a01 + a11;
      if (alpha < 0.5) continue;
      const outputIndex = (y * outputWidth + x) * 4;
      output[outputIndex + 3] = alpha;
      for (let channel = 0; channel < 3; channel++) {
        output[outputIndex + channel] = (
          (a00 ? data[topLeft + channel] * a00 : 0) +
          (a10 ? data[topRight + channel] * a10 : 0) +
          (a01 ? data[bottomLeft + channel] * a01 : 0) +
          (a11 ? data[bottomRight + channel] * a11 : 0)
        ) / alpha;
      }
    }
  }
  return output;
}
