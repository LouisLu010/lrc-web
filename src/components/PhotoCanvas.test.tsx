// @vitest-environment happy-dom
import { act, createElement, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPhotoRecord } from '../lib/catalog';
import { loadImage, renderPhoto } from '../lib/image-engine';
import { defaultEdits } from '../lib/defaults';
import type { Photo } from '../types';
import { PhotoCanvas } from './PhotoCanvas';

vi.mock('../lib/image-engine', () => ({ loadImage: vi.fn(), renderPhoto: vi.fn() }));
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
