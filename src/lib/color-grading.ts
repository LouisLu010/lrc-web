export interface ColorGradeTone {
  hue: number;
  saturation: number;
  luminance: number;
}

export interface ColorGradingSettings {
  shadows: ColorGradeTone;
  midtones: ColorGradeTone;
  highlights: ColorGradeTone;
  global: ColorGradeTone;
  blending: number;
  balance: number;
}

export interface ColorGradingLookup {
  red: Float32Array;
  green: Float32Array;
  blue: Float32Array;
}

const LOOKUP_STEPS = 1024;
const clamp = (value: number, low = 0, high = 1) => Math.min(high, Math.max(low, value));
const finite = (value: number | undefined, fallback = 0) => Number.isFinite(value) ? value! : fallback;

/** 每次返回独立的分区对象，预设和历史记录之间不共享可变状态。 */
export function defaultColorGrading(): ColorGradingSettings {
  return {
    shadows: { hue: 0, saturation: 0, luminance: 0 },
    midtones: { hue: 0, saturation: 0, luminance: 0 },
    highlights: { hue: 0, saturation: 0, luminance: 0 },
    global: { hue: 0, saturation: 0, luminance: 0 },
    blending: 50,
    balance: 0,
  };
}

function normalizedTone(tone: ColorGradeTone | undefined): ColorGradeTone {
  return {
    hue: ((finite(tone?.hue) % 360) + 360) % 360,
    saturation: clamp(finite(tone?.saturation), 0, 100) / 100,
    luminance: clamp(finite(tone?.luminance), -100, 100) / 100,
  };
}

function tintVector(tone: ColorGradeTone): [number, number, number] {
  const hue = tone.hue / 60;
  const second = 1 - Math.abs(hue % 2 - 1);
  let red = 0; let green = 0; let blue = 0;
  if (hue < 1) { red = 1; green = second; }
  else if (hue < 2) { red = second; green = 1; }
  else if (hue < 3) { green = 1; blue = second; }
  else if (hue < 4) { green = second; blue = 1; }
  else if (hue < 5) { red = second; blue = 1; }
  else { red = 1; blue = second; }
  const luminance = red * 0.2126 + green * 0.7152 + blue * 0.0722;
  // 染色向量去除亮度分量，避免改变色相时无意间明显改变曝光。
  const strength = tone.saturation * 0.32;
  return [(red - luminance) * strength, (green - luminance) * strength, (blue - luminance) * strength];
}

/**
 * 将四个分区的染色和明度预计算为亮度查找表。
 * balance 为正时扩大高光区域；blending 增大时让分区更充分重叠。
 * 这是一套独立算法，不对应 Adobe 的专有参数曲线。
 */
export function createColorGradingLookup(settings?: ColorGradingSettings): ColorGradingLookup | null {
  if (!settings) return null;
  const tones = [settings.shadows, settings.midtones, settings.highlights, settings.global].map(normalizedTone);
  if (tones.every((tone) => tone.saturation === 0 && tone.luminance === 0)) return null;
  const [shadows, midtones, highlights, global] = tones;
  const vectors = tones.map(tintVector);
  const blending = clamp(finite(settings.blending, 50), 0, 100) / 100;
  const balance = clamp(finite(settings.balance), -100, 100) / 100;
  const exponent = 5 - blending * 4;
  const result: ColorGradingLookup = {
    red: new Float32Array(LOOKUP_STEPS + 1),
    green: new Float32Array(LOOKUP_STEPS + 1),
    blue: new Float32Array(LOOKUP_STEPS + 1),
  };
  const channels = [result.red, result.green, result.blue];
  for (let index = 0; index <= LOOKUP_STEPS; index++) {
    const luminance = index / LOOKUP_STEPS;
    const position = clamp(luminance + balance * 0.25);
    const shadowWeight = (1 - position) ** exponent;
    const midtoneWeight = (4 * position * (1 - position)) ** exponent;
    const highlightWeight = position ** exponent;
    const total = shadowWeight + midtoneWeight + highlightWeight;
    const weights = [shadowWeight / total, midtoneWeight / total, highlightWeight / total];
    const shift = (shadows.luminance * weights[0] + midtones.luminance * weights[1] + highlights.luminance * weights[2] + global.luminance) * 0.25;
    const shiftedLuminance = clamp(luminance + shift);
    // 染色强度在纯黑和纯白处自然消退，明度调整仍可抬黑或压白。
    const envelope = 4 * shiftedLuminance * (1 - shiftedLuminance);
    for (let channel = 0; channel < 3; channel++) {
      const localTint = vectors[0][channel] * weights[0] + vectors[1][channel] * weights[1] + vectors[2][channel] * weights[2];
      channels[channel][index] = shift + (localTint + vectors[3][channel]) * envelope;
    }
  }
  return result;
}

/**
 * 输入输出均为 0..1 RGB，不读取或修改 alpha；透明像素由调用方跳过。
 * 可传入可复用的 output 元组，避免逐像素分配。应在黑白转换之后调用。
 */
export function applyColorGrading(
  red: number,
  green: number,
  blue: number,
  lookup: ColorGradingLookup | null,
  output: [number, number, number] = [0, 0, 0],
): [number, number, number] {
  const r = clamp(finite(red));
  const g = clamp(finite(green));
  const b = clamp(finite(blue));
  if (!lookup) {
    output[0] = r; output[1] = g; output[2] = b;
    return output;
  }
  const position = (r * 0.2126 + g * 0.7152 + b * 0.0722) * LOOKUP_STEPS;
  const low = Math.min(LOOKUP_STEPS, Math.floor(position));
  const high = Math.min(LOOKUP_STEPS, low + 1);
  const fraction = position - low;
  output[0] = clamp(r + lookup.red[low] + (lookup.red[high] - lookup.red[low]) * fraction);
  output[1] = clamp(g + lookup.green[low] + (lookup.green[high] - lookup.green[low]) * fraction);
  output[2] = clamp(b + lookup.blue[low] + (lookup.blue[high] - lookup.blue[low]) * fraction);
  return output;
}
