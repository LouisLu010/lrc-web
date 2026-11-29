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

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { constructor(private callback: ResizeObserverCallback) {} observe(target: Element) { this.callback([{ target, contentRect: { width: 800, height: 600 } } as ResizeObserverEntry], this as unknown as ResizeObserver); } disconnect() {} });
  container = document.createElement('div'); document.body.append(container); root = createRoot(container); instanceCount = 0; rendered.clear();
  props = { photo: makePhoto(), compare: true, onCompare: vi.fn(), tool: 'adjust', cropRatio: 0, cropResetVersion: 0, maskId: null, onEdit: vi.fn(), onMetadata: vi.fn(), onRender: vi.fn(), onGrid: vi.fn(), onImport: vi.fn(), onUndo: vi.fn(), onRedo: vi.fn(), onToolDone: vi.fn(), retouchBrush: DEFAULT_RETOUCH_BRUSH, retouchSource: null, retouchSampling: false, retouchId: null, onRetouchSource: vi.fn(), onRetouchSampling: vi.fn(), onRetouchSelect: vi.fn() };
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('Develop Before comparison', () => {
  it('preserves the legacy default render flag and current geometry rather than using initial history', async () => {
    await render(); const [before, after] = canvases().map(canvasProps);
    expect(before.photo).toBe(props.photo); expect(before.before).toBe(true); expect(before.edits).toBeUndefined(); expect(before.onRender).toBeUndefined();
    expect(before.photo.edits.crop).not.toBeNull(); expect(before.photo.history[0].settings.crop).toBeNull();
    expect(after.photo).toBe(props.photo); expect(after.before).toBeUndefined(); expect(after.onRender).toBe(props.onRender);
    expect(container.querySelector('[aria-label="修改前比较：默认"]')).not.toBeNull();
  });

  it('passes complete custom settings with pixel processing enabled and keeps histogram output on After', async () => {
    const beforeSettings = { ...defaultEdits(), exposure: -1, rotation: 90, crop: { x: 0.1, y: 0.2, width: 0.25, height: 0.7 } };
    beforeSettings.channelCurves.red = [{ x: 0, y: 0.1 }, { x: 1, y: 0.9 }];
    beforeSettings.retouches = [{ id: 'repair', mode: 'clone', points: [{ x: 0.4, y: 0.5 }], source: { x: 0.2, y: 0.5 }, radius: 0.03, feather: 50, opacity: 100 }];
    await render({ photo: { ...props.photo!, beforeSettings } }); const [before, after] = canvases().map(canvasProps);
    expect(before.edits).toBe(beforeSettings); expect(before.before).toBeUndefined(); expect(before.onRender).toBeUndefined(); expect(before.maxDimension).toBe(1000);
    expect(after.edits).toBeUndefined(); expect(after.photo.edits).toBe(props.photo!.edits); expect(after.onRender).toBe(props.onRender);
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
    await render({ photo: { ...props.photo!, beforeSettings: { ...defaultEdits(), exposure: -3 } }, compare: false });
    expect(canvases()).toHaveLength(1); const preview = canvasProps(canvases()[0]); expect(preview.edits).toBe(props.photo!.edits); expect(preview.before).toBeUndefined(); expect(preview.onRender).toBe(props.onRender);
  });

  it('keeps the crop tool on current edits even while the comparison toggle remains set', async () => {
    await render({ photo: { ...props.photo!, beforeSettings: { ...defaultEdits(), exposure: -3 } }, tool: 'crop' });
    expect(canvases()).toHaveLength(1); const preview = canvasProps(canvases()[0]); expect(preview.edits!.exposure).toBe(2); expect(preview.edits!.crop).toBeNull(); expect(preview.before).toBeUndefined();
  });

  it('preserves separate canvas and retouch identities until the active photo changes', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await render({ compare: false, tool: 'retouch' });
    const firstCanvas = canvases()[0]; const firstOverlay = container.querySelector('.retouch-overlay');
    expect(firstOverlay).not.toBeNull(); expect(firstCanvas.parentElement).toBe(firstOverlay!.parentElement);
    await render({ photo: { ...props.photo!, rating: 3 } });
    expect(canvases()[0]).toBe(firstCanvas); expect(container.querySelector('.retouch-overlay')).toBe(firstOverlay);
    const second = makePhoto('b'); await render({ photo: second });
    expect(canvases()).toHaveLength(1); expect(container.querySelectorAll('.retouch-overlay')).toHaveLength(1);
    expect(canvases()[0]).not.toBe(firstCanvas); expect(container.querySelector('.retouch-overlay')).not.toBe(firstOverlay);
    expect(canvasProps(canvases()[0]).photo).toBe(second); expect(error).not.toHaveBeenCalled();
  });
});
