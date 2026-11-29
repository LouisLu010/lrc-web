// @vitest-environment happy-dom
import { act, createElement, StrictMode, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPhotoRecord } from '../lib/catalog';
import { loadImage, renderPhoto } from '../lib/image-engine';
import { defaultEdits } from '../lib/defaults';
import { useClippingWarnings } from '../hooks/useClippingWarnings';
import type { Photo } from '../types';
import { PhotoCanvas } from './PhotoCanvas';

vi.mock('../lib/image-engine', () => ({ loadImage: vi.fn(), renderPhoto: vi.fn() }));
const deferredOverrides = vi.hoisted(() => new Map<unknown, unknown>());
vi.mock('react', async importOriginal => {
  const react = await importOriginal<typeof import('react')>();
  return { ...react, useDeferredValue: (value: unknown, initialValue?: unknown) => {
    const deferred = react.useDeferredValue(value, initialValue);
    return deferredOverrides.has(value) ? deferredOverrides.get(value) : deferred;
  } };
});
let root: Root | undefined;
let container: HTMLDivElement;
let pending: { resolve: (image: HTMLImageElement) => void; reject: (error: Error) => void }[];
let frames: Map<number, FrameRequestCallback>;
let frameId: number;
type Props = ComponentProps<typeof PhotoCanvas>;
let props: Props;
function photo(id = 'a'): Photo { return { ...createPhotoRecord({ id, name: `${id}.jpg`, blob: null, source: 'same', thumbnail: '', width: 1200, height: 800, bytes: 1, mime: 'image/jpeg', importedAt: 1 }), url: 'same' }; }
async function render(patch: Partial<Props> = {}) { props = { ...props, ...patch }; await act(async () => root!.render(createElement(PhotoCanvas, props))); }
async function load(index = pending.length - 1) { const image = document.createElement('img'); Object.defineProperties(image, { naturalWidth: { value: 6000 }, naturalHeight: { value: 4000 } }); await act(async () => pending[index].resolve(image)); }
async function flushFrames() { const callbacks = [...frames.values()]; frames.clear(); await act(async () => callbacks.forEach(callback => callback(0))); }

beforeEach(() => {
  deferredOverrides.clear();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  pending = []; frames = new Map(); frameId = 0;
  vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => { const id = ++frameId; frames.set(id, callback); return id; }));
  vi.stubGlobal('cancelAnimationFrame', vi.fn((id: number) => frames.delete(id)));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn() } as unknown as CanvasRenderingContext2D);
  vi.mocked(loadImage).mockImplementation(() => new Promise((resolve, reject) => pending.push({ resolve, reject })));
  vi.mocked(renderPhoto).mockImplementation(() => { const canvas = document.createElement('canvas'); canvas.width = 240; canvas.height = 1200; return canvas; });
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
  props = { photo: photo(), onRender: vi.fn() };
});

describe('PhotoCanvas clipping preview', () => {
  const fixture = [0, 20, 30, 255, 20, 255, 30, 255, 0, 255, 50, 255, 20, 30, 40, 255, 255, 0, 0, 0];
  let pixels: WeakMap<HTMLCanvasElement, ImageData>;
  let contexts: WeakMap<HTMLCanvasElement, CanvasRenderingContext2D>;
  function imageData(data: number[] | Uint8ClampedArray, width = data.length / 4, height = 1): ImageData {
    return { width, height, data: new Uint8ClampedArray(data), colorSpace: 'srgb' };
  }
  function contextFor(canvas: HTMLCanvasElement) { return contexts.get(canvas)!; }
  function original() { return container.querySelector<HTMLCanvasElement>('.photo-canvas')!; }
  function overlay() { return container.querySelector<HTMLCanvasElement>('.clipping-overlay')!; }
  function summary() { return vi.mocked(props.onClippingChange!).mock.lastCall?.[0]; }

  beforeEach(() => {
    pixels = new WeakMap(); contexts = new WeakMap();
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockImplementation(function (this: HTMLCanvasElement) {
      let context = contexts.get(this);
      if (!context) {
        context = {
          drawImage: vi.fn((source: HTMLCanvasElement) => {
            const sourcePixels = pixels.get(source);
            if (sourcePixels) pixels.set(this, imageData(sourcePixels.data, sourcePixels.width, sourcePixels.height));
          }),
          getImageData: vi.fn(() => pixels.get(this)!),
          createImageData: vi.fn((width: number, height: number) => imageData(new Uint8ClampedArray(width * height * 4), width, height)),
          putImageData: vi.fn((data: ImageData) => pixels.set(this, imageData(data.data, data.width, data.height))),
        } as unknown as CanvasRenderingContext2D;
        contexts.set(this, context);
      }
      return context;
    });
    vi.mocked(renderPhoto).mockImplementation(() => {
      const canvas = document.createElement('canvas'); canvas.width = 5; canvas.height = 1;
      pixels.set(canvas, imageData(fixture)); return canvas;
    });
    props = { ...props, clipping: { shadows: true, highlights: true }, onClippingChange: vi.fn() };
  });

  it('draws transparent red and blue pixels on a separate inaccessible canvas', async () => {
    await render({ className: 'custom-preview' }); await load(); await flushFrames();
    expect(overlay().parentElement).toBe(original().parentElement);
    expect(overlay().getAttribute('aria-hidden')).toBe('true'); expect(overlay().hidden).toBe(false);
    expect(overlay().classList.contains('custom-preview')).toBe(false);
    expect(original().classList.contains('custom-preview')).toBe(true);
    expect([overlay().width, overlay().height]).toEqual([5, 1]);
    expect([...pixels.get(overlay())!.data]).toEqual([0, 0, 255, 255, 255, 0, 0, 255, 255, 0, 0, 255, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect([...pixels.get(original())!.data]).toEqual(fixture);
    expect(contextFor(original()).putImageData).not.toHaveBeenCalled();
    expect(props.onRender).toHaveBeenCalledExactlyOnceWith(original(), expect.objectContaining({ photoId: 'a', before: false }));
    expect(summary()).toEqual({ shadows: 1, highlights: 2 });
    expect(vi.mocked(props.onClippingChange!).mock.lastCall?.[1]).toBe(vi.mocked(props.onRender!).mock.lastCall?.[1]);
  });

  it('keeps indicator analysis available with both warnings off without allocating overlay pixels', async () => {
    await render({ clipping: { shadows: false, highlights: false } }); await load(); await flushFrames();
    expect(summary()).toEqual({ shadows: 1, highlights: 2 }); expect(overlay().hidden).toBe(true);
    expect(contextFor(original()).getImageData).toHaveBeenCalledOnce(); expect(contexts.has(overlay())).toBe(false);
  });

  it('switches each warning from cached pixels without loading or rendering the photo again', async () => {
    await render(); await load(); await flushFrames();
    const readPixels = contextFor(original()).getImageData;
    await render({ clipping: { shadows: true, highlights: false } });
    expect([...pixels.get(overlay())!.data]).toEqual([0, 0, 255, 255, 0, 0, 0, 0, 0, 0, 255, 255, 0, 0, 0, 0, 0, 0, 0, 0]);
    await render({ clipping: { shadows: false, highlights: true } });
    expect([...pixels.get(overlay())!.data]).toEqual([0, 0, 0, 0, 255, 0, 0, 255, 255, 0, 0, 255, 0, 0, 0, 0, 0, 0, 0, 0]);
    await render({ clipping: { shadows: false, highlights: false } }); expect(overlay().hidden).toBe(true);
    await render({ clipping: { shadows: true, highlights: true } }); expect(overlay().hidden).toBe(false);
    expect(loadImage).toHaveBeenCalledOnce(); expect(renderPhoto).toHaveBeenCalledOnce(); expect(readPixels).toHaveBeenCalledOnce();
    expect(props.onRender).toHaveBeenCalledOnce();
  });

  it('publishes cached analysis to a replacement consumer without processing the image again', async () => {
    await render(); await load(); await flushFrames(); const old = props.onClippingChange!; vi.mocked(old).mockClear();
    const onClippingChange = vi.fn(); await render({ onClippingChange });
    expect(old).not.toHaveBeenCalled(); expect(onClippingChange).toHaveBeenCalledExactlyOnceWith({ shadows: 1, highlights: 2 }, expect.objectContaining({ photoId: 'a' }));
    expect(renderPhoto).toHaveBeenCalledOnce(); expect(loadImage).toHaveBeenCalledOnce(); expect(contextFor(original()).getImageData).toHaveBeenCalledOnce();
  });

  it('republishes cached pixels after the parent warning context commits', async () => {
    let controls: ReturnType<typeof useClippingWarnings> | null = null;
    const photo = props.photo; const onRender = props.onRender;
    function Harness({ context }: { context: string }) {
      const warnings = useClippingWarnings(photo, true, context); controls = warnings;
      return <PhotoCanvas photo={photo} onRender={onRender} clipping={warnings.controls.visible} onClippingChange={warnings.onClippingChange} />;
    }
    await act(async () => root!.render(<Harness context="first" />)); await load(); await flushFrames();
    expect(controls!.controls.summary).toEqual({ shadows: 1, highlights: 2 });
    await act(async () => root!.render(<Harness context="next" />));
    expect(controls!.controls.summary).toEqual({ shadows: 1, highlights: 2 });
    expect(renderPhoto).toHaveBeenCalledOnce(); expect(loadImage).toHaveBeenCalledOnce();
  });

  it('uses the latest consumer when the photo finishes loading', async () => {
    await render(); const old = props.onClippingChange!; vi.mocked(old).mockClear();
    const onClippingChange = vi.fn(); await render({ onClippingChange }); await load(); await flushFrames();
    expect(old).not.toHaveBeenCalled(); expect(onClippingChange).toHaveBeenLastCalledWith({ shadows: 1, highlights: 2 }, expect.objectContaining({ photoId: 'a' }));
    expect(loadImage).toHaveBeenCalledOnce();
  });

  it('only reads clipping pixels when the feature is explicitly enabled', async () => {
    await render({ clipping: undefined, onClippingChange: undefined }); await load(); await flushFrames();
    expect(overlay()).toBeNull(); expect(contextFor(original()).getImageData).not.toHaveBeenCalled();
    const onClippingChange = vi.fn(); await render({ onClippingChange });
    expect(onClippingChange).toHaveBeenLastCalledWith({ shadows: 1, highlights: 2 }, expect.any(Object)); expect(overlay().hidden).toBe(true);
    await render({ clipping: { shadows: true, highlights: true } }); expect(overlay().hidden).toBe(false);
    await render({ clipping: undefined, onClippingChange: undefined }); expect(overlay()).toBeNull();
    await render({ clipping: { shadows: true, highlights: true }, onClippingChange });
    expect(overlay().hidden).toBe(false); expect(contextFor(original()).getImageData).toHaveBeenCalledOnce();
    expect(loadImage).toHaveBeenCalledOnce(); expect(renderPhoto).toHaveBeenCalledOnce();
  });

  it.each(['photo', 'url', 'base edits', 'requested edits', 'mask reference', 'before', 'dimension'] as const)('immediately hides the old warning after changing %s', async changed => {
    await render(); await load(); await flushFrames(); expect(overlay().hidden).toBe(false);
    const patch: Partial<Props> = changed === 'photo' ? { photo: { ...props.photo, id: 'b' } }
      : changed === 'url' ? { photo: { ...props.photo, url: 'next' } }
        : changed === 'base edits' ? { photo: { ...props.photo, edits: { ...props.photo.edits, exposure: 1 } } }
          : changed === 'requested edits' ? { edits: { ...props.photo.edits, exposure: 2 } }
            : changed === 'mask reference' ? { maskReferenceEdits: defaultEdits() }
              : changed === 'before' ? { before: true } : { maxDimension: 1000 };
    await render(patch); expect(overlay().hidden).toBe(true); expect(summary()).toBeNull();
    await load(); await flushFrames(); expect(overlay().hidden).toBe(false); expect(summary()).toEqual({ shadows: 1, highlights: 2 });
  });

  it.each(['edits', 'maskReferenceEdits'] as const)('does not analyze deferred %s until the requested values have rendered', async field => {
    const old = defaultEdits(); const requested = { ...old, exposure: 1 }; deferredOverrides.set(requested, old);
    await render({ [field]: requested }); await load(); await flushFrames();
    expect(overlay().hidden).toBe(true); expect(summary()).toBeNull(); expect(contextFor(original()).getImageData).not.toHaveBeenCalled();
    deferredOverrides.clear(); await render({ className: 'settled' }); await load(); await flushFrames();
    expect(overlay().hidden).toBe(false); expect(summary()).toEqual({ shadows: 1, highlights: 2 }); expect(contextFor(original()).getImageData).toHaveBeenCalledOnce();
  });

  it('ignores an obsolete load and an already cancelled animation callback', async () => {
    await render(); await render({ photo: { ...props.photo, id: 'b' } }); await load(0); await flushFrames(); expect(renderPhoto).not.toHaveBeenCalled();
    await load(); const obsolete = [...frames.values()][0]; await render({ photo: { ...props.photo, id: 'c' } });
    await act(async () => obsolete(0)); expect(renderPhoto).not.toHaveBeenCalled(); expect(summary()).toBeNull();
    await load(); await flushFrames(); expect(summary()).toEqual({ shadows: 1, highlights: 2 });
    expect(vi.mocked(props.onClippingChange!).mock.calls.filter(([value]) => value).map(([, source]) => source.photoId)).toEqual(['c']);
  });

  it('clears warnings on image load or renderer failure and recovers for a new photo', async () => {
    await render(); await load(); await flushFrames();
    await render({ photo: photo('b') }); await act(async () => pending[pending.length - 1].reject(new Error('Load failed.')));
    expect(summary()).toBeNull(); expect(overlay()).toBeNull(); expect(container.querySelector('[role="alert"]')?.textContent).toContain('Load failed.');
    await render({ photo: photo('c') }); vi.mocked(renderPhoto).mockImplementationOnce(() => { throw new Error('Render failed.'); }); await load(); await flushFrames();
    expect(summary()).toBeNull(); expect(overlay()).toBeNull(); expect(container.querySelector('[role="alert"]')?.textContent).toContain('Render failed.');
    await render({ photo: photo('d') }); await load(); await flushFrames(); expect(overlay().hidden).toBe(false); expect(summary()).toEqual({ shadows: 1, highlights: 2 });
  });

  it.each(['throws', 'missing', 'dimensions', 'length'] as const)('degrades to no clipping summary when pixel reading %s', async failure => {
    await render();
    const canvas = original(); canvas.getContext('2d');
    const read = vi.mocked(contextFor(canvas).getImageData);
    if (failure === 'throws') read.mockImplementation(() => { throw new Error('SecurityError'); });
    else if (failure === 'missing') read.mockReturnValue(undefined as unknown as ImageData);
    else if (failure === 'dimensions') read.mockReturnValue(imageData([0, 0, 0, 255], 1, 1));
    else read.mockReturnValue(imageData([0, 0, 0, 255], 5, 1));
    await load(); await flushFrames();
    expect(summary()).toBeNull(); expect(overlay().hidden).toBe(true); expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(original().dataset.ready).toBe('true'); expect(props.onRender).toHaveBeenCalledOnce();
  });

  it('clears the summary when allocating or drawing an overlay fails', async () => {
    await render(); const canvas = overlay(); canvas.getContext('2d');
    vi.mocked(contextFor(canvas).putImageData).mockImplementation(() => { throw new Error('Overlay failed.'); });
    await load(); await flushFrames();
    expect(summary()).toBeNull(); expect(overlay().hidden).toBe(true); expect(container.querySelector('[role="alert"]')).toBeNull();
    expect([...pixels.get(original())!.data]).toEqual(fixture);
    await render({ clipping: { shadows: false, highlights: false } }); await render({ clipping: { shadows: true, highlights: true } });
    expect(overlay().hidden).toBe(true); expect(contextFor(original()).getImageData).toHaveBeenCalledOnce();
  });

  it('survives StrictMode effect replay without publishing cancelled pixels', async () => {
    await act(async () => root!.render(createElement(StrictMode, null, createElement(PhotoCanvas, props))));
    expect(pending.length).toBe(2); await load(0); await flushFrames(); expect(renderPhoto).not.toHaveBeenCalled();
    await load(1); await flushFrames(); expect(renderPhoto).toHaveBeenCalledOnce();
    expect(vi.mocked(props.onClippingChange!).mock.calls.filter(([value]) => value)).toHaveLength(1); expect(overlay().hidden).toBe(false);
  });

  it('does not publish clipping or render after unmount even if a frame still fires', async () => {
    await render(); await load(); const callback = [...frames.values()][0]; const onClippingChange = props.onClippingChange!;
    await act(async () => root!.unmount()); root = undefined; vi.mocked(onClippingChange).mockClear();
    await act(async () => callback(0)); expect(onClippingChange).not.toHaveBeenCalled(); expect(renderPhoto).not.toHaveBeenCalled();
  });
});
afterEach(async () => { if (root) await act(async () => root!.unmount()); root = undefined; container.remove(); vi.restoreAllMocks(); vi.clearAllMocks(); vi.unstubAllGlobals(); });

describe('PhotoCanvas render identity', () => {
  it('reports actual pixels and their base/requested parameters after drawing', async () => {
    const edits = { ...defaultEdits(), rotation: 90 }; const reference = { ...defaultEdits(), exposure: 2 };
    await render({ edits, maskReferenceEdits: reference, maxDimension: 1000 }); await load(); await flushFrames();
    const canvas = container.querySelector('canvas')!; expect(canvas.width).toBe(240); expect(canvas.height).toBe(1200); expect(canvas.dataset.ready).toBe('true');
    expect(props.onRender).toHaveBeenCalledExactlyOnceWith(canvas, { photoId: 'a', url: 'same', baseEdits: props.photo.edits, requestedEdits: edits, edits, before: false, requestedMaskReferenceEdits: reference, maskReferenceEdits: reference, fullOutputSize: { width: 4000, height: 6000 } });
    expect(renderPhoto).toHaveBeenCalledWith(expect.any(HTMLImageElement), edits, { maxDimension: 1000, before: false, maskReferenceEdits: reference });
  });

  it('invalidates a same-URL photo without requiring a parent key', async () => {
    await render(); const first = props.photo; await render({ photo: { ...first, id: 'b' } });
    await load(0); await flushFrames(); expect(props.onRender).not.toHaveBeenCalled();
    await load(1); await flushFrames(); expect(props.onRender).toHaveBeenCalledOnce();
    expect(vi.mocked(props.onRender!).mock.calls[0][1].photoId).toBe('b');
  });

  it('cancels already queued frames when settings change and reports only the latest settings', async () => {
    await render(); await load(); expect(frames.size).toBe(1);
    const edits = { ...props.photo.edits, exposure: 2 }; await render({ photo: { ...props.photo, edits } });
    await load(); await flushFrames(); expect(props.onRender).toHaveBeenCalledOnce();
    const source = vi.mocked(props.onRender!).mock.calls[0][1]; expect(source.baseEdits).toBe(edits); expect(source.edits).toBe(edits); expect(source.requestedEdits).toBe(edits);
  });

  it('keeps requested mask reference metadata aligned with the final deferred mask reference', async () => {
    const preview = { ...defaultEdits(), crop: null }; const firstReference = defaultEdits();
    await render({ edits: preview, maskReferenceEdits: firstReference }); await load();
    const reference = { ...firstReference, rotation: 90 }; await render({ maskReferenceEdits: reference }); await load(); await flushFrames();
    expect(props.onRender).toHaveBeenCalledOnce(); const source = vi.mocked(props.onRender!).mock.calls[0][1];
    expect(source.requestedMaskReferenceEdits).toBe(reference); expect(source.maskReferenceEdits).toBe(reference);
  });

  it('reports Before rendering explicitly and supports a canvas-only callback', async () => {
    const dimensions: number[] = []; await render({ before: true, onRender: canvas => dimensions.push(canvas.width) }); await load(); await flushFrames();
    expect(dimensions).toEqual([240]); expect(renderPhoto).toHaveBeenCalledWith(expect.any(HTMLImageElement), props.photo.edits, { maxDimension: 1400, before: true, maskReferenceEdits: undefined });
  });

  it('reports full cropped dimensions from decoded pixels for default and custom Before', async () => {
    const edits = { ...props.photo.edits, rotation: 90, crop: { x: 0, y: 0, width: 0.5, height: 0.25 } };
    await render({ edits, before: true, maxDimension: 1400 }); await load(); await flushFrames();
    expect(vi.mocked(props.onRender!).mock.lastCall?.[1].fullOutputSize).toEqual({ width: 2000, height: 1500 });
    await render({ edits: { ...edits, rotation: 0 }, before: false }); await load(); await flushFrames();
    expect(vi.mocked(props.onRender!).mock.lastCall?.[1].fullOutputSize).toEqual({ width: 3000, height: 1000 });
  });

  it('does not publish a load or frame after unmount', async () => {
    await render(); await load(); await act(async () => root!.unmount()); root = undefined; await flushFrames();
    expect(props.onRender).not.toHaveBeenCalled(); expect(renderPhoto).not.toHaveBeenCalled();
  });

  it('displays current render failures and ignores failures from a replaced photo', async () => {
    await render(); await render({ photo: photo('b') });
    await act(async () => pending[0].reject(new Error('obsolete'))); expect(container.querySelector('[role="alert"]')).toBeNull();
    vi.mocked(renderPhoto).mockImplementationOnce(() => { throw new Error('Render failed.'); }); await load(); await flushFrames();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Render failed.'); expect(props.onRender).not.toHaveBeenCalled();
  });
});
