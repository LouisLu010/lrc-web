// @vitest-environment happy-dom
import { act, createElement, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPhotoRecord } from '../lib/catalog';
import { defaultEdits } from '../lib/defaults';
import { loadImage, renderPhoto } from '../lib/image-engine';
import type { Photo } from '../types';
import type { PhotoRenderSource } from '../components/PhotoCanvas';
import { usePhotoHistogram } from './usePhotoHistogram';

vi.mock('../lib/image-engine', () => ({
  loadImage: vi.fn(), renderPhoto: vi.fn(),
  computeHistogram: vi.fn((data: Uint8ClampedArray) => ({ red: [data[0]], green: [data[0]], blue: [data[0]], luminance: [data[0]] })),
}));

let root: Root | undefined;
let container: HTMLDivElement;
let current: ReturnType<typeof usePhotoHistogram>;
let pending: { resolve: (image: HTMLImageElement) => void; reject: (error: Error) => void }[];
let values: WeakMap<HTMLCanvasElement, number>;
let throwSampling = false;
let noContext = false;
function photo(id = 'a'): Photo {
  return { ...createPhotoRecord({ id, name: `${id}.jpg`, blob: null, source: 'same-url', thumbnail: '', width: 1200, height: 800, bytes: 1, mime: 'image/jpeg', importedAt: 1 }), url: 'same-url' };
}
function canvas(value = 1) { const result = document.createElement('canvas'); result.width = 1200; result.height = 800; values.set(result, value); return result; }
function source(value: Photo, patch: Partial<PhotoRenderSource> = {}): PhotoRenderSource {
  return { photoId: value.id, url: value.url, baseEdits: value.edits, requestedEdits: value.edits, edits: value.edits, before: false, ...patch };
}
function Harness({ value, size, synchronous, context }: { value: Photo | null; size: number | null; synchronous?: HTMLCanvasElement; context?: string }) {
  current = usePhotoHistogram(value, size, context);
  useEffect(() => { if (synchronous && value) current.onRender(synchronous, source(value)); }, [synchronous, value]);
  return null;
}
async function render(value: Photo | null, size: number | null = null, synchronous?: HTMLCanvasElement, context?: string) { await act(async () => root!.render(createElement(Harness, { value, size, synchronous, context }))); }
async function complete(index: number, value = 1) {
  const image = document.createElement('img'); image.dataset.value = String(value);
  await act(async () => pending[index].resolve(image));
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  values = new WeakMap(); pending = []; throwSampling = false; noContext = false;
  vi.mocked(loadImage).mockImplementation(() => new Promise((resolve, reject) => pending.push({ resolve, reject })));
  vi.mocked(renderPhoto).mockImplementation((image, edits) => canvas(Number((image as HTMLImageElement).dataset.value) + edits.exposure));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    if (noContext) return null;
    const target = this;
    return {
      drawImage(input: HTMLCanvasElement) { values.set(target, values.get(input) ?? 0); },
      getImageData() { if (throwSampling) throw new Error('Cannot read pixels'); return { data: new Uint8ClampedArray([values.get(target) ?? 0]) }; },
    } as unknown as CanvasRenderingContext2D;
  });
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { if (root) await act(async () => root!.unmount()); root = undefined; container.remove(); vi.restoreAllMocks(); vi.clearAllMocks(); vi.unstubAllGlobals(); });

describe('usePhotoHistogram', () => {
  it('accepts a synchronous current After callback without starting an independent render', async () => {
    const value = photo(); await render(value, null, canvas(7));
    expect(current.histogram?.red).toEqual([7]); expect(loadImage).not.toHaveBeenCalled(); expect(renderPhoto).not.toHaveBeenCalled();
  });

  it('rejects old canvas callbacks after a same-URL photo change without clearing the new result', async () => {
    const first = photo(); await render(first); const old = current.onRender;
    await act(async () => old(canvas(3), source(first))); expect(current.histogram?.red).toEqual([3]);
    const second = photo('b'); await render(second); expect(current.histogram).toBeNull();
    await act(async () => current.onRender(canvas(9), source(second)));
    await act(async () => old(canvas(4), source(first))); expect(current.histogram?.red).toEqual([9]);
  });

  it('rejects a new callback carrying old deferred edits or a wrong photo/URL', async () => {
    const first = photo(); await render(first);
    const updated = { ...first, edits: { ...first.edits, exposure: 2 } }; await render(updated);
    await act(async () => current.onRender(canvas(3), source(updated, { edits: first.edits })));
    expect(current.histogram).toBeNull();
    await act(async () => current.onRender(canvas(4), source(updated, { photoId: 'other' })));
    await act(async () => current.onRender(canvas(5), source(updated, { url: 'old-url' })));
    await act(async () => current.onRender(canvas(6), source(updated, { baseEdits: first.edits })));
    expect(current.histogram).toBeNull();
    await act(async () => current.onRender(canvas(8), source(updated))); expect(current.histogram?.red).toEqual([8]);
  });

  it('keeps tool-preview sampling and rejects a Before render', async () => {
    const value = photo(); const toolEdits = { ...value.edits, crop: null, rotation: 0 };
    await render(value);
    await act(async () => current.onRender(canvas(6), source(value, { requestedEdits: toolEdits, edits: toolEdits })));
    expect(current.histogram?.red).toEqual([6]);
    await act(async () => current.onRender(canvas(1), source(value, { before: true })));
    expect(current.histogram?.red).toEqual([6]); expect(loadImage).not.toHaveBeenCalled();
  });

  it('rejects deferred mask references and ignores callbacks from a tool after leaving it', async () => {
    const value = photo(); const previewEdits = { ...value.edits, crop: null }; const oldMaskReference = defaultEdits();
    await render(value, null, undefined, 'after:mask'); const callback = current.onRender;
    await act(async () => callback(canvas(3), source(value, { edits: previewEdits, requestedEdits: previewEdits, maskReferenceEdits: oldMaskReference, requestedMaskReferenceEdits: value.edits })));
    expect(current.histogram).toBeNull();
    await act(async () => callback(canvas(4), source(value, { edits: previewEdits, requestedEdits: previewEdits, maskReferenceEdits: value.edits, requestedMaskReferenceEdits: value.edits })));
    expect(current.histogram?.red).toEqual([4]);
    await render(value, null, canvas(9), 'after:adjust');
    await act(async () => callback(canvas(1), source(value))); expect(current.histogram?.red).toEqual([9]);
  });

  it('renders complete current After at 1400 while viewing Before and ignores visible-canvas callbacks', async () => {
    const value = { ...photo(), edits: { ...defaultEdits(), exposure: 3 }, beforeSettings: { ...defaultEdits(), exposure: -3 } };
    await render(value, 1400); await act(async () => current.onRender(canvas(99), source(value)));
    expect(current.histogram).toBeNull(); await complete(0, 8);
    expect(renderPhoto).toHaveBeenCalledWith(expect.any(HTMLImageElement), value.edits, { maxDimension: 1400 });
    expect(current.histogram?.red).toEqual([11]);
  });

  it('ignores reverse-order loads and failed old requests for different photos sharing a URL', async () => {
    await render(photo(), 1400); await render(photo('b'), 1400); await complete(1, 22);
    await complete(0, 11); expect(current.histogram?.red).toEqual([22]); expect(renderPhoto).toHaveBeenCalledTimes(1);
    await render(photo('c'), 1400); await render(photo('d'), 1400); await complete(3, 44);
    await act(async () => pending[2].reject(new Error('old request failed'))); expect(current.histogram?.red).toEqual([44]);
  });

  it('recomputes independent After when edits change, while baseline-only and metadata changes reuse the result', async () => {
    const value = photo(); await render(value, 1400); await complete(0, 10);
    const callback = current.onRender;
    await render({ ...value, rating: 4, beforeSettings: { ...defaultEdits(), exposure: -4 } }, 1400);
    expect(current.histogram?.red).toEqual([10]); expect(current.onRender).toBe(callback); expect(loadImage).toHaveBeenCalledTimes(1);
    await render({ ...value, edits: { ...value.edits, exposure: 2 } }, 1400); expect(current.histogram).toBeNull();
    await complete(1, 10); expect(current.histogram?.red).toEqual([12]);
  });

  it('rejects canvas results after entering Before and pending independent results after returning to After', async () => {
    const value = photo(); await render(value); const oldCanvas = current.onRender;
    await render(value, 1400); await act(async () => oldCanvas(canvas(8), source(value))); expect(current.histogram).toBeNull();
    await render(value); await act(async () => current.onRender(canvas(7), source(value)));
    await complete(0, 13); expect(current.histogram?.red).toEqual([7]); expect(renderPhoto).not.toHaveBeenCalled();
  });

  it('preserves the existing library preview size and invalidates a changed URL', async () => {
    const value = photo(); await render(value, 300); await complete(0, 2);
    expect(renderPhoto).toHaveBeenLastCalledWith(expect.any(HTMLImageElement), value.edits, { maxDimension: 300 });
    await render({ ...value, url: 'replacement' }, 300); expect(current.histogram).toBeNull(); expect(loadImage).toHaveBeenLastCalledWith('replacement');
    await complete(1, 4); expect(current.histogram?.red).toEqual([4]);
  });

  it('clears stale output when the photo disappears and ignores a pending callback after unmount', async () => {
    const value = photo(); await render(value, 1400); await render(null, 1400); await complete(0, 3); expect(current.histogram).toBeNull();
    await render(value, 1400); await act(async () => root!.unmount()); root = undefined;
    await complete(1, 8); expect(renderPhoto).not.toHaveBeenCalled();
  });

  it('clears a current result after load or render failures without exposing errors', async () => {
    const value = photo(); await render(value, 1400); await act(async () => pending[0].reject(new Error('secret source')));
    expect(current.histogram).toBeNull();
    vi.mocked(renderPhoto).mockImplementationOnce(() => { throw new Error('render failed'); });
    await render({ ...value, url: 'other' }, 1400); await complete(1); expect(current.histogram).toBeNull();
  });

  it.each(['missing context', 'unreadable pixels', 'zero width'] as const)('handles %s while sampling a current canvas', async failure => {
    const value = photo(); await render(value, null, canvas(5)); expect(current.histogram?.red).toEqual([5]);
    const input = canvas(9); noContext = failure === 'missing context'; throwSampling = failure === 'unreadable pixels'; if (failure === 'zero width') input.width = 0;
    await act(async () => current.onRender(input, source(value))); expect(current.histogram).toBeNull();
  });
});
