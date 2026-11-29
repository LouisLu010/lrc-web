import type { CurvePoint, EditSettings, ExportOptions, HistogramData, HslChannel, Photo } from '../types';
import { applyColorGrading, createColorGradingLookup } from './color-grading';
import { hasPerspective, warpPerspective } from './perspective';
import { applyRetouches } from './retouch';
import { createMaskSampler, createOriginalMaskMapping, createOutputMaskMapping, type MaskGeometry } from './local-masks';
import { isNeutralCurve } from './tone-curves';

const MAX_CANVAS_PIXELS = 32_000_000;
const MAX_CANVAS_EDGE = 16_384;
const imageCache = new Map<string, Promise<HTMLImageElement>>();
const channelCenters: [HslChannel, number][] = [
  ['red', 0], ['orange', 30], ['yellow', 60], ['green', 120],
  ['aqua', 180], ['blue', 240], ['purple', 275], ['magenta', 315],
];

const clamp = (value: number, min = 0, max = 1) => Math.min(max, Math.max(min, value));
const finite = (value: number, fallback = 0) => Number.isFinite(value) ? value : fallback;
const control = (value: number) => clamp(finite(value), -100, 100) / 100;
const luminance = (r: number, g: number, b: number) => r * 0.2126 + g * 0.7152 + b * 0.0722;
const linearize = (value: number) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
const encode = (value: number) => value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055;

/** 缓存已解码的原图，避免拖动滑块时反复解码。 */
export function loadImage(url: string): Promise<HTMLImageElement> {
  if (!url) return Promise.reject(new Error('An image URL is required.'));
  const cached = imageCache.get(url);
  if (cached) return cached;
  const task = new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.decoding = 'async';
    if (/^https?:/i.test(url)) image.crossOrigin = 'anonymous';
    const cleanup = () => {
      clearTimeout(timeout);
      image.onload = null;
      image.onerror = null;
    };
    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error('The image took too long to load. Please try importing it again.'));
    }, 30_000);
    image.onload = () => {
      cleanup();
      if (!image.naturalWidth || !image.naturalHeight) {
        reject(new Error('The image has no readable pixels.'));
        return;
      }
      resolve(image);
    };
    image.onerror = () => {
      cleanup();
      reject(new Error('The image could not be decoded. Use a supported JPEG, PNG, or WebP image.'));
    };
    image.src = url;
  });
  imageCache.set(url, task);
  if (imageCache.size > 4) imageCache.delete(imageCache.keys().next().value!);
  void task.catch(() => { if (imageCache.get(url) === task) imageCache.delete(url); });
  return task;
}

function curveLookup(points: CurvePoint[]): Float32Array {
  // 同一横坐标只保留最后一个点，避免除零；端点以最近值延伸。
  const map = new Map<number, number>();
  for (const point of points) {
    if (Number.isFinite(point.x) && Number.isFinite(point.y)) map.set(clamp(point.x), clamp(point.y));
  }
  const sorted = [...map].sort((a, b) => a[0] - b[0]);
  if (!sorted.length) sorted.push([0, 0], [1, 1]);
  const table = new Float32Array(256);
  let segment = 0;
  for (let i = 0; i < 256; i++) {
    const x = i / 255;
    while (segment < sorted.length - 2 && x > sorted[segment + 1][0]) segment++;
    const left = sorted[segment];
    const right = sorted[Math.min(segment + 1, sorted.length - 1)];
    if (x <= left[0] || left[0] === right[0]) table[i] = left[1];
    else if (x >= right[0]) table[i] = right[1];
    else table[i] = left[1] + (right[1] - left[1]) * (x - left[0]) / (right[0] - left[0]);
  }
  return table;
}

function throughCurve(value: number, table: Float32Array): number {
  const index = clamp(value) * 255;
  const low = Math.floor(index);
  return table[low] + (table[Math.min(low + 1, 255)] - table[low]) * (index - low);
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const difference = max - min;
  const lightness = (max + min) / 2;
  if (difference < 1e-7) return [0, 0, lightness];
  let hue = max === r ? (g - b) / difference : max === g ? (b - r) / difference + 2 : (r - g) / difference + 4;
  hue = ((hue * 60) + 360) % 360;
  return [hue, difference / (1 - Math.abs(2 * lightness - 1)), lightness];
}

function hslToRgb(hue: number, saturation: number, lightness: number): [number, number, number] {
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const h = (((hue % 360) + 360) % 360) / 60;
  const x = chroma * (1 - Math.abs(h % 2 - 1));
  const m = lightness - chroma / 2;
  let r = 0; let g = 0; let b = 0;
  if (h < 1) { r = chroma; g = x; }
  else if (h < 2) { r = x; g = chroma; }
  else if (h < 3) { g = chroma; b = x; }
  else if (h < 4) { g = x; b = chroma; }
  else if (h < 5) { r = x; b = chroma; }
  else { r = chroma; b = x; }
  return [r + m, g + m, b + m];
}

function hslLookup(edits: EditSettings): Float32Array | null {
  if (!channelCenters.some(([key]) => {
    const channel = edits.hsl[key];
    return channel && (channel.hue || channel.saturation || channel.luminance);
  })) return null;
  const table = new Float32Array(360 * 3);
  for (let hue = 0; hue < 360; hue++) {
    for (const [key, center] of channelCenters) {
      const channel = edits.hsl[key];
      if (!channel) continue;
      const difference = Math.min(Math.abs(hue - center), 360 - Math.abs(hue - center));
      const width = key === 'orange' || key === 'yellow' ? 35 : 50;
      const influence = Math.max(0, 1 - difference / width) ** 2;
      table[hue * 3] += control(channel.hue) * 40 * influence;
      table[hue * 3 + 1] += control(channel.saturation) * influence;
      table[hue * 3 + 2] += control(channel.luminance) * 0.35 * influence;
    }
  }
  return table;
}

function softenLuminance(data: Uint8ClampedArray, width: number, height: number, radius: number): Float32Array {
  // 可分离滑动窗口，复杂度与模糊半径无关。
  const horizontal = new Float32Array(width * height);
  const output = new Float32Array(width * height);
  const diameter = radius * 2 + 1;
  for (let y = 0; y < height; y++) {
    let sum = 0;
    const valueAt = (x: number) => {
      const i = (y * width + clamp(x, 0, width - 1)) * 4;
      return luminance(data[i], data[i + 1], data[i + 2]);
    };
    for (let x = -radius; x <= radius; x++) sum += valueAt(x);
    for (let x = 0; x < width; x++) {
      horizontal[y * width + x] = sum / diameter;
      sum += valueAt(x + radius + 1) - valueAt(x - radius);
    }
  }
  for (let x = 0; x < width; x++) {
    let sum = 0;
    const valueAt = (y: number) => horizontal[clamp(y, 0, height - 1) * width + x];
    for (let y = -radius; y <= radius; y++) sum += valueAt(y);
    for (let y = 0; y < height; y++) {
      output[y * width + x] = sum / diameter;
      sum += valueAt(y + radius + 1) - valueAt(y - radius);
    }
  }
  return output;
}

/** 输入与输出均为未预乘的 RGBA；永不修改原始数组。 */
export function processPixels(data: Uint8ClampedArray, width: number, height: number, edits: EditSettings, maskGeometry?: MaskGeometry): Uint8ClampedArray {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 0 || height < 0 || data.length !== width * height * 4) {
    throw new Error('Pixel dimensions do not match the RGBA buffer.');
  }
  const output = new Uint8ClampedArray(data.length);
  if (!data.length) return output;
  const adjustments = [edits.exposure, edits.contrast, edits.highlights, edits.shadows, edits.whites, edits.blacks,
    edits.temperature, edits.tint, edits.vibrance, edits.saturation, edits.clarity, edits.dehaze, edits.sharpness, edits.vignette, edits.grain];
  const curveIsNeutral = isNeutralCurve(edits.curve);
  const redCurve = isNeutralCurve(edits.channelCurves?.red) ? null : curveLookup(edits.channelCurves.red);
  const greenCurve = isNeutralCurve(edits.channelCurves?.green) ? null : curveLookup(edits.channelCurves.green);
  const blueCurve = isNeutralCurve(edits.channelCurves?.blue) ? null : curveLookup(edits.channelCurves.blue);
  const hslIsNeutral = channelCenters.every(([key]) => !edits.hsl[key] || (!edits.hsl[key].hue && !edits.hsl[key].saturation && !edits.hsl[key].luminance));
  const masksAreNeutral = edits.masks.every((mask) => mask.enabled === false || (!mask.exposure && !mask.temperature && !mask.saturation));
  const grading = createColorGradingLookup(edits.colorGrading);
  const graded: [number, number, number] = [0, 0, 0];
  if (adjustments.every((value) => !finite(value)) && !edits.monochrome && curveIsNeutral && !redCurve && !greenCurve && !blueCurve && hslIsNeutral && masksAreNeutral && !grading) {
    output.set(data);
    return output;
  }
  const exposure = 2 ** clamp(finite(edits.exposure), -5, 5);
  const temperature = control(edits.temperature);
  const tint = control(edits.tint);
  const gains = [2 ** (temperature * 0.45 + tint * 0.12), 2 ** (-tint * 0.22), 2 ** (-temperature * 0.45 + tint * 0.12)];
  const channels = gains.map((gain) => {
    const values = new Float32Array(256);
    for (let i = 0; i < 256; i++) values[i] = encode(linearize(i / 255) * exposure * gain);
    return values;
  });
  const contrast = 1 + control(edits.contrast) * 0.85;
  const highlights = control(edits.highlights) * 0.32;
  const shadows = control(edits.shadows) * 0.32;
  const whites = control(edits.whites) * 0.2;
  const blacks = control(edits.blacks) * 0.2;
  const saturation = 1 + control(edits.saturation);
  const vibrance = control(edits.vibrance);
  const vignette = control(edits.vignette);
  const grain = clamp(finite(edits.grain), 0, 100) / 100 * 0.15;
  const dehaze = control(edits.dehaze);
  const clarity = control(edits.clarity);
  const blurred = clarity ? softenLuminance(data, width, height, Math.max(1, Math.round(Math.min(width, height) / 80))) : null;
  const curves = curveIsNeutral ? null : curveLookup(edits.curve);
  const colorTable = hslLookup(edits);
  const reference = maskGeometry?.referenceEdits;
  const referenceSwapped = reference ? Math.round(finite(reference.rotation) / 90) % 2 !== 0 : false;
  const legacyWidth = reference ? (referenceSwapped ? height : width) * (reference.crop?.width ?? 1) : width;
  const legacyHeight = reference ? (referenceSwapped ? width : height) * (reference.crop?.height ?? 1) : height;
  const masks = edits.masks.filter((mask) => mask.enabled !== false && (mask.exposure || mask.temperature || mask.saturation)).map(mask => ({
    mask, sample: createMaskSampler(mask, mask.coordinateSpace === 'original' && maskGeometry ? maskGeometry.workingWidth ?? maskGeometry.sourceWidth : legacyWidth, mask.coordinateSpace === 'original' && maskGeometry ? maskGeometry.workingHeight ?? maskGeometry.sourceHeight : legacyHeight),
  }));
  const mapOriginal = maskGeometry && (reference || masks.some(({ mask }) => mask.coordinateSpace === 'original')) ? createOriginalMaskMapping(maskGeometry) : null;
  const mapLegacy = maskGeometry && reference ? createOutputMaskMapping({ ...maskGeometry, edits: reference }) : null;
  const originalPoint = [0, 0];
  const legacyPoint = [0, 0];

  for (let pixel = 0, i = 0; i < data.length; pixel++, i += 4) {
    output[i + 3] = data[i + 3];
    if (!data[i + 3]) {
      output[i] = data[i]; output[i + 1] = data[i + 1]; output[i + 2] = data[i + 2];
      continue;
    }
    let r = channels[0][data[i]];
    let g = channels[1][data[i + 1]];
    let b = channels[2][data[i + 2]];
    const lightness = clamp(luminance(r, g, b));
    const inverse = 1 - lightness;
    const inverseSquared = inverse * inverse;
    const lightSquared = lightness * lightness;
    let tone = shadows * inverseSquared + highlights * lightSquared + blacks * inverseSquared * inverseSquared + whites * lightSquared * lightSquared;
    if (blurred) tone += (luminance(data[i], data[i + 1], data[i + 2]) - blurred[pixel]) / 255 * clarity * 1.25;
    r = (r + tone - 0.5) * contrast + 0.5;
    g = (g + tone - 0.5) * contrast + 0.5;
    b = (b + tone - 0.5) * contrast + 0.5;
    if (dehaze) {
      const hazeFloor = Math.min(r, g, b) * dehaze * 0.35;
      const gain = 1 + dehaze * 0.3;
      r = (r - hazeFloor) * gain; g = (g - hazeFloor) * gain; b = (b - hazeFloor) * gain;
    }
    if (curves) { r = throughCurve(r, curves); g = throughCurve(g, curves); b = throughCurve(b, curves); }
    else { r = clamp(r); g = clamp(g); b = clamp(b); }
    if (colorTable) {
      const [h, s, l] = rgbToHsl(r, g, b);
      const index = Math.min(359, Math.floor(h)) * 3;
      [r, g, b] = hslToRgb(h + colorTable[index], clamp(s * (1 + colorTable[index + 1])), clamp(l + colorTable[index + 2] * s));
    }
    let lum = luminance(r, g, b);
    const existingSaturation = Math.max(r, g, b) - Math.min(r, g, b);
    const amount = saturation * (1 + vibrance * (1 - existingSaturation));
    r = lum + (r - lum) * amount;
    g = lum + (g - lum) * amount;
    b = lum + (b - lum) * amount;
    const nx = vignette || masks.length ? (pixel % width + 0.5) / width : 0;
    const ny = vignette || masks.length ? (Math.floor(pixel / width) + 0.5) / height : 0;
    if (mapOriginal) mapOriginal(nx, ny, originalPoint);
    if (mapLegacy) mapLegacy(originalPoint[0], originalPoint[1], legacyPoint);
    for (const { mask, sample } of masks) {
      const original = mask.coordinateSpace === 'original' && mapOriginal;
      const weight = sample(original ? originalPoint[0] : mapLegacy ? legacyPoint[0] : nx, original ? originalPoint[1] : mapLegacy ? legacyPoint[1] : ny, data[i], data[i + 1], data[i + 2]);
      if (weight <= 0) continue;
      const localExposure = 2 ** (clamp(finite(mask.exposure), -5, 5) * weight / 2.2);
      const warmth = control(mask.temperature) * weight * 0.12;
      r = r * localExposure + warmth; g *= localExposure; b = b * localExposure - warmth;
      lum = luminance(r, g, b);
      const localSaturation = 1 + control(mask.saturation) * weight;
      r = lum + (r - lum) * localSaturation;
      g = lum + (g - lum) * localSaturation;
      b = lum + (b - lum) * localSaturation;
    }
    if (edits.monochrome) r = g = b = luminance(r, g, b);
    // 独立通道曲线位于黑白转换之后，可用于黑白染色；恒等曲线完全跳过。
    if (redCurve) r = throughCurve(r, redCurve);
    if (greenCurve) g = throughCurve(g, greenCurve);
    if (blueCurve) b = throughCurve(b, blueCurve);
    if (grading) {
      applyColorGrading(r, g, b, grading, graded);
      r = graded[0]; g = graded[1]; b = graded[2];
    }
    if (vignette) {
      const distance = Math.hypot((nx - 0.5) * Math.SQRT2, (ny - 0.5) * Math.SQRT2);
      const edge = clamp((distance - 0.2) / 0.8) ** 2;
      const gain = 1 + vignette * edge * 0.9;
      r *= gain; g *= gain; b *= gain;
    }
    if (grain) {
      // 使用确定性噪声，参数不变时预览不会闪烁。
      let hash = Math.imul(pixel + 1, 0x45d9f3b);
      hash = Math.imul(hash ^ (hash >>> 16), 0x45d9f3b);
      const noise = (((hash ^ (hash >>> 16)) >>> 0) / 0xffffffff - 0.5) * grain;
      r += noise; g += noise; b += noise;
    }
    output[i] = clamp(r) * 255; output[i + 1] = clamp(g) * 255; output[i + 2] = clamp(b) * 255;
  }

  const sharpness = clamp(finite(edits.sharpness), 0, 100) / 100;
  if (!sharpness || width < 3 || height < 3) return output;
  const sharpened = new Uint8ClampedArray(output);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = (y * width + x) * 4;
      if (!output[i + 3]) continue;
      for (let channel = 0; channel < 3; channel++) {
        const center = output[i + channel];
        const adjacent = (output[i - 4 + channel] + output[i + 4 + channel] + output[i - width * 4 + channel] + output[i + width * 4 + channel]) / 4;
        sharpened[i + channel] = center + (center - adjacent) * sharpness * 1.5;
      }
    }
  }
  return sharpened;
}

export function computeHistogram(data: Uint8ClampedArray): HistogramData {
  const result: HistogramData = { red: Array(256).fill(0), green: Array(256).fill(0), blue: Array(256).fill(0), luminance: Array(256).fill(0) };
  for (let i = 0; i + 3 < data.length; i += 4) {
    if (!data[i + 3]) continue;
    result.red[data[i]]++; result.green[data[i + 1]]++; result.blue[data[i + 2]]++;
    result.luminance[Math.round(luminance(data[i], data[i + 1], data[i + 2]))]++;
  }
  return result;
}

function canvasContext(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Your browser could not allocate an image canvas.');
  return context;
}

/** 修复使用原图坐标；旋转、拉直与透视之后裁剪。before 保留几何操作。 */
export function renderPhoto(image: CanvasImageSource, edits: EditSettings, options: { maxDimension?: number; before?: boolean; maskReferenceEdits?: EditSettings } = {}): HTMLCanvasElement {
  const source = image as unknown as { naturalWidth?: number; naturalHeight?: number; videoWidth?: number; videoHeight?: number; width?: number; height?: number };
  const sourceWidth = source.naturalWidth ?? source.videoWidth ?? source.width ?? 0;
  const sourceHeight = source.naturalHeight ?? source.videoHeight ?? source.height ?? 0;
  if (!Number.isFinite(sourceWidth) || !Number.isFinite(sourceHeight) || sourceWidth <= 0 || sourceHeight <= 0) throw new Error('The source image has invalid dimensions.');
  const maximum = options.maxDimension ?? 1400;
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
  const scale = maximum ? Math.min(1, maximum / Math.max(fullWidth * cropWidth, fullHeight * cropHeight)) : 1;
  const width = Math.max(1, Math.round(fullWidth * cropWidth * scale));
  const height = Math.max(1, Math.round(fullHeight * cropHeight * scale));
  if (width * height > MAX_CANVAS_PIXELS || width > MAX_CANVAS_EDGE || height > MAX_CANVAS_EDGE) {
    throw new Error('This export exceeds the 32 megapixel / 16384 pixel browser limit. Choose a smaller export dimension.');
  }
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const context = canvasContext(canvas);
  const straightAngle = clamp(finite(edits.straighten), -45, 45) * Math.PI / 180;
  const sine = Math.abs(Math.sin(straightAngle));
  const cosine = Math.cos(straightAngle);
  // 拉直时自动放大至覆盖整个矩形，不在边角留下透明区域。
  const fillScale = Math.max(cosine + sine * fullHeight / fullWidth, cosine + sine * fullWidth / fullHeight);
  const perspectiveActive = hasPerspective(edits.perspective);
  const retouchActive = !options.before && Boolean(edits.retouches?.some(stroke => !Number.isFinite(stroke.opacity) || stroke.opacity > 0));
  const workScale = Math.min(scale, MAX_CANVAS_EDGE / Math.max(sourceWidth, sourceHeight), Math.sqrt(MAX_CANVAS_PIXELS / (sourceWidth * sourceHeight)));
  if ((retouchActive || perspectiveActive) && !maximum && workScale < 1) {
    throw new Error('Full-resolution retouching or perspective exceeds the 32 megapixel / 16384 pixel browser limit. Choose a smaller export dimension.');
  }
  let retouchCanvas: HTMLCanvasElement | undefined;
  if (retouchActive) {
    retouchCanvas = document.createElement('canvas');
    retouchCanvas.width = Math.max(1, Math.floor(sourceWidth * workScale));
    retouchCanvas.height = Math.max(1, Math.floor(sourceHeight * workScale));
    const retouchContext = canvasContext(retouchCanvas);
    retouchContext.drawImage(image, 0, 0, retouchCanvas.width, retouchCanvas.height);
    const pixels = retouchContext.getImageData(0, 0, retouchCanvas.width, retouchCanvas.height);
    const repaired = applyRetouches(pixels.data, retouchCanvas.width, retouchCanvas.height, edits.retouches);
    // 只覆盖真正修复的纹理，画面其他区域继续直接从原图采样。
    for (let i = 0; i < repaired.length; i += 4) {
      repaired[i + 3] = repaired[i + 3] && (repaired[i] !== pixels.data[i] || repaired[i + 1] !== pixels.data[i + 1] || repaired[i + 2] !== pixels.data[i + 2]) ? 255 : 0;
    }
    pixels.data.set(repaired);
    retouchContext.putImageData(pixels, 0, 0);
  }
  const drawGeometry = (target: CanvasRenderingContext2D, ratio: number, x: number, y: number) => {
    target.imageSmoothingEnabled = true;
    target.imageSmoothingQuality = 'high';
    target.translate((0.5 - x) * fullWidth * ratio, (0.5 - y) * fullHeight * ratio);
    target.scale(ratio * (edits.flipHorizontal ? -1 : 1), ratio);
    target.rotate(rotation * Math.PI / 180 + straightAngle);
    target.scale(fillScale, fillScale);
    target.drawImage(image, -sourceWidth / 2, -sourceHeight / 2, sourceWidth, sourceHeight);
    if (retouchCanvas) {
      // source-atop 保留底图透明度，羽化后的替换颜色已经在修复算法中计算。
      target.globalCompositeOperation = 'source-atop';
      target.drawImage(retouchCanvas, -sourceWidth / 2, -sourceHeight / 2, sourceWidth, sourceHeight);
      target.globalCompositeOperation = 'source-over';
    }
    target.setTransform(1, 0, 0, 1, 0, 0);
  };
  if (perspectiveActive) {
    const geometry = document.createElement('canvas');
    geometry.width = Math.max(1, Math.floor(fullWidth * workScale));
    geometry.height = Math.max(1, Math.floor(fullHeight * workScale));
    const geometryContext = canvasContext(geometry);
    drawGeometry(geometryContext, workScale, 0, 0);
    const input = geometryContext.getImageData(0, 0, geometry.width, geometry.height);
    const pixels = context.getImageData(0, 0, width, height);
    pixels.data.set(warpPerspective(input.data, geometry.width, geometry.height, width, height, edits.perspective, { x: cropX, y: cropY, width: cropWidth, height: cropHeight }));
    context.putImageData(pixels, 0, 0);
    geometry.width = 0; geometry.height = 0;
  } else drawGeometry(context, scale, cropX, cropY);
  if (retouchCanvas) { retouchCanvas.width = 0; retouchCanvas.height = 0; }
  if (!options.before) {
    const pixels = context.getImageData(0, 0, width, height);
    pixels.data.set(processPixels(pixels.data, width, height, edits, { sourceWidth, sourceHeight, workingWidth: Math.max(1, Math.floor(sourceWidth * workScale)), workingHeight: Math.max(1, Math.floor(sourceHeight * workScale)), edits, referenceEdits: options.maskReferenceEdits }));
    context.putImageData(pixels, 0, 0);
  }
  return canvas;
}

export async function exportPhoto(photo: Photo, options: ExportOptions): Promise<Blob> {
  if (!['jpeg', 'png', 'webp'].includes(options.format)) throw new Error('The selected export format is not supported.');
  const image = await loadImage(photo.url);
  const canvas = renderPhoto(image, photo.edits, { maxDimension: options.maxDimension });
  const context = canvasContext(canvas);
  if (options.format === 'jpeg') {
    context.globalCompositeOperation = 'destination-over';
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.globalCompositeOperation = 'source-over';
  }
  if (options.watermark.trim()) {
    const size = Math.max(12, Math.round(Math.min(canvas.width, canvas.height) * 0.028));
    const margin = Math.max(12, size);
    context.font = `500 ${size}px system-ui, sans-serif`;
    context.textAlign = 'right';
    context.textBaseline = 'bottom';
    context.fillStyle = 'rgba(255,255,255,0.88)';
    context.shadowColor = 'rgba(0,0,0,0.65)';
    context.shadowBlur = size / 5;
    context.fillText(options.watermark.trim().slice(0, 200), canvas.width - margin, canvas.height - margin, canvas.width - margin * 2);
  }
  const mime = `image/${options.format}`;
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      // 部分浏览器会把不支持的格式静默改为 PNG，必须明确报告。
      if (!blob) reject(new Error('The browser could not encode the exported image.'));
      else if (blob.type !== mime) reject(new Error(`Your browser does not support ${options.format.toUpperCase()} export.`));
      else resolve(blob);
    }, mime, clamp(finite(options.quality, 0.92), 0.01, 1));
  });
}

/** 基于亮度分位数的温和自动校正，不宣称与 Adobe Auto 的结果一致。 */
export function suggestAutoEdits(data: Uint8ClampedArray): Partial<EditSettings> {
  const histogram = computeHistogram(data).luminance;
  const count = histogram.reduce((total, value) => total + value, 0);
  if (!count) return {};
  const percentile = (fraction: number) => {
    let seen = 0;
    for (let i = 0; i < 256; i++) {
      seen += histogram[i];
      if (seen >= count * fraction) return i / 255;
    }
    return 1;
  };
  const middle = percentile(0.5);
  const low = percentile(0.1);
  const high = percentile(0.98);
  const exposure = middle > 0.005 ? clamp(Math.log2(0.45 / middle) * 1.4, -1.5, 1.5) : 0;
  return {
    exposure: Math.round(exposure * 100) / 100,
    highlights: high > 0.88 ? -Math.round((high - 0.75) * 100) : -8,
    shadows: low < 0.22 ? Math.round((0.25 - low) * 100) : 5,
    whites: high < 0.72 ? 12 : 0,
    blacks: low > 0.15 ? -10 : 0,
    contrast: 6,
    vibrance: 12,
  };
}
