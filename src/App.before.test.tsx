// @vitest-environment happy-dom
import { act, createElement, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPhotoRecord } from './lib/catalog';
import { defaultEdits } from './lib/defaults';
import type { Photo } from './types';
import type { useCatalog } from './hooks/useCatalog';
import { usePhotoHistogram } from './hooks/usePhotoHistogram';
import type { DevelopWorkspace } from './components/DevelopWorkspace';
import type { Sidebar } from './components/Sidebar';
import type { Inspector } from './components/Inspector';
import type { Filmstrip } from './components/Filmstrip';
import App from './App';

let catalog: ReturnType<typeof useCatalog>;
let develop: ComponentProps<typeof DevelopWorkspace>;
let sidebar: ComponentProps<typeof Sidebar>;
let inspector: ComponentProps<typeof Inspector>;
let filmstrip: ComponentProps<typeof Filmstrip>;
vi.mock('./hooks/useCatalog', () => ({ useCatalog: () => catalog }));
vi.mock('./hooks/usePhotoHistogram', () => ({ usePhotoHistogram: vi.fn(() => ({ histogram: null, onRender: vi.fn() })) }));
vi.mock('./components/DevelopWorkspace', () => ({ DevelopWorkspace: (props: typeof develop) => { develop = props; return createElement('main', { 'data-view': props.view }); } }));
vi.mock('./components/Sidebar', () => ({ Sidebar: (props: typeof sidebar) => { sidebar = props; return null; } }));
vi.mock('./components/Inspector', () => ({ Inspector: (props: typeof inspector) => { inspector = props; return null; } }));
vi.mock('./components/LibraryWorkspace', () => ({ LibraryWorkspace: () => createElement('main', { 'data-library': true }) }));
vi.mock('./components/Filmstrip', () => ({ Filmstrip: (props: typeof filmstrip) => { filmstrip = props; return null; } }));
vi.mock('./components/PublicationWorkspace', () => ({ PublicationWorkspace: () => null }));
vi.mock('./components/CatalogDialog', () => ({ CatalogDialog: () => null }));
vi.mock('./components/EditTransferDialog', () => ({ EditTransferDialog: () => null }));
vi.mock('./components/SmartCollectionDialog', () => ({ SmartCollectionDialog: () => null }));
vi.mock('./components/Dialogs', () => ({
  AlbumDialog: () => null, ExportDialog: () => null, ImportDialog: () => null,
  HelpDialog: ({ onClose }: { onClose: () => void }) => createElement('dialog', { open: true }, createElement('button', { onClick: onClose }, 'Close help')),
}));

let root: Root;
let container: HTMLDivElement;
function makePhoto(id = 'a'): Photo { return { ...createPhotoRecord({ id, name: `${id}.jpg`, blob: null, source: 'same', thumbnail: '', width: 1200, height: 800, bytes: 1, mime: 'image/jpeg', importedAt: 1 }), url: 'same' }; }
async function render() { await act(async () => root.render(createElement(App))); }
async function key(value: string, options: KeyboardEventInit = {}, target: HTMLElement = document.body) {
  const event = new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true, ...options });
  await act(async () => target.dispatchEvent(event)); return event;
}
function button(label: string) { return [...container.querySelectorAll<HTMLButtonElement>('button')].find(item => item.getAttribute('aria-label') === label || item.textContent === label)!; }

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false })));
  const photo = makePhoto();
  catalog = {
    photos: [photo], activePhoto: photo, selectedId: photo.id, setSelectedId: vi.fn(), ready: true, busy: false,
    albums: [], presets: [], canWrite: true, saveState: 'saved', error: null, canUndo: true, canRedo: true,
    setError: vi.fn(), undo: vi.fn(), redo: vi.fn(), restoreHistory: vi.fn(), editPhotos: vi.fn(),
    copyAfterToBefore: vi.fn(() => true), copyBeforeToAfter: vi.fn(() => true), swapBeforeAfter: vi.fn(() => true), setHistoryAsBefore: vi.fn(() => true), setSnapshotAsBefore: vi.fn(() => true),
    resetBeforeSettings: vi.fn(), createSnapshot: vi.fn(), deleteSnapshot: vi.fn(), renameSnapshot: vi.fn(), updateSnapshot: vi.fn(),
  } as unknown as ReturnType<typeof useCatalog>;
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.clearAllMocks(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('Develop Before app integration', () => {
  it('gives backslash and Y separate three-state transitions and enters Develop from Library', async () => {
    await render(); expect(develop.view).toBe('after');
    await key('\\'); expect(develop.view).toBe('before'); expect(vi.mocked(usePhotoHistogram).mock.lastCall?.[1]).toBe(1400);
    await key('\\'); expect(develop.view).toBe('after');
    await key('y'); expect(develop.view).toBe('compare'); await key('\\'); expect(develop.view).toBe('before');
    await key('y'); expect(develop.view).toBe('compare'); await key('y'); expect(develop.view).toBe('after');
    await key('g'); expect(container.querySelector('[data-library]')).not.toBeNull();
    await key('\\'); expect(container.querySelector('[data-library]')).toBeNull(); expect(develop.view).toBe('before');
    await key('d'); expect(develop.view).toBe('after');
  });

  it('ignores repeat, modified, composing, input and modal shortcuts', async () => {
    await render();
    for (const options of [{ repeat: true }, { altKey: true }, { ctrlKey: true }, { metaKey: true }, { isComposing: true }]) { await key('\\', options); expect(develop.view).toBe('after'); }
    for (const tag of ['input', 'textarea', 'select']) {
      const field = document.createElement(tag); container.append(field); await key('y', {}, field); expect(develop.view).toBe('after'); field.remove();
    }
    const editable = document.createElement('div'); editable.setAttribute('contenteditable', 'true'); container.append(editable); await key('\\', {}, editable); expect(develop.view).toBe('after'); editable.remove();
    await act(async () => button('使用帮助').click()); await key('y'); expect(develop.view).toBe('after');
    await act(async () => button('Close help').click()); await key('y'); expect(develop.view).toBe('compare');
  });

  it('returns to current edits for crop, retouch and inspector tools', async () => {
    await render(); await key('\\'); await key('r'); expect(develop.view).toBe('after'); expect(develop.tool).toBe('crop');
    await key('y'); expect(develop.tool).toBe('adjust'); await key('q'); expect(develop.view).toBe('after'); expect(develop.tool).toBe('retouch');
    await key('\\'); await act(async () => inspector.onTool('mask')); expect(develop.view).toBe('after'); expect(develop.tool).toBe('mask');
    expect(vi.mocked(usePhotoHistogram).mock.lastCall?.[1]).toBeNull();
    await act(async () => develop.onViewChange('before')); expect(develop.tool).toBe('adjust'); expect(develop.view).toBe('before');
  });

  it('uses a mobile initial layout once and preserves explicit layout through resizes and photo changes', async () => {
    vi.mocked(window.matchMedia).mockReturnValue({ matches: true } as MediaQueryList);
    await render(); expect(develop.comparisonLayout).toBe('top-bottom');
    await act(async () => develop.onComparisonLayoutChange('left-right')); expect(develop.comparisonLayout).toBe('left-right');
    vi.mocked(window.matchMedia).mockReturnValue({ matches: false } as MediaQueryList);
    await act(async () => window.dispatchEvent(new Event('resize'))); await key('y'); expect(develop.comparisonLayout).toBe('left-right');
    const photo = makePhoto('b'); catalog = { ...catalog, activePhoto: photo, photos: [photo], selectedId: photo.id }; await render(); expect(develop.comparisonLayout).toBe('left-right');
    expect(window.matchMedia).toHaveBeenCalledTimes(1);
  });

  it('preserves split mode independently of direction, view and active photo without changing histogram context', async () => {
    await render(); expect(develop.comparisonMode).toBe('full'); await key('y');
    const context = vi.mocked(usePhotoHistogram).mock.lastCall?.[2];
    await act(async () => develop.onComparisonModeChange('split')); await act(async () => develop.onComparisonLayoutChange('top-bottom'));
    expect(develop.comparisonMode).toBe('split'); expect(vi.mocked(usePhotoHistogram).mock.lastCall?.[2]).toBe(context);
    await key('y'); await key('y'); expect(develop.comparisonMode).toBe('split');
    const photo = makePhoto('b'); catalog = { ...catalog, photos: [photo], activePhoto: photo, selectedId: photo.id }; await render();
    expect(develop.comparisonMode).toBe('split'); expect(develop.comparisonLayout).toBe('top-bottom');
  });

  it('sets only the active photo baseline and closes phone drawers on successful current/history writes', async () => {
    await render();
    await act(async () => button('打开调整面板').click()); expect(container.querySelector('.mobile-inspector-open')).not.toBeNull();
    await act(async () => develop.onCopyAfterToBefore()); expect(catalog.copyAfterToBefore).toHaveBeenCalledExactlyOnceWith('a');
    expect(develop.view).toBe('compare'); expect(container.querySelector('.mobile-inspector-open')).toBeNull(); expect(catalog.editPhotos).not.toHaveBeenCalled();
    await act(async () => develop.onViewChange('after')); await act(async () => button('打开目录面板').click());
    await act(async () => { expect(sidebar.onSetHistoryAsBefore('a', 'step-id')).toBe(true); });
    expect(catalog.setHistoryAsBefore).toHaveBeenCalledExactlyOnceWith('a', 'step-id'); expect(develop.view).toBe('compare'); expect(container.querySelector('.mobile-sidebar-open')).toBeNull();
  });

  it('applies Before to only the active photo with Auto Sync enabled and preserves comparison direction/mode', async () => {
    catalog = { ...catalog, photos: [catalog.activePhoto!, makePhoto('b')] }; await render(); await key('a', { ctrlKey: true });
    await act(async () => filmstrip.onAutoSync(true)); expect(filmstrip.autoSync).toBe(true); expect(filmstrip.selectedIds).toEqual(['a', 'b']);
    await act(async () => develop.onComparisonLayoutChange('top-bottom')); await act(async () => develop.onComparisonModeChange('split'));
    await key('\\'); await act(async () => button('打开调整面板').click());
    await act(async () => develop.onCopyBeforeToAfter());
    expect(catalog.copyBeforeToAfter).toHaveBeenCalledExactlyOnceWith('a'); expect(catalog.copyAfterToBefore).not.toHaveBeenCalled(); expect(catalog.editPhotos).not.toHaveBeenCalled();
    expect(develop.view).toBe('compare'); expect(develop.tool).toBe('adjust'); expect(develop.comparisonLayout).toBe('top-bottom'); expect(develop.comparisonMode).toBe('split');
    expect(container.querySelector('.mobile-inspector-open')).toBeNull();
  });

  it.each(['readonly', 'busy', 'missing', 'no-photo'] as const)('does not apply Before or change the view when %s', async condition => {
    if (condition === 'readonly') catalog = { ...catalog, canWrite: false };
    if (condition === 'busy') catalog = { ...catalog, busy: true };
    if (condition === 'missing') vi.mocked(catalog.copyBeforeToAfter).mockReturnValue(false);
    if (condition === 'no-photo') catalog = { ...catalog, activePhoto: null, selectedId: null, photos: [] };
    await render(); await act(async () => develop.onCopyBeforeToAfter()); expect(develop.view).toBe('after');
    if (condition === 'missing') expect(catalog.copyBeforeToAfter).toHaveBeenCalledExactlyOnceWith('a');
    else expect(catalog.copyBeforeToAfter).not.toHaveBeenCalled();
    expect(catalog.editPhotos).not.toHaveBeenCalled();
  });

  it('swaps only the active photo with Auto Sync enabled and preserves comparison direction/mode', async () => {
    catalog = { ...catalog, photos: [catalog.activePhoto!, makePhoto('b')] }; await render(); await key('a', { ctrlKey: true });
    await act(async () => filmstrip.onAutoSync(true)); expect(filmstrip.autoSync).toBe(true); expect(filmstrip.selectedIds).toEqual(['a', 'b']);
    await act(async () => develop.onComparisonLayoutChange('top-bottom')); await act(async () => develop.onComparisonModeChange('split'));
    await key('\\'); await act(async () => button('打开目录面板').click()); expect(container.querySelector('.mobile-sidebar-open')).not.toBeNull();
    await act(async () => develop.onSwapBeforeAfter());
    expect(catalog.swapBeforeAfter).toHaveBeenCalledExactlyOnceWith('a'); expect(catalog.copyAfterToBefore).not.toHaveBeenCalled(); expect(catalog.copyBeforeToAfter).not.toHaveBeenCalled(); expect(catalog.editPhotos).not.toHaveBeenCalled();
    expect(develop.view).toBe('compare'); expect(develop.tool).toBe('adjust'); expect(develop.comparisonLayout).toBe('top-bottom'); expect(develop.comparisonMode).toBe('split');
    expect(container.querySelector('.mobile-sidebar-open')).toBeNull(); expect(filmstrip.selectedIds).toEqual(['a', 'b']); expect(filmstrip.autoSync).toBe(true);
  });

  it.each(['readonly', 'busy', 'failed', 'no-photo'] as const)('does not swap or change comparison state when %s', async condition => {
    if (condition === 'readonly') catalog = { ...catalog, canWrite: false };
    if (condition === 'busy') catalog = { ...catalog, busy: true };
    if (condition === 'failed') vi.mocked(catalog.swapBeforeAfter).mockReturnValue(false);
    if (condition === 'no-photo') catalog = { ...catalog, activePhoto: null, selectedId: null, photos: [] };
    await render(); await act(async () => develop.onComparisonLayoutChange('top-bottom')); await act(async () => develop.onComparisonModeChange('split'));
    await act(async () => develop.onViewChange('before')); await act(async () => button('打开调整面板').click());
    await act(async () => develop.onSwapBeforeAfter());
    expect(develop.view).toBe('before'); expect(develop.comparisonLayout).toBe('top-bottom'); expect(develop.comparisonMode).toBe('split');
    expect(container.querySelector('.mobile-inspector-open')).not.toBeNull();
    if (condition === 'failed') expect(catalog.swapBeforeAfter).toHaveBeenCalledExactlyOnceWith('a');
    else expect(catalog.swapBeforeAfter).not.toHaveBeenCalled();
    expect(catalog.copyAfterToBefore).not.toHaveBeenCalled(); expect(catalog.copyBeforeToAfter).not.toHaveBeenCalled(); expect(catalog.editPhotos).not.toHaveBeenCalled();
  });

  it.each(['readonly', 'busy', 'missing'] as const)('does not enter comparison after a %s baseline write', async condition => {
    if (condition === 'readonly') catalog = { ...catalog, canWrite: false };
    if (condition === 'busy') catalog = { ...catalog, busy: true };
    if (condition === 'missing') { vi.mocked(catalog.copyAfterToBefore).mockReturnValue(false); vi.mocked(catalog.setHistoryAsBefore).mockReturnValue(false); }
    await render(); await act(async () => develop.onCopyAfterToBefore());
    await act(async () => { expect(sidebar.onSetHistoryAsBefore('a', 'gone')).toBe(false); });
    expect(develop.view).toBe('after');
    if (condition !== 'missing') { expect(catalog.copyAfterToBefore).not.toHaveBeenCalled(); expect(catalog.setHistoryAsBefore).not.toHaveBeenCalled(); }
    await key('\\'); expect(develop.view).toBe('before');
  });

  it('keeps snapshot success behavior and does not mutate After when viewing', async () => {
    await render(); await act(async () => { expect(sidebar.onSetSnapshotAsBefore('a', 'snapshot')).toBe(true); });
    expect(develop.view).toBe('compare'); await key('\\'); expect(develop.view).toBe('before'); expect(catalog.editPhotos).not.toHaveBeenCalled();
    const original = catalog.activePhoto!; catalog = { ...catalog, activePhoto: { ...original, edits: { ...defaultEdits(), exposure: 2 } } }; await render();
    expect(develop.view).toBe('before'); expect(vi.mocked(usePhotoHistogram).mock.lastCall?.[0]).toBe(catalog.activePhoto);
  });

  it('does not enter a comparison when the catalog has no photo or is not ready', async () => {
    catalog = { ...catalog, photos: [], activePhoto: null, selectedId: null }; await render(); await key('y'); await key('\\'); expect(develop.view).toBe('after');
    catalog = { ...catalog, photos: [makePhoto()], activePhoto: makePhoto(), selectedId: 'a', ready: false }; await render(); await key('y'); expect(develop.view).toBe('after');
  });
});
