// @vitest-environment happy-dom
import { act, createElement, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPhotoRecord } from '../lib/catalog';
import type { Photo } from '../types';
import { ReferencePhotoDialog } from './ReferencePhotoDialog';

vi.mock('./PhotoCanvas', () => ({ PhotoCanvas: ({ photo }: { photo: Photo }) => createElement('canvas', { 'aria-label': photo.name }) }));
let root: Root; let container: HTMLDivElement; let props: ComponentProps<typeof ReferencePhotoDialog>;
async function render(patch: Partial<typeof props> = {}) { props = { ...props, ...patch }; await act(async () => root.render(createElement(ReferencePhotoDialog, props))); }
async function search(text: string) { const input = container.querySelector('input')!; await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text); input.dispatchEvent(new Event('input', { bubbles: true })); }); }
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.spyOn(HTMLDialogElement.prototype, 'showModal').mockImplementation(function (this: HTMLDialogElement) { this.open = true; }); vi.spyOn(HTMLDialogElement.prototype, 'close').mockImplementation(() => {});
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
  const photos = ['a', 'b'].map(id => ({ ...createPhotoRecord({ id, name: `${id}.JPG`, blob: null, source: 'test', thumbnail: '', width: 400, height: 300, bytes: 1, mime: 'image/jpeg' }), url: 'test' }));
  props = { photos, referenceId: 'b', onSelect: vi.fn(() => true), onClose: vi.fn() };
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('Reference photo picker', () => {
  it('lists the catalog, identifies the reference and closes only after a successful assignment', async () => {
    await render(); const options = container.querySelectorAll<HTMLButtonElement>('.reference-photo-options button'); expect(options).toHaveLength(2); expect(options[1].getAttribute('aria-pressed')).toBe('true');
    await act(async () => options[0].click()); expect(props.onSelect).toHaveBeenCalledExactlyOnceWith('a'); expect(props.onClose).toHaveBeenCalledOnce();
  });
  it('searches filenames and copy names without changing the catalog or reference', async () => {
    await render({ photos: [{ ...props.photos[0], copyName: 'Warm copy' }, props.photos[1]] }); await search('warm');
    expect(container.querySelectorAll('.reference-photo-options button')).toHaveLength(1); expect(container.querySelector('.reference-photo-options')!.textContent).toContain('Warm copy');
    await search('  B.jpg  '); expect(container.querySelector('.reference-photo-options')!.textContent).toBe('b.JPG'); expect(props.onSelect).not.toHaveBeenCalled();
    await search('missing'); expect(container.textContent).toContain('没有匹配的照片');
  });
  it('keeps the picker open after a stale assignment and handles an empty catalog', async () => {
    await render({ onSelect: vi.fn(() => false) }); await act(async () => container.querySelector<HTMLButtonElement>('.reference-photo-options button')!.click());
    expect(container.querySelector('[role="alert"]')!.textContent).toContain('已不在目录中'); expect(props.onClose).not.toHaveBeenCalled();
    await render({ photos: [] }); expect(container.textContent).toContain('请先导入');
    const cancel = [...container.querySelectorAll('button')].find(item => item.textContent === '取消')!; await act(async () => cancel.click()); expect(props.onClose).toHaveBeenCalledOnce();
  });
});
