// @vitest-environment happy-dom
import { act, createElement, useState, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPhotoRecord } from '../lib/catalog';
import { INITIAL_FILTER } from '../lib/library';
import type { Photo } from '../types';
import { LibraryWorkspace } from './LibraryWorkspace';

vi.mock('./PhotoCanvas', () => ({ PhotoCanvas: ({ photo }: { photo: Photo }) => createElement('canvas', { 'aria-label': photo.name }) }));
vi.mock('./Inspector', () => ({ COLOR_LABELS: [{ value: 'none', name: '无', color: 'transparent' }] }));
vi.mock('./CompareWorkspace', () => ({ CompareWorkspace: () => createElement('div', { 'data-testid': 'compare-workspace' }) }));
vi.mock('./LibrarySelectionViews', () => ({
  LoupeWorkspace: () => createElement('div', { 'data-testid': 'loupe-workspace' }),
  SurveyWorkspace: () => createElement('div', { 'data-testid': 'survey-workspace' }),
}));

type Props = ComponentProps<typeof LibraryWorkspace>;
let root: Root;
let container: HTMLDivElement;
let current: { selectedIds: string[]; activeId: string | null };
const onSelect = vi.fn<Props['onSelect']>();
const onActivate = vi.fn<Props['onActivate']>();
const onOpen = vi.fn<Props['onOpen']>();
const onUndo = vi.fn<Props['onUndo']>();
const onRedo = vi.fn<Props['onRedo']>();

function makePhotos(): Photo[] {
  return ['a', 'b', 'c'].map(id => ({ ...createPhotoRecord({ id, name: `${id}.jpg`, blob: null, source: 'test', thumbnail: '', width: 400, height: 300, bytes: 1, mime: 'image/jpeg', importedAt: 1 }), url: 'test' }));
}

async function mount(overrides: Partial<Props> = {}) {
  function Harness() {
    const [selectedIds, setIds] = useState(overrides.selectedIds ?? ['a', 'b']);
    const [activeId, setActive] = useState<string | null>(overrides.activeId === undefined ? 'a' : overrides.activeId);
    current = { selectedIds, activeId };
    return createElement(LibraryWorkspace, {
      view: 'grid', onView: vi.fn(), photos: makePhotos(), filter: INITIAL_FILTER, onFilter: vi.fn(), onMetadata: vi.fn(),
      onImport: vi.fn(), onSelectAll: vi.fn(), onClearFilter: vi.fn(), onSelectionChange: vi.fn(),
      onOpen, onUndo, onRedo, canUndo: true, canRedo: true, ...overrides, selectedIds, activeId,
      onActivate: id => { onActivate(id); setActive(id); },
      onSelect: (id, multiple, range) => {
        onSelect(id, multiple, range);
        if (!multiple && !range) { setIds([id]); setActive(id); }
      },
    });
  }
  await act(async () => root.render(createElement(Harness)));
}

function button(label: string) {
  const element = [...container.querySelectorAll<HTMLButtonElement>('button')].find(item => item.getAttribute('aria-label') === label || item.textContent === label);
  expect(element).toBeDefined(); return element!;
}
function card(id: string) { return button(`查看 ${id}.jpg`).closest('article')!; }
async function click(label: string, modifiers?: MouseEventInit) {
  await act(async () => {
    const target = button(label);
    if (modifiers) target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...modifiers }));
    else target.click();
  });
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
  vi.clearAllMocks();
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

describe('Library grid selection', () => {
  it('sets a grid reference without changing the selected batch or active photo', async () => {
    const onSetReference = vi.fn(); const onOpenReference = vi.fn();
    await mount({ referenceId: 'c', onSetReference, onOpenReference });
    await click('设为参考照片：c.jpg'); expect(onSetReference).toHaveBeenCalledExactlyOnceWith('c');
    expect(button('设为参考照片：c.jpg').getAttribute('aria-pressed')).toBe('true');
    expect(current).toEqual({ selectedIds: ['a', 'b'], activeId: 'a' }); expect(onActivate).not.toHaveBeenCalled(); expect(onSelect).not.toHaveBeenCalled();
    await click('在参考视图中打开'); expect(onOpenReference).toHaveBeenCalledOnce(); expect(onOpen).not.toHaveBeenCalled();
  });

  it('disables the Reference opener when there is no active photo', async () => {
    const onOpenReference = vi.fn(); await mount({ activeId: null, onOpenReference });
    expect(button('在参考视图中打开').disabled).toBe(true); await click('在参考视图中打开'); expect(onOpenReference).not.toHaveBeenCalled();
  });

  it('activates an already-selected thumbnail without collapsing the selected group', async () => {
    await mount(); await click('查看 b.jpg');
    expect(onActivate).toHaveBeenCalledExactlyOnceWith('b'); expect(onSelect).not.toHaveBeenCalled();
    expect(current).toEqual({ selectedIds: ['a', 'b'], activeId: 'b' });
    expect(card('a').classList.contains('selected')).toBe(true); expect(card('a').classList.contains('current')).toBe(false);
    expect(card('b').classList.contains('selected')).toBe(true); expect(card('b').classList.contains('current')).toBe(true);
    expect(container.querySelector('.library-footer')!.textContent).toContain('已选择 2 张');
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('selects only an unselected thumbnail on an ordinary click', async () => {
    await mount(); await click('查看 c.jpg');
    expect(onSelect).toHaveBeenCalledExactlyOnceWith('c', false, false); expect(onActivate).not.toHaveBeenCalled();
    expect(current).toEqual({ selectedIds: ['c'], activeId: 'c' });
    expect(container.querySelectorAll('.photo-card.selected')).toHaveLength(1);
    expect(card('c').classList.contains('current')).toBe(true);
  });

  it.each([
    ['Ctrl on a selected photo', 'b', { ctrlKey: true }, true, false],
    ['Ctrl on an unselected photo', 'c', { ctrlKey: true }, true, false],
    ['Command on a selected photo', 'b', { metaKey: true }, true, false],
    ['Command on an unselected photo', 'c', { metaKey: true }, true, false],
    ['Shift on a selected photo', 'b', { shiftKey: true }, false, true],
    ['Shift on an unselected photo', 'c', { shiftKey: true }, false, true],
    ['Ctrl and Shift', 'b', { ctrlKey: true, shiftKey: true }, true, true],
    ['Command and Shift', 'c', { metaKey: true, shiftKey: true }, true, true],
  ] as const)('preserves selection-handler semantics for %s', async (_name, id, modifiers, multiple, range) => {
    await mount(); await click(`查看 ${id}.jpg`, modifiers);
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(id, multiple, range); expect(onActivate).not.toHaveBeenCalled();
    expect(onOpen).not.toHaveBeenCalled();
  });

  it.each(['b', 'c'])('keeps the selection checkbox as an explicit toggle for %s', async id => {
    await mount(); await click(`选择 ${id}.jpg`);
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(id, true, false); expect(onActivate).not.toHaveBeenCalled();
    expect(onOpen).not.toHaveBeenCalled();
  });
});

describe('Library edit navigation and history', () => {
  it.each([
    [false, false], [true, false], [false, true], [true, true],
  ])('enables Undo=%s and Redo=%s independently', async (canUndo, canRedo) => {
    await mount({ canUndo, canRedo });
    expect(button('撤销').disabled).toBe(!canUndo); expect(button('重做').disabled).toBe(!canRedo);
    await click('撤销'); await click('重做');
    expect(onUndo).toHaveBeenCalledTimes(Number(canUndo)); expect(onRedo).toHaveBeenCalledTimes(Number(canRedo));
    expect(current).toEqual({ selectedIds: ['a', 'b'], activeId: 'a' });
  });

  it('opens the double-clicked photo for developing', async () => {
    await mount();
    await act(async () => button('查看 b.jpg').dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true })));
    expect(onOpen).toHaveBeenCalledExactlyOnceWith('b');
  });

  it('opens a focused thumbnail with Enter while leaving other keys to native navigation', async () => {
    await mount();
    await act(async () => button('查看 c.jpg').dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' })));
    expect(onOpen).toHaveBeenCalledExactlyOnceWith('c');
    for (const key of [' ', 'ArrowRight', 'Escape']) {
      await act(async () => button('查看 b.jpg').dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key })));
    }
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it.each(['loupe', 'compare', 'survey'] as const)('opens the active photo from the %s view toolbar', async view => {
    await mount({ view, activeId: 'b' });
    expect(container.querySelector(`[data-testid="${view}-workspace"]`)).not.toBeNull();
    expect(button('修改照片').disabled).toBe(false); await click('修改照片');
    expect(onOpen).toHaveBeenCalledExactlyOnceWith('b');
  });

  it('disables developing from a view without an active photo', async () => {
    await mount({ view: 'loupe', activeId: null, selectedIds: [] });
    expect(button('修改照片').disabled).toBe(true); await click('修改照片');
    expect(onOpen).not.toHaveBeenCalled();
  });
});
