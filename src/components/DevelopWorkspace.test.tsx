// @vitest-environment happy-dom
import { act, createElement, useState, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPhotoRecord } from '../lib/catalog';
import { defaultEdits } from '../lib/defaults';
import { DEFAULT_RETOUCH_BRUSH } from '../lib/retouch';
import { createLocalMask } from '../lib/local-masks';
import type { Photo } from '../types';
import type { PhotoCanvas, PhotoRenderSource } from './PhotoCanvas';
import { DevelopWorkspace } from './DevelopWorkspace';
import type { DevelopReferenceControls } from './DevelopReferenceView';

type Props = ComponentProps<typeof DevelopWorkspace>;
type CanvasProps = ComponentProps<typeof PhotoCanvas>;
let instanceCount = 0;
const rendered = new Map<number, CanvasProps>();
vi.mock('./PhotoCanvas', () => ({ PhotoCanvas: function PreviewCanvas(props: CanvasProps) {
  const [instance] = useState(() => ++instanceCount); rendered.set(instance, props);
  return createElement('canvas', { 'data-instance': instance, 'data-photo': props.photo.id });
} }));

let root: Root;
let container: HTMLDivElement;
let props: Props;
const frames = new Map<Element, (width: number, height: number) => void>();
const captured = new Set<number>();
function makePhoto(id = 'a'): Photo {
  return { ...createPhotoRecord({ id, name: `${id}.jpg`, blob: null, source: 'shared-source', thumbnail: '', width: 1200, height: 800, bytes: 1, mime: 'image/jpeg', importedAt: 1 }), url: 'shared-source', edits: { ...defaultEdits(), exposure: 2, crop: { x: 0.1, y: 0.1, width: 0.8, height: 0.8 } } };
}
async function render(patch: Partial<Props> = {}) { props = { ...props, ...patch }; await act(async () => root.render(createElement(DevelopWorkspace, props))); }
function canvasProps(canvas: HTMLCanvasElement) { const result = rendered.get(Number(canvas.dataset.instance)); expect(result).toBeDefined(); return result!; }
function canvases() { return [...container.querySelectorAll<HTMLCanvasElement>('canvas')]; }
function button(label: string) { const target = container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`); expect(target).not.toBeNull(); return target!; }
function referenceControls(patch: Partial<DevelopReferenceControls> = {}): DevelopReferenceControls {
  return { photo: makePhoto('reference'), layout: 'left-right', locked: false, activeBefore: false, onLayoutChange: vi.fn(), onLockedChange: vi.fn(), onActiveBeforeChange: vi.fn(), onChoose: vi.fn(), onClear: vi.fn(), onAssign: vi.fn(), onActivate: vi.fn(), ...patch };
}
function renderSource(value: CanvasProps): PhotoRenderSource {
  const edits = value.edits ?? value.photo.edits;
  return { photoId: value.photo.id, url: value.photo.url, baseEdits: value.photo.edits, edits, requestedEdits: edits, before: value.before ?? false, maskReferenceEdits: value.maskReferenceEdits, requestedMaskReferenceEdits: value.maskReferenceEdits };
}
async function report(canvas: HTMLCanvasElement, width: number, height: number, actual = renderSource(canvasProps(canvas)), callback = canvasProps(canvas).onRender!) {
  canvas.width = width; canvas.height = height; await act(async () => callback(canvas, actual));
}
async function pointer(target: Element, type: string, clientX = 100, clientY = 100, options: PointerEventInit = {}) {
  await act(async () => target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, isPrimary: true, pointerId: 1, button: 0, clientX, clientY, ...options })));
}

function colorSampling() {
  const pending = new Map<number, FrameRequestCallback>(); let frameId = 0;
  const pixels = new WeakMap<HTMLCanvasElement, ImageData>();
  const rect = { left: 10, top: 20, width: 200, height: 100 } as DOMRect;
  vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => { const id = ++frameId; pending.set(id, callback); return id; }));
  vi.stubGlobal('cancelAnimationFrame', vi.fn((id: number) => pending.delete(id)));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    return { getImageData: () => pixels.get(this)! } as unknown as CanvasRenderingContext2D;
  });
  return {
    pending,
    frame(side: 'reference' | 'active') {
      const frame = container.querySelector<HTMLDivElement>(side === 'reference' ? '.reference-photo-frame' : '.reference-active-frame')!;
      frame.getBoundingClientRect = () => rect; return frame;
    },
    async capture(canvas: HTMLCanvasElement, color: [number, number, number]) {
      canvas.dataset.ready = 'true'; canvas.getBoundingClientRect = () => rect;
      pixels.set(canvas, { width: 2, height: 1, data: new Uint8ClampedArray([...color, 255, 0, 0, 255, 255]), colorSpace: 'srgb' } as ImageData);
      await report(canvas, 2, 1, { ...renderSource(canvasProps(canvas)), fullOutputSize: { width: 6000, height: 3000 } });
    },
    async flush() { const callbacks = [...pending.values()]; pending.clear(); await act(async () => callbacks.forEach(callback => callback(0))); },
  };
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class {
    private target: Element | null = null;
    constructor(private callback: ResizeObserverCallback) {}
    observe(target: Element) {
      this.target = target;
      const resize = (width: number, height: number) => this.callback([{ target, contentRect: { width, height } } as ResizeObserverEntry], this as unknown as ResizeObserver);
      frames.set(target, resize); resize(target.classList.contains('reference-active-frame') ? 400 : 800, target.classList.contains('reference-active-frame') ? 300 : 600);
    }
    disconnect() { if (this.target) frames.delete(this.target); }
  });
  vi.spyOn(HTMLElement.prototype, 'setPointerCapture').mockImplementation(id => { captured.add(id); });
  vi.spyOn(HTMLElement.prototype, 'hasPointerCapture').mockImplementation(id => captured.has(id));
  vi.spyOn(HTMLElement.prototype, 'releasePointerCapture').mockImplementation(id => { captured.delete(id); });
  container = document.createElement('div'); document.body.append(container); root = createRoot(container); instanceCount = 0; rendered.clear(); frames.clear(); captured.clear();
  props = { photo: makePhoto(), view: 'compare', onViewChange: vi.fn(), comparisonLayout: 'left-right', onComparisonLayoutChange: vi.fn(), comparisonMode: 'full', onComparisonModeChange: vi.fn(), canWrite: true, onCopyAfterToBefore: vi.fn(), onCopyBeforeToAfter: vi.fn(), onSwapBeforeAfter: vi.fn(), tool: 'adjust', cropRatio: 0, cropResetVersion: 0, maskId: null, onEdit: vi.fn(), onMetadata: vi.fn(), onRender: vi.fn(), onGrid: vi.fn(), onImport: vi.fn(), onUndo: vi.fn(), onRedo: vi.fn(), onToolDone: vi.fn(), retouchBrush: DEFAULT_RETOUCH_BRUSH, retouchSource: null, retouchSampling: false, retouchId: null, onRetouchSource: vi.fn(), onRetouchSampling: vi.fn(), onRetouchSelect: vi.fn() };
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('Develop Before comparison', () => {
  it('opts clipping into only visible After canvases, including Compare and Active Reference', async () => {
    const clipping = { shadows: true, highlights: false }; const onClippingChange = vi.fn();
    await render({ clipping, onClippingChange });
    expect(canvases().map(canvas => canvasProps(canvas).clipping)).toEqual([undefined, clipping]);
    expect(canvases().map(canvas => canvasProps(canvas).onClippingChange)).toEqual([undefined, onClippingChange]);
    await render({ view: 'before' }); expect(canvases().every(canvas => canvasProps(canvas).clipping === undefined)).toBe(true);
    await render({ view: 'reference', reference: referenceControls() });
    expect(canvases().map(canvas => canvasProps(canvas).clipping)).toEqual([undefined, clipping]);
    await render({ reference: referenceControls({ activeBefore: true }) }); expect(canvases().every(canvas => canvasProps(canvas).clipping === undefined)).toBe(true);
    for (const tool of ['mask', 'retouch', 'crop'] as const) {
      await render({ tool, reference: referenceControls() }); expect(canvases().every(canvas => canvasProps(canvas).clipping === undefined && canvasProps(canvas).onClippingChange === undefined)).toBe(true);
    }
    await render({ tool: 'adjust', view: 'after' }); expect(canvasProps(canvases()[0]).clipping).toBe(clipping);
  });

  it('preserves the legacy default render flag and current geometry rather than using initial history', async () => {
    await render(); const [before, after] = canvases().map(canvasProps);
    expect(before.photo).toBe(props.photo); expect(before.before).toBe(true); expect(before.edits).toBeUndefined(); expect(before.onRender).toEqual(expect.any(Function));
    expect(before.photo.edits.crop).not.toBeNull(); expect(before.photo.history[0].settings.crop).toBeNull();
    expect(after.photo).toBe(props.photo); expect(after.before).toBeUndefined(); expect(after.onRender).toEqual(expect.any(Function));
    expect(container.querySelector('[aria-label="修改前比较：默认"]')).not.toBeNull();
  });

  it('passes complete custom settings with pixel processing enabled and keeps histogram output on After', async () => {
    const beforeSettings = { ...defaultEdits(), exposure: -1, rotation: 90, crop: { x: 0.1, y: 0.2, width: 0.25, height: 0.7 } };
    beforeSettings.channelCurves.red = [{ x: 0, y: 0.1 }, { x: 1, y: 0.9 }];
    beforeSettings.retouches = [{ id: 'repair', mode: 'clone', points: [{ x: 0.4, y: 0.5 }], source: { x: 0.2, y: 0.5 }, radius: 0.03, feather: 50, opacity: 100 }];
    await render({ photo: { ...props.photo!, beforeSettings } }); const [before, after] = canvases().map(canvasProps);
    expect(before.edits).toBe(beforeSettings); expect(before.before).toBeUndefined(); expect(before.onRender).toEqual(expect.any(Function)); expect(before.maxDimension).toBe(1000);
    expect(after.edits).toBeUndefined(); expect(after.photo.edits).toBe(props.photo!.edits); expect(after.onRender).toEqual(expect.any(Function));
    expect(container.querySelector('[aria-label="修改前比较：自定义设置"]')).not.toBeNull(); expect(props.onEdit).not.toHaveBeenCalled();
  });

  it('remounts the baseline when resetting to the default without changing the After canvas', async () => {
    const photo = { ...props.photo!, beforeSettings: { ...defaultEdits(), exposure: -2 } }; await render({ photo });
    const [oldBefore, oldAfter] = canvases(); await render({ photo: { ...photo, beforeSettings: undefined } }); const [before, after] = canvases();
    expect(before).not.toBe(oldBefore); expect(after).toBe(oldAfter); expect(canvasProps(before).before).toBe(true); expect(canvasProps(before).edits).toBeUndefined();
  });

  it('isolates both canvases when switching photos with a shared image URL', async () => {
    const first = { ...makePhoto(), beforeSettings: { ...defaultEdits(), temperature: 40 } }; await render({ photo: first }); const [oldBefore, oldAfter] = canvases();
    const second = makePhoto('b'); await render({ photo: second }); const [before, after] = canvases();
    expect(before).not.toBe(oldBefore); expect(after).not.toBe(oldAfter); expect(canvasProps(before).photo).toBe(second); expect(canvasProps(before).before).toBe(true);
    await render({ photo: first }); expect(canvasProps(canvases()[0]).edits).toBe(first.beforeSettings); expect(canvasProps(canvases()[0]).before).toBeUndefined();
  });

  it('keeps a custom baseline out of the single-photo editing preview', async () => {
    await render({ photo: { ...props.photo!, beforeSettings: { ...defaultEdits(), exposure: -3 } }, view: 'after' });
    expect(canvases()).toHaveLength(1); const preview = canvasProps(canvases()[0]); expect(preview.edits).toBe(props.photo!.edits); expect(preview.before).toBeUndefined(); expect(preview.onRender).toBe(props.onRender);
  });

  it('keeps the crop tool on current edits even while the comparison toggle remains set', async () => {
    await render({ photo: { ...props.photo!, beforeSettings: { ...defaultEdits(), exposure: -3 } }, tool: 'crop' });
    expect(canvases()).toHaveLength(1); const preview = canvasProps(canvases()[0]); expect(preview.edits!.exposure).toBe(2); expect(preview.edits!.crop).toBeNull(); expect(preview.before).toBeUndefined();
  });

  it('preserves separate canvas and retouch identities until the active photo changes', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await render({ view: 'after', tool: 'retouch' });
    const firstCanvas = canvases()[0]; const firstOverlay = container.querySelector('.retouch-overlay');
    expect(firstOverlay).not.toBeNull(); expect(firstCanvas.parentElement).toBe(firstOverlay!.parentElement);
    await render({ photo: { ...props.photo!, rating: 3 } });
    expect(canvases()[0]).toBe(firstCanvas); expect(container.querySelector('.retouch-overlay')).toBe(firstOverlay);
    const second = makePhoto('b'); await render({ photo: second });
    expect(canvases()).toHaveLength(1); expect(container.querySelectorAll('.retouch-overlay')).toHaveLength(1);
    expect(canvases()[0]).not.toBe(firstCanvas); expect(container.querySelector('.retouch-overlay')).not.toBe(firstOverlay);
    expect(canvasProps(canvases()[0]).photo).toBe(second); expect(error).not.toHaveBeenCalled();
  });

  it('shows only the baseline with its own actual aspect and never sends it to the After histogram', async () => {
    const settings = { ...defaultEdits(), rotation: 90, crop: { x: 0, y: 0, width: 0.3, height: 1 } };
    await render({ view: 'before', photo: { ...props.photo!, beforeSettings: settings } });
    const preview = canvasProps(canvases()[0]); expect(canvases()).toHaveLength(1); expect(preview.edits).toBe(settings); expect(preview.before).toBe(false);
    const canvas = canvases()[0]; canvas.width = 240; canvas.height = 1200;
    await act(async () => preview.onRender!(canvas, { photoId: props.photo!.id, url: props.photo!.url, baseEdits: props.photo!.edits, requestedEdits: settings, edits: settings, before: false }));
    expect(parseFloat(container.querySelector<HTMLDivElement>('.before-photo-positioner')!.style.aspectRatio)).toBe(0.2);
    expect(props.onRender).not.toHaveBeenCalled(); expect(button('放大照片').disabled).toBe(true); expect(button('适合窗口').disabled).toBe(true);
    expect(container.querySelector('.image-positioner')).toBeNull();
  });

  it('changes complete comparison direction without remounting either image', async () => {
    await render(); const previous = canvases();
    await render({ comparisonLayout: 'top-bottom' });
    expect(container.querySelector('.comparison-top-bottom')).not.toBeNull(); expect(canvases()).toEqual(previous);
    await render({ comparisonLayout: 'left-right' }); expect(container.querySelector('.comparison-left-right')).not.toBeNull();
    expect(canvases()).toEqual(previous); expect(button('左右对比').getAttribute('aria-pressed')).toBe('true');
  });

  it('exposes three view controls and layout actions while keeping copy separate', async () => {
    await render({ view: 'after' });
    await act(async () => button('仅修改前').click()); expect(props.onViewChange).toHaveBeenLastCalledWith('before');
    await render({ view: 'before' }); await act(async () => button('仅修改前').click()); expect(props.onViewChange).toHaveBeenLastCalledWith('after');
    await act(async () => button('修改前后对比').click()); expect(props.onViewChange).toHaveBeenLastCalledWith('compare');
    await act(async () => button('上下对比').click()); expect(props.onComparisonLayoutChange).toHaveBeenLastCalledWith('top-bottom'); expect(props.onViewChange).toHaveBeenLastCalledWith('compare');
    await act(async () => button('将当前设置用作修改前').click()); expect(props.onCopyAfterToBefore).toHaveBeenCalledOnce();
    expect(props.onEdit).not.toHaveBeenCalled();
  });

  it('allows read-only view controls but disables baseline writes and empty-photo controls', async () => {
    await render({ canWrite: false }); expect(button('将当前设置用作修改前').disabled).toBe(true);
    await act(async () => button('将当前设置用作修改前').click()); expect(props.onCopyAfterToBefore).not.toHaveBeenCalled();
    expect(button('将修改前设置应用到当前照片').disabled).toBe(true);
    await act(async () => button('将修改前设置应用到当前照片').click()); expect(props.onCopyBeforeToAfter).not.toHaveBeenCalled();
    expect(button('交换修改前和修改后设置').disabled).toBe(true);
    await act(async () => button('交换修改前和修改后设置').click()); expect(props.onSwapBeforeAfter).not.toHaveBeenCalled();
    await act(async () => button('仅修改前').click()); expect(props.onViewChange).toHaveBeenCalledWith('before');
    await render({ photo: null }); expect(button('仅修改前').disabled).toBe(true); expect(button('修改前后对比').disabled).toBe(true);
    expect(container.querySelector('.before-comparison-toolbar')).toBeNull();
  });

  it('keeps the two copy directions separate and does not change the comparison viewport itself', async () => {
    await render({ comparisonLayout: 'top-bottom', comparisonMode: 'split' }); await act(async () => button('放大照片').click());
    const target = button('将修改前设置应用到当前照片'); expect(target.textContent).toBe('修改前 → 当前设置'); expect(target.title).toContain('可撤销');
    expect(target.parentElement?.getAttribute('aria-label')).toBe('复制修改前后设置'); expect(target.parentElement?.querySelectorAll('button')).toHaveLength(3);
    await act(async () => target.click()); expect(props.onCopyBeforeToAfter).toHaveBeenCalledOnce(); expect(props.onCopyAfterToBefore).not.toHaveBeenCalled();
    expect(props.onSwapBeforeAfter).not.toHaveBeenCalled();
    expect(props.onEdit).not.toHaveBeenCalled(); expect(props.onViewChange).not.toHaveBeenCalled(); expect(props.onComparisonLayoutChange).not.toHaveBeenCalled();
    expect(container.querySelector('.comparison-mode-split.comparison-top-bottom')!.getAttribute('data-zoom')).toBe('1.5');
  });

  it('keeps swapping distinct from copying without changing the comparison viewport', async () => {
    await render({ comparisonLayout: 'top-bottom', comparisonMode: 'split' }); await act(async () => button('放大照片').click());
    const previousCanvases = canvases(); const target = button('交换修改前和修改后设置');
    expect(target.textContent).toBe('交换'); expect(target.title).toContain('可撤销');
    expect(target.parentElement?.lastElementChild).toBe(target);
    await act(async () => target.click());
    expect(props.onSwapBeforeAfter).toHaveBeenCalledOnce(); expect(props.onCopyAfterToBefore).not.toHaveBeenCalled(); expect(props.onCopyBeforeToAfter).not.toHaveBeenCalled();
    expect(props.onEdit).not.toHaveBeenCalled(); expect(props.onViewChange).not.toHaveBeenCalled(); expect(props.onComparisonLayoutChange).not.toHaveBeenCalled(); expect(props.onComparisonModeChange).not.toHaveBeenCalled();
    expect(container.querySelector('.comparison-mode-split.comparison-top-bottom')!.getAttribute('data-zoom')).toBe('1.5'); expect(canvases()).toEqual(previousCanvases);
  });

  it('zooms both comparison images from Fit to 4× without changing canvas identity or callbacks', async () => {
    await render(); const originals = canvases(); const callbacks = originals.map(canvas => canvasProps(canvas).onRender);
    expect(button('放大照片').disabled).toBe(false); expect(button('缩小照片').disabled).toBe(true);
    for (let index = 0; index < 6; index++) await act(async () => button('放大照片').click());
    expect(container.querySelector('.comparison')!.getAttribute('data-zoom')).toBe('4'); expect(button('放大照片').disabled).toBe(true);
    expect(button('适合窗口').textContent).toBe('4×'); expect(button('适合窗口').title).toContain('不代表原始像素');
    expect(canvases()).toEqual(originals); expect(canvases().map(canvas => canvasProps(canvas).onRender)).toEqual(callbacks); expect(props.onRender).not.toHaveBeenCalled();
    await act(async () => button('适合窗口').click()); expect(container.querySelector('.comparison')!.getAttribute('data-zoom')).toBe('1');
    expect(container.querySelector('.comparison')!.getAttribute('data-pan-x')).toBe('0');
  });

  it('keeps comparison viewport through direction and split changes, but resets on photo or editing tool changes', async () => {
    await render(); await act(async () => button('放大照片').click()); await act(async () => button('放大照片').click());
    await render({ comparisonMode: 'split', comparisonLayout: 'top-bottom' }); expect(container.querySelector('.comparison-mode-split')!.getAttribute('data-zoom')).toBe('2');
    await act(async () => button('分屏对比').click()); expect(props.onComparisonModeChange).toHaveBeenCalledWith('full'); expect(props.onViewChange).toHaveBeenCalledWith('compare');
    await render({ photo: makePhoto('b') }); expect(container.querySelector('.comparison')!.getAttribute('data-zoom')).toBe('1');
    await act(async () => button('放大照片').click()); await render({ tool: 'crop' }); expect(container.querySelector('.comparison')).toBeNull();
    await render({ tool: 'adjust' }); expect(container.querySelector('.comparison')!.getAttribute('data-zoom')).toBe('1');
  });
});

describe('Develop Reference workspace', () => {
  it('enters Reference without invoking an edit and keeps its Before toggle local to Active', async () => {
    const reference = referenceControls(); await render({ reference, view: 'after' });
    await act(async () => button('参考视图').click()); expect(props.onViewChange).toHaveBeenLastCalledWith('reference');
    await render({ view: 'reference' });
    expect(container.querySelector('[aria-label="左右参考视图"]')).not.toBeNull();
    expect(button('参考视图').getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelector('.before-comparison-toolbar')).toBeNull();
    expect(canvases().map(canvas => canvasProps(canvas).photo.id)).toEqual(['reference', 'a']);
    await act(async () => button('仅修改前').click()); expect(reference.onActiveBeforeChange).toHaveBeenCalledExactlyOnceWith(true);
    expect(props.onViewChange).toHaveBeenCalledTimes(1); expect(props.onEdit).not.toHaveBeenCalled(); expect(props.onMetadata).not.toHaveBeenCalled();
    await render({ reference: { ...reference, activeBefore: true } });
    await act(async () => button('仅修改前').click()); expect(reference.onActiveBeforeChange).toHaveBeenLastCalledWith(false);
    await act(async () => button('修改前后对比').click()); expect(props.onViewChange).toHaveBeenLastCalledWith('compare');
    await act(async () => button('单张视图').click()); expect(props.onViewChange).toHaveBeenLastCalledWith('after');
  });

  it('retains the Reference canvas and viewport when Active changes, and resets only a replaced Reference', async () => {
    await render({ reference: referenceControls(), view: 'reference' });
    const originalReference = canvases()[0]; const originalActive = canvases()[1];
    await act(async () => button('放大参考照片').click()); await act(async () => button('放大当前照片').click());
    expect(container.querySelector('.reference-photo-frame')!.getAttribute('data-zoom')).toBe('1.5');
    expect(container.querySelector('.image-positioner')!.getAttribute('data-zoom')).toBe('1.5');
    await render({ photo: makePhoto('b') });
    expect(canvases()[0]).toBe(originalReference); expect(canvases()[1]).not.toBe(originalActive);
    expect(container.querySelector('.reference-photo-frame')!.getAttribute('data-zoom')).toBe('1.5');
    expect(container.querySelector('.image-positioner')!.getAttribute('data-zoom')).toBe('1');
    await act(async () => button('放大当前照片').click()); const currentActive = canvases()[1];
    await render({ reference: { ...props.reference!, photo: makePhoto('new-reference') } });
    expect(canvases()[0]).not.toBe(originalReference); expect(canvases()[1]).toBe(currentActive);
    expect(container.querySelector('.reference-photo-frame')!.getAttribute('data-zoom')).toBe('1');
    expect(container.querySelector('.image-positioner')!.getAttribute('data-zoom')).toBe('1.5');
  });

  it('measures the Active pane, follows its actual output ratio and reconnects measurement after leaving Reference', async () => {
    await render({ reference: referenceControls(), view: 'reference' });
    const positioner = container.querySelector<HTMLDivElement>('.image-positioner')!;
    expect(positioner.style.width).toBe('380px');
    const frame = container.querySelector<HTMLDivElement>('.reference-active-frame')!;
    expect(frames.has(frame)).toBe(true); expect(frames.has(container.querySelector('.photo-stage')!)).toBe(false);
    await report(canvases()[1], 100, 400); expect(positioner.style.width).toBe('70px'); expect(parseFloat(positioner.style.aspectRatio)).toBe(0.25);
    await act(async () => frames.get(frame)!(220, 220)); expect(positioner.style.width).toBe('50px');
    await render({ view: 'after' });
    expect(frames.has(frame)).toBe(false); expect(frames.has(container.querySelector('.photo-stage')!)).toBe(true);
    expect(container.querySelector<HTMLDivElement>('.image-positioner')!.style.width).toBe('760px');
  });

  it.each([false, true])('keeps %s custom Before pixels and all Reference pixels out of the After histogram', async custom => {
    const beforeSettings = custom ? { ...defaultEdits(), exposure: -3, rotation: 90 } : undefined;
    await render({ photo: { ...props.photo!, beforeSettings }, view: 'reference', reference: referenceControls({ activeBefore: true }) });
    const referenceCanvas = canvases()[0]; const activeCanvas = canvases()[1]; const preview = canvasProps(activeCanvas);
    expect(preview.edits).toBe(beforeSettings ?? props.photo!.edits); expect(preview.before).toBe(!custom);
    expect(container.querySelector('[aria-label="当前照片：修改前"]')).not.toBeNull();
    await report(referenceCanvas, 1000, 100); await report(activeCanvas, 100, 400);
    expect(props.onRender).not.toHaveBeenCalled(); expect(parseFloat(container.querySelector<HTMLDivElement>('.image-positioner')!.style.aspectRatio)).toBe(0.25);
    await act(async () => button('放大当前照片').click()); expect(container.querySelector('.image-positioner')!.getAttribute('data-zoom')).toBe('1.5');
    await render({ reference: { ...props.reference!, activeBefore: false } });
    await report(canvases()[1], 200, 100); expect(props.onRender).toHaveBeenCalledOnce();
    expect(canvasProps(canvases()[1]).edits).toBe(props.photo!.edits); expect(canvasProps(canvases()[1]).before).toBeUndefined();
  });

  it('rejects stale Active callbacks, mismatched render settings and callbacks from before a view change', async () => {
    await render({ reference: referenceControls(), view: 'reference' });
    const old = canvasProps(canvases()[1]); const original = canvases()[1];
    await render({ photo: makePhoto('b') }); const current = canvases()[1]; const actual = renderSource(canvasProps(current));
    await report(original, 100, 1000, renderSource(old), old.onRender!);
    for (const patch of [{ photoId: 'a' }, { url: 'old' }, { baseEdits: defaultEdits() }, { edits: defaultEdits() }, { requestedEdits: defaultEdits() }, { before: true }, { maskReferenceEdits: defaultEdits() }, { requestedMaskReferenceEdits: defaultEdits() }]) {
      await report(current, 100, 1000, { ...actual, ...patch });
    }
    await report(current, 0, 100); expect(props.onRender).not.toHaveBeenCalled();
    await report(current, 300, 100); expect(props.onRender).toHaveBeenCalledOnce();
    const previous = canvasProps(current); await render({ view: 'after' });
    await report(current, 100, 1000, actual, previous.onRender!); expect(props.onRender).toHaveBeenCalledTimes(1);
  });

  it('keeps Active zoom and its render callback stable through direction changes and reference edits', async () => {
    await render({ reference: referenceControls(), view: 'reference' });
    const originals = canvases(); const callback = canvasProps(originals[1]).onRender;
    await act(async () => button('放大当前照片').click());
    await render({ reference: { ...props.reference!, layout: 'top-bottom' } });
    expect(container.querySelector('[aria-label="上下参考视图"]')).not.toBeNull(); expect(canvases()).toEqual(originals);
    expect(container.querySelector('.image-positioner')!.getAttribute('data-zoom')).toBe('1.5'); expect(canvasProps(canvases()[1]).onRender).toBe(callback);
    const reference = props.reference!.photo!;
    await render({ reference: { ...props.reference!, photo: { ...reference, edits: { ...reference.edits, exposure: 3 } } } });
    expect(canvasProps(canvases()[0]).photo.edits.exposure).toBe(3); expect(canvases()[1]).toBe(originals[1]); expect(canvasProps(canvases()[1]).onRender).toBe(callback);
  });

  it('keeps retouch on Active in Reference, uses the same edit path, and hides its overlay during Before', async () => {
    await render({ reference: referenceControls(), view: 'reference', tool: 'retouch', retouchSource: { x: 0.1, y: 0.2 } });
    expect(canvases()).toHaveLength(2);
    const overlay = container.querySelector<HTMLDivElement>('.retouch-overlay')!;
    expect(overlay.closest('.reference-active-pane')).not.toBeNull(); expect(container.querySelector('.reference-photo-pane .retouch-overlay')).toBeNull();
    expect(canvasProps(canvases()[1]).edits!.crop).toBeNull(); expect(canvasProps(canvases()[1]).edits!.masks).toEqual([]);
    expect(button('放大当前照片').disabled).toBe(true); expect(button('放大参考照片').disabled).toBe(false);
    vi.spyOn(overlay, 'getBoundingClientRect').mockReturnValue({ left: 20, top: 30, width: 200, height: 100 } as DOMRect);
    await pointer(overlay, 'pointerdown', 60, 60); await pointer(overlay, 'pointermove', 100, 80); await pointer(overlay, 'pointerup', 100, 80);
    expect(props.onEdit).toHaveBeenCalledOnce();
    const [patch, , intent] = vi.mocked(props.onEdit).mock.calls[0];
    expect(patch.retouches![0].points[0]).toEqual({ x: 0.2, y: 0.3 }); expect(intent).toMatchObject({ kind: 'retouch-add' });
    await render({ reference: { ...props.reference!, activeBefore: true } }); expect(container.querySelector('.retouch-overlay')).toBeNull();
    expect(canvasProps(canvases()[1]).edits).toBe(props.photo!.edits);
    await render({ reference: { ...props.reference!, activeBefore: false } }); expect(container.querySelectorAll('.retouch-overlay')).toHaveLength(1);
    const done = [...container.querySelectorAll('button')].find(item => item.textContent === '完成修复')!;
    await act(async () => done.click()); expect(props.onToolDone).toHaveBeenCalledOnce(); expect(props.onViewChange).not.toHaveBeenCalled();
  });

  it('keeps mask strokes in Active pane coordinates and hides the overlay during Before', async () => {
    const mask = createLocalMask('brush'); const photo = { ...props.photo!, edits: { ...props.photo!.edits, masks: [mask] } };
    await render({ photo, reference: referenceControls(), view: 'reference', tool: 'mask', maskId: mask.id });
    const preview = canvasProps(canvases()[1]); expect(preview.maskReferenceEdits).toBe(photo.edits); expect(preview.edits!.crop).toBeNull();
    const overlay = container.querySelector<HTMLDivElement>('[aria-label="局部蒙版绘制区域"]')!;
    expect(overlay.closest('.reference-active-pane')).not.toBeNull(); expect(container.querySelector('.reference-photo-pane .mask-overlay')).toBeNull();
    vi.spyOn(overlay, 'getBoundingClientRect').mockReturnValue({ left: 20, top: 30, width: 200, height: 100 } as DOMRect);
    await pointer(overlay, 'pointerdown', 60, 60); await pointer(overlay, 'pointermove', 100, 80); await pointer(overlay, 'pointerup', 100, 80);
    expect(props.onEdit).toHaveBeenCalledOnce(); const [patch, , intent] = vi.mocked(props.onEdit).mock.calls[0];
    expect(patch.masks![0].strokes![0].points[0]).toEqual({ x: 0.2, y: 0.3 }); expect(intent).toMatchObject({ kind: 'mask-stroke', source: mask });
    await render({ reference: { ...props.reference!, activeBefore: true } });
    expect(container.querySelector('[aria-label="局部蒙版绘制区域"]')).toBeNull(); expect(canvasProps(canvases()[1]).maskReferenceEdits).toBeUndefined();
    await report(canvases()[1], 200, 100); expect(props.onRender).not.toHaveBeenCalled();
  });

  it.each(['layout', 'size', 'aspect', 'before', 'tool', 'photo'] as const)('releases Active pan capture when %s changes without moving Reference', async change => {
    await render({ reference: referenceControls(), view: 'reference' }); await act(async () => button('放大当前照片').click());
    const target = container.querySelector<HTMLDivElement>('.image-positioner')!;
    await pointer(target, 'pointerdown'); expect(captured.size).toBe(1);
    if (change === 'layout') await render({ reference: { ...props.reference!, layout: 'top-bottom' } });
    if (change === 'size') await act(async () => frames.get(container.querySelector('.reference-active-frame')!)!(300, 200));
    if (change === 'aspect') await report(canvases()[1], 100, 500);
    if (change === 'before') await render({ reference: { ...props.reference!, activeBefore: true } });
    if (change === 'tool') await render({ tool: 'retouch' });
    if (change === 'photo') await render({ photo: makePhoto('next') });
    expect(captured.size).toBe(0); expect(container.querySelector('.reference-photo-frame')!.getAttribute('data-pan-x')).toBe('0');
  });

  it('falls back to a single editing image for crop and supports read-only or empty reference slots', async () => {
    const reference = referenceControls({ photo: null }); await render({ reference, view: 'reference', canWrite: false });
    expect(canvases()).toHaveLength(1); expect(button('选择参考照片').disabled).toBe(false); expect(button('清除参考照片').disabled).toBe(true);
    await act(async () => button('选择参考照片').click()); expect(reference.onChoose).toHaveBeenCalledOnce();
    await render({ tool: 'crop' }); expect(container.querySelector('.reference-pair')).toBeNull(); expect(container.querySelector('.crop-outline')).not.toBeNull();
    await render({ photo: null, tool: 'adjust' }); expect(container.querySelector('.empty-workspace')).not.toBeNull(); expect(button('参考视图').disabled).toBe(true);
  });
});

describe('Reference color sampling integration', () => {
  it('samples both rendered panes at the hovered point without changing either render callback', async () => {
    const sampling = colorSampling(); const onColorReadout = vi.fn();
    await render({ view: 'reference', reference: referenceControls(), onColorReadout });
    const original = canvases(); const callbacks = original.map(canvas => canvasProps(canvas).onRender);
    await sampling.capture(original[0], [255, 0, 0]); await sampling.capture(original[1], [0, 255, 0]);
    await pointer(sampling.frame('reference'), 'pointermove', 30, 40); await sampling.flush();
    expect(onColorReadout).toHaveBeenLastCalledWith({ reference: { r: 255, g: 0, b: 0 }, active: { r: 0, g: 255, b: 0 }, hovered: 'reference', matched: true });
    await pointer(sampling.frame('active'), 'pointermove', 190, 40); await sampling.flush();
    expect(onColorReadout).toHaveBeenLastCalledWith({ reference: { r: 0, g: 0, b: 255 }, active: { r: 0, g: 0, b: 255 }, hovered: 'active', matched: true });
    const nextReadout = vi.fn(); await render({ onColorReadout: nextReadout, photo: { ...props.photo!, rating: 3 } });
    await pointer(sampling.frame('reference'), 'pointermove', 30, 40); await sampling.flush();
    expect(nextReadout).toHaveBeenLastCalledWith(expect.objectContaining({ reference: { r: 255, g: 0, b: 0 }, matched: true }));
    expect(canvases()).toEqual(original); expect(original.map(canvas => canvasProps(canvas).onRender)).toEqual(callbacks);
    expect(props.onRender).toHaveBeenCalledOnce();
  });

  it.each([false, true])('samples the %s custom Before branch while keeping it out of the After histogram', async custom => {
    const sampling = colorSampling(); const onColorReadout = vi.fn();
    await render({ view: 'reference', reference: referenceControls(), onColorReadout, photo: { ...props.photo!, beforeSettings: custom ? { ...defaultEdits(), exposure: -2 } : undefined } });
    const [referenceCanvas, oldActive] = canvases(); const after = canvasProps(oldActive); const oldSource = renderSource(after);
    await sampling.capture(referenceCanvas, [255, 0, 0]); await sampling.capture(oldActive, [0, 255, 0]);
    vi.mocked(props.onRender).mockClear(); await render({ reference: { ...props.reference!, activeBefore: true } });
    await report(oldActive, 2, 1, { ...oldSource, fullOutputSize: { width: 6000, height: 3000 } }, after.onRender!);
    await pointer(sampling.frame('reference'), 'pointermove', 30, 40); await sampling.flush();
    expect(onColorReadout).toHaveBeenLastCalledWith(expect.objectContaining({ reference: { r: 255, g: 0, b: 0 }, active: null, matched: false }));
    const active = canvases()[1]; const before = canvasProps(active);
    expect(before.before).toBe(!custom); expect(before.edits).toBe(custom ? props.photo!.beforeSettings : props.photo!.edits);
    await sampling.capture(active, [40, 50, 60]); await pointer(sampling.frame('active'), 'pointermove', 30, 40); await sampling.flush();
    expect(onColorReadout).toHaveBeenLastCalledWith({ reference: { r: 255, g: 0, b: 0 }, active: { r: 40, g: 50, b: 60 }, hovered: 'active', matched: true });
    expect(props.onRender).not.toHaveBeenCalled(); expect(canvases()[0]).toBe(referenceCanvas);
  });

  it.each(['mask', 'retouch'] as const)('disables reads during %s and restores the unchanged reference without another render', async tool => {
    const sampling = colorSampling(); const onColorReadout = vi.fn();
    await render({ view: 'reference', reference: referenceControls(), onColorReadout });
    const referenceCanvas = canvases()[0]; const referenceRender = canvasProps(referenceCanvas).onRender;
    await sampling.capture(referenceCanvas, [255, 0, 0]); await sampling.capture(canvases()[1], [0, 255, 0]);
    await render({ tool }); await pointer(sampling.frame('reference'), 'pointermove', 30, 40); await sampling.flush();
    expect(onColorReadout).toHaveBeenLastCalledWith(null);
    await render({ reference: { ...props.reference!, activeBefore: true } });
    await sampling.capture(canvases()[1], [20, 30, 40]); await pointer(sampling.frame('active'), 'pointermove', 30, 40); await sampling.flush();
    expect(onColorReadout).toHaveBeenLastCalledWith(null);
    await render({ tool: 'adjust' }); await pointer(sampling.frame('reference'), 'pointermove', 30, 40); await sampling.flush();
    expect(onColorReadout).toHaveBeenLastCalledWith(expect.objectContaining({ reference: { r: 255, g: 0, b: 0 } }));
    expect(canvases()[0]).toBe(referenceCanvas); expect(canvasProps(referenceCanvas).onRender).toBe(referenceRender);
  });

  it.each(['zoom', 'resize', 'layout', 'photo', 'leave-reference'] as const)('cancels a queued read on Active %s without accepting later stale pixels', async change => {
    const sampling = colorSampling(); const onColorReadout = vi.fn();
    await render({ view: 'reference', reference: referenceControls(), onColorReadout });
    const original = canvases(); const callbacks = original.map(canvas => canvasProps(canvas).onRender);
    await sampling.capture(original[0], [255, 0, 0]); await sampling.capture(original[1], [0, 255, 0]);
    await pointer(sampling.frame('active'), 'pointermove', 30, 40); expect(sampling.pending.size).toBe(1);
    if (change === 'zoom') await act(async () => button('放大当前照片').click());
    if (change === 'resize') await act(async () => frames.get(sampling.frame('active'))!(240, 200));
    if (change === 'layout') await render({ reference: { ...props.reference!, layout: 'top-bottom' } });
    if (change === 'photo') await render({ photo: makePhoto('replacement') });
    if (change === 'leave-reference') await render({ view: 'after' });
    expect(sampling.pending.size).toBe(0); await sampling.flush(); expect(onColorReadout).toHaveBeenLastCalledWith(null);
    if (change === 'zoom' || change === 'resize' || change === 'layout') {
      expect(canvases()).toEqual(original); expect(original.map(canvas => canvasProps(canvas).onRender)).toEqual(callbacks);
    }
  });
});
