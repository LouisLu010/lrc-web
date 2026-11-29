// @vitest-environment happy-dom
import { act, createElement, useState, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPhotoRecord } from '../lib/catalog';
import { defaultEdits } from '../lib/defaults';
import { FIT_VIEWPORT } from '../lib/library-views';
import { PHOTO_DRAG_TYPE } from '../lib/photo-drag';
import type { Photo } from '../types';
import type { PhotoCanvas, PhotoRenderSource } from './PhotoCanvas';
import { DevelopReferenceView } from './DevelopReferenceView';

type Props = ComponentProps<typeof DevelopReferenceView>;
type CanvasProps = ComponentProps<typeof PhotoCanvas>;
let instanceCount = 0;
const rendered = new Map<number, CanvasProps>();
vi.mock('./PhotoCanvas', () => ({ PhotoCanvas: function Preview(props: CanvasProps) {
  const [instance] = useState(() => ++instanceCount); rendered.set(instance, props);
  return createElement('canvas', { 'data-instance': instance });
} }));

let root: Root | null;
let container: HTMLDivElement;
let props: Props;
let resize: (width: number, height: number) => void;
let externalDrop = vi.fn();
let externalDrag = vi.fn();
const captured = new Set<number>();
function photo(id = 'reference'): Photo {
  return { ...createPhotoRecord({ id, name: `${id}.jpg`, blob: null, source: 'shared', thumbnail: '', width: 1200, height: 800, bytes: 1, mime: 'image/jpeg', importedAt: 1 }), url: 'shared' };
}
async function render(patch: Partial<Props> = {}) { props = { ...props, ...patch }; await act(async () => root!.render(createElement('div', { onDrop: externalDrop, onDragOver: externalDrag }, createElement(DevelopReferenceView, props)))); }
function canvas() { return container.querySelector<HTMLCanvasElement>('canvas')!; }
function preview() { return rendered.get(Number(canvas().dataset.instance))!; }
function source(value = preview()): PhotoRenderSource {
  const edits = value.edits ?? value.photo.edits;
  return { photoId: value.photo.id, url: value.photo.url, baseEdits: value.photo.edits, edits, requestedEdits: edits, before: value.before ?? false };
}
async function report(width: number, height: number, actual = source(), callback = preview().onRender!) {
  const target = canvas(); target.width = width; target.height = height; await act(async () => callback(target, actual));
}
function button(label: string) { const target = container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`); expect(target).not.toBeNull(); return target!; }
async function click(label: string) { await act(async () => button(label).click()); }
function frame() { return container.querySelector<HTMLDivElement>('.reference-photo-frame')!; }
function positioner() { return container.querySelector<HTMLDivElement>('.reference-photo-positioner')!; }
async function pointer(type: string, clientX = 100, clientY = 100, options: PointerEventInit = {}) {
  await act(async () => frame().dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX, clientY, pointerId: 1, isPrimary: true, button: 0, ...options })));
}
async function drag(target: Element, type: 'drop' | 'dragover', types: string[], id: string, throwing = false) {
  const transfer = { types, dropEffect: 'none', getData: vi.fn(() => { if (throwing) throw new Error('Unavailable drag data.'); return id; }) };
  const event = new Event(type, { bubbles: true, cancelable: true }); Object.defineProperty(event, 'dataTransfer', { value: transfer });
  await act(async () => target.dispatchEvent(event)); return { event, transfer };
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class {
    constructor(private callback: ResizeObserverCallback) {}
    observe(target: Element) { resize = (width, height) => this.callback([{ target, contentRect: { width, height } } as ResizeObserverEntry], this as unknown as ResizeObserver); resize(420, 320); }
    disconnect() {}
  });
  vi.spyOn(HTMLElement.prototype, 'setPointerCapture').mockImplementation(id => { captured.add(id); });
  vi.spyOn(HTMLElement.prototype, 'hasPointerCapture').mockImplementation(id => captured.has(id));
  vi.spyOn(HTMLElement.prototype, 'releasePointerCapture').mockImplementation(id => { captured.delete(id); });
  container = document.createElement('div'); document.body.append(container); root = createRoot(container); instanceCount = 0; rendered.clear(); captured.clear(); externalDrop = vi.fn(); externalDrag = vi.fn();
  props = {
    reference: { photo: photo(), layout: 'left-right', locked: false, activeBefore: false, onLayoutChange: vi.fn(), onLockedChange: vi.fn(), onActiveBeforeChange: vi.fn(), onChoose: vi.fn(), onClear: vi.fn(), onAssign: vi.fn(), onActivate: vi.fn() },
    activePhoto: photo('active'), activeFrameRef: vi.fn(), activeViewport: FIT_VIEWPORT, onActiveViewportChange: vi.fn(), activeZoomEnabled: true,
    children: createElement('div', { 'data-testid': 'active-slot' }, 'Active editor'),
  };
});
afterEach(async () => { if (root) await act(async () => root!.unmount()); root = null; container.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('DevelopReferenceView', () => {
  it('renders the fixed reference and Active slot with separate controls and no activation on reference clicks', async () => {
    await render();
    expect(preview().photo).toBe(props.reference.photo); expect(preview().edits).toBeUndefined();
    expect(container.querySelector('.reference-active-frame [data-testid="active-slot"]')).not.toBeNull();
    expect(props.activeFrameRef).toHaveBeenCalledWith(container.querySelector('.reference-active-frame'));
    await act(async () => frame().click()); expect(props.reference.onActivate).not.toHaveBeenCalled();
    await click('参考照片上下排列'); expect(props.reference.onLayoutChange).toHaveBeenCalledExactlyOnceWith('top-bottom');
    await click('参考照片左右排列'); expect(props.reference.onLayoutChange).toHaveBeenLastCalledWith('left-right');
    await click('选择参考照片'); expect(props.reference.onChoose).toHaveBeenCalledOnce();
    await click('清除参考照片'); expect(props.reference.onClear).toHaveBeenCalledOnce();
    await click('离开修改照片模块时保留参考照片'); expect(props.reference.onLockedChange).toHaveBeenCalledExactlyOnceWith(true);
    await render({ reference: { ...props.reference, locked: true, activeBefore: true } });
    expect(button('离开修改照片模块时保留参考照片').getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelector('[aria-label="当前照片：修改前"]')).not.toBeNull();
    await click('离开修改照片模块时保留参考照片'); expect(props.reference.onLockedChange).toHaveBeenLastCalledWith(false);
  });

  it('provides an accessible picker when Reference is empty while preserving the Active slot', async () => {
    await render({ reference: { ...props.reference, photo: null } });
    expect(container.querySelector('canvas')).toBeNull(); expect(container.querySelector('[data-testid="active-slot"]')).not.toBeNull();
    expect(button('清除参考照片').disabled).toBe(true);
    const choose = [...container.querySelectorAll('button')].find(item => item.textContent === '添加参考照片')!;
    await act(async () => choose.click()); expect(props.reference.onChoose).toHaveBeenCalledOnce();
  });

  it.each(['left-right', 'top-bottom'] as const)('makes the %s photo region keyboard reachable when its panes overflow', async layout => {
    await render({ reference: { ...props.reference, layout } });
    const region = container.querySelector<HTMLElement>('[role="region"]')!;
    expect(region.getAttribute('aria-label')).toBe(layout === 'left-right' ? '左右参考视图' : '上下参考视图');
    expect(region.tabIndex).toBe(0);
    region.focus(); expect(document.activeElement).toBe(region);
    expect(region.querySelector('.reference-photo-pane')).not.toBeNull();
    expect(region.querySelector('.reference-active-pane')).not.toBeNull();
    expect(region.contains(button('参考照片上下排列'))).toBe(false);
  });

  it('fits the actual reference output, independently zooms to 4× and restores Fit', async () => {
    await render(); await report(100, 400); expect(positioner().style.width).toBe('75px'); expect(positioner().style.height).toBe('300px');
    expect(button('缩小参考照片').disabled).toBe(true);
    for (let index = 0; index < 6; index++) await click('放大参考照片');
    expect(frame().dataset.zoom).toBe('4'); expect(button('放大参考照片').disabled).toBe(true); expect(button('参考照片适合窗口').textContent).toBe('4×');
    expect(positioner().style.width).toBe('300px'); expect(props.onActiveViewportChange).not.toHaveBeenCalled();
    await click('缩小参考照片'); expect(frame().dataset.zoom).toBe('3.5');
    await click('参考照片适合窗口'); expect(frame().dataset.zoom).toBe('1'); expect(frame().dataset.panX).toBe('0');
    await click('放大当前照片'); expect(props.onActiveViewportChange).toHaveBeenCalledExactlyOnceWith({ zoom: 1.5, x: 0, y: 0 }); expect(frame().dataset.zoom).toBe('1');
    await render({ activeViewport: { zoom: 2, x: 0.5, y: 0.3 } }); await click('当前照片适合窗口'); expect(props.onActiveViewportChange).toHaveBeenLastCalledWith(FIT_VIEWPORT);
  });

  it('keeps the reference canvas and render callback stable across viewport, layout, Active and lock changes', async () => {
    await render(); const original = canvas(); const callback = preview().onRender;
    await click('放大参考照片'); await pointer('pointerdown'); await pointer('pointermove', 150, 150); await pointer('pointerup');
    await render({ activePhoto: photo('next-active'), reference: { ...props.reference, layout: 'top-bottom', locked: true, activeBefore: true }, activeViewport: { zoom: 3, x: -1, y: 1 } });
    await act(async () => resize(280, 220));
    expect(canvas()).toBe(original); expect(preview().onRender).toBe(callback); expect(frame().dataset.zoom).toBe('1.5');
  });

  it('updates reference edits without replacing its viewport, and resets when its source changes', async () => {
    await render(); await click('放大参考照片'); const original = canvas(); const old = preview();
    await render({ reference: { ...props.reference, photo: { ...props.reference.photo!, edits: { ...props.reference.photo!.edits, exposure: 2 } } } });
    expect(preview().photo.edits.exposure).toBe(2); expect(canvas()).toBe(original); expect(frame().dataset.zoom).toBe('1.5');
    await report(100, 1000, source(old), old.onRender!); expect(positioner().style.width).toBe('600px');
    await render({ reference: { ...props.reference, photo: { ...props.reference.photo!, url: 'new-source' } } });
    expect(canvas()).not.toBe(original); expect(frame().dataset.zoom).toBe('1');
    await click('放大参考照片'); await render({ reference: { ...props.reference, photo: photo('replacement') } });
    expect(frame().dataset.zoom).toBe('1'); expect(preview().photo.id).toBe('replacement');
  });

  it('rejects deferred or mismatched pixels and old callbacks even when photo URLs are shared', async () => {
    await render(); const old = preview(); await render({ reference: { ...props.reference, photo: photo('replacement') } });
    await report(100, 400); expect(positioner().style.width).toBe('75px');
    await report(1000, 100, source(old), old.onRender!);
    const actual = source();
    for (const patch of [{ photoId: 'reference' }, { url: 'old' }, { baseEdits: defaultEdits() }, { edits: defaultEdits() }, { requestedEdits: defaultEdits() }, { before: true }, { maskReferenceEdits: defaultEdits() }, { requestedMaskReferenceEdits: defaultEdits() }]) {
      await report(1000, 100, { ...actual, ...patch });
    }
    await report(0, 100); expect(positioner().style.width).toBe('75px');
    const callback = preview().onRender!; await act(async () => root!.unmount()); root = null;
    const target = document.createElement('canvas'); target.width = 100; target.height = 100;
    await act(async () => callback(target, actual));
  });

  it('pans only Reference with bounded coordinates and restores its origin on Fit', async () => {
    await render(); await click('放大参考照片'); await click('放大参考照片');
    await pointer('pointerdown'); expect(captured.size).toBe(1);
    await pointer('pointermove', 10000, -10000); expect(frame().dataset.panX).toBe('1'); expect(frame().dataset.panY).toBe('-1');
    await pointer('pointerup'); expect(captured.size).toBe(0); expect(props.onActiveViewportChange).not.toHaveBeenCalled(); expect(props.reference.onActivate).not.toHaveBeenCalled();
    await click('参考照片适合窗口'); expect(frame().dataset.panX).toBe('0'); expect(frame().dataset.panY).toBe('0');
  });

  it.each(['pointercancel', 'lostpointercapture'])('releases reference pan after %s and ignores later moves', async ending => {
    await render(); await click('放大参考照片'); await pointer('pointerdown'); await pointer(ending); expect(captured.size).toBe(0);
    await pointer('pointermove', 200, 200); expect(frame().dataset.panX).toBe('0'); expect(frame().dataset.panY).toBe('0');
  });

  it.each(['layout', 'size', 'aspect', 'photo', 'url', 'zoom', 'unmount'] as const)('releases reference pan capture when %s changes', async change => {
    await render(); await click('放大参考照片'); await pointer('pointerdown'); expect(captured.size).toBe(1);
    if (change === 'layout') await render({ reference: { ...props.reference, layout: 'top-bottom' } });
    if (change === 'size') await act(async () => resize(200, 180));
    if (change === 'aspect') await report(100, 400);
    if (change === 'photo') await render({ reference: { ...props.reference, photo: photo('next') } });
    if (change === 'url') await render({ reference: { ...props.reference, photo: { ...props.reference.photo!, url: 'changed' } } });
    if (change === 'zoom') await click('放大参考照片');
    if (change === 'unmount') { await act(async () => root!.unmount()); root = null; }
    expect(captured.size).toBe(0);
  });

  it('ignores Fit, secondary pointers, right clicks and unrelated pointer identifiers', async () => {
    await render(); await pointer('pointerdown'); expect(captured.size).toBe(0);
    await click('放大参考照片'); await pointer('pointerdown', 100, 100, { isPrimary: false }); await pointer('pointerdown', 100, 100, { button: 2 }); expect(captured.size).toBe(0);
    await pointer('pointerdown'); await pointer('pointermove', 200, 200, { pointerId: 2 }); await pointer('pointerup', 200, 200, { pointerId: 2 });
    expect(captured.size).toBe(1); expect(frame().dataset.panX).toBe('0');
  });

  it('routes valid internal drops to each pane without bubbling to file import', async () => {
    await render();
    const referencePane = container.querySelector('.reference-photo-pane')!; const activePane = container.querySelector('.reference-active-pane')!;
    const over = await drag(referencePane, 'dragover', [PHOTO_DRAG_TYPE], ''); expect(over.event.defaultPrevented).toBe(true); expect(over.transfer.getData).not.toHaveBeenCalled(); expect(over.transfer.dropEffect).toBe('copy'); expect(externalDrag).not.toHaveBeenCalled();
    const referenceDrop = await drag(referencePane, 'drop', [PHOTO_DRAG_TYPE], 'new-reference'); expect(referenceDrop.event.defaultPrevented).toBe(true);
    expect(props.reference.onAssign).toHaveBeenCalledExactlyOnceWith('new-reference'); expect(props.reference.onActivate).not.toHaveBeenCalled();
    await drag(activePane, 'drop', [PHOTO_DRAG_TYPE], 'new-active'); expect(props.reference.onActivate).toHaveBeenCalledExactlyOnceWith('new-active'); expect(externalDrop).not.toHaveBeenCalled();
  });

  it('leaves external file drops available to import and rejects invalid internal payloads', async () => {
    await render(); const target = container.querySelector('.reference-photo-pane')!;
    for (const types of [['Files'], [PHOTO_DRAG_TYPE, 'Files'], ['text/plain']]) {
      const result = await drag(target, 'drop', types, 'reference'); expect(result.event.defaultPrevented).toBe(false);
    }
    expect(externalDrop).toHaveBeenCalledTimes(3);
    for (const id of ['', 'x'.repeat(501), ' invalid ', 'bad\nvalue']) await drag(target, 'drop', [PHOTO_DRAG_TYPE], id);
    await drag(target, 'drop', [PHOTO_DRAG_TYPE], 'valid', true);
    expect(props.reference.onAssign).not.toHaveBeenCalled(); expect(props.reference.onActivate).not.toHaveBeenCalled(); expect(externalDrop).toHaveBeenCalledTimes(3);
  });

  it('allows reference navigation while Active drawing disables its zoom controls', async () => {
    await render({ activeZoomEnabled: false });
    expect(button('放大当前照片').disabled).toBe(true); expect(button('缩小当前照片').disabled).toBe(true); expect(button('当前照片适合窗口').disabled).toBe(true);
    expect(button('放大参考照片').disabled).toBe(false); await click('放大参考照片'); expect(frame().dataset.zoom).toBe('1.5');
    expect(props.onActiveViewportChange).not.toHaveBeenCalled();
  });

  it('forwards only validated reference pixels while keeping its render callback independent of pointer consumers', async () => {
    const onReferenceRender = vi.fn();
    await render({ onReferenceRender, onColorPointerMove: vi.fn(), onClearColorReadout: vi.fn() });
    const callback = preview().onRender!; const actual = source();
    await report(1200, 800, actual); expect(onReferenceRender).toHaveBeenCalledExactlyOnceWith(canvas(), actual);
    for (const patch of [{ before: true }, { requestedEdits: defaultEdits() }, { url: 'stale' }, { maskReferenceEdits: defaultEdits() }]) {
      await report(1200, 800, { ...actual, ...patch });
    }
    expect(onReferenceRender).toHaveBeenCalledOnce();
    await render({ onColorPointerMove: vi.fn(), onClearColorReadout: vi.fn() });
    expect(preview().onRender).toBe(callback);
    await render({ reference: { ...props.reference, photo: photo('replacement') } });
    await report(1200, 800, actual, callback); expect(onReferenceRender).toHaveBeenCalledOnce();
  });

  it('routes hover positions with each visible frame and excludes pressed, secondary and panning pointers', async () => {
    const onColorPointerMove = vi.fn(); const onClearColorReadout = vi.fn();
    await render({ onColorPointerMove, onClearColorReadout });
    await pointer('pointermove', 140, 120);
    expect(onColorPointerMove).toHaveBeenLastCalledWith('reference', { x: 140, y: 120 }, frame());
    const active = container.querySelector<HTMLDivElement>('.reference-active-frame')!;
    const activeMove = async () => { await act(async () => active.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, isPrimary: true, clientX: 220, clientY: 180 }))); };
    await activeMove(); expect(onColorPointerMove).toHaveBeenLastCalledWith('active', { x: 220, y: 180 }, active);
    onColorPointerMove.mockClear(); onClearColorReadout.mockClear();
    await pointer('pointermove', 140, 120, { buttons: 1 }); await pointer('pointermove', 140, 120, { isPrimary: false });
    expect(onColorPointerMove).not.toHaveBeenCalled(); expect(onClearColorReadout).toHaveBeenCalledTimes(2);
    await click('放大参考照片'); await pointer('pointerdown'); await pointer('pointermove', 180, 160);
    expect(onColorPointerMove).not.toHaveBeenCalled();
    await pointer('pointercancel'); await render({ activePanning: true }); await activeMove(); expect(onColorPointerMove).not.toHaveBeenCalled();
  });

  it('clears color reads when either frame is left, pointers end unexpectedly, or the pair scrolls or receives a drag', async () => {
    const onClearColorReadout = vi.fn(); await render({ onClearColorReadout });
    const pair = container.querySelector('.reference-pair')!;
    for (const target of [frame(), container.querySelector('.reference-active-frame')!]) {
      for (const type of ['pointerout', 'pointerdown', 'pointercancel', 'lostpointercapture']) {
        onClearColorReadout.mockClear();
        await act(async () => target.dispatchEvent(new PointerEvent(type, { bubbles: true, isPrimary: true, pointerId: 1, relatedTarget: document.body })));
        expect(onClearColorReadout, type).toHaveBeenCalled();
      }
    }
    for (const type of ['scroll', 'dragstart', 'dragover', 'drop']) {
      onClearColorReadout.mockClear();
      await act(async () => pair.dispatchEvent(new Event(type, { bubbles: true })));
      expect(onClearColorReadout, type).toHaveBeenCalled();
    }
  });

  it('clears color reads on keyboard Fit, viewport changes, resize and layout changes without replacing the canvas', async () => {
    const onClearColorReadout = vi.fn(); await render({ onClearColorReadout }); const original = canvas(); const callback = preview().onRender;
    for (const label of ['参考照片适合窗口', '当前照片适合窗口', '放大参考照片']) {
      onClearColorReadout.mockClear(); await click(label); expect(onClearColorReadout, label).toHaveBeenCalled();
    }
    onClearColorReadout.mockClear(); await act(async () => resize(300, 220)); expect(onClearColorReadout).toHaveBeenCalled();
    onClearColorReadout.mockClear(); await render({ reference: { ...props.reference, layout: 'top-bottom' } }); expect(onClearColorReadout).toHaveBeenCalled();
    expect(canvas()).toBe(original); expect(preview().onRender).toBe(callback);
  });
});
