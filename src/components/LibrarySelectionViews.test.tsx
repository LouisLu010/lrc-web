// @vitest-environment happy-dom
import { act, createElement, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { Photo, PhotoRecord } from '../types';
import { createPhotoRecord } from '../lib/catalog';
import { CompareWorkspace } from './CompareWorkspace';
import { LoupeWorkspace, SurveyWorkspace } from './LibrarySelectionViews';

vi.mock('./PhotoCanvas', () => ({ PhotoCanvas: ({ photo }: { photo: Photo }) => createElement('canvas', { 'aria-label': photo.name }) }));

let root: Root;
let container: HTMLDivElement;
let current: { photos: Photo[]; selectedIds: string[]; activeId: string | null };
let replacePhotos: (photos: Photo[]) => void;
let metadata: Mock<(id: string, patch: Partial<PhotoRecord>) => void>;
const captured = new Map<Element, number>();
const makePhotos = () => ['a', 'b', 'c', 'd'].map(id => ({ ...createPhotoRecord({ id, name: `${id}.jpg`, blob: new Blob(['image']), source: 'test', thumbnail: '', width: 400, height: 300, bytes: 1, mime: 'image/jpeg', importedAt: 1 }), url: 'test' }));

async function mount(view: 'compare' | 'survey' | 'loupe', initialIds = ['a']) {
  function Harness() {
    const [photos, setPhotos] = useState(makePhotos); const [selectedIds, setIds] = useState(initialIds); const [activeId, setActive] = useState<string | null>(initialIds[0] ?? null);
    current = { photos, selectedIds, activeId }; replacePhotos = setPhotos;
    const onMetadata = (id: string, patch: Partial<PhotoRecord>) => { metadata(id, patch); setPhotos(items => items.map(photo => photo.id === id ? { ...photo, ...patch } : photo)); };
    const Component = view === 'compare' ? CompareWorkspace : view === 'survey' ? SurveyWorkspace : LoupeWorkspace;
    return createElement(Component, { photos, selectedIds, activeId, onActivate: setActive, onSelectionChange: (ids: string[], id: string | null) => { setIds(ids); setActive(id); }, onMetadata });
  }
  await act(async () => root.render(createElement(Harness)));
}
function button(label: string) { const element = container.querySelector(`button[aria-label="${label}"]`); expect(element).not.toBeNull(); return element as HTMLButtonElement; }
async function click(label: string) { await act(async () => button(label).click()); }
function panel(side: 'select' | 'candidate') { return container.querySelector(`[data-testid="compare-${side}"]`)!; }
function viewport(side: 'select' | 'candidate') { return panel(side).querySelector('[data-testid="photo-viewport"]') as HTMLDivElement; }
async function choose(label: string, value: string) { const select = container.querySelector(`select[aria-label="${label}"]`) as HTMLSelectElement; await act(async () => { select.value = value; select.dispatchEvent(new Event('change', { bubbles: true })); }); }
async function key(value: string, target: EventTarget = window, init: KeyboardEventInit = {}) { await act(async () => { target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: value, ...init })); }); }
async function drag(element: Element, deltaX: number, deltaY: number) {
  await act(async () => element.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, button: 0, clientX: 200, clientY: 150 })));
  await act(async () => element.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 1, button: 0, clientX: 200 + deltaX, clientY: 150 + deltaY })));
  await act(async () => element.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1, button: 0 })));
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { callback: ResizeObserverCallback; constructor(callback: ResizeObserverCallback) { this.callback = callback; } observe(target: Element) { this.callback([{ target, contentRect: { width: 424, height: 324 } } as ResizeObserverEntry], this as unknown as ResizeObserver); } disconnect() {} });
  vi.spyOn(HTMLElement.prototype, 'setPointerCapture').mockImplementation(function (this: Element, id: number) { captured.set(this, id); });
  vi.spyOn(HTMLElement.prototype, 'hasPointerCapture').mockImplementation(function (this: Element, id: number) { return captured.get(this) === id; });
  vi.spyOn(HTMLElement.prototype, 'releasePointerCapture').mockImplementation(function (this: Element) { captured.delete(this); });
  container = document.createElement('div'); document.body.append(container); root = createRoot(container); metadata = vi.fn<(id: string, patch: Partial<PhotoRecord>) => void>();
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); captured.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('Compare workspace', () => {
  it('keeps the original candidate pool while syncing the displayed pair to selection', async () => {
    await mount('compare');
    expect(current.selectedIds).toEqual(['a', 'b']); expect(current.activeId).toBe('b');
    await click('下一张候选'); expect(current.selectedIds).toEqual(['a', 'c']);
    await click('下一张候选'); expect(current.selectedIds).toEqual(['a', 'd']);
    await click('下一张候选'); expect(current.selectedIds).toEqual(['a', 'b']);
    await click('交换选定与候选'); expect(current.selectedIds).toEqual(['b', 'a']);
    await click('提升候选为选定'); expect(current.selectedIds).toEqual(['a', 'b']);
    expect(container.textContent).toContain('4 张参与比较');
  });
  it('keeps zoom and panning linked until unlocked and can synchronize the active side', async () => {
    await mount('compare'); await choose('选定照片缩放', '2');
    expect(viewport('select').dataset.zoom).toBe('2'); expect(viewport('candidate').dataset.zoom).toBe('2');
    await drag(viewport('select'), 100, 50);
    expect(viewport('select').dataset.panX).toBe('0.5'); expect(viewport('candidate').dataset.panX).toBe('0.5');
    await click('锁定缩放与平移'); await choose('候选照片缩放', '3');
    expect(viewport('select').dataset.zoom).toBe('2'); expect(viewport('candidate').dataset.zoom).toBe('3');
    await drag(viewport('candidate'), -1000, 1000);
    expect(viewport('candidate').dataset.panX).toBe('-1'); expect(viewport('candidate').dataset.panY).toBe('1'); expect(viewport('select').dataset.panX).toBe('0.5');
    await click('同步缩放与平移'); expect(viewport('select').dataset.zoom).toBe('3'); expect(viewport('select').dataset.panX).toBe('-1');
    await choose('候选照片缩放', '1'); expect(viewport('candidate').dataset.panX).toBe('0');
  });
  it('handles arrow shortcuts before global navigation and leaves fields and modals alone', async () => {
    await mount('compare'); const global = vi.fn(); window.addEventListener('keydown', global);
    try {
      await key('ArrowRight'); expect(current.selectedIds).toEqual(['a', 'c']); expect(global).not.toHaveBeenCalled();
      await key('ArrowUp'); expect(current.selectedIds).toEqual(['c', 'd']);
      await key('ArrowDown'); expect(current.selectedIds).toEqual(['d', 'c']);
      await key('ArrowLeft', container.querySelector('select')!); expect(current.selectedIds).toEqual(['d', 'c']);
      await key('ArrowRight', window, { ctrlKey: true }); expect(current.selectedIds).toEqual(['d', 'c']);
      const dialog = document.createElement('dialog'); dialog.open = true; document.body.append(dialog);
      await key('ArrowRight'); expect(current.selectedIds).toEqual(['d', 'c']); dialog.remove();
    } finally { window.removeEventListener('keydown', global); }
  });
  it('repairs removed photos and remains stable when the candidate pool becomes empty', async () => {
    await mount('compare');
    await act(async () => replacePhotos(current.photos.filter(photo => photo.id !== 'a')));
    expect(current.selectedIds).toEqual(['b', 'c']); expect(panel('select').getAttribute('data-photo-id')).toBe('b');
    await act(async () => replacePhotos(current.photos.filter(photo => photo.id === 'b')));
    expect(current.selectedIds).toEqual(['b']); expect(container.textContent).toContain('至少需要两张照片');
    await act(async () => replacePhotos([])); expect(current.selectedIds).toEqual([]); expect(current.activeId).toBeNull();
  });
  it('restores the original candidate pool after filters temporarily hide all but the select', async () => {
    await mount('compare'); const all = current.photos;
    await act(async () => replacePhotos(all.filter(photo => photo.id === 'a')));
    expect(current.selectedIds).toEqual(['a']);
    await act(async () => replacePhotos(all));
    expect(current.selectedIds).toEqual(['a', 'b']); expect(container.textContent).toContain('4 张参与比较');
    await click('下一张候选'); expect(current.selectedIds).toEqual(['a', 'c']);
    await act(async () => replacePhotos([])); expect(current.selectedIds).toEqual([]);
    await act(async () => replacePhotos(all)); expect(current.selectedIds).toEqual(['a', 'b']);
  });
  it('writes ratings, flags and colors to the matching photo', async () => {
    await mount('compare');
    expect(container.querySelector<HTMLSelectElement>('select[aria-label="候选照片颜色标签"]')!.value).toBe('none');
    await act(async () => (panel('candidate').querySelector('[aria-label="评为 4 星"]') as HTMLButtonElement).click());
    await click('留用 b.jpg'); await choose('候选照片颜色标签', 'red');
    expect(metadata.mock.calls).toEqual([['b', { rating: 4 }], ['b', { flag: 'picked' }], ['b', { color: 'red' }]]);
    expect(current.photos[1]).toMatchObject({ rating: 4, flag: 'picked', color: 'red' });
    await choose('候选照片颜色标签', 'none');
    expect(current.photos[1].color).toBe('none');
    expect(metadata).toHaveBeenLastCalledWith('b', { color: 'none' });
  });
});

describe('Survey and Loupe workspaces', () => {
  it('removes survey selections without touching catalog photos or metadata and navigates the remaining selection', async () => {
    await mount('survey', ['a', 'b', 'c']); const original = current.photos;
    await click('从筛选视图移除 a.jpg');
    expect(current.selectedIds).toEqual(['b', 'c']); expect(current.activeId).toBe('b'); expect(current.photos).toBe(original); expect(metadata).not.toHaveBeenCalled();
    await key('ArrowRight'); expect(current.activeId).toBe('c'); expect(current.selectedIds).toEqual(['b', 'c']);
    await key('ArrowRight'); expect(current.activeId).toBe('b');
    await click('从筛选视图移除 b.jpg'); await click('从筛选视图移除 c.jpg');
    expect(current.activeId).toBeNull(); expect(current.photos).toHaveLength(4); expect(container.querySelectorAll('[data-testid="survey-item"]')).toHaveLength(0);
    await key('ArrowLeft'); expect(current.activeId).toBeNull();
  });
  it('updates only the active survey photo and retains the whole selected group', async () => {
    await mount('survey', ['a', 'b']); await click('排除 b.jpg');
    expect(current.photos[1].flag).toBe('rejected'); expect(current.activeId).toBe('b'); expect(current.selectedIds).toEqual(['a', 'b']);
  });
  it('resets loupe zoom when moving to another photo and synchronizes export selection', async () => {
    await mount('loupe'); await choose('单张照片缩放', '3');
    expect(container.querySelector<HTMLElement>('[data-testid="photo-viewport"]')!.dataset.zoom).toBe('3');
    await click('下一张照片'); expect(current.selectedIds).toEqual(['b']);
    expect(container.querySelector<HTMLElement>('[data-testid="photo-viewport"]')!.dataset.zoom).toBe('1');
    await click('上一张照片'); expect(current.activeId).toBe('a');
  });
  it('navigates a multi-selection in loupe without collapsing the selection', async () => {
    await mount('loupe', ['a', 'c']); await key('ArrowRight');
    expect(current.activeId).toBe('c'); expect(current.selectedIds).toEqual(['a', 'c']);
    await key('ArrowRight'); expect(current.activeId).toBe('a');
  });
});
