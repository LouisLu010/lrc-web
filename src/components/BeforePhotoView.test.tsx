// @vitest-environment happy-dom
import { act, createElement, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPhotoRecord } from '../lib/catalog';
import { defaultEdits } from '../lib/defaults';
import type { Photo } from '../types';
import type { PhotoCanvas, PhotoRenderSource } from './PhotoCanvas';
import { BeforePhotoView } from './BeforePhotoView';

type CanvasProps = ComponentProps<typeof PhotoCanvas>;
let props: CanvasProps;
vi.mock('./PhotoCanvas', () => ({ PhotoCanvas: (value: CanvasProps) => { props = value; return createElement('canvas'); } }));
let root: Root;
let container: HTMLDivElement;
let currentPhoto: Photo;
function makePhoto(id = 'a'): Photo { return { ...createPhotoRecord({ id, name: `${id}.jpg`, blob: null, source: 'same', thumbnail: '', width: 1200, height: 800, bytes: 1, mime: 'image/jpeg', importedAt: 1 }), url: 'same' }; }
function renderedSource(value = currentPhoto): PhotoRenderSource {
  const edits = value.beforeSettings ?? value.edits;
  return { photoId: value.id, url: value.url, baseEdits: value.edits, requestedEdits: edits, edits, before: !value.beforeSettings };
}
async function render(photo = currentPhoto, width = 800, height = 600) { currentPhoto = photo; await act(async () => root.render(createElement(BeforePhotoView, { photo, width, height }))); }
async function report(width: number, height: number, source = renderedSource(), handler = props.onRender!) { const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height; await act(async () => handler(canvas, source)); }
function positioner() { return container.querySelector<HTMLDivElement>('.before-photo-positioner')!; }
function aspect() { return parseFloat(positioner().style.aspectRatio); }

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div'); document.body.append(container); root = createRoot(container); currentPhoto = makePhoto();
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('BeforePhotoView', () => {
  it('uses default geometry semantics until a custom baseline is present', async () => {
    await render(); expect(props.before).toBe(true); expect(props.edits).toBeUndefined(); expect(props.maxDimension).toBe(1400);
    expect(container.querySelector('[aria-label="仅修改前：默认"]')).not.toBeNull();
    const settings = { ...defaultEdits(), rotation: 90, crop: { x: 0.1, y: 0.1, width: 0.3, height: 0.8 } };
    await render({ ...currentPhoto, beforeSettings: settings }); expect(props.before).toBe(false); expect(props.edits).toBe(settings);
    expect(container.querySelector('[aria-label="仅修改前：自定义设置"]')).not.toBeNull();
  });

  it('fits a tall or wide actual canvas independently of the After aspect', async () => {
    await render({ ...currentPhoto, beforeSettings: { ...defaultEdits(), rotation: 90 } });
    await report(250, 1000); expect(aspect()).toBe(0.25); expect(parseFloat(positioner().style.width)).toBe(143);
    await render(currentPhoto, 200, 400); expect(aspect()).toBe(0.25); expect(parseFloat(positioner().style.width)).toBe(93);
    await report(1000, 250); expect(aspect()).toBe(4); expect(parseFloat(positioner().style.width)).toBe(200);
  });

  it('keeps baseline aspect when only After changes and drops it when baseline geometry changes', async () => {
    const settings = { ...defaultEdits(), rotation: 90 }; await render({ ...currentPhoto, beforeSettings: settings }); await report(300, 1000);
    const callback = props.onRender; await render({ ...currentPhoto, edits: { ...currentPhoto.edits, exposure: 2 } });
    expect(props.onRender).toBe(callback); expect(aspect()).toBe(0.3);
    await render({ ...currentPhoto, beforeSettings: { ...settings, rotation: 0 } }); expect(aspect()).toBe(1.5);
    await report(1000, 300); expect(aspect()).toBeCloseTo(10 / 3);
  });

  it('ignores stale same-URL callbacks after switching photos or resetting the baseline', async () => {
    await render({ ...currentPhoto, beforeSettings: { ...defaultEdits(), rotation: 90 } }); const oldCallback = props.onRender!; const oldSource = renderedSource();
    await report(200, 1000); await render(makePhoto('b')); expect(aspect()).toBe(1.5); await report(1000, 500); expect(aspect()).toBe(2);
    await report(200, 1000, oldSource, oldCallback); expect(aspect()).toBe(2);
    await report(200, 1000, { ...renderedSource(), url: 'wrong' }); expect(aspect()).toBe(2);
    await report(0, 1000); expect(aspect()).toBe(2);
    await render({ ...currentPhoto, url: 'changed' }); expect(aspect()).toBe(1.5);
  });

  it('rejects old deferred baseline parameters and bounds a tiny available viewport', async () => {
    await render(currentPhoto, 0, 0); await report(100, 200, { ...renderedSource(), edits: defaultEdits() });
    expect(aspect()).toBe(1.5); expect(parseFloat(positioner().style.width)).toBe(1);
    await report(100, 200); expect(aspect()).toBe(0.5); expect(parseFloat(positioner().style.width)).toBe(0.5);
  });
});
