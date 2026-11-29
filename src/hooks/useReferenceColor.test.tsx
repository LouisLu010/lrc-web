// @vitest-environment happy-dom
import { act, createElement, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultEdits } from '../lib/defaults';
import type { PhotoRenderSource } from '../components/PhotoCanvas';
import { useReferenceColor, type ReferenceRenderTarget } from './useReferenceColor';

let root: Root;
let container: HTMLDivElement;
let api: ReturnType<typeof useReferenceColor>;
let options: Parameters<typeof useReferenceColor>[0];
let frames: Map<number, FrameRequestCallback>;
let frameId: number;
let unmounted: boolean;
let pixels: WeakMap<HTMLCanvasElement, ImageData | Error>;
const rect = { left: 10, top: 20, width: 200, height: 100 };
const target = (id: string): ReferenceRenderTarget => { const edits = defaultEdits(); return { photoId: id, url: id, baseEdits: edits, edits, before: false }; };
function source(value: ReferenceRenderTarget, patch: Partial<PhotoRenderSource> = {}): PhotoRenderSource {
  return { ...value, requestedEdits: value.edits, requestedMaskReferenceEdits: value.maskReferenceEdits, fullOutputSize: { width: 6000, height: 3000 }, ...patch };
}
function Harness() { api = useReferenceColor(options); return null; }
async function render(patch: Partial<typeof options> = {}) { options = { ...options, ...patch }; await act(async () => root.render(createElement(Harness))); }
async function flush() { const callbacks = [...frames.values()]; frames.clear(); await act(async () => callbacks.forEach(callback => callback(0))); }
function canvas(color: number[] = [255, 0, 0, 255]) {
  const result = document.createElement('canvas'); result.width = 2; result.height = 1; result.dataset.ready = 'true';
  result.getBoundingClientRect = () => rect as DOMRect;
  pixels.set(result, { width: 2, height: 1, data: new Uint8ClampedArray([...color, 0, 0, 255, 255]), colorSpace: 'srgb' } as ImageData);
  document.body.append(result); return result;
}
function move(side: 'reference' | 'active' = 'reference', x = 20, y = 25) { api.onPointerMove(side, { x, y }, container); }
beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  frames = new Map(); frameId = 0; pixels = new WeakMap(); unmounted = false;
  vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => { const id = ++frameId; frames.set(id, callback); return id; }));
  vi.stubGlobal('cancelAnimationFrame', vi.fn((id: number) => frames.delete(id)));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    return { getImageData: () => { const data = pixels.get(this); if (data instanceof Error) throw data; return data; } } as unknown as CanvasRenderingContext2D;
  });
  container = document.createElement('div'); document.body.append(container); container.getBoundingClientRect = () => rect as DOMRect;
  root = createRoot(container); options = { reference: target('r'), active: target('a'), enabled: true, onReadout: vi.fn() };
  await render(); vi.mocked(options.onReadout!).mockClear();
});
afterEach(async () => { if (!unmounted) await act(async () => root.unmount()); document.body.replaceChildren(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('reference preview sampling', () => {
  it('maps the hovered logical point to both independent preview bitmaps', async () => {
    api.onReferenceRender(canvas(), source(options.reference!)); api.onActiveRender(canvas([0, 255, 0, 255]), source(options.active!));
    move(); await flush();
    expect(options.onReadout).toHaveBeenLastCalledWith({ reference: { r: 255, g: 0, b: 0 }, active: { r: 0, g: 255, b: 0 }, hovered: 'reference', matched: true });
    move('active', 190); await flush(); expect(vi.mocked(options.onReadout!).mock.lastCall?.[0]?.reference).toEqual({ r: 0, g: 0, b: 255 });
  });

  it('does not pair different output sizes with identical preview dimensions', async () => {
    api.onReferenceRender(canvas(), source(options.reference!)); api.onActiveRender(canvas(), source(options.active!, { fullOutputSize: { width: 3000, height: 1500 } }));
    move(); await flush(); expect(options.onReadout).toHaveBeenLastCalledWith({ reference: { r: 255, g: 0, b: 0 }, active: null, hovered: 'reference', matched: false });
  });

  it('keeps transparent and semitransparent pixels empty', async () => {
    api.onReferenceRender(canvas([255, 0, 0, 0]), source(options.reference!)); api.onActiveRender(canvas([255, 0, 0, 128]), source(options.active!));
    move(); await flush(); expect(options.onReadout).toHaveBeenLastCalledWith({ reference: null, active: null, hovered: 'reference', matched: true });
  });

  it.each(['photoId', 'url', 'baseEdits', 'edits', 'requestedEdits', 'before', 'maskReferenceEdits', 'requestedMaskReferenceEdits'] as const)('rejects a stale %s field', async field => {
    const value = field === 'before' ? true : field === 'photoId' || field === 'url' ? 'old' : defaultEdits();
    api.onReferenceRender(canvas(), source(options.reference!, { [field]: value })); move(); await flush(); expect(options.onReadout).toHaveBeenLastCalledWith(null);
  });

  it('invalidates changed settings and refuses an old callback even when the old metadata is complete', async () => {
    const old = api.onReferenceRender; const first = options.reference!; const image = canvas();
    old(image, source(first)); move(); await render({ reference: { ...first, edits: { ...first.edits, exposure: 1 } } });
    expect(frames.size).toBe(0); old(image, source(first)); move(); await flush(); expect(options.onReadout).toHaveBeenLastCalledWith(null);
    api.onReferenceRender(image, source(options.reference!)); move(); await flush(); expect(vi.mocked(options.onReadout!).mock.lastCall?.[0]?.reference?.r).toBe(255);
  });

  it('keeps an unchanged reference snapshot when the active photo changes', async () => {
    api.onReferenceRender(canvas(), source(options.reference!)); api.onActiveRender(canvas(), source(options.active!));
    const callback = api.onReferenceRender; await render({ active: target('b') }); expect(api.onReferenceRender).toBe(callback);
    move(); await flush(); expect(vi.mocked(options.onReadout!).mock.lastCall?.[0]).toMatchObject({ reference: { r: 255, g: 0, b: 0 }, active: null, matched: false });
  });

  it('samples the actual custom Before settings and rejects the previous After', async () => {
    const after = options.active!; await render({ active: { ...after, edits: { ...after.edits, exposure: -1 } } });
    api.onActiveRender(canvas(), source(after)); move('active'); await flush(); expect(options.onReadout).toHaveBeenLastCalledWith(null);
    api.onActiveRender(canvas([0, 255, 0, 255]), source(options.active!)); move('active'); await flush(); expect(vi.mocked(options.onReadout!).mock.lastCall?.[0]?.active?.g).toBe(255);
  });

  it.each(['pending', 'detached', 'missing-size', 'read-failure'] as const)('does not expose %s pixels', async failure => {
    const image = canvas();
    if (failure === 'read-failure') pixels.set(image, new Error('SecurityError'));
    api.onReferenceRender(image, source(options.reference!, failure === 'missing-size' ? { fullOutputSize: undefined } : {}));
    if (failure === 'pending') image.dataset.ready = 'false'; if (failure === 'detached') image.remove();
    move(); await flush(); expect(options.onReadout).toHaveBeenLastCalledWith(null);
  });

  it('rejects points outside the visible frame and exact right edge', async () => {
    api.onReferenceRender(canvas(), source(options.reference!)); move('reference', 210); await flush(); expect(options.onReadout).toHaveBeenLastCalledWith(null);
    container.getBoundingClientRect = () => ({ ...rect, width: 50 }) as DOMRect;
    move('reference', 100); await flush(); expect(options.onReadout).toHaveBeenLastCalledWith(null);
  });

  it('coalesces motion into the last point and reads from an immutable snapshot without redrawing', async () => {
    const image = canvas(); api.onReferenceRender(image, source(options.reference!));
    pixels.set(image, { width: 2, height: 1, data: new Uint8ClampedArray(8), colorSpace: 'srgb' } as ImageData);
    vi.mocked(options.onReadout!).mockClear(); move(); move('reference', 190); expect(frames.size).toBe(1); await flush();
    expect(options.onReadout).toHaveBeenCalledOnce(); expect(vi.mocked(options.onReadout!).mock.lastCall?.[0]?.reference).toEqual({ r: 0, g: 0, b: 255 });
  });

  it('cancels pending reads on clear and when a drawing tool disables sampling', async () => {
    api.onReferenceRender(canvas(), source(options.reference!)); move(); api.clear(); expect(frames.size).toBe(0);
    await render({ enabled: false }); api.onReferenceRender(canvas(), source(options.reference!)); move(); await flush(); expect(options.onReadout).toHaveBeenLastCalledWith(null);
    await render({ enabled: true }); move(); await flush(); expect(vi.mocked(options.onReadout!).mock.lastCall?.[0]?.reference).toEqual({ r: 255, g: 0, b: 0 });
  });

  it('keeps an unchanged snapshot when the readout consumer changes', async () => {
    api.onReferenceRender(canvas(), source(options.reference!)); const consumer = vi.fn(); await render({ onReadout: consumer });
    expect(consumer).not.toHaveBeenCalled(); move(); await flush(); expect(consumer.mock.lastCall?.[0]?.reference?.r).toBe(255);
  });

  it('is usable after StrictMode effect cleanup and setup replay', async () => {
    await act(async () => root.render(createElement(StrictMode, null, createElement(Harness))));
    api.onReferenceRender(canvas(), source(options.reference!)); move(); await flush(); expect(vi.mocked(options.onReadout!).mock.lastCall?.[0]?.reference?.r).toBe(255);
  });

  it('cancels all pending work and makes saved callbacks inert after unmount', async () => {
    const old = api; const image = canvas(); old.onReferenceRender(image, source(options.reference!)); move();
    await act(async () => root.unmount()); unmounted = true; expect(frames.size).toBe(0); vi.mocked(options.onReadout!).mockClear();
    old.onReferenceRender(image, source(options.reference!)); old.onPointerMove('reference', { x: 20, y: 25 }, container); old.clear();
    expect(frames.size).toBe(0); expect(options.onReadout).not.toHaveBeenCalled();
  });

  it.each(['missing-size', 'read-failure', 'buffer-length'] as const)('clears a prior snapshot when a new render has %s', async failure => {
    const image = canvas(); api.onReferenceRender(image, source(options.reference!)); move(); await flush(); expect(vi.mocked(options.onReadout!).mock.lastCall?.[0]?.reference?.r).toBe(255);
    if (failure === 'read-failure') pixels.set(image, new Error('SecurityError'));
    if (failure === 'buffer-length') pixels.set(image, { width: 2, height: 1, data: new Uint8ClampedArray(4) } as ImageData);
    api.onReferenceRender(image, source(options.reference!, failure === 'missing-size' ? { fullOutputSize: undefined } : {})); move(); await flush(); expect(options.onReadout).toHaveBeenLastCalledWith(null);
  });

  it('pairs different preview resolutions at one full-output pixel', async () => {
    const other = canvas(); other.width = 4;
    pixels.set(other, { width: 4, height: 1, data: new Uint8ClampedArray([0, 255, 0, 255, 0, 255, 0, 255, 255, 255, 0, 255, 255, 255, 0, 255]) } as ImageData);
    api.onReferenceRender(canvas(), source(options.reference!)); api.onActiveRender(other, source(options.active!)); move('reference', 190); await flush();
    expect(vi.mocked(options.onReadout!).mock.lastCall?.[0]).toMatchObject({ reference: { r: 0, g: 0, b: 255 }, active: { r: 255, g: 255, b: 0 }, matched: true });
  });
});
