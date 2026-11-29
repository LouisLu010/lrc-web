import type { CurvePoint, EditSettings } from '../types';

export const RGB_CURVE_CHANNELS = ['red', 'green', 'blue'] as const;
export type RgbCurveChannel = typeof RGB_CURVE_CHANNELS[number];
export type CurveChannel = 'rgb' | RgbCurveChannel;
export const MAX_CURVE_POINTS = 256;
const clamp = (value: number, min = 0, max = 1) => Math.min(max, Math.max(min, value));

export function defaultCurve(): CurvePoint[] {
  return [0, 0.25, 0.5, 0.75, 1].map(value => ({ x: value, y: value }));
}

export function defaultChannelCurves(): EditSettings['channelCurves'] {
  return { red: defaultCurve(), green: defaultCurve(), blue: defaultCurve() };
}

export function isNeutralCurve(points: readonly CurvePoint[] | undefined): boolean {
  return !points?.length || (points[0].x === 0 && points.at(-1)!.x === 1 && points.every(point => point.x === point.y));
}

/** 兼容旧曲线数据；编辑器始终有端点，重复横坐标以最后一个为准。 */
export function editableCurve(points: readonly CurvePoint[] | undefined): CurvePoint[] {
  const values = new Map<number, number>();
  for (const point of points ?? []) if (Number.isFinite(point?.x) && Number.isFinite(point?.y)) values.set(clamp(point.x), clamp(point.y));
  if (!values.size) return defaultCurve();
  const sorted = [...values].sort((a, b) => a[0] - b[0]).map(([x, y]) => ({ x, y }));
  if (sorted[0].x !== 0) sorted.unshift({ x: 0, y: sorted[0].y });
  if (sorted.at(-1)!.x !== 1) sorted.push({ x: 1, y: sorted.at(-1)!.y });
  if (sorted.length <= MAX_CURVE_POINTS) return sorted;
  // 旧数据补端点后可能溢出；按渲染器的 256 格采样保留相同 LUT 和像素效果。
  let segment = 0;
  return Array.from({ length: MAX_CURVE_POINTS }, (_, index) => {
    const x = index / (MAX_CURVE_POINTS - 1);
    while (segment < sorted.length - 2 && x > sorted[segment + 1].x) segment++;
    const left = sorted[segment]; const right = sorted[segment + 1];
    const y = x <= left.x ? left.y : x >= right.x ? right.y : left.y + (right.y - left.y) * (x - left.x) / (right.x - left.x);
    return { x, y };
  });
}

export function moveCurvePoint(points: readonly CurvePoint[], index: number, patch: Partial<CurvePoint>): CurvePoint[] {
  if (!Number.isInteger(index) || index < 0 || index >= points.length) return points.map(point => ({ ...point }));
  const first = index === 0; const last = index === points.length - 1;
  const gap = first || last ? 0 : Math.min(0.001, (points[index + 1].x - points[index - 1].x) / 4);
  const x = first ? 0 : last ? 1 : Number.isFinite(patch.x) ? clamp(patch.x!, points[index - 1].x + gap, points[index + 1].x - gap) : points[index].x;
  const y = Number.isFinite(patch.y) ? clamp(patch.y!) : points[index].y;
  return points.map((point, current) => current === index ? { x, y } : { ...point });
}

export function addCurvePoint(points: readonly CurvePoint[], point?: CurvePoint): { points: CurvePoint[]; index: number } {
  if (points.length >= MAX_CURVE_POINTS || points.length < 2) return { points: points.map(point => ({ ...point })), index: 0 };
  let next = point;
  if (!next) {
    let widest = 0;
    for (let i = 1; i < points.length - 1; i++) if (points[i + 1].x - points[i].x > points[widest + 1].x - points[widest].x) widest = i;
    next = { x: (points[widest].x + points[widest + 1].x) / 2, y: (points[widest].y + points[widest + 1].y) / 2 };
  }
  if (!Number.isFinite(next.x) || !Number.isFinite(next.y)) return { points: points.map(point => ({ ...point })), index: 0 };
  const x = clamp(next.x); const y = clamp(next.y);
  const nearby = points.findIndex(point => Math.abs(point.x - x) <= 0.001);
  if (nearby !== -1) return { points: moveCurvePoint(points, nearby, { y }), index: nearby };
  const index = points.findIndex(point => point.x > x);
  return { points: [...points.slice(0, index), { x, y }, ...points.slice(index)].map(point => ({ ...point })), index };
}

export function removeCurvePoint(points: readonly CurvePoint[], index: number): CurvePoint[] {
  return points.filter((_, current) => current !== index || index <= 0 || index >= points.length - 1).map(point => ({ ...point }));
}
