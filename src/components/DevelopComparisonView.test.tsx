// @vitest-environment happy-dom
import { act, createElement, useState, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPhotoRecord } from '../lib/catalog';
import { defaultEdits } from '../lib/defaults';
import { FIT_VIEWPORT } from '../lib/library-views';
import type { Photo } from '../types';
import type { PhotoCanvas, PhotoRenderSource } from './PhotoCanvas';
import { DevelopComparisonView } from './DevelopComparisonView';

type Props = ComponentProps<typeof DevelopComparisonView>;
type CanvasProps = ComponentProps<typeof PhotoCanvas>;
let instanceCount = 0;
const rendered = new Map<number, CanvasProps>();
vi.mock('./PhotoCanvas', () => ({ PhotoCanvas: function Preview(props: CanvasProps) {
  const [instance] = useState(() => ++instanceCount); rendered.set(instance, props);
  return createElement('canvas', { 'data-instance': instance });
} }));

let root: Root | undefined;
let container: HTMLDivElement;
let props: Props;
let resize: (width: number, height: number) => void;
const captured = new Set<number>();
function photo(id = 'a'): Photo {
  return { ...createPhotoRecord({ id, name: `${id}.jpg`, blob: null, source: 'shared', thumbnail: '', width: 1200, height: 800, bytes: 1, mime: 'image/jpeg', importedAt: 1 }), url: 'shared', beforeSettings: { ...defaultEdits(), exposure: -1 } };
}
async function render(patch: Partial<Props> = {}) { props = { ...props, ...patch }; await act(async () => root!.render(createElement(DevelopComparisonView, props))); }
function canvases() { return [...container.querySelectorAll<HTMLCanvasElement>('canvas')]; }
function canvasProps(index: number) { return rendered.get(Number(canvases()[index].dataset.instance))!; }
function source(value: CanvasProps): PhotoRenderSource {
  const edits = value.edits ?? value.photo.edits;
  return { photoId: value.photo.id, url: value.photo.url, baseEdits: value.photo.edits, edits, requestedEdits: edits, before: value.before ?? false };
}
async function report(index: number, width: number, height: number, actual = source(canvasProps(index)), callback = canvasProps(index).onRender!) {
  const canvas = canvases()[index]; canvas.width = width; canvas.height = height; await act(async () => callback(canvas, actual));
}
function positioners() { return [...container.querySelectorAll<HTMLDivElement>('.comparison-photo-positioner')]; }
function target(side = 0) { return container.querySelectorAll<HTMLDivElement>('.comparison-pane')[side]; }
async function pointer(type: string, x = 100, y = 100, options: PointerEventInit = {}, side = 0) {
  await act(async () => target(side).dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 1, isPrimary: true, button: 0, ...options })));
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class {
    constructor(private callback: ResizeObserverCallback) {}
    observe(target: Element) { resize = (width, height) => this.callback([{ target, contentRect: { width, height } } as ResizeObserverEntry], this as unknown as ResizeObserver); resize(400, 300); }
    disconnect() {}
  });
  vi.spyOn(HTMLElement.prototype, 'setPointerCapture').mockImplementation(id => { captured.add(id); });
  vi.spyOn(HTMLElement.prototype, 'hasPointerCapture').mockImplementation(id => captured.has(id));
  vi.spyOn(HTMLElement.prototype, 'releasePointerCapture').mockImplementation(id => { captured.delete(id); });
  container = document.createElement('div'); document.body.append(container); root = createRoot(container); instanceCount = 0; rendered.clear(); captured.clear();
  props = { photo: photo(), layout: 'left-right', mode: 'full', viewport: FIT_VIEWPORT, onViewportChange: vi.fn(), onAfterRender: vi.fn() };
});
afterEach(async () => { if (root) await act(async () => root!.unmount()); root = undefined; container.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('DevelopComparisonView', () => {
  it('measures each actual output and forwards only the matching After callback', async () => {
    await render(); await report(0, 200, 100); expect(props.onAfterRender).not.toHaveBeenCalled(); await report(1, 100, 200);
    const [before, after] = positioners(); expect(before.style.width).toBe('400px'); expect(before.style.height).toBe('200px');
    expect(after.style.width).toBe('150px'); expect(after.style.height).toBe('300px'); expect(props.onAfterRender).toHaveBeenCalledOnce();
    await render({ viewport: { zoom: 2, x: 0.5, y: -0.5 } });
    expect(before.style.transform).toBe('translate(100px, -75px)'); expect(after.style.transform).toBe(before.style.transform);
    expect(before.style.width).toBe('800px'); expect(after.style.width).toBe('300px');
  });

  it('keeps both canvases and callbacks stable across all layouts, zoom, pan and size changes', async () => {
    await render(); await report(0, 200, 100); await report(1, 200, 100);
    const originals = canvases(); const callbacks = [canvasProps(0).onRender, canvasProps(1).onRender]; vi.mocked(props.onAfterRender).mockClear();
    for (const layout of ['left-right', 'top-bottom'] as const) for (const mode of ['full', 'split'] as const) {
      await render({ layout, mode, viewport: { zoom: 2, x: 0.3, y: -0.5 } });
      expect(canvases()).toEqual(originals); expect([canvasProps(0).onRender, canvasProps(1).onRender]).toEqual(callbacks);
      expect(container.querySelector(`.comparison-${layout}.comparison-mode-${mode}`)).not.toBeNull();
    }
    await act(async () => resize(200, 150)); expect(canvases()).toEqual(originals); expect(canvasProps(0).onRender).toBe(callbacks[0]); expect(props.onAfterRender).not.toHaveBeenCalled();
    expect(container.querySelector('.comparison-seam')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('rejects stale photos, parameters, deferred settings and mask references', async () => {
    await render(); const oldBefore = canvasProps(0); const oldAfter = canvasProps(1); const oldCanvas = canvases();
    const second = { ...props.photo, id: 'b' }; await render({ photo: second }); expect(canvases()[0]).not.toBe(oldCanvas[0]);
    await report(0, 200, 100); await report(1, 200, 100); vi.mocked(props.onAfterRender).mockClear();
    await report(0, 100, 1000, source(oldBefore), oldBefore.onRender!); await report(1, 100, 1000, source(oldAfter), oldAfter.onRender!);
    await report(1, 100, 1000, { ...source(canvasProps(1)), edits: defaultEdits() });
    await report(1, 100, 1000, { ...source(canvasProps(1)), requestedEdits: defaultEdits() });
    await report(1, 100, 1000, { ...source(canvasProps(1)), requestedMaskReferenceEdits: defaultEdits() });
    await report(1, 100, 1000, { ...source(canvasProps(1)), url: 'old-url' });
    await report(1, 0, 100); expect(props.onAfterRender).not.toHaveBeenCalled(); expect(positioners()[1].style.width).toBe('400px');
  });

  it('keeps custom Before geometry when only After edits change and invalidates a reset baseline', async () => {
    await render(); await report(0, 100, 400); const old = canvasProps(0);
    await render({ photo: { ...props.photo, edits: { ...props.photo.edits, exposure: 2 } } }); expect(positioners()[0].style.width).toBe('75px');
    await report(0, 1000, 100, source(old), old.onRender!); expect(positioners()[0].style.width).toBe('75px');
    const after = canvases()[1]; await render({ photo: { ...props.photo, beforeSettings: undefined } });
    expect(canvasProps(0).before).toBe(true); expect(canvasProps(0).edits).toBeUndefined(); expect(canvases()[1]).toBe(after); expect(positioners()[0].style.width).toBe('400px');
  });

  it.each([0, 1])('accepts a primary drag from side %s and publishes one bounded shared viewport', async side => {
    await render({ viewport: { zoom: 2, x: 0, y: 0 } }); await report(0, 200, 100); await report(1, 100, 200);
    await pointer('pointerdown', 100, 100, {}, side); expect(captured.has(1)).toBe(true);
    await pointer('pointermove', 200, 175, {}, side); expect(props.onViewportChange).toHaveBeenLastCalledWith({ zoom: 2, x: 0.5, y: 0.5 });
    await pointer('pointermove', 10000, -10000, {}, side); expect(props.onViewportChange).toHaveBeenLastCalledWith({ zoom: 2, x: 1, y: -1 });
    await pointer('pointerup', 10000, -10000, {}, side); expect(captured.size).toBe(0); expect(container.querySelector('.is-panning')).toBeNull();
  });

  it.each(['pointercancel', 'lostpointercapture'])('ends dragging on %s and ignores later moves', async ending => {
    await render({ viewport: { zoom: 2, x: 0, y: 0 } }); await pointer('pointerdown'); await pointer(ending); expect(captured.size).toBe(0);
    await pointer('pointermove', 200, 200); expect(props.onViewportChange).not.toHaveBeenCalled();
  });

  it.each(['layout', 'mode', 'photo', 'size', 'aspect', 'zoom'] as const)('releases capture when %s changes', async change => {
    await render({ viewport: { zoom: 2, x: 0, y: 0 } }); await pointer('pointerdown'); expect(captured.size).toBe(1);
    if (change === 'layout') await render({ layout: 'top-bottom' });
    if (change === 'mode') await render({ mode: 'split' });
    if (change === 'photo') await render({ photo: photo('b') });
    if (change === 'size') await act(async () => resize(700, 300));
    if (change === 'aspect') await report(0, 100, 500);
    if (change === 'zoom') await render({ viewport: { zoom: 3, x: 0, y: 0 } });
    expect(captured.size).toBe(0); await pointer('pointermove', 200, 200); expect(props.onViewportChange).not.toHaveBeenCalled();
  });

  it('ignores fit, secondary pointers and unrelated pointer ids', async () => {
    await render(); await pointer('pointerdown'); expect(captured.size).toBe(0);
    await render({ viewport: { zoom: 2, x: 0, y: 0 } });
    await pointer('pointerdown', 100, 100, { isPrimary: false }); await pointer('pointerdown', 100, 100, { button: 2 }); expect(captured.size).toBe(0);
    await pointer('pointerdown'); await pointer('pointermove', 200, 200, { pointerId: 2 }); await pointer('pointerup', 200, 200, { pointerId: 2 });
    expect(captured.size).toBe(1); expect(props.onViewportChange).not.toHaveBeenCalled();
    await act(async () => root!.unmount()); root = undefined; expect(captured.size).toBe(0);
  });
});
