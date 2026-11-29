export interface ReferencePoint { x: number; y: number }
export interface ReferenceSize { width: number; height: number }
export interface ReferenceRect extends ReferenceSize { left: number; top: number }
export interface ReferencePixel { r: number; g: number; b: number }
export interface ReferenceColor { rgb: ReferencePixel; lab: { l: number; a: number; b: number } }

function validSize(size: ReferenceSize | null | undefined): size is ReferenceSize {
  return !!size && Number.isSafeInteger(size.width) && Number.isSafeInteger(size.height) && size.width > 0 && size.height > 0;
}

function validRect(rect: ReferenceRect): boolean {
  return !!rect && [rect.left, rect.top, rect.width, rect.height, rect.left + rect.width, rect.top + rect.height].every(Number.isFinite)
    && rect.width > 0 && rect.height > 0 && rect.left + rect.width > rect.left && rect.top + rect.height > rect.top;
}

function withinRect(point: ReferencePoint, rect: ReferenceRect): boolean {
  return point.x >= rect.left && point.x < rect.left + rect.width && point.y >= rect.top && point.y < rect.top + rect.height;
}

function validOutputPixel(point: ReferencePoint, size: ReferenceSize): boolean {
  return !!point && Number.isSafeInteger(point.x) && Number.isSafeInteger(point.y)
    && point.x >= 0 && point.y >= 0 && point.x < size.width && point.y < size.height;
}

/** 必须比较全输出的整数宽高；两个相同大小的预览不能证明原输出相同。 */
export function matchingOutputSizes(left: ReferenceSize | null | undefined, right: ReferenceSize | null | undefined): boolean {
  return validSize(left) && validSize(right) && left.width === right.width && left.height === right.height;
}

/** 鼠标必须同时位于可见框及实际画布内；留白、裁切框外及右下边界不采样。 */
export function pointerToOutputPixel(pointer: ReferencePoint, canvasRect: ReferenceRect, frameRect: ReferenceRect, outputSize: ReferenceSize): ReferencePoint | null {
  if (!pointer || !Number.isFinite(pointer.x) || !Number.isFinite(pointer.y) || !validRect(canvasRect) || !validRect(frameRect) || !validSize(outputSize)) return null;
  if (!withinRect(pointer, canvasRect) || !withinRect(pointer, frameRect)) return null;
  const point = {
    x: Math.floor((pointer.x - canvasRect.left) / canvasRect.width * outputSize.width),
    y: Math.floor((pointer.y - canvasRect.top) / canvasRect.height * outputSize.height),
  };
  return validOutputPixel(point, outputSize) ? point : null;
}

/** 将全输出像素中心映射到已渲染位图，避免不同预览尺寸造成坐标错位。 */
export function outputPixelToBitmapPixel(point: ReferencePoint, outputSize: ReferenceSize, bitmapSize: ReferenceSize): ReferencePoint | null {
  if (!validSize(outputSize) || !validSize(bitmapSize) || !validOutputPixel(point, outputSize)) return null;
  const pixel = {
    x: Math.floor((point.x + 0.5) / outputSize.width * bitmapSize.width),
    y: Math.floor((point.y + 0.5) / outputSize.height * bitmapSize.height),
  };
  return validOutputPixel(pixel, bitmapSize) ? pixel : null;
}

function validChannel(value: number): boolean { return Number.isInteger(value) && value >= 0 && value <= 255; }

/** 不对透明或半透明像素猜测底色，只有完全不透明的 RGBA 才提供读数。 */
export function rgbaToReferencePixel(data: ArrayLike<number>): ReferencePixel | null {
  if (!data || data.length !== 4 || data[3] !== 255 || !validChannel(data[0]) || !validChannel(data[1]) || !validChannel(data[2])) return null;
  return { r: data[0], g: data[1], b: data[2] };
}

const linearize = (value: number) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
const labTransform = (value: number) => value > 216 / 24389 ? Math.cbrt(value) : ((24389 / 27) * value + 16) / 116;

/** W3C CSS Color 4：sRGB 解码后从 XYZ D65 经 Bradford 适应到 D50，再转 Lab。 */
export function referencePixelToColor(pixel: ReferencePixel): ReferenceColor | null {
  if (!pixel || !validChannel(pixel.r) || !validChannel(pixel.g) || !validChannel(pixel.b)) return null;
  const r = linearize(pixel.r / 255); const g = linearize(pixel.g / 255); const b = linearize(pixel.b / 255);
  const x65 = (506752 / 1228815) * r + (87881 / 245763) * g + (12673 / 70218) * b;
  const y65 = (87098 / 409605) * r + (175762 / 245763) * g + (12673 / 175545) * b;
  const z65 = (7918 / 409605) * r + (87881 / 737289) * g + (1001167 / 1053270) * b;
  const x50 = 1.0479297925449969 * x65 + 0.022946870601609652 * y65 - 0.05019226628920524 * z65;
  const y50 = 0.02962780877005599 * x65 + 0.9904344267538799 * y65 - 0.017073799063418826 * z65;
  const z50 = -0.009243040646204504 * x65 + 0.015055191490298152 * y65 + 0.7518742814281371 * z65;
  const x = labTransform(x50 / (0.3457 / 0.3585));
  const y = labTransform(y50);
  const z = labTransform(z50 / ((1 - 0.3457 - 0.3585) / 0.3585));
  return {
    rgb: { r: pixel.r / 255 * 100, g: pixel.g / 255 * 100, b: pixel.b / 255 * 100 },
    lab: { l: 116 * y - 16, a: 500 * (x - y), b: 200 * (y - z) },
  };
}
