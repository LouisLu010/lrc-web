// @vitest-environment happy-dom
import { act, createElement, useState, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPhotoRecord } from '../lib/catalog';
import { defaultEdits } from '../lib/defaults';
import { DEFAULT_RETOUCH_BRUSH } from '../lib/retouch';
import type { Photo } from '../types';
import type { PhotoCanvas } from './PhotoCanvas';
import { DevelopWorkspace } from './DevelopWorkspace';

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
function makePhoto(id = 'a'): Photo {
  return { ...createPhotoRecord({ id, name: `${id}.jpg`, blob: null, source: 'shared-source', thumbnail: '', width: 1200, height: 800, bytes: 1, mime: 'image/jpeg', importedAt: 1 }), url: 'shared-source', edits: { ...defaultEdits(), exposure: 2, crop: { x: 0.1, y: 0.1, width: 0.8, height: 0.8 } } };
}
async function render(patch: Partial<Props> = {}) { props = { ...props, ...patch }; await act(async () => root.render(createElement(DevelopWorkspace, props))); }
function canvasProps(canvas: HTMLCanvasElement) { const result = rendered.get(Number(canvas.dataset.instance)); expect(result).toBeDefined(); return result!; }
function canvases() { return [...container.querySelectorAll<HTMLCanvasElement>('canvas')]; }
function button(label: string) { const target = container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`); expect(target).not.toBeNull(); return target!; }

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { constructor(private callback: ResizeObserverCallback) {} observe(target: Element) { this.callback([{ target, contentRect: { width: 800, height: 600 } } as ResizeObserverEntry], this as unknown as ResizeObserver); } disconnect() {} });
  container = document.createElement('div'); document.body.append(container); root = createRoot(container); instanceCount = 0; rendered.clear();
  props = { photo: makePhoto(), view: 'compare', onViewChange: vi.fn(), comparisonLayout: 'left-right', onComparisonLayoutChange: vi.fn(), comparisonMode: 'full', onComparisonModeChange: vi.fn(), canWrite: true, onCopyAfterToBefore: vi.fn(), onCopyBeforeToAfter: vi.fn(), onSwapBeforeAfter: vi.fn(), tool: 'adjust', cropRatio: 0, cropResetVersion: 0, maskId: null, onEdit: vi.fn(), onMetadata: vi.fn(), onRender: vi.fn(), onGrid: vi.fn(), onImport: vi.fn(), onUndo: vi.fn(), onRedo: vi.fn(), onToolDone: vi.fn(), retouchBrush: DEFAULT_RETOUCH_BRUSH, retouchSource: null, retouchSampling: false, retouchId: null, onRetouchSource: vi.fn(), onRetouchSampling: vi.fn(), onRetouchSelect: vi.fn() };
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('Develop Before comparison', () => {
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
