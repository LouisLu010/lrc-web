import type { LibRaw } from '@colorhythm/libraw-wasm';
import type { PhotoMetadata, PhotoRecord } from '../../types';

export const MAX_RAW_PIXELS = 64_000_000;
const MAX_RAW_DIMENSION = 16_384;

export interface RawDecodedPixels {
  pixels: Uint8ClampedArray<ArrayBuffer>;
  width: number;
  height: number;
  metadata: PhotoMetadata;
  raw: NonNullable<PhotoRecord['raw']>;
}

export interface RawDecodedImage extends Omit<RawDecodedPixels, 'pixels'> {
  previewBlob: Blob;
}

type Decoder = Pick<LibRaw, 'open' | 'unpack' | 'dcrawProcess' | 'dcrawMakeMemImage' | 'getRawWidth' | 'getRawHeight' | 'getIParams' | 'getImgOther' | 'getLensInfo' | 'setOutputColor' | 'setOutputBps' | 'setHalfSize' | 'setUseCameraWb' | 'setNoAutoBright' | 'setDemosaic' | 'dispose'>;

function checkDimensions(width: number, height: number): void {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) throw new Error('RAW decoder returned invalid image dimensions.');
  if (width > MAX_RAW_DIMENSION || height > MAX_RAW_DIMENSION || width * height > MAX_RAW_PIXELS) throw new Error('RAW image exceeds the 64 megapixel or 16384 pixel dimension limit.');
}

/** 只使用传感器解包与去马赛克路径，不提取相机内嵌 JPEG。 */
export function decodeRawPixels(input: ArrayBuffer, decoder: Decoder, version: string): RawDecodedPixels {
  try {
    decoder.open(input);
    const sensorWidth = decoder.getRawWidth();
    const sensorHeight = decoder.getRawHeight();
    checkDimensions(sensorWidth, sensorHeight);
    decoder.setOutputColor(1);
    decoder.setOutputBps(8);
    decoder.setHalfSize(0);
    decoder.setUseCameraWb(1);
    decoder.setNoAutoBright(1);
    decoder.setDemosaic(3);
    decoder.unpack();
    decoder.dcrawProcess();
    const rendered = decoder.dcrawMakeMemImage();
    const { width, height } = rendered;
    checkDimensions(width, height);
    if (rendered.type_ !== 'LIBRAW_IMAGE_BITMAP' || rendered.bits !== 8 || ![1, 3, 4].includes(rendered.colors)) throw new Error('RAW decoder returned an unsupported pixel layout.');
    const data = rendered.data;
    if (data.length !== width * height * rendered.colors) throw new Error('RAW decoder returned incomplete image data.');
    const pixels = new Uint8ClampedArray(width * height * 4);
    for (let source = 0, target = 0; target < pixels.length; source += rendered.colors, target += 4) {
      pixels[target] = data[source];
      pixels[target + 1] = data[source + (rendered.colors === 1 ? 0 : 1)];
      pixels[target + 2] = data[source + (rendered.colors === 1 ? 0 : 2)];
      pixels[target + 3] = 255;
    }
    const camera = decoder.getIParams();
    const info = decoder.getImgOther();
    const lens = decoder.getLensInfo();
    const make = (camera.normalized_make || camera.make).trim();
    const model = (camera.normalized_model || camera.model).trim();
    const cameraName = model.toLowerCase().startsWith(make.toLowerCase()) ? model : `${make} ${model}`.trim();
    const positive = (value: number) => Number.isFinite(value) && value > 0 ? value : undefined;
    const exposure = positive(info.shutter);
    const timestamp = Number(info.timestamp) * 1000;
    const date = timestamp > 0 ? new Date(timestamp) : undefined;
    const metadata = Object.fromEntries(Object.entries({
      camera: cameraName || undefined,
      lens: lens.Lens.trim() || undefined,
      iso: positive(info.iso_speed), aperture: positive(info.aperture), focalLength: positive(info.focal_len),
      shutter: exposure ? (exposure < 1 ? `1/${Math.round(1 / exposure)}` : `${Number(exposure.toFixed(2))}s`) : undefined,
      capturedAt: date && Number.isFinite(date.getTime()) ? date.toISOString() : undefined,
    }).filter(([, value]) => value !== undefined));
    return { pixels, width, height, metadata, raw: { decoder: `LibRaw ${version}`, sensorWidth, sensorHeight, outputBitDepth: 8, colorSpace: 'srgb' } };
  } finally {
    decoder.dispose();
  }
}

export async function encodeRawPreview(decoded: RawDecodedPixels): Promise<RawDecodedImage> {
  if (typeof OffscreenCanvas === 'undefined') throw new Error('RAW decoding requires OffscreenCanvas support.');
  const canvas = new OffscreenCanvas(decoded.width, decoded.height);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('RAW preview canvas is unavailable.');
  context.putImageData(new ImageData(decoded.pixels, decoded.width, decoded.height), 0, 0);
  const previewBlob = await canvas.convertToBlob({ type: 'image/png' });
  if (!previewBlob.size || previewBlob.type !== 'image/png') throw new Error('RAW preview could not be encoded as PNG.');
  const { width, height, metadata, raw } = decoded;
  return { width, height, metadata, raw, previewBlob };
}
