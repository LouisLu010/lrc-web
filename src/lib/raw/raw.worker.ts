import { LibRaw } from '@colorhythm/libraw-wasm';
import wasmUrl from '@colorhythm/libraw-wasm/libraw.wasm?url';
import { decodeRawPixels, encodeRawPreview } from './raw-codec';

const worker = self as unknown as { onmessage: ((event: MessageEvent<ArrayBuffer>) => Promise<void>) | null; postMessage: (message: unknown) => void };
worker.onmessage = async (event: MessageEvent<ArrayBuffer>) => {
  try {
    const response = await fetch(wasmUrl);
    if (!response.ok) throw new Error('RAW decoder could not be downloaded. Reload and try again.');
    const bytes = await response.arrayBuffer();
    // 预检可把损坏的下载作为错误返回，避免第三方初始化回调永久等待。
    await WebAssembly.compile(bytes);
    await LibRaw.initialize(bytes);
    const decoder = new LibRaw();
    await decoder.waitUntilReady();
    const pixels = decodeRawPixels(event.data, decoder, LibRaw.version());
    const result = await encodeRawPreview(pixels);
    worker.postMessage({ ok: true, result });
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'Unknown decoder error.';
    worker.postMessage({ ok: false, error: `RAW decoding failed: ${detail}` });
  }
};
