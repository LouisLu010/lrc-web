// @vitest-environment happy-dom
import { act, createElement, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPhotoRecord } from './lib/catalog';
import { usePhotoHistogram } from './hooks/usePhotoHistogram';
import type { useCatalog } from './hooks/useCatalog';
import type { Photo } from './types';
import type { DevelopWorkspace } from './components/DevelopWorkspace';
import type { Filmstrip } from './components/Filmstrip';
import type { Inspector } from './components/Inspector';
import type { LibraryWorkspace } from './components/LibraryWorkspace';
import type { ReferencePhotoDialog } from './components/ReferencePhotoDialog';
import App from './App';

let catalog: ReturnType<typeof useCatalog>;
let develop: ComponentProps<typeof DevelopWorkspace>;
let filmstrip: ComponentProps<typeof Filmstrip>;
let inspector: ComponentProps<typeof Inspector>;
let library: ComponentProps<typeof LibraryWorkspace>;
let picker: ComponentProps<typeof ReferencePhotoDialog>;
vi.mock('./hooks/useCatalog', () => ({ useCatalog: () => catalog }));
vi.mock('./hooks/usePhotoHistogram', () => ({ usePhotoHistogram: vi.fn(() => ({ histogram: null, onRender: vi.fn() })) }));
vi.mock('./components/DevelopWorkspace', () => ({ DevelopWorkspace: (props: typeof develop) => { develop = props; return createElement('main', { 'data-view': props.view }); } }));
vi.mock('./components/Filmstrip', () => ({ Filmstrip: (props: typeof filmstrip) => { filmstrip = props; return null; } }));
vi.mock('./components/Inspector', () => ({ Inspector: (props: typeof inspector) => { inspector = props; return null; } }));
vi.mock('./components/LibraryWorkspace', () => ({ LibraryWorkspace: (props: typeof library) => { library = props; return createElement('main', { 'data-library': true }); } }));
vi.mock('./components/ReferencePhotoDialog', () => ({ ReferencePhotoDialog: (props: typeof picker) => { picker = props; return createElement('dialog', { open: true, 'data-picker': true }); } }));
vi.mock('./components/Sidebar', () => ({ Sidebar: () => null }));
vi.mock('./components/PublicationWorkspace', () => ({ PublicationWorkspace: () => createElement('main', { 'data-publication': true }) }));
vi.mock('./components/Dialogs', () => ({ AlbumDialog: () => null, ExportDialog: () => null, ImportDialog: () => null, HelpDialog: () => null }));
vi.mock('./components/CatalogDialog', () => ({ CatalogDialog: () => null }));
vi.mock('./components/EditTransferDialog', () => ({ EditTransferDialog: () => null }));
vi.mock('./components/SmartCollectionDialog', () => ({ SmartCollectionDialog: () => null }));

let root: Root;
let container: HTMLDivElement;
function makePhoto(id: string): Photo { return { ...createPhotoRecord({ id, name: `${id}.jpg`, blob: null, source: 'source', thumbnail: '', width: 300, height: 200, bytes: 1, mime: 'image/jpeg', importedAt: 1 }), url: `source-${id}` }; }
async function render() { await act(async () => root.render(createElement(App))); }
async function key(value: string, options: KeyboardEventInit = {}, target: HTMLElement = document.body) {
  const event = new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true, ...options });
  await act(async () => target.dispatchEvent(event)); return event;
}
function button(label: string) { const found = [...container.querySelectorAll<HTMLButtonElement>('button')].find(item => item.getAttribute('aria-label') === label || item.textContent === label); expect(found).toBeDefined(); return found!; }
const controls = () => develop.reference!;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false })));
  vi.spyOn(HTMLDialogElement.prototype, 'showModal').mockImplementation(function (this: HTMLDialogElement) { this.open = true; });
  vi.spyOn(HTMLDialogElement.prototype, 'close').mockImplementation(function (this: HTMLDialogElement) { this.open = false; });
  const photos = ['a', 'b', 'c'].map(makePhoto);
  catalog = {
    photos, activePhoto: photos[0], selectedId: 'a', ready: true, busy: false, albums: [], presets: [], canWrite: true, saveState: 'saved', error: null,
    setSelectedId: vi.fn((id: string | null) => { catalog = { ...catalog, selectedId: id, activePhoto: catalog.photos.find(photo => photo.id === id) ?? null }; }),
    setError: vi.fn(), canUndo: true, canRedo: true, undo: vi.fn(), redo: vi.fn(), editPhotos: vi.fn(() => true), removePhotos: vi.fn(),
  } as unknown as ReturnType<typeof useCatalog>;
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.restoreAllMocks(); vi.clearAllMocks(); vi.unstubAllGlobals(); });

describe('Develop Reference app integration', () => {
  it('toggles preview-only clipping with J and isolates modifiers, fields, dialogs and unavailable views', async () => {
    await render(); expect(develop.clipping).toEqual({ shadows: false, highlights: false });
    for (const options of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { shiftKey: true }, { repeat: true }, { isComposing: true }]) await key('j', options);
    const input = document.createElement('input'); container.append(input); await key('j', {}, input);
    const dialog = document.createElement('dialog'); dialog.open = true; container.append(dialog); await key('j'); dialog.remove();
    expect(develop.clipping).toEqual({ shadows: false, highlights: false });
    const callback = develop.onClippingChange; await key('j'); expect(develop.clipping).toEqual({ shadows: true, highlights: true }); expect(develop.onClippingChange).toBe(callback);
    await key('j'); expect(develop.clipping).toEqual({ shadows: false, highlights: false });
    await key('y'); await key('j'); expect(develop.clipping).toEqual({ shadows: true, highlights: true });
    await key('\\'); expect(develop.clipping).toBeUndefined(); expect(inspector.clipping?.enabled).toBe(false); expect((await key('j')).defaultPrevented).toBe(false);
    await key('d'); expect(develop.clipping).toEqual({ shadows: true, highlights: true });
    await key('q'); expect(develop.clipping).toBeUndefined(); expect((await key('j')).defaultPrevented).toBe(false);
    await key('g'); expect(inspector.clipping).toBeUndefined(); expect((await key('j')).defaultPrevented).toBe(false);
    await key('d'); expect(develop.clipping).toEqual({ shadows: true, highlights: true }); expect(catalog.editPhotos).not.toHaveBeenCalled();
  });

  it('enables clipping only for visible Active After in Reference and invalidates old source summaries', async () => {
    await render(); await act(async () => filmstrip.onSetReference!('b'));
    const photo = catalog.activePhoto!;
    const source = { photoId: photo.id, url: photo.url, baseEdits: photo.edits, edits: photo.edits, requestedEdits: photo.edits, before: false };
    const previous = develop.onClippingChange!;
    await act(async () => previous({ shadows: 1, highlights: 6 }, source)); expect(inspector.clipping?.summary).toEqual({ shadows: 1, highlights: 6 });
    await key('j'); await key('\\'); expect(develop.clipping).toBeUndefined(); expect(inspector.clipping?.summary).toBeNull();
    await act(async () => previous({ shadows: 7, highlights: 7 }, source)); expect(inspector.clipping?.summary).toBeNull();
    await key('\\'); expect(develop.clipping).toEqual({ shadows: true, highlights: true });
    await act(async () => develop.onClippingChange!({ shadows: 2, highlights: 4 }, source)); expect(inspector.clipping?.summary).toEqual({ shadows: 2, highlights: 4 });
    await act(async () => inspector.onTool('mask')); expect(develop.clipping).toBeUndefined(); expect(inspector.clipping?.enabled).toBe(false);
  });

  it('opens Reference with Shift+R from Library and keeps R on the explicit crop confirmation path', async () => {
    await render(); await key('g'); await key('R', { shiftKey: true });
    expect(develop.view).toBe('reference'); expect(develop.tool).toBe('adjust'); expect(develop.photo?.id).toBe('a');
    expect(catalog.setSelectedId).not.toHaveBeenCalled(); expect(catalog.editPhotos).not.toHaveBeenCalled();
    await key('r'); expect(container.querySelector('dialog[aria-label="裁剪将退出参考视图"]')).not.toBeNull();
    expect(develop.view).toBe('reference'); expect(develop.tool).toBe('adjust');
    await act(async () => button('取消').click()); expect(develop.view).toBe('reference');
    await key('d'); expect(develop.view).toBe('after'); expect(develop.tool).toBe('adjust');
  });

  it('ignores modified, repeated, composing and editable-field Reference shortcuts', async () => {
    await render();
    for (const options of [{ repeat: true }, { altKey: true }, { ctrlKey: true }, { metaKey: true }, { isComposing: true }]) { await key('R', { shiftKey: true, ...options }); expect(develop.view).toBe('after'); }
    const input = document.createElement('input'); container.append(input); await key('R', { shiftKey: true }, input); expect(develop.view).toBe('after'); input.remove();
    catalog = { ...catalog, activePhoto: null, selectedId: null }; await render(); await key('R', { shiftKey: true }); expect(develop.view).toBe('after');
  });

  it('assigns a reference without changing selection and keeps Auto Sync on explicitly selected photos', async () => {
    await render(); await act(async () => filmstrip.onSelect('b', true, false)); await act(async () => filmstrip.onAutoSync(true));
    expect(filmstrip.selectedIds).toEqual(['a', 'b']); vi.mocked(catalog.setSelectedId).mockClear();
    await act(async () => filmstrip.onSetReference!('c'));
    expect(develop.view).toBe('reference'); expect(controls().photo?.id).toBe('c'); expect(develop.photo?.id).toBe('b');
    expect(filmstrip.selectedIds).toEqual(['a', 'b']); expect(catalog.setSelectedId).not.toHaveBeenCalled();
    await act(async () => inspector.onEdit({ exposure: 1 }, '曝光度'));
    expect(catalog.editPhotos).toHaveBeenLastCalledWith(['a', 'b'], expect.any(Function), '曝光度', expect.any(Object));
    await act(async () => controls().onAssign('a')); await act(async () => inspector.onEdit({ exposure: 2 }, '曝光度'));
    expect(catalog.editPhotos).toHaveBeenLastCalledWith(['a', 'b'], expect.any(Function), '曝光度', expect.any(Object));
    await act(async () => controls().onActivate('a')); await render(); expect(filmstrip.selectedIds).toEqual(['a', 'b']); expect(develop.photo?.id).toBe('a');
    await act(async () => filmstrip.onSelect('c', false, false)); expect(develop.photo?.id).toBe('c'); expect(controls().photo?.id).toBe('a');
    expect(filmstrip.selectedIds).toEqual(['c']);
  });

  it('retains a locked reference across all module exits and clears an unlocked one on leaving Develop', async () => {
    await render(); await act(async () => filmstrip.onSetReference!('b')); await act(async () => controls().onLockedChange(true));
    for (const module of ['图库', '画册', '幻灯片', '打印', 'Web']) {
      await act(async () => button(module).click()); expect(filmstrip.referenceId).toBe('b');
      await key('R', { shiftKey: true }); expect(controls().photo?.id).toBe('b');
    }
    await act(async () => controls().onLockedChange(false)); await key('g'); expect(filmstrip.referenceId).toBeNull();
    await act(async () => library.onSetReference!('c')); expect(container.querySelector('[data-library]')).not.toBeNull();
    await act(async () => library.onOpenReference!()); expect(controls().photo?.id).toBe('c');
  });

  it('keeps filtered reference photos and the full picker catalog separate from the Active selection', async () => {
    await render(); await act(async () => filmstrip.onSetReference!('b')); await act(async () => controls().onLockedChange(true));
    await key('g'); await act(async () => library.onFilter({ query: 'a.jpg' })); expect(filmstrip.photos.map(photo => photo.id)).toEqual(['a']);
    await key('R', { shiftKey: true }); expect(controls().photo?.id).toBe('b'); await act(async () => controls().onChoose());
    expect(picker.photos.map(photo => photo.id)).toEqual(['a', 'b', 'c']); expect(picker.referenceId).toBe('b');
    await act(async () => picker.onSelect('c')); expect(controls().photo?.id).toBe('c'); expect(develop.photo?.id).toBe('a');
    await act(async () => picker.onClose()); await act(async () => controls().onAssign('missing')); expect(controls().photo?.id).toBe('c');
    vi.mocked(catalog.setSelectedId).mockClear(); await act(async () => controls().onActivate('b')); expect(catalog.setSelectedId).not.toHaveBeenCalled();
    await act(async () => controls().onActivate('a')); expect(catalog.setSelectedId).toHaveBeenCalledWith('a');
  });

  it('shows only Active Before and keeps the histogram on independent Active After while tools stay in Reference', async () => {
    await render(); await act(async () => filmstrip.onSetReference!('b')); await key('\\');
    expect(develop.view).toBe('reference'); expect(controls().activeBefore).toBe(true);
    expect(vi.mocked(usePhotoHistogram).mock.lastCall?.slice(0, 2)).toEqual([catalog.activePhoto, 1400]);
    const beforeContext = vi.mocked(usePhotoHistogram).mock.lastCall?.[2]; await key('q');
    expect(develop.view).toBe('reference'); expect(develop.tool).toBe('retouch'); expect(controls().activeBefore).toBe(false);
    expect(vi.mocked(usePhotoHistogram).mock.lastCall?.[1]).toBeNull(); expect(vi.mocked(usePhotoHistogram).mock.lastCall?.[2]).not.toBe(beforeContext);
    await act(async () => inspector.onTool('mask')); expect(develop.view).toBe('reference'); expect(develop.tool).toBe('mask');
    await key('\\'); expect(controls().activeBefore).toBe(true); await act(async () => inspector.onTool('crop'));
    await act(async () => button('取消').click()); expect(controls().activeBefore).toBe(true); expect(develop.tool).toBe('mask');
    await act(async () => inspector.onTool('crop')); await act(async () => button('继续裁剪').click());
    expect(develop.view).toBe('after'); expect(develop.tool).toBe('crop'); expect(controls().photo?.id).toBe('b'); expect(controls().activeBefore).toBe(false);
    await key('R', { shiftKey: true }); await key('y'); expect(develop.view).toBe('compare'); expect(controls().photo?.id).toBe('b');
  });

  it('allows read-only reference viewing and does not write history or catalog state', async () => {
    catalog = { ...catalog, canWrite: false, busy: true }; await render();
    await act(async () => filmstrip.onSetReference!('b')); expect(develop.view).toBe('reference');
    await act(async () => controls().onLayoutChange('top-bottom')); await act(async () => controls().onLockedChange(true)); await key('\\');
    expect(controls().layout).toBe('top-bottom'); expect(controls().locked).toBe(true); expect(catalog.editPhotos).not.toHaveBeenCalled();
  });

  it('routes preview color readings to the inspector without catalog writes and preserves a stable consumer', async () => {
    await render(); expect(inspector.colorReadout).toBeUndefined();
    await act(async () => filmstrip.onSetReference!('b'));
    const publish = develop.onColorReadout!;
    const readout = { reference: { r: 255, g: 0, b: 0 }, active: { r: 0, g: 255, b: 0 }, hovered: 'reference' as const, matched: true };
    await act(async () => publish(readout));
    expect(inspector.colorReadout).toEqual({ value: readout, activeBefore: false, enabled: true }); expect(develop.onColorReadout).toBe(publish);
    await key('\\'); expect(inspector.colorReadout?.activeBefore).toBe(true);
    await key('q'); expect(inspector.colorReadout?.enabled).toBe(false); expect(inspector.colorReadout?.activeBefore).toBe(false);
    await act(async () => publish(null)); expect(inspector.colorReadout?.value).toBeNull();
    await key('d'); expect(inspector.colorReadout).toBeUndefined(); expect(catalog.editPhotos).not.toHaveBeenCalled();
  });

  it.each([false, true])('waits for deletion outcome before clearing Reference and blocks duplicate deletion: saved=%s', async saved => {
    const original = catalog.photos;
    let resolve!: (value: boolean) => void;
    vi.mocked(catalog.removePhotos).mockImplementation(async () => {
      catalog = { ...catalog, photos: original.filter(photo => photo.id !== 'a') };
      const result = await new Promise<boolean>(done => { resolve = done; });
      if (!result) catalog = { ...catalog, photos: original.map(photo => photo.id === 'a' ? { ...photo, url: 'restored-a' } : photo) };
      return result;
    });
    await render(); await act(async () => filmstrip.onSetReference!('a')); await act(async () => filmstrip.onDelete());
    const remove = button('移除 1 张照片');
    await act(async () => { remove.click(); remove.click(); });
    expect(catalog.removePhotos).toHaveBeenCalledTimes(1); expect(remove.disabled).toBe(true);
    expect(filmstrip.referenceId).toBe('a'); expect(controls().photo).toBeNull();
    await act(async () => resolve(saved));
    expect(filmstrip.referenceId).toBe(saved ? null : 'a');
    if (!saved) { expect(controls().photo?.url).toBe('restored-a'); expect(container.querySelector('dialog[open]')).not.toBeNull(); }
    else expect(container.querySelector('dialog[open]')).toBeNull();
  });

  it('restores the original filtered selection after failed deletion so retry cannot remove a different photo', async () => {
    const [a, b, c] = catalog.photos; const original = [c, { ...a, rating: 3 }, { ...b, rating: 3 }];
    catalog = { ...catalog, photos: original, activePhoto: original[1] };
    let resolve!: (value: boolean) => void;
    vi.mocked(catalog.removePhotos).mockImplementation(async () => {
      catalog = { ...catalog, photos: original.filter(photo => photo.id !== 'a'), selectedId: 'c', activePhoto: c };
      const result = await new Promise<boolean>(done => { resolve = done; });
      catalog = { ...catalog, photos: original, selectedId: 'a', activePhoto: original[1] }; return result;
    });
    await render(); await key('g'); await act(async () => library.onFilter({ minRating: 3 })); await key('R', { shiftKey: true });
    await act(async () => filmstrip.onSetReference!('a')); await act(async () => filmstrip.onDelete()); await act(async () => button('移除 1 张照片').click());
    expect(develop.photo?.id).toBe('b'); expect(filmstrip.selectedIds).toEqual(['b']);
    await act(async () => resolve(false)); expect(develop.photo?.id).toBe('a'); expect(filmstrip.selectedIds).toEqual(['a']);
    expect(controls().photo?.id).toBe('a'); await act(async () => button('移除 1 张照片').click());
    expect(catalog.removePhotos).toHaveBeenNthCalledWith(2, ['a']); await act(async () => resolve(false));
  });
});
