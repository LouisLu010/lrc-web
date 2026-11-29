import type { EditSettings, LocalMask } from '../types';

export interface MaskPoint { x: number; y: number }
export interface MaskBrushSettings { radius: number; feather: number; opacity: number; mode: 'paint' | 'erase' }
export interface MaskBrushStroke extends MaskBrushSettings { id: string; points: MaskPoint[] }
export interface MaskGeometry { sourceWidth: number; sourceHeight: number; edits: EditSettings; workingWidth?: number; workingHeight?: number; referenceEdits?: EditSettings }
export type MaskSampler = (x: number, y: number, red: number, green: number, blue: number) => number;
export const DEFAULT_MASK_BRUSH: MaskBrushSettings = { radius: 0.05, feather: 70, opacity: 100, mode: 'paint' };
export const MAX_LOCAL_MASKS = 32;
export const MAX_MASK_STROKES = 100;
export const MAX_MASK_POINTS = 2048;
const clamp = (value: number, min = 0, max = 1) => Math.min(max, Math.max(min, value));
const finite = (value: number | undefined, fallback = 0) => Number.isFinite(value) ? value! : fallback;
const smooth = (value: number) => { const t = clamp(value); return t * t * (3 - 2 * t); };

export function createLocalMask(type: LocalMask['type']): LocalMask {
  return {
    id: crypto.randomUUID(), type, coordinateSpace: 'original', enabled: true,
    x: 0.5, y: 0.5, radius: 0.3, radiusY: 0.3, angle: 0, feather: 70,
    exposure: 0.3, temperature: 0, saturation: 0, inverted: false,
    ...(type === 'brush' ? { brush: { ...DEFAULT_MASK_BRUSH }, strokes: [] } : {}),
    ...(type === 'luminance' ? { luminanceRange: { min: 40, max: 100, smoothness: 20 } } : {}),
    ...(type === 'color' ? { colorRange: { color: [160, 100, 60] as [number, number, number], tolerance: 25, smoothness: 30 } } : {}),
  };
}

/** 将最终输出中的点逆投影到原图；旧蒙版继续使用输出坐标。 */
export function createOriginalMaskMapping({ sourceWidth, sourceHeight, edits }: MaskGeometry): (x: number, y: number, result: number[]) => void {
  if (!(Number.isFinite(sourceWidth) && Number.isFinite(sourceHeight) && sourceWidth > 0 && sourceHeight > 0)) throw new Error('Invalid mask source dimensions.');
  const rotation = ((Math.round(finite(edits.rotation) / 90) * 90) % 360 + 360) % 360;
  const swapped = rotation === 90 || rotation === 270;
  const fullWidth = swapped ? sourceHeight : sourceWidth;
  const fullHeight = swapped ? sourceWidth : sourceHeight;
  const straighten = clamp(finite(edits.straighten), -45, 45) * Math.PI / 180;
  const fill = Math.max(Math.cos(straighten) + Math.abs(Math.sin(straighten)) * fullHeight / fullWidth, Math.cos(straighten) + Math.abs(Math.sin(straighten)) * fullWidth / fullHeight);
  const angle = rotation * Math.PI / 180 + straighten;
  const cosine = Math.cos(angle); const sine = Math.sin(angle);
  const cropX = edits.crop ? clamp(finite(edits.crop.x), 0, 0.999) : 0;
  const cropY = edits.crop ? clamp(finite(edits.crop.y), 0, 0.999) : 0;
  const cropWidth = edits.crop ? clamp(finite(edits.crop.width, 1), 0.001, 1 - cropX) : 1;
  const cropHeight = edits.crop ? clamp(finite(edits.crop.height, 1), 0.001, 1 - cropY) : 1;
  const perspective = edits.perspective;
  const aspect = 2 ** (clamp(finite(perspective?.aspect), -100, 100) / 100);
  const scale = clamp(finite(perspective?.scale, 100), 25, 400) / 100;
  const horizontal = clamp(finite(perspective?.horizontal), -100, 100) * 0.0045;
  const vertical = clamp(finite(perspective?.vertical), -100, 100) * 0.0045;
  const offsetX = clamp(finite(perspective?.offsetX), -100, 100) / 50;
  const offsetY = clamp(finite(perspective?.offsetY), -100, 100) / 50;
  return (x, y, result) => {
    const targetX = ((cropX + x * cropWidth) * 2 - 1 - offsetX) / (scale * aspect);
    const targetY = ((cropY + y * cropHeight) * 2 - 1 - offsetY) * aspect / scale;
    const denominator = 1 - horizontal * targetX - vertical * targetY;
    if (denominator <= 1e-8) { result[0] = result[1] = -1; return; }
    const dx = targetX / denominator * fullWidth / 2 * (edits.flipHorizontal ? -1 : 1);
    const dy = targetY / denominator * fullHeight / 2;
    result[0] = (cosine * dx + sine * dy) / (sourceWidth * fill) + 0.5;
    result[1] = (-sine * dx + cosine * dy) / (sourceHeight * fill) + 0.5;
  };
}

/** 原图编辑预览中，将旧输出坐标蒙版正投影回原先裁剪后的画面。 */
export function createOutputMaskMapping({ sourceWidth, sourceHeight, edits }: MaskGeometry): (x: number, y: number, result: number[]) => void {
  if (!(Number.isFinite(sourceWidth) && Number.isFinite(sourceHeight) && sourceWidth > 0 && sourceHeight > 0)) throw new Error('Invalid mask source dimensions.');
  const rotation = ((Math.round(finite(edits.rotation) / 90) * 90) % 360 + 360) % 360;
  const swapped = rotation === 90 || rotation === 270;
  const fullWidth = swapped ? sourceHeight : sourceWidth; const fullHeight = swapped ? sourceWidth : sourceHeight;
  const straighten = clamp(finite(edits.straighten), -45, 45) * Math.PI / 180;
  const fill = Math.max(Math.cos(straighten) + Math.abs(Math.sin(straighten)) * fullHeight / fullWidth, Math.cos(straighten) + Math.abs(Math.sin(straighten)) * fullWidth / fullHeight);
  const angle = rotation * Math.PI / 180 + straighten; const cosine = Math.cos(angle); const sine = Math.sin(angle);
  const cropX = edits.crop ? clamp(finite(edits.crop.x), 0, 0.999) : 0; const cropY = edits.crop ? clamp(finite(edits.crop.y), 0, 0.999) : 0;
  const cropWidth = edits.crop ? clamp(finite(edits.crop.width, 1), 0.001, 1 - cropX) : 1; const cropHeight = edits.crop ? clamp(finite(edits.crop.height, 1), 0.001, 1 - cropY) : 1;
  const perspective = edits.perspective;
  const aspect = 2 ** (clamp(finite(perspective?.aspect), -100, 100) / 100); const scale = clamp(finite(perspective?.scale, 100), 25, 400) / 100;
  const horizontal = clamp(finite(perspective?.horizontal), -100, 100) * 0.0045; const vertical = clamp(finite(perspective?.vertical), -100, 100) * 0.0045;
  const offsetX = clamp(finite(perspective?.offsetX), -100, 100) / 50; const offsetY = clamp(finite(perspective?.offsetY), -100, 100) / 50;
  return (x, y, result) => {
    const dx = (x - 0.5) * sourceWidth * fill; const dy = (y - 0.5) * sourceHeight * fill;
    const gx = (cosine * dx - sine * dy) * (edits.flipHorizontal ? -1 : 1) * 2 / fullWidth;
    const gy = (sine * dx + cosine * dy) * 2 / fullHeight;
    const denominator = 1 + horizontal * gx + vertical * gy;
    if (denominator <= 1e-8) { result[0] = result[1] = -1; return; }
    result[0] = ((gx / denominator * scale * aspect + offsetX + 1) / 2 - cropX) / cropWidth;
    result[1] = ((gy / denominator * scale / aspect + offsetY + 1) / 2 - cropY) / cropHeight;
  };
}

function rasterBrush(mask: LocalMask, width: number, height: number): { pixels: Uint8Array; width: number; height: number } {
  width = Math.max(1, Math.round(width)); height = Math.max(1, Math.round(height));
  if (width * height > 32_000_000 || width > 16384 || height > 16384) throw new Error('Mask images must not exceed 32 megapixels or 16384 pixels per edge.');
  const pixels = new Uint8Array(width * height);
  const strokes = mask.strokes ?? [];
  if (strokes.length > MAX_MASK_STROKES) throw new Error('A mask supports at most 100 brush strokes.');
  let estimatedWork = 0;
  for (const stroke of strokes) {
    if (!stroke || !Array.isArray(stroke.points) || !stroke.points.length || stroke.opacity === 0) continue;
    if (stroke.points.length > MAX_MASK_POINTS) throw new Error('A mask brush stroke supports at most 2048 points.');
    const radius = Math.max(0.5, clamp(finite(stroke.radius, 0.05), 0.005, 0.5) * Math.min(width, height));
    let stamps = 1;
    for (let index = 1; index < stroke.points.length; index++) {
      const previous = stroke.points[index - 1]; const point = stroke.points[index];
      if (point && previous && Number.isFinite(point.x + point.y + previous.x + previous.y)) stamps += Math.ceil(Math.hypot((point.x - previous.x) * width, (point.y - previous.y) * height) / Math.max(0.5, radius * 0.25));
    }
    estimatedWork += stamps * Math.min(width, Math.ceil(radius * 2 + 1)) * Math.min(height, Math.ceil(radius * 2 + 1));
    if (estimatedWork > 120_000_000) throw new Error('Mask processing limit exceeded. Use smaller brushes or fewer strokes.');
  }
  let work = 0;
  for (const stroke of strokes) {
    if (!stroke || !Array.isArray(stroke.points) || !stroke.points.length) continue;
    if (stroke.points.length > MAX_MASK_POINTS) throw new Error('A mask brush stroke supports at most 2048 points.');
    const points = stroke.points.filter(point => point && Number.isFinite(point.x) && Number.isFinite(point.y)).map(point => ({ x: clamp(point.x) * width - 0.5, y: clamp(point.y) * height - 0.5 }));
    if (!points.length) continue;
    const radius = Math.max(0.5, clamp(finite(stroke.radius, 0.05), 0.005, 0.5) * Math.min(width, height));
    const feather = clamp(finite(stroke.feather, 70), 0, 100) / 100;
    const opacity = clamp(finite(stroke.opacity, 100), 0, 100) / 100;
    if (!opacity) continue;
    const coverage = new Uint8Array(width * height);
    const stamp = (x: number, y: number) => {
      const left = Math.max(0, Math.ceil(x - radius)); const right = Math.min(width - 1, Math.floor(x + radius));
      const top = Math.max(0, Math.ceil(y - radius)); const bottom = Math.min(height - 1, Math.floor(y + radius));
      work += (right - left + 1) * (bottom - top + 1);
      if (work > 120_000_000) throw new Error('Mask processing limit exceeded. Use smaller brushes or fewer strokes.');
      for (let py = top; py <= bottom; py++) for (let px = left; px <= right; px++) {
        const distance = Math.hypot(px - x, py - y) / radius;
        if (distance > 1) continue;
        const weight = feather ? smooth((1 - distance) / feather) : 1;
        const index = py * width + px;
        coverage[index] = Math.max(coverage[index], Math.round(weight * opacity * 255));
      }
    };
    stamp(points[0].x, points[0].y);
    for (let index = 1; index < points.length; index++) {
      const previous = points[index - 1]; const point = points[index];
      const steps = Math.ceil(Math.hypot(point.x - previous.x, point.y - previous.y) / Math.max(0.5, radius * 0.25));
      for (let step = 1; step <= steps; step++) stamp(previous.x + (point.x - previous.x) * step / steps, previous.y + (point.y - previous.y) * step / steps);
    }
    for (let index = 0; index < pixels.length; index++) {
      const alpha = coverage[index] / 255;
      if (alpha) pixels[index] = stroke.mode === 'erase' ? Math.round(pixels[index] * (1 - alpha)) : Math.round(pixels[index] + (255 - pixels[index]) * alpha);
    }
  }
  return { pixels, width, height };
}

/** 编译参数与画笔栅格一次，像素循环只计算最终权重。RGB 使用调整前的 0..255 值。 */
export function createMaskSampler(mask: LocalMask, width: number, height: number): MaskSampler {
  if (!(Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0)) throw new Error('Invalid mask dimensions.');
  if (mask.enabled === false) return () => 0;
  const centerX = finite(mask.x, 0.5); const centerY = finite(mask.y, 0.5);
  const radius = clamp(finite(mask.radius, 0.35), 0.005, 2);
  const radiusY = clamp(finite(mask.radiusY, radius), 0.005, 2);
  const angle = finite(mask.angle) * Math.PI / 180;
  const sine = Math.sin(angle); const cosine = Math.cos(angle);
  const feather = clamp(finite(mask.feather, 100), 0, 100) / 100;
  const brush = mask.type === 'brush' ? rasterBrush(mask, width, height) : null;
  const min = clamp(finite(mask.luminanceRange?.min, 40), 0, 100) / 100;
  const max = clamp(finite(mask.luminanceRange?.max, 100), min * 100, 100) / 100;
  const rangeSmooth = clamp(finite(mask.luminanceRange?.smoothness, 20), 0, 100) / 100;
  const color = mask.colorRange?.color ?? [160, 100, 60];
  const tolerance = clamp(finite(mask.colorRange?.tolerance, 25), 0, 100) / 100;
  const colorSmooth = clamp(finite(mask.colorRange?.smoothness, 30), 0, 100) / 100;
  return (x, y, red, green, blue) => {
    if (x < 0 || x > 1 || y < 0 || y > 1 || !Number.isFinite(x + y)) return 0;
    let weight = 0;
    if (brush) {
      const px = clamp(x * brush.width - 0.5, 0, brush.width - 1); const py = clamp(y * brush.height - 0.5, 0, brush.height - 1);
      const left = Math.floor(px); const top = Math.floor(py); const dx = px - left; const dy = py - top;
      const right = Math.min(left + 1, brush.width - 1); const bottom = Math.min(top + 1, brush.height - 1);
      weight = (brush.pixels[top * brush.width + left] * (1 - dx) * (1 - dy) + brush.pixels[top * brush.width + right] * dx * (1 - dy) + brush.pixels[bottom * brush.width + left] * (1 - dx) * dy + brush.pixels[bottom * brush.width + right] * dx * dy) / 255;
    } else if (mask.type === 'linear') {
      const projection = mask.coordinateSpace === 'original' ? ((x - centerX) * width * sine + (y - centerY) * height * cosine) / Math.min(width, height) : (x - centerX) * sine + (y - centerY) * cosine;
      weight = 1 - clamp(projection / (radius * 2) + 0.5);
    } else if (mask.type === 'radial') {
      const dx = (x - centerX) * width; const dy = (y - centerY) * height;
      const distance = Math.hypot((cosine * dx + sine * dy) / (radius * width), (-sine * dx + cosine * dy) / (radiusY * height));
      weight = feather ? smooth((1 - distance) / feather) : Number(distance <= 1);
    } else if (mask.type === 'luminance') {
      const luminance = (red * 0.2126 + green * 0.7152 + blue * 0.0722) / 255;
      weight = (luminance >= min ? 1 : rangeSmooth ? smooth((luminance - min + rangeSmooth) / rangeSmooth) : 0) * (luminance <= max ? 1 : rangeSmooth ? smooth((max + rangeSmooth - luminance) / rangeSmooth) : 0);
    } else if (mask.type === 'color') {
      const distance = Math.hypot(red - color[0], green - color[1], blue - color[2]) / (255 * Math.sqrt(3));
      weight = distance <= tolerance ? 1 : colorSmooth ? smooth((tolerance + colorSmooth - distance) / colorSmooth) : 0;
    }
    return mask.inverted ? 1 - weight : weight;
  };
}
