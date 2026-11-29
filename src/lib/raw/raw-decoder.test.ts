import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decodeRawFile } from './raw-decoder';

class TestWorker {
  static last: TestWorker;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  onmessageerror: (() => void) | null = null;
  postMessage = vi.fn();
  terminate = vi.fn();
  constructor(public url: URL, public options: WorkerOptions) { TestWorker.last = this; }
}

beforeEach(() => { TestWorker.last = undefined as unknown as TestWorker; vi.stubGlobal('Worker', TestWorker); });
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

async function start() {
  const result = decodeRawFile(new Blob(['raw pixels']));
  await vi.waitFor(() => expect(TestWorker.last).toBeDefined());
  return { worker: TestWorker.last, result };
}

describe('RAW worker lifecycle', () => {
  it('transfers input into a dedicated module worker and releases it after decoding', async () => {
    const { worker, result } = await start();
    expect(worker.options).toMatchObject({ type: 'module', name: 'classic-raw-decoder' });
    const [input, transfer] = worker.postMessage.mock.calls[0];
    expect(new TextDecoder().decode(input)).toBe('raw pixels');
    expect(transfer).toEqual([input]);
    const decoded = { width: 1, height: 1, previewBlob: new Blob(['png']) };
    worker.onmessage!({ data: { ok: true, result: decoded } } as MessageEvent);
    await expect(result).resolves.toEqual(decoded);
    expect(worker.terminate).toHaveBeenCalledOnce();
    worker.onerror!();
    expect(worker.terminate).toHaveBeenCalledOnce();
  });
  it.each([{ ok: false, error: 'RAW unsupported compression' }, { ok: true }, undefined])('rejects failed or malformed worker messages', async data => {
    TestWorker.last = undefined as unknown as TestWorker;
    const { worker, result } = await start();
    const failure = expect(result).rejects.toThrow(data?.error || 'invalid response');
    worker.onmessage!({ data } as MessageEvent);
    await failure;
    expect(worker.terminate).toHaveBeenCalledOnce();
  });
  it.each(['onerror', 'onmessageerror'] as const)('cleans up after %s', async event => {
    TestWorker.last = undefined as unknown as TestWorker;
    const { worker, result } = await start();
    const failure = expect(result).rejects.toThrow('RAW decoder');
    worker[event]!();
    await failure;
    expect(worker.terminate).toHaveBeenCalledOnce();
  });
  it('terminates a worker that exceeds the decode deadline', async () => {
    vi.useFakeTimers();
    const result = decodeRawFile(new Blob(['raw pixels']));
    const failure = expect(result).rejects.toThrow('timed out');
    await Promise.resolve(); await Promise.resolve();
    await vi.advanceTimersByTimeAsync(120_000);
    await failure;
    expect(TestWorker.last.terminate).toHaveBeenCalledOnce();
  });
  it('rejects missing Worker support and empty inputs', async () => {
    await expect(decodeRawFile(new Blob())).rejects.toThrow('empty');
    vi.stubGlobal('Worker', undefined);
    await expect(decodeRawFile(new Blob(['raw']))).rejects.toThrow('Web Worker');
  });
  it('terminates if input transfer fails', async () => {
    vi.stubGlobal('Worker', class extends TestWorker { postMessage = vi.fn(() => { throw new Error('transfer failed'); }); });
    await expect(decodeRawFile(new Blob(['raw']))).rejects.toThrow('transferred');
    expect(TestWorker.last.terminate).toHaveBeenCalledOnce();
  });
});
