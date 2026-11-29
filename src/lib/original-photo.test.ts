import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PhotoRecord } from '../types';
import { fingerprintBlob } from './catalog';
import { readOriginalPhoto } from './original-photo';

function photo(patch: Partial<PhotoRecord> = {}): PhotoRecord {
  return { name: 'original.jpg', blob: null, source: '/samples/original.jpg', bytes: 4, mime: 'image/jpeg', ...patch } as PhotoRecord;
}

const fetchOriginal = vi.fn<typeof fetch>();

beforeEach(() => {
  fetchOriginal.mockReset();
  vi.stubGlobal('fetch', fetchOriginal);
  vi.stubGlobal('window', { location: { href: 'https://classic.test/library', origin: 'https://classic.test' } });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('original image access', () => {
  it('returns the stored Blob itself without fetching or mutating a RAW photo and its preview', async () => {
    const blob = new Blob([new Uint8Array([0, 255, 127, 42])], { type: 'image/x-raw' });
    const previewBlob = new Blob(['derived preview'], { type: 'image/jpeg' });
    const source = Object.freeze(photo({ blob, previewBlob, name: 'capture.NEF', source: 'https://remote.test/wrong.jpg' }));
    expect(await readOriginalPhoto(source)).toBe(blob);
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(new Uint8Array([0, 255, 127, 42]));
    expect(source.previewBlob).toBe(previewBlob);
    expect(fetchOriginal).not.toHaveBeenCalled();
  });

  it('rejects an empty stored original without fetching a substitute', async () => {
    await expect(readOriginalPhoto(photo({ blob: new Blob([]) }))).rejects.toThrow('Original image is empty');
    expect(fetchOriginal).not.toHaveBeenCalled();
  });

  it('rejects a missing original even when the record has a preview and display URL', async () => {
    const source = { ...photo({ source: '', previewBlob: new Blob(['preview']) }), url: 'blob:display-preview' };
    await expect(readOriginalPhoto(source)).rejects.toThrow('Original image is missing');
    expect(fetchOriginal).not.toHaveBeenCalled();
  });

  it.each([
    'https://remote.test/original.jpg', '//remote.test/original.jpg', 'http://classic.test/original.jpg',
    'blob:https://classic.test/preview', 'data:image/png;base64,aW1hZ2U=', 'file:///tmp/photo.jpg',
    'javascript:alert(1)', 'https://user:password@classic.test/original.jpg', 'https://[',
  ])('rejects unsupported or remote source %s before fetching', async (source) => {
    await expect(readOriginalPhoto(photo({ source }))).rejects.toThrow('Original image source must be a local HTTP or HTTPS resource');
    expect(fetchOriginal).not.toHaveBeenCalled();
  });

  it.each(['/samples/original.jpg', 'https://classic.test/samples/original.jpg'])('reads a same-origin source %s with redirects disabled', async (source) => {
    const bytes = new Uint8Array([0xff, 0xd8, 0, 0xff]);
    fetchOriginal.mockResolvedValue(new Response(bytes, { headers: { 'Content-Type': 'image/jpeg' } }));
    const record = Object.freeze(photo({ source }));
    const blob = await readOriginalPhoto(record);
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(bytes);
    expect(blob.type).toBe('image/jpeg');
    expect(fetchOriginal).toHaveBeenCalledExactlyOnceWith('https://classic.test/samples/original.jpg', { redirect: 'error', signal: expect.any(AbortSignal) });
    expect(record.blob).toBeNull();
  });

  it('supports a same-origin HTTP installation', async () => {
    vi.stubGlobal('window', { location: { href: 'http://localhost:5173/', origin: 'http://localhost:5173' } });
    fetchOriginal.mockResolvedValue(new Response(new Blob(['jpeg'], { type: 'image/jpeg' })));
    expect(await (await readOriginalPhoto(photo())).text()).toBe('jpeg');
    expect(fetchOriginal).toHaveBeenCalledExactlyOnceWith('http://localhost:5173/samples/original.jpg', { redirect: 'error', signal: expect.any(AbortSignal) });
  });

  it.each(['fetch', 'body'])('aborts a stalled %s after 30 seconds and clears the deadline', async (phase) => {
    vi.useFakeTimers();
    if (phase === 'fetch') fetchOriginal.mockImplementation(() => new Promise(() => {}));
    else {
      const response = new Response('data');
      vi.spyOn(response, 'blob').mockImplementation(() => new Promise(() => {}));
      fetchOriginal.mockResolvedValue(response);
    }
    const pending = readOriginalPhoto(photo());
    const check = expect(pending).rejects.toThrow('Original image request timed out after 30 seconds');
    await vi.advanceTimersByTimeAsync(29_999);
    const signal = fetchOriginal.mock.calls[0][1]!.signal!;
    expect(signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await check;
    expect(signal.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(['success', 'failure'])('clears its request deadline on %s without aborting later', async (outcome) => {
    vi.useFakeTimers();
    if (outcome === 'failure') fetchOriginal.mockRejectedValue(new Error('Failed'));
    else fetchOriginal.mockResolvedValue(new Response(new Blob(['jpeg'], { type: 'image/jpeg' })));
    if (outcome === 'failure') await expect(readOriginalPhoto(photo())).rejects.toThrow('Original image could not be read');
    else await expect(readOriginalPhoto(photo())).resolves.toBeInstanceOf(Blob);
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(fetchOriginal.mock.calls[0][1]!.signal!.aborted).toBe(false);
  });

  it.each(['network', 'http', 'body', 'redirect'])('reports a clear error after %s read failures', async (kind) => {
    const response = new Response('data', { status: kind === 'http' ? 404 : 200 });
    if (kind === 'body') vi.spyOn(response, 'blob').mockRejectedValue(new Error('Read error'));
    if (kind === 'redirect') Object.defineProperty(response, 'url', { value: 'https://remote.test/original.jpg' });
    if (kind === 'network') fetchOriginal.mockRejectedValue(new Error('Network credentials and internal details'));
    else fetchOriginal.mockResolvedValue(response);
    await expect(readOriginalPhoto(photo())).rejects.toThrow('Original image could not be read. Import the original file again.');
  });

  it('rejects empty fetched content', async () => {
    fetchOriginal.mockResolvedValue(new Response(new Blob([], { type: 'image/jpeg' })));
    await expect(readOriginalPhoto(photo())).rejects.toThrow('Original image is empty');
  });

  it.each(['text/html', 'application/xhtml+xml', 'application/json', 'text/plain'])('rejects a non-image %s response even when its size matches', async (type) => {
    fetchOriginal.mockResolvedValue(new Response(new Blob(['oops'], { type })));
    await expect(readOriginalPhoto(photo())).rejects.toThrow('Original image source did not return image data');
  });

  it.each(['', 'application/octet-stream'])('accepts an untyped or generic original %j when the catalog size matches', async (type) => {
    fetchOriginal.mockResolvedValue(new Response(new Blob(['jpeg'], { type })));
    expect(await (await readOriginalPhoto(photo())).text()).toBe('jpeg');
  });

  it.each(['', 'application/octet-stream'])('rejects an unverified generic response %j without a size or digest', async (type) => {
    fetchOriginal.mockResolvedValue(new Response(new Blob(['jpeg'], { type })));
    await expect(readOriginalPhoto(photo({ bytes: 0 }))).rejects.toThrow('Original image source did not return image data');
  });

  it('rejects a source response with a size different from the stored original', async () => {
    fetchOriginal.mockResolvedValue(new Response(new Blob(['wrong image size'], { type: 'image/jpeg' })));
    await expect(readOriginalPhoto(photo())).rejects.toThrow('Original image size does not match the catalog');
  });

  it('checks a stored content digest against the actual fetched bytes', async () => {
    const blob = new Blob([new Uint8Array([0, 255, 127, 42])], { type: 'image/x-raw' });
    const contentId = await fingerprintBlob(blob);
    fetchOriginal.mockResolvedValueOnce(new Response(blob));
    expect(new Uint8Array(await (await readOriginalPhoto(photo({ contentId }))).arrayBuffer())).toEqual(new Uint8Array([0, 255, 127, 42]));
    fetchOriginal.mockResolvedValueOnce(new Response(new Blob([new Uint8Array([0, 255, 127, 43])], { type: 'image/x-raw' })));
    await expect(readOriginalPhoto(photo({ contentId }))).rejects.toThrow('Original image checksum does not match the catalog');
  });

  it('can verify a generic source with a digest when its legacy record has no size', async () => {
    const blob = new Blob(['original'], { type: 'application/octet-stream' });
    const contentId = await fingerprintBlob(blob);
    fetchOriginal.mockResolvedValue(new Response(blob));
    expect(await (await readOriginalPhoto(photo({ contentId, bytes: 0 }))).text()).toBe('original');
  });

  it('reports checksum verification failures without exposing lower-level errors', async () => {
    const blob = new Blob(['data'], { type: 'image/jpeg' });
    const contentId = await fingerprintBlob(blob);
    const response = new Response(blob);
    vi.spyOn(blob, 'arrayBuffer').mockRejectedValue(new Error('Internal read details'));
    vi.spyOn(response, 'blob').mockResolvedValue(blob);
    fetchOriginal.mockResolvedValue(response);
    await expect(readOriginalPhoto(photo({ contentId }))).rejects.toThrow('Original image checksum could not be verified');
  });

  it('keeps older image sources usable when they lack a recognized content digest or size', async () => {
    fetchOriginal.mockResolvedValue(new Response(new Blob(['old photo'], { type: 'image/jpeg' })));
    expect(await (await readOriginalPhoto(photo({ bytes: 0, contentId: 'legacy-id' }))).text()).toBe('old photo');
  });
});
