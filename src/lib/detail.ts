export interface DetailSettings {
  sharpeningRadius: number;
  sharpeningDetail: number;
  sharpeningMasking: number;
  luminanceNoise: number;
  luminanceDetail: number;
  luminanceContrast: number;
  colorNoise: number;
  colorDetail: number;
  colorSmoothness: number;
}

export const DETAIL_RANGES: Record<keyof DetailSettings, readonly [number, number]> = {
  sharpeningRadius: [0.5, 3], sharpeningDetail: [0, 100], sharpeningMasking: [0, 100],
  luminanceNoise: [0, 100], luminanceDetail: [0, 100], luminanceContrast: [0, 100],
  colorNoise: [0, 100], colorDetail: [0, 100], colorSmoothness: [0, 100],
};
const clamp = (value: number, low = 0, high = 255) => Math.min(high, Math.max(low, value));
const finite = (value: number | undefined, fallback = 0) => Number.isFinite(value) ? value! : fallback;
const luminance = (red: number, green: number, blue: number) => red * 0.2126 + green * 0.7152 + blue * 0.0722;

export function defaultDetailSettings(): DetailSettings {
  return {
    sharpeningRadius: 1, sharpeningDetail: 25, sharpeningMasking: 0,
    luminanceNoise: 0, luminanceDetail: 50, luminanceContrast: 0,
    colorNoise: 0, colorDetail: 50, colorSmoothness: 50,
  };
}

function normalized(settings?: Partial<DetailSettings>): DetailSettings {
  const result = defaultDetailSettings();
  for (const key of Object.keys(result) as (keyof DetailSettings)[]) result[key] = clamp(finite(settings?.[key], result[key]), ...DETAIL_RANGES[key]);
  return result;
}

function dimensions(data: Uint8ClampedArray, width: number, height: number): void {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 0 || height < 0 || width * height * 4 !== data.length) throw new Error('Detail pixel buffer does not match image dimensions.');
  if (width > 16384 || height > 16384 || width * height > 32_000_000) throw new Error('Detail processing supports up to 32 megapixels and 16384 pixels per edge.');
}

export function hasNoiseReduction(settings?: Partial<DetailSettings>): boolean {
  return finite(settings?.luminanceNoise) > 0 || finite(settings?.colorNoise) > 0;
}

function rangeWeights(sigma: number, maximum = 255): Float32Array {
  return Float32Array.from({ length: maximum + 1 }, (_, difference) => Math.exp(-difference * difference / (2 * sigma * sigma)));
}

/**
 * 两次分离双边滤波分别平滑亮度与色差；亮度/色差边缘会降低邻域权重。
 * alpha 仅参与采样权重，输出透明度不变；不读取隐藏颜色来修正可见像素。
 * 这是浏览器位图的手动算法，不是 RAW 传感器或 AI 降噪。
 */
export function applyNoiseReduction(data: Uint8ClampedArray, width: number, height: number, settings?: Partial<DetailSettings>): Uint8ClampedArray {
  dimensions(data, width, height);
  const detail = normalized(settings);
  if (!data.length || !hasNoiseReduction(detail)) return data.slice();
  const lumaAmount = 1 - Math.sqrt(1 - detail.luminanceNoise / 100);
  const colorAmount = 1 - Math.sqrt(1 - detail.colorNoise / 100);
  const lumaRadius = detail.luminanceNoise > 0 ? 2 : 0;
  const colorRadius = detail.colorNoise > 0 ? 3 : 0;
  const radius = Math.max(lumaRadius, colorRadius);
  const lumaSpatial = rangeWeights(1.2, radius);
  const colorSpatial = rangeWeights(0.7 + detail.colorSmoothness * 0.013, radius);
  const lumaWeights = rangeWeights((7 + (100 - detail.luminanceDetail) * 0.55 + detail.luminanceNoise * 0.2) * (1 - detail.luminanceContrast * 0.007));
  const colorLumaWeights = rangeWeights(15 + (100 - detail.colorDetail) * 0.7);
  const chromaWeights = rangeWeights(12 + (100 - detail.colorDetail) * 1.6, 510);
  let source = data;
  for (let axis = 0; axis < 2; axis++) {
    const output = source.slice();
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const index = (y * width + x) * 4;
      if (!source[index + 3]) continue;
      const centerY = luminance(source[index], source[index + 1], source[index + 2]);
      const centerRed = source[index] - centerY; const centerBlue = source[index + 2] - centerY;
      let sumY = 0; let weightY = 0; let sumRed = 0; let sumBlue = 0; let weightColor = 0;
      for (let offset = -radius; offset <= radius; offset++) {
        const sampleX = x + (axis === 0 ? offset : 0); const sampleY = y + (axis === 1 ? offset : 0);
        if (sampleX < 0 || sampleX >= width || sampleY < 0 || sampleY >= height) continue;
        const sample = (sampleY * width + sampleX) * 4;
        if (!source[sample + 3]) continue;
        const sampleLuma = luminance(source[sample], source[sample + 1], source[sample + 2]);
        const red = source[sample] - sampleLuma; const blue = source[sample + 2] - sampleLuma;
        const alpha = source[sample + 3] / 255;
        const deltaY = Math.min(255, Math.round(Math.abs(sampleLuma - centerY)));
        if (lumaAmount && Math.abs(offset) <= lumaRadius) {
          const weight = lumaSpatial[Math.abs(offset)] * alpha * lumaWeights[deltaY]; sumY += sampleLuma * weight; weightY += weight;
        }
        if (colorAmount && Math.abs(offset) <= colorRadius) {
          const deltaColor = Math.min(510, Math.round(Math.max(Math.abs(red - centerRed), Math.abs(blue - centerBlue))));
          const weight = colorSpatial[Math.abs(offset)] * alpha * colorLumaWeights[deltaY] * chromaWeights[deltaColor];
          sumRed += red * weight; sumBlue += blue * weight; weightColor += weight;
        }
      }
      const nextY = weightY ? centerY + (sumY / weightY - centerY) * lumaAmount : centerY;
      const nextRed = weightColor ? centerRed + (sumRed / weightColor - centerRed) * colorAmount : centerRed;
      const nextBlue = weightColor ? centerBlue + (sumBlue / weightColor - centerBlue) * colorAmount : centerBlue;
      const red = nextY + nextRed; const blue = nextY + nextBlue;
      output[index] = red; output[index + 1] = (nextY - red * 0.2126 - blue * 0.0722) / 0.7152; output[index + 2] = blue;
    }
    source = output;
  }
  return source;
}

function blur(data: Uint8ClampedArray, width: number, height: number, radius: number): Uint8ClampedArray {
  const reach = Math.ceil(radius); const weights = rangeWeights(radius / 1.2, reach);
  let source = data;
  for (let axis = 0; axis < 2; axis++) {
    const output = source.slice();
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const index = (y * width + x) * 4;
      if (!source[index + 3]) continue;
      let total = 0; let red = 0; let green = 0; let blue = 0;
      for (let offset = -reach; offset <= reach; offset++) {
        const sx = x + (axis === 0 ? offset : 0); const sy = y + (axis === 1 ? offset : 0);
        if (sx < 0 || sx >= width || sy < 0 || sy >= height) continue;
        const sample = (sy * width + sx) * 4; const weight = weights[Math.abs(offset)] * source[sample + 3] / 255;
        red += source[sample] * weight; green += source[sample + 1] * weight; blue += source[sample + 2] * weight; total += weight;
      }
      output[index] = red / total; output[index + 1] = green / total; output[index + 2] = blue / total;
    }
    source = output;
  }
  return source;
}

/** 默认参数沿用旧版四邻域锐化；新参数采用亮度反差和边缘蒙版控制。 */
export function applySharpening(data: Uint8ClampedArray, width: number, height: number, amount: number, settings?: Partial<DetailSettings>): Uint8ClampedArray {
  dimensions(data, width, height);
  const output = data.slice(); const strength = clamp(finite(amount), 0, 150) / 100;
  if (!strength || !data.length) return output;
  const detail = normalized(settings);
  if (detail.sharpeningRadius === 1 && detail.sharpeningDetail === 25 && detail.sharpeningMasking === 0) {
    for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
      const index = (y * width + x) * 4;
      if (!data[index + 3]) continue;
      const left = index - 4; const right = index + 4; const top = index - width * 4; const bottom = index + width * 4;
      const alpha = data[left + 3] + data[right + 3] + data[top + 3] + data[bottom + 3];
      if (!alpha) continue;
      for (let channel = 0; channel < 3; channel++) {
        const mean = (data[left + channel] * data[left + 3] + data[right + channel] * data[right + 3] + data[top + channel] * data[top + 3] + data[bottom + channel] * data[bottom + 3]) / alpha;
        output[index + channel] = data[index + channel] + (data[index + channel] - mean) * strength * 1.5;
      }
    }
    return output;
  }
  const softened = blur(data, width, height, detail.sharpeningRadius);
  const threshold = (1 - detail.sharpeningDetail / 100) * 6;
  const maskThreshold = (detail.sharpeningMasking / 100) ** 2 * 64;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const index = (y * width + x) * 4;
    if (!data[index + 3]) continue;
    const center = luminance(data[index], data[index + 1], data[index + 2]);
    let edge = 0;
    for (let direction = 0; direction < 4; direction++) {
      const sample = direction === 0 ? x > 0 ? index - 4 : index : direction === 1 ? x + 1 < width ? index + 4 : index : direction === 2 ? y > 0 ? index - width * 4 : index : y + 1 < height ? index + width * 4 : index;
      if (data[sample + 3]) edge = Math.max(edge, Math.abs(center - luminance(data[sample], data[sample + 1], data[sample + 2])) * Math.min(data[index + 3], data[sample + 3]) / 255);
    }
    const mask = maskThreshold ? clamp((edge - maskThreshold * 0.25) / Math.max(1, maskThreshold * 0.75), 0, 1) : 1;
    const delta = center - luminance(softened[index], softened[index + 1], softened[index + 2]);
    const boost = Math.sign(delta) * Math.max(0, Math.abs(delta) - threshold) * strength * (1.5 + detail.sharpeningDetail / 100) * mask;
    output[index] = data[index] + boost; output[index + 1] = data[index + 1] + boost; output[index + 2] = data[index + 2] + boost;
  }
  return output;
}
