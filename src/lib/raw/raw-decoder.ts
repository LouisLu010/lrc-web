import type { RawDecodedImage } from './raw-codec';

const RAW_DECODE_TIMEOUT_MS = 120_000;

/** 每个文件拥有独立 Worker，完成后释放 WASM 内存，避免批量导入累计占用。 */
export async function decodeRawFile(file: Blob): Promise<RawDecodedImage> {
  if (typeof Worker === 'undefined') throw new Error('RAW decoding requires Web Worker support.');
  const bytes = await file.arrayBuffer();
  if (bytes.byteLength === 0) throw new Error('The RAW image file is empty.');
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./raw.worker.ts', import.meta.url), { type: 'module', name: 'classic-raw-decoder' });
    let settled = false;
    const finish = (error?: Error, result?: RawDecodedImage) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      worker.terminate();
      if (error) reject(error);
      else if (result) resolve(result);
    };
    const timeout = setTimeout(() => finish(new Error('RAW decoding timed out after 120 seconds.')), RAW_DECODE_TIMEOUT_MS);
    worker.onmessage = (event: MessageEvent<{ ok: boolean; result?: RawDecodedImage; error?: string }>) => {
      if (!event.data?.ok || !event.data.result) finish(new Error(event.data?.error || 'RAW decoder returned an invalid response.'));
      else finish(undefined, event.data.result);
    };
    worker.onerror = () => finish(new Error('RAW decoder could not start or ran out of memory. Reload and try again.'));
    worker.onmessageerror = () => finish(new Error('RAW decoder returned an unreadable response.'));
    try { worker.postMessage(bytes, [bytes]); }
    catch { finish(new Error('RAW image could not be transferred to the decoder.')); }
  });
}
