// @vitest-environment happy-dom
import { act, createElement, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPhotoRecord } from '../lib/catalog';
import { PHOTO_DRAG_TYPE } from '../lib/photo-drag';
import type { Photo } from '../types';
import { Filmstrip } from './Filmstrip';

vi.mock('./PhotoCanvas', () => ({ PhotoCanvas: ({ photo }: { photo: Photo }) => createElement('canvas', { 'aria-label': photo.name }) }));
let root: Root; let container: HTMLDivElement; let props: ComponentProps<typeof Filmstrip>;
function button(label: string) { const result = container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`); expect(result).not.toBeNull(); return result!; }
async function render(patch: Partial<typeof props> = {}) { props = { ...props, ...patch }; await act(async () => root.render(createElement(Filmstrip, props))); }

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); container = document.createElement('div'); document.body.append(container); root = createRoot(container);
  const photos = ['a', 'b'].map(id => ({ ...createPhotoRecord({ id, name: `${id}.jpg`, blob: null, source: 'test', thumbnail: '', width: 400, height: 300, bytes: 1, mime: 'image/jpeg' }), url: 'test' }));
  props = { photos, activeId: 'a', selectedIds: ['a', 'b'], collectionName: '所有照片', onSelect: vi.fn(), onPrevious: vi.fn(), onNext: vi.fn(), onImport: vi.fn(), onSync: vi.fn(), onDelete: vi.fn(), onAddToAlbum: vi.fn(), autoSync: true, showAutoSync: true, canEdit: true, onAutoSync: vi.fn(), referenceId: 'b', onSetReference: vi.fn() };
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('Filmstrip reference actions', () => {
  it('keeps reference buttons outside photo buttons and changes no selection or sync state', async () => {
    await render(); const reference = button('设为参考照片：b.jpg');
    expect(reference.getAttribute('aria-pressed')).toBe('true'); expect(reference.parentElement?.closest('button')).toBeNull();
    await act(async () => reference.click()); expect(props.onSetReference).toHaveBeenCalledExactlyOnceWith('b'); expect(props.onSelect).not.toHaveBeenCalled(); expect(props.onAutoSync).not.toHaveBeenCalled();
    expect(container.querySelectorAll('.filmstrip-photo.selected')).toHaveLength(2);
  });
  it('preserves modified thumbnail selection and view-only reference access in read-only mode', async () => {
    await render({ canEdit: false }); await act(async () => button('切换到 b.jpg').dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true, shiftKey: true })));
    expect(props.onSelect).toHaveBeenCalledExactlyOnceWith('b', true, true);
    expect(button('设为参考照片：b.jpg').disabled).toBe(false); expect(container.querySelector<HTMLButtonElement>('[role="switch"]')!.disabled).toBe(true);
  });
  it('drags only an internal photo ID and leaves activation for the drop destination', async () => {
    await render(); const transfer = { setData: vi.fn(), effectAllowed: 'none' }; const event = new Event('dragstart', { bubbles: true, cancelable: true }); Object.defineProperty(event, 'dataTransfer', { value: transfer });
    await act(async () => button('切换到 b.jpg').dispatchEvent(event));
    expect(transfer.setData).toHaveBeenCalledExactlyOnceWith(PHOTO_DRAG_TYPE, 'b'); expect(transfer.effectAllowed).toBe('copy'); expect(props.onSelect).not.toHaveBeenCalled();
    await render({ onSetReference: undefined }); expect(container.querySelector('.filmstrip-reference')).toBeNull(); expect(button('切换到 b.jpg').getAttribute('draggable')).toBe('false');
  });
});
