export interface ParametricCurve {
  shadows: number;
  darks: number;
  lights: number;
  highlights: number;
  shadowSplit: number;
  midtoneSplit: number;
  highlightSplit: number;
}

export const PARAMETRIC_REGIONS = ['shadows', 'darks', 'lights', 'highlights'] as const;
export const PARAMETRIC_SPLITS = ['shadowSplit', 'midtoneSplit', 'highlightSplit'] as const;
export type ParametricRegion = typeof PARAMETRIC_REGIONS[number];
export type ParametricSplit = typeof PARAMETRIC_SPLITS[number];

const LOOKUP_SIZE = 256;
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const finite = (value: number | undefined, fallback: number) => Number.isFinite(value) ? value! : fallback;
const smoothstep = (value: number) => value * value * (3 - 2 * value);

export function defaultParametricCurve(): ParametricCurve {
  return { shadows: 0, darks: 0, lights: 0, highlights: 0, shadowSplit: 25, midtoneSplit: 50, highlightSplit: 75 };
}

/** 保留分界名称和中点的位置；损坏或越界的相邻分界向合法范围收拢。 */
export function normalizeParametricCurve(settings?: Partial<ParametricCurve> | null): ParametricCurve {
  const result = defaultParametricCurve();
  for (const region of PARAMETRIC_REGIONS) result[region] = clamp(finite(settings?.[region], 0), -100, 100);
  result.midtoneSplit = clamp(finite(settings?.midtoneSplit, result.midtoneSplit), 2, 98);
  result.shadowSplit = clamp(finite(settings?.shadowSplit, result.shadowSplit), 1, result.midtoneSplit - 1);
  result.highlightSplit = clamp(finite(settings?.highlightSplit, result.highlightSplit), result.midtoneSplit + 1, 99);
  return result;
}

/** 分界本身不改变像素；中性曲线可由渲染器直接跳过，保持旧目录的像素输出。 */
export function isNeutralParametricCurve(settings?: Partial<ParametricCurve> | null): boolean {
  return PARAMETRIC_REGIONS.every(region => finite(settings?.[region], 0) === 0);
}

/** 拖动分界时固定另外两个分界，彼此和黑白端点之间至少保留 1 个百分点。 */
export function moveParametricSplit(settings: Partial<ParametricCurve> | null | undefined, split: ParametricSplit, position: number): ParametricCurve {
  const result = normalizeParametricCurve(settings);
  if (split === 'shadowSplit') result.shadowSplit = clamp(finite(position, result.shadowSplit), 1, result.midtoneSplit - 1);
  else if (split === 'midtoneSplit') result.midtoneSplit = clamp(finite(position, result.midtoneSplit), result.shadowSplit + 1, result.highlightSplit - 1);
  else if (split === 'highlightSplit') result.highlightSplit = clamp(finite(position, result.highlightSplit), result.midtoneSplit + 1, 99);
  return result;
}

/**
 * 为四个重叠明暗区域生成 256 项 0..1 查找表，供曲线图和像素流水线共同使用。
 * 每个区域的中心由分界区间的中点确定，作用范围延伸到相邻中心。
 * 平滑权重在中心为 1、范围边缘为 0，连接处一阶导数连续。
 * 单区最大导数变化为 0.45，任一点至多重叠两区，因此总导数在 0.1..1.9。
 * 即使相邻区域取相反极值，映射仍严格递增，且固定纯黑和纯白。
 * 这是独立的浏览器算法，并非 Adobe 参数曲线的专有公式。
 */
export function parametricCurveLookup(settings?: Partial<ParametricCurve> | null): Float32Array {
  const result = Float32Array.from({ length: LOOKUP_SIZE }, (_, index) => index / (LOOKUP_SIZE - 1));
  const curve = normalizeParametricCurve(settings);
  if (isNeutralParametricCurve(curve)) return result;
  const boundaries = [0, curve.shadowSplit / 100, curve.midtoneSplit / 100, curve.highlightSplit / 100, 1];
  const centers = PARAMETRIC_REGIONS.map((_, index) => (boundaries[index] + boundaries[index + 1]) / 2);
  const regions = PARAMETRIC_REGIONS.map((region, index) => {
    const left = index === 0 ? 0 : centers[index - 1];
    const center = centers[index];
    const right = index === PARAMETRIC_REGIONS.length - 1 ? 1 : centers[index + 1];
    return { left, center, right, amount: curve[region] / 100 * Math.min(center - left, right - center) * 0.3 };
  });
  for (let index = 1; index < LOOKUP_SIZE - 1; index++) {
    const input = index / (LOOKUP_SIZE - 1);
    let output = input;
    for (const { left, center, right, amount } of regions) {
      if (!amount || input <= left || input >= right) continue;
      const weight = input <= center ? smoothstep((input - left) / (center - left)) : smoothstep((right - input) / (right - center));
      output += amount * weight;
    }
    result[index] = output;
  }
  return result;
}
