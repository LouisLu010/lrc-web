export interface RetouchPoint { x: number; y: number }

export interface RetouchBrushSettings {
  mode: 'clone' | 'heal';
  radius: number;
  feather: number;
  opacity: number;
}

export interface RetouchStroke extends RetouchBrushSettings {
  id: string;
  points: RetouchPoint[];
  source: RetouchPoint;
}

export const DEFAULT_RETOUCH_BRUSH: RetouchBrushSettings = {
  mode: 'heal', radius: 0.035, feather: 65, opacity: 100,
};

export const MAX_RETOUCH_STROKES = 100;
export const MAX_RETOUCH_POINTS = 2048;
const MAX_PIXEL_WORK = 120_000_000;
const MAX_STAMPS = 20_000;
const bounded = (value: number, min: number, max: number, fallback: number) => Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;
const validPoint = (point: RetouchPoint | undefined) => !!point && Number.isFinite(point.x) && Number.isFinite(point.y);

function sample(data: Uint8ClampedArray, width: number, height: number, x: number, y: number, result: number[]): boolean {
  if (x < 0 || x > width - 1 || y < 0 || y > height - 1) return false;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);
  const dx = x - x0;
  const dy = y - y0;
  if (dx === 0 && dy === 0) {
    const index = (y0 * width + x0) * 4;
    result[0] = data[index];
    result[1] = data[index + 1];
    result[2] = data[index + 2];
    result[3] = data[index + 3] / 255;
    return result[3] > 0;
  }
  result.fill(0);
  for (let index = 0; index < 4; index++) {
    const pixel = (((index & 2) ? y1 : y0) * width + ((index & 1) ? x1 : x0)) * 4;
    const weight = ((index & 1) ? dx : 1 - dx) * ((index & 2) ? dy : 1 - dy);
    const alpha = data[pixel + 3] / 255 * weight;
    result[3] += alpha;
    for (let channel = 0; channel < 3; channel++) result[channel] += data[pixel + channel] * alpha;
  }
  if (result[3] <= 0) return false;
  for (let channel = 0; channel < 3; channel++) result[channel] /= result[3];
  return true;
}

function healOffset(data: Uint8ClampedArray, width: number, height: number, center: RetouchPoint, sourceOffset: RetouchPoint, radius: number): number[] {
  const sourceMean = [0, 0, 0];
  const targetMean = [0, 0, 0];
  const source = [0, 0, 0, 0];
  const target = [0, 0, 0, 0];
  let weight = 0;
  // 从笔刷外缘估计局部均值，减少中心污点对目标亮度的影响。
  for (const scale of [1.05, 1.3, 1.55]) {
    for (let angle = 0; angle < 24; angle++) {
      const theta = angle / 24 * Math.PI * 2;
      const x = center.x + Math.cos(theta) * radius * scale;
      const y = center.y + Math.sin(theta) * radius * scale;
      if (!sample(data, width, height, x, y, target) || !sample(data, width, height, x + sourceOffset.x, y + sourceOffset.y, source)) continue;
      const alpha = Math.min(target[3], source[3]);
      weight += alpha;
      for (let channel = 0; channel < 3; channel++) {
        sourceMean[channel] += source[channel] * alpha;
        targetMean[channel] += target[channel] * alpha;
      }
    }
  }
  return weight ? targetMean.map((value, channel) => (value - sourceMean[channel]) / weight) : [0, 0, 0];
}

function strokeCenters(points: RetouchPoint[], radius: number): RetouchPoint[] {
  const centers = [points[0]];
  const spacing = Math.max(0.5, radius * 0.35);
  for (let index = 1; index < points.length; index++) {
    const previous = points[index - 1];
    const current = points[index];
    const length = Math.hypot(current.x - previous.x, current.y - previous.y);
    if (length === 0) continue;
    const steps = Math.ceil(length / spacing);
    if (centers.length + steps > MAX_STAMPS) throw new Error('Retouch stroke is too long. Split it into shorter strokes.');
    for (let step = 1; step <= steps; step++) centers.push({ x: previous.x + (current.x - previous.x) * step / steps, y: previous.y + (current.y - previous.y) * step / steps });
  }
  return centers;
}

/** 在原始图像坐标中应用笔触；每条笔触只读取开始时的快照。 */
export function applyRetouches(data: Uint8ClampedArray, width: number, height: number, strokes: RetouchStroke[]): Uint8ClampedArray {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 0 || height < 0 || width * height * 4 !== data.length) throw new Error('Invalid retouch image dimensions.');
  if (width * height > 32_000_000) throw new Error('Retouch supports images up to 32 megapixels.');
  if (!Array.isArray(strokes)) throw new Error('Invalid retouch strokes.');
  if (strokes.length > MAX_RETOUCH_STROKES) throw new Error('Too many retouch strokes. Use at most 100 strokes per photo.');
  const output = new Uint8ClampedArray(data);
  if (!width || !height) return output;
  let pixelWork = 0;
  for (const stroke of strokes) {
    if (!stroke || !Array.isArray(stroke.points) || !stroke.points.length || !validPoint(stroke.source) || (stroke.mode !== 'clone' && stroke.mode !== 'heal')) continue;
    if (stroke.points.length > MAX_RETOUCH_POINTS) throw new Error('Too many retouch points. Split the stroke into shorter strokes.');
    const normalized = stroke.points.filter(validPoint).map((point) => ({ x: bounded(point.x, 0, 1, 0) * (width - 1), y: bounded(point.y, 0, 1, 0) * (height - 1) }));
    if (!normalized.length) continue;
    const opacity = bounded(stroke.opacity, 0, 100, 100) / 100;
    if (opacity === 0) continue;
    const radius = Math.max(0.5, bounded(stroke.radius, 0.005, 0.25, DEFAULT_RETOUCH_BRUSH.radius) * Math.min(width, height));
    const feather = bounded(stroke.feather, 0, 100, 65) / 100;
    const innerRadius = radius * (1 - feather);
    const centers = strokeCenters(normalized, radius);
    const offset = { x: bounded(stroke.source.x, 0, 1, 0) * (width - 1) - normalized[0].x, y: bounded(stroke.source.y, 0, 1, 0) * (height - 1) - normalized[0].y };
    const bounds = normalized.reduce((box, point) => ({ left: Math.min(box.left, point.x), top: Math.min(box.top, point.y), right: Math.max(box.right, point.x), bottom: Math.max(box.bottom, point.y) }), { left: width, top: height, right: 0, bottom: 0 });
    const left = Math.max(0, Math.floor(bounds.left - radius));
    const top = Math.max(0, Math.floor(bounds.top - radius));
    const right = Math.min(width - 1, Math.ceil(bounds.right + radius));
    const bottom = Math.min(height - 1, Math.ceil(bounds.bottom + radius));
    const maskWidth = right - left + 1;
    const coverage = new Uint8Array(maskWidth * (bottom - top + 1));
    const snapshot = output.slice();
    const source = [0, 0, 0, 0];
    for (const center of centers) {
      const startX = Math.max(left, Math.ceil(center.x - radius));
      const endX = Math.min(right, Math.floor(center.x + radius));
      const startY = Math.max(top, Math.ceil(center.y - radius));
      const endY = Math.min(bottom, Math.floor(center.y + radius));
      pixelWork += Math.max(0, endX - startX + 1) * Math.max(0, endY - startY + 1);
      if (pixelWork > MAX_PIXEL_WORK) throw new Error('Retouch processing limit exceeded. Use smaller brushes or shorter strokes.');
      const correction = stroke.mode === 'heal' ? healOffset(snapshot, width, height, center, offset, radius) : [0, 0, 0];
      for (let y = startY; y <= endY; y++) {
        for (let x = startX; x <= endX; x++) {
          const distanceSquared = (x - center.x) ** 2 + (y - center.y) ** 2;
          if (distanceSquared > radius * radius) continue;
          const distance = Math.sqrt(distanceSquared);
          const fade = distance <= innerRadius ? 1 : Math.max(0, (radius - distance) / Math.max(0.0001, radius - innerRadius));
          const strength = fade * fade * (3 - 2 * fade);
          const maskIndex = (y - top) * maskWidth + x - left;
          const nextCoverage = Math.round(strength * opacity * 255);
          if (nextCoverage <= coverage[maskIndex]) continue;
          const destinationIndex = (y * width + x) * 4;
          if (!snapshot[destinationIndex + 3] || !sample(snapshot, width, height, x + offset.x, y + offset.y, source)) continue;
          coverage[maskIndex] = nextCoverage;
          const alpha = nextCoverage / 255 * source[3];
          for (let channel = 0; channel < 3; channel++) output[destinationIndex + channel] = snapshot[destinationIndex + channel] * (1 - alpha) + bounded(source[channel] + correction[channel], 0, 255, 0) * alpha;
          // 仅替换纹理与颜色，保留目标图像的透明度。
        }
      }
    }
  }
  return output;
}
