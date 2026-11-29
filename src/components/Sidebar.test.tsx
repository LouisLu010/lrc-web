// @vitest-environment happy-dom
import { act, createElement, useState, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPhotoRecord } from '../lib/catalog';
import { defaultEdits } from '../lib/defaults';
import type { Photo } from '../types';
import type { PhotoCanvas } from './PhotoCanvas';
import { Sidebar } from './Sidebar';

type Props = ComponentProps<typeof Sidebar>;
type CanvasProps = ComponentProps<typeof PhotoCanvas>;
let canvasInstances = 0;
let canvasProps: CanvasProps;
vi.mock('./PhotoCanvas', () => ({ PhotoCanvas: function PreviewCanvas(props: CanvasProps) {
  const [instance] = useState(() => ++canvasInstances); canvasProps = props;
  return createElement('canvas', { 'data-instance': instance, 'data-photo': props.photo.id });
} }));

let root: Root;
let container: HTMLDivElement;
let props: Props;
const mutations = {
  onCollection: vi.fn(), onAlbum: vi.fn(), onPreset: vi.fn(), onHistory: vi.fn(), onSetHistoryAsBefore: vi.fn(() => true), onImport: vi.fn(), onExport: vi.fn(),
  onCreateCopy: vi.fn(), onCreateSnapshot: vi.fn(() => true), onRestoreSnapshot: vi.fn(() => true), onDeleteSnapshot: vi.fn(),
  onRenameSnapshot: vi.fn(() => true), onUpdateSnapshot: vi.fn(() => true), onSetSnapshotAsBefore: vi.fn(() => true), onResetBeforeSettings: vi.fn(() => true),
  onSavePreset: vi.fn(() => true), onDeletePreset: vi.fn(() => true), onImportPresets: vi.fn(() => true),
  onCreateSmartCollection: vi.fn(), onEditSmartCollection: vi.fn(), onDeleteSmartCollection: vi.fn(),
};
function makePhoto(id = 'a'): Photo {
  return {
    ...createPhotoRecord({ id, name: `${id}.jpg`, blob: null, source: 'shared-source', thumbnail: '', width: 400, height: 300, bytes: 1, mime: 'image/jpeg', importedAt: 1 }),
    url: 'shared-source', edits: { ...defaultEdits(), exposure: 2 },
    snapshots: [{ id: 'warm', name: 'Warm', createdAt: 10, settings: { ...defaultEdits(), exposure: -1, temperature: 25 } }, { id: 'cool', name: 'Cool', createdAt: 20, settings: { ...defaultEdits(), exposure: 1, temperature: -25 } }],
  };
}
async function render(patch: Partial<Props> = {}) { props = { ...props, ...patch }; await act(async () => root.render(createElement(Sidebar, props))); }
function button(name: string) { const element = [...container.querySelectorAll<HTMLButtonElement>('button')].find(item => item.getAttribute('aria-label') === name || item.textContent === name); expect(element).toBeDefined(); return element!; }
async function click(name: string) { await act(async () => button(name).click()); }
async function mount(patch: Partial<Props> = {}) { await render(patch); await click('副本与快照'); }
function row(name = 'Warm') { const element = container.querySelector<HTMLElement>(`[role="group"][aria-label="预览快照 ${name}"]`); expect(element).not.toBeNull(); return element!; }
function navigator() { return container.querySelector('.navigator-preview')!; }
function canvas() { return navigator().querySelector('canvas')!; }
async function pointer(target: Element, type = 'pointerover', pointerType = 'mouse') { await act(async () => target.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType }))); }
async function focus(element: HTMLElement) { await act(async () => element.focus()); }
function expectCurrent() { expect(navigator().getAttribute('aria-label')).toBe('当前照片预览'); expect(canvasProps.edits).toBeUndefined(); expect(canvasProps.photo).toBe(props.photo); }
function expectNoWrites() { for (const action of Object.values(mutations)) expect(action).not.toHaveBeenCalled(); }

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.spyOn(HTMLDialogElement.prototype, 'showModal').mockImplementation(function (this: HTMLDialogElement) { this.open = true; });
  vi.spyOn(HTMLDialogElement.prototype, 'close').mockImplementation(function (this: HTMLDialogElement) { this.open = false; });
  container = document.createElement('div'); document.body.append(container); root = createRoot(container); canvasInstances = 0;
  for (const action of Object.values(mutations)) action.mockClear();
  const photo = makePhoto(); props = { photo, photos: [photo], albums: [], collection: 'all', canExport: true, canWrite: true, previewEnabled: true, presets: [], ...mutations };
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('Navigator snapshot previews', () => {
  it('renders only the hovered snapshot in the navigator and restores the latest photo on leave', async () => {
    await mount(); const original = structuredClone(props.photo); const currentCanvas = canvas(); const caption = container.querySelector('.navigator-caption')!;
    await pointer(row());
    expect(navigator().getAttribute('aria-label')).toBe('快照预览：Warm'); expect(canvasProps.edits).toBe(props.photo!.snapshots![0].settings);
    expect(canvasProps.before).toBeUndefined(); expect(canvasProps.onRender).toBeUndefined(); expect(canvasProps.maxDimension).toBe(320);
    expect(canvas()).not.toBe(currentCanvas); expect(container.querySelector('.navigator-caption')).toBe(caption); expect(caption.children).toHaveLength(2);
    expect(caption.firstElementChild!.textContent).toBe('快照：Warm'); expect(props.photo).toEqual(original); expectNoWrites();
    const updated = { ...props.photo!, edits: { ...props.photo!.edits, exposure: 3 } };
    await render({ photo: updated }); expect(canvasProps.edits).toBe(updated.snapshots![0].settings);
    await pointer(row(), 'pointerout'); expectCurrent(); expect(canvasProps.photo.edits.exposure).toBe(3); expectNoWrites();
  });

  it('supports read-only keyboard previews and clears after focus leaves', async () => {
    await mount({ canWrite: false }); await focus(row()); expect(navigator().getAttribute('aria-label')).toBe('快照预览：Warm');
    await focus(row('Cool')); expect(canvasProps.edits).toBe(props.photo!.snapshots![1].settings);
    await focus(button('目录')); expectCurrent(); expectNoWrites();
  });

  it('clears pointer previews without falling back to a previously focused row', async () => {
    await mount(); await focus(row()); await pointer(row('Cool')); expect(navigator().getAttribute('aria-label')).toBe('快照预览：Cool');
    await pointer(row('Cool'), 'pointerout'); expectCurrent(); expect(document.activeElement).toBe(row());
  });

  it('isolates photos with shared URLs and snapshot IDs and never revives a previous hover', async () => {
    await mount(); const first = props.photo!; await pointer(row()); const oldCanvas = canvas();
    const second = { ...makePhoto('b'), edits: { ...defaultEdits(), exposure: -3 } };
    await render({ photo: second }); expectCurrent(); expect(canvas()).not.toBe(oldCanvas); expect(canvas().dataset.photo).toBe('b');
    await pointer(row('Cool')); expect(canvasProps.edits).toBe(second.snapshots![1].settings);
    await render({ photo: first }); expectCurrent(); expect(canvas().dataset.photo).toBe('a');
    await render({ photo: second }); expectCurrent(); expectNoWrites();
  });

  it('changes canvas identity on each rapid preview target switch', async () => {
    await mount(); await pointer(row()); const first = canvas();
    await pointer(row('Cool')); const second = canvas(); expect(second).not.toBe(first);
    expect(canvasProps.edits).toBe(props.photo!.snapshots![1].settings);
    await pointer(row()); expect(canvas()).not.toBe(second); expect(canvasProps.edits).toBe(props.photo!.snapshots![0].settings); expectNoWrites();
  });

  it('clears a deleted snapshot immediately and does not revive it when it reappears', async () => {
    await mount(); const original = props.photo!; await pointer(row());
    await render({ photo: { ...original, snapshots: original.snapshots!.filter(item => item.id !== 'warm') } }); expectCurrent();
    await render({ photo: original }); expectCurrent(); expectNoWrites();
  });

  it('uses the latest settings and name of the previewed snapshot without selecting or restoring it', async () => {
    await mount(); await pointer(row());
    const photo = { ...props.photo!, snapshots: props.photo!.snapshots!.map(snapshot => snapshot.id === 'warm' ? { ...snapshot, name: 'Golden', settings: { ...snapshot.settings, exposure: 4 } } : snapshot) };
    await render({ photo }); expect(navigator().getAttribute('aria-label')).toBe('快照预览：Golden'); expect(canvasProps.edits).toBe(photo.snapshots[0].settings); expectNoWrites();
  });

  it('clears when the photo disappears and starts clean when it returns', async () => {
    await mount(); const original = props.photo!; await pointer(row()); await render({ photo: null });
    expect(navigator().querySelector('canvas')).toBeNull(); await render({ photo: original }); expectCurrent(); expectNoWrites();
  });

  it('clears on collapse even without pointer or focus events and stays clear after reopening', async () => {
    await mount(); await pointer(row()); await click('副本与快照'); expectCurrent();
    await click('副本与快照'); expectCurrent(); expectNoWrites();
  });

  it('clears for an external dialog and ignores preview events until it closes', async () => {
    await mount(); await pointer(row()); await render({ previewEnabled: false }); expectCurrent();
    await pointer(row('Cool')); expectCurrent(); await render({ previewEnabled: true }); expectCurrent(); expectNoWrites();
  });

  it('clears for a snapshot dialog and does not preview when its trigger regains focus', async () => {
    await mount(); await pointer(row()); await click('重命名快照 Warm'); expectCurrent();
    await pointer(row('Cool')); expectCurrent(); await click('取消'); await focus(button('重命名快照 Warm')); expectCurrent();
    await pointer(row('Cool')); expect(navigator().getAttribute('aria-label')).toBe('快照预览：Cool'); expectNoWrites();
  });

  it('does not preview through touch focus and sends the explicit Before action normally', async () => {
    await mount(); const target = button('将快照 Warm 用作修改前比较');
    await pointer(target, 'pointerover', 'touch'); await pointer(target, 'pointerdown', 'touch'); await focus(target); expectCurrent(); expectNoWrites();
    await click('将快照 Warm 用作修改前比较'); expect(mutations.onSetSnapshotAsBefore).toHaveBeenCalledExactlyOnceWith('a', 'warm'); expectCurrent();
  });
});

describe('History Before actions', () => {
  it('keeps history restore on its original button and sends stable IDs through a separate action', async () => {
    const photo = makePhoto(); photo.history = [photo.history[0], { id: 'edit', label: 'Exposure', timestamp: 20, settings: { ...defaultEdits(), exposure: 2 } }]; photo.historyIndex = 0;
    await render({ photo }); await click('历史记录');
    const entries = [...container.querySelectorAll('.history-entry')]; expect(entries).toHaveLength(2);
    expect(entries[0].querySelector('.history-row')!.tagName).toBe('BUTTON'); expect(entries[0].querySelectorAll('button')).toHaveLength(2);
    expect(entries[0].querySelector('button button')).toBeNull();
    await click('将历史步骤 Exposure 用作修改前比较');
    expect(mutations.onSetHistoryAsBefore).toHaveBeenCalledExactlyOnceWith('a', 'edit'); expect(mutations.onHistory).not.toHaveBeenCalled();
    await act(async () => (entries[0].querySelector('.history-row') as HTMLButtonElement).click()); expect(mutations.onHistory).toHaveBeenCalledExactlyOnceWith(1);
    const updated = { ...photo, history: [{ id: 'branch', label: 'Branch', timestamp: 30, settings: defaultEdits() }, photo.history[1]] };
    await render({ photo: updated }); await click('将历史步骤 Exposure 用作修改前比较'); expect(mutations.onSetHistoryAsBefore).toHaveBeenLastCalledWith('a', 'edit');
  });

  it('disables only the new baseline write action in a read-only catalog', async () => {
    await render({ canWrite: false }); await click('历史记录');
    const target = container.querySelector<HTMLButtonElement>('.history-before-button')!; expect(target.disabled).toBe(true);
    await act(async () => target.click()); expect(mutations.onSetHistoryAsBefore).not.toHaveBeenCalled();
    expect(container.querySelector<HTMLButtonElement>('.history-row')!.disabled).toBe(false);
    await render({ photo: null }); expect(container.querySelector('.history-entry')).toBeNull();
  });
});
