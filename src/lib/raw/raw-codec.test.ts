import { readFile } from 'node:fs/promises';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { LibRaw } from '@colorhythm/libraw-wasm';
import { createCfaDng } from './cfa-dng.fixture';
import { decodeRawPixels, encodeRawPreview, type RawDecodedPixels } from './raw-codec';

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

function fakeDecoder(overrides: Record<string, unknown> = {}) {
  return {
    open: vi.fn(), unpack: vi.fn(), dcrawProcess: vi.fn(), dispose: vi.fn(),
    getRawWidth: () => 2, getRawHeight: () => 1,
    setOutputColor: vi.fn(), setOutputBps: vi.fn(), setHalfSize: vi.fn(), setUseCameraWb: vi.fn(), setNoAutoBright: vi.fn(), setDemosaic: vi.fn(),
    dcrawMakeMemImage: () => ({ width: 2, height: 1, colors: 3, type_: 'LIBRAW_IMAGE_BITMAP', bits: 8, data: new Uint8Array([10, 20, 30, 40, 50, 60]) }),
    getIParams: () => ({ normalized_make: 'Canon', normalized_model: 'Canon EOS R5', make: '', model: '' }),
    getImgOther: () => ({ iso_speed: 100, shutter: 0.004, aperture: 4, focal_len: 35, timestamp: 1714521600n }),
    getLensInfo: () => ({ Lens: 'RF35mm' }),
    ...overrides,
  } as unknown as Parameters<typeof decodeRawPixels>[1];
}

beforeAll(async () => {
  const bytes = await readFile(new URL('../../../node_modules/@colorhythm/libraw-wasm/dist/libraw.wasm', import.meta.url));
  await LibRaw.initialize(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
});

describe('RAW decoder output validation', () => {
  it('returns RGBA pixels and useful camera metadata without duplicating the make', () => {
    const result = decodeRawPixels(new ArrayBuffer(4), fakeDecoder(), 'test');
    expect([...result.pixels]).toEqual([10, 20, 30, 255, 40, 50, 60, 255]);
    expect(result.metadata).toMatchObject({ camera: 'Canon EOS R5', lens: 'RF35mm', iso: 100, shutter: '1/250', aperture: 4, focalLength: 35, capturedAt: '2024-05-01T00:00:00.000Z' });
  });
  it.each([1, 4])('supports %s channel rendered sensor data', colors => {
    const data = colors === 1 ? new Uint8Array([15, 25]) : new Uint8Array([15, 35, 55, 75, 25, 45, 65, 85]);
    const decoder = fakeDecoder({ dcrawMakeMemImage: () => ({ width: 2, height: 1, colors, type_: 'LIBRAW_IMAGE_BITMAP', bits: 8, data }) });
    expect([...decodeRawPixels(new ArrayBuffer(4), decoder, 'test').pixels]).toEqual(colors === 1 ? [15, 15, 15, 255, 25, 25, 25, 255] : [15, 35, 55, 255, 25, 45, 65, 255]);
  });
  it.each([[0, 10], [NaN, 10], [2.5, 10], [16385, 10], [10000, 10000]])('rejects unsafe sensor geometry %s × %s before unpacking', (width, height) => {
    const decoder = fakeDecoder({ getRawWidth: () => width, getRawHeight: () => height });
    expect(() => decodeRawPixels(new ArrayBuffer(4), decoder, 'test')).toThrow();
    expect(decoder.unpack).not.toHaveBeenCalled();
    expect(decoder.dispose).toHaveBeenCalledOnce();
  });
  it.each([
    { type_: 'LIBRAW_IMAGE_JPEG' }, { bits: 16 }, { colors: 2 }, { width: 0 }, { data: new Uint8Array(2) },
  ])('rejects malformed processed output %j and disposes resources', override => {
    const decoder = fakeDecoder({ dcrawMakeMemImage: () => ({ width: 2, height: 1, colors: 3, type_: 'LIBRAW_IMAGE_BITMAP', bits: 8, data: new Uint8Array(6), ...override }) });
    expect(() => decodeRawPixels(new ArrayBuffer(4), decoder, 'test')).toThrow();
    expect(decoder.dispose).toHaveBeenCalledOnce();
  });
  it('formats long exposures and drops absent or invalid metadata', () => {
    const decoder = fakeDecoder({
      getIParams: () => ({ normalized_make: '', normalized_model: '', make: 'Sony', model: 'A7' }),
      getImgOther: () => ({ iso_speed: -1, shutter: 2.5, aperture: NaN, focal_len: 0, timestamp: 0n }),
      getLensInfo: () => ({ Lens: ' ' }),
    });
    expect(decodeRawPixels(new ArrayBuffer(4), decoder, 'test').metadata).toEqual({ camera: 'Sony A7', shutter: '2.5s' });
  });
  it('omits empty camera and out-of-range date data', () => {
    const decoder = fakeDecoder({
      getIParams: () => ({ normalized_make: '', normalized_model: '', make: '', model: '' }),
      getImgOther: () => ({ iso_speed: 0, shutter: 0, aperture: 0, focal_len: 0, timestamp: 999999999999999999999999n }),
      getLensInfo: () => ({ Lens: '' }),
    });
    expect(decodeRawPixels(new ArrayBuffer(4), decoder, 'test').metadata).toEqual({});
  });
});

describe('RAW PNG preview encoding', () => {
  const decoded: RawDecodedPixels = { pixels: new Uint8ClampedArray([10, 20, 30, 255]), width: 1, height: 1, metadata: {}, raw: { decoder: 'test', sensorWidth: 1, sensorHeight: 1, outputBitDepth: 8, colorSpace: 'srgb' } };
  function mockCanvas(options: { noContext?: boolean; blob?: Blob } = {}) {
    const putImageData = vi.fn();
    vi.stubGlobal('ImageData', class { constructor(public data: Uint8ClampedArray, public width: number, public height: number) {} });
    vi.stubGlobal('OffscreenCanvas', class {
      getContext() { return options.noContext ? null : { putImageData }; }
      async convertToBlob() { return options.blob ?? new Blob(['png data'], { type: 'image/png' }); }
    });
    return putImageData;
  }
  it('encodes the decoded pixels as a lossless PNG', async () => {
    const putImageData = mockCanvas();
    const result = await encodeRawPreview(decoded);
    expect(result.previewBlob.type).toBe('image/png');
    expect(result).toMatchObject({ width: 1, height: 1, raw: decoded.raw });
    expect(putImageData).toHaveBeenCalledOnce();
  });
  it('reports unsupported canvas environments', async () => {
    vi.stubGlobal('OffscreenCanvas', undefined);
    await expect(encodeRawPreview(decoded)).rejects.toThrow('OffscreenCanvas');
    mockCanvas({ noContext: true });
    await expect(encodeRawPreview(decoded)).rejects.toThrow('unavailable');
  });
  it.each([new Blob([], { type: 'image/png' }), new Blob(['x'], { type: 'image/jpeg' })])('rejects invalid preview encoding', async blob => {
    mockCanvas({ blob });
    await expect(encodeRawPreview(decoded)).rejects.toThrow('encoded as PNG');
  });
});

describe('real LibRaw sensor decoding', () => {
  it('demosaics a CFA-only DNG with no embedded preview at full resolution', async () => {
    const input = createCfaDng();
    const decoder = new LibRaw();
    await decoder.waitUntilReady();
    const unpack = vi.spyOn(decoder, 'unpack');
    const thumb = vi.spyOn(decoder, 'unpackThumb');
    const result = decodeRawPixels(input, decoder, LibRaw.version());
    expect(result.width).toBe(192);
    expect(result.height).toBe(128);
    expect(result.pixels).toHaveLength(192 * 128 * 4);
    expect(unpack).toHaveBeenCalledOnce();
    expect(thumb).not.toHaveBeenCalled();
    expect(decoder.status).toBe('disposed');
    expect(result.raw).toMatchObject({ sensorWidth: 192, sensorHeight: 128, outputBitDepth: 8, colorSpace: 'srgb' });
    expect(result.metadata.camera).toContain('CFA Test Camera');
    const sample = (x: number) => [...result.pixels.slice((96 * 192 + x) * 4, (96 * 192 + x) * 4 + 3)];
    const red = sample(32), green = sample(96), blue = sample(160);
    expect(red[0]).toBeGreaterThan(red[1] + 60);
    expect(green[1]).toBeGreaterThan(green[0] + 60);
    expect(blue[2]).toBeGreaterThan(blue[0] + 60);
    expect(result.pixels[3]).toBe(255);
  });

  it('rejects corrupt camera files and frees the decoder', async () => {
    const decoder = new LibRaw();
    await decoder.waitUntilReady();
    expect(() => decodeRawPixels(new Uint8Array([1, 2, 3, 4]).buffer, decoder, LibRaw.version())).toThrow();
    expect(decoder.status).toBe('disposed');
  });

  it('rejects malformed fixture dimensions', () => {
    for (const [width, height] of [[31, 64], [64, 65], [64, -2], [64.5, 64]]) expect(() => createCfaDng(width, height)).toThrow('dimensions');
  });
});
