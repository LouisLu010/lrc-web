export interface ClippingImageData { width: number; height: number; data: Uint8ClampedArray }
export interface ClippingOptions { shadows: boolean; highlights: boolean }
/** 两端独立累计全图通道；R=1、G=2、B=4，无须来自同一个像素。 */
export interface ClippingSummary { shadows: number; highlights: number }
export interface ClippingAnalysis {
  width: number;
  height: number;
  /** 每像素 bit 0 为阴影、bit 1 为高光。 */
  mask: Uint8Array;
  summary: ClippingSummary;
}

const MAX_CLIPPING_PIXELS = 32_000_000;

function pixelCount(width: number, height: number): number | null {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) return null;
  const count = width * height;
  return count <= MAX_CLIPPING_PIXELS ? count : null;
}

/** 只分析完全不透明的 8 位预览；读取失败与无剪切分别返回 null 和全零结果。 */
export function analyzeClipping(image: ClippingImageData | null | undefined): ClippingAnalysis | null {
  if (!image) return null;
  try {
    const { width, height, data } = image;
    const count = pixelCount(width, height);
    if (count === null || !(data instanceof Uint8ClampedArray) || data.length !== count * 4) return null;
    const mask = new Uint8Array(count);
    const summary: ClippingSummary = { shadows: 0, highlights: 0 };
    for (let pixel = 0; pixel < count; pixel++) {
      const offset = pixel * 4;
      if (data[offset + 3] !== 255) continue;
      for (let channel = 0; channel < 3; channel++) {
        if (data[offset + channel] === 0) {
          mask[pixel] |= 1;
          summary.shadows |= 1 << channel;
        }
        if (data[offset + channel] === 255) {
          mask[pixel] |= 2;
          summary.highlights |= 1 << channel;
        }
      }
    }
    return { width, height, mask, summary };
  } catch { return null; }
}

/** 生成独立 RGBA 覆盖层；本项目约定两端同时启用且重叠时高光红色优先。 */
export function createClippingOverlay(analysis: ClippingAnalysis, options: ClippingOptions): Uint8ClampedArray {
  const count = analysis && pixelCount(analysis.width, analysis.height);
  if (!count || !(analysis.mask instanceof Uint8Array) || analysis.mask.length !== count) throw new RangeError('Invalid clipping analysis.');
  if (typeof options?.shadows !== 'boolean' || typeof options?.highlights !== 'boolean') throw new RangeError('Invalid clipping options.');
  const output = new Uint8ClampedArray(count * 4);
  for (let pixel = 0; pixel < count; pixel++) {
    const mask = analysis.mask[pixel];
    if (mask > 3) throw new RangeError('Invalid clipping analysis.');
    const offset = pixel * 4;
    if (options.highlights && (mask & 2)) output[offset] = 255;
    else if (options.shadows && (mask & 1)) output[offset + 2] = 255;
    else continue;
    output[offset + 3] = 255;
  }
  return output;
}
