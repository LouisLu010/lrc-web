// @vitest-environment happy-dom
import { act, createElement, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPhotoRecord } from '../lib/catalog';
import { defaultEdits } from '../lib/defaults';
import type { Photo } from '../types';
import { PhotoVersionsPanel } from './PhotoVersionsPanel';

type Props = ComponentProps<typeof PhotoVersionsPanel>;
let root: Root;
let container: HTMLDivElement;
let props: Props;
const onCreateCopy = vi.fn<Props['onCreateCopy']>();
const onCreateSnapshot = vi.fn<Props['onCreateSnapshot']>();
const onRestoreSnapshot = vi.fn<Props['onRestoreSnapshot']>();
const onDeleteSnapshot = vi.fn<Props['onDeleteSnapshot']>();
const onRenameSnapshot = vi.fn<Props['onRenameSnapshot']>();
const onUpdateSnapshot = vi.fn<Props['onUpdateSnapshot']>();
const onSetSnapshotAsBefore = vi.fn<Props['onSetSnapshotAsBefore']>();
const onResetBeforeSettings = vi.fn<Props['onResetBeforeSettings']>();
const onPreviewSnapshot = vi.fn<Props['onPreviewSnapshot']>();
const actions = [onCreateCopy, onCreateSnapshot, onRestoreSnapshot, onDeleteSnapshot, onRenameSnapshot, onUpdateSnapshot, onSetSnapshotAsBefore, onResetBeforeSettings];

function makePhoto(id = 'photo-a'): Photo {
  const photo = { ...createPhotoRecord({ id, name: `${id}.jpg`, blob: null, source: 'test', thumbnail: '', width: 400, height: 300, bytes: 1, mime: 'image/jpeg', importedAt: 1 }), url: 'test' };
  photo.snapshots = [
    { id: 'warm', name: 'Warm', createdAt: 10, settings: { ...defaultEdits(), temperature: 20 } },
    { id: 'mono', name: '黑白', createdAt: 20, settings: { ...defaultEdits(), monochrome: true } },
  ];
  return photo;
}
async function render(patch: Partial<Props> = {}) {
  props = { ...props, ...patch };
  await act(async () => root.render(createElement(PhotoVersionsPanel, props)));
}
async function mount(patch: Partial<Props> = {}) { await render(patch); await click('副本与快照'); }
function button(name: string) {
  const element = [...container.querySelectorAll<HTMLButtonElement>('button')].find(item => item.getAttribute('aria-label') === name || item.textContent === name);
  expect(element).toBeDefined(); return element!;
}
function input(name: string) {
  const element = container.querySelector<HTMLInputElement>(`input[aria-label="${name}"]`);
  expect(element).not.toBeNull(); return element!;
}
function dialog() { const element = container.querySelector('dialog'); expect(element).not.toBeNull(); return element!; }
async function click(name: string) { await act(async () => button(name).click()); }
async function fill(name: string, value: string) {
  await act(async () => {
    const element = input(name); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function submitDialog() { await act(async () => dialog().querySelector('form')!.requestSubmit()); }
function expectNoActions() { for (const action of actions) expect(action).not.toHaveBeenCalled(); }
function previewRow(name = 'Warm') { const element = container.querySelector<HTMLElement>(`[role="group"][aria-label="预览快照 ${name}"]`); expect(element).not.toBeNull(); return element!; }
async function pointer(element: Element, type: string, pointerType = 'mouse', relatedTarget: EventTarget | null = null) { await act(async () => element.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType, relatedTarget }))); }
async function focus(element: HTMLElement) { await act(async () => element.focus()); }

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.spyOn(HTMLDialogElement.prototype, 'showModal').mockImplementation(function (this: HTMLDialogElement) { this.open = true; });
  vi.spyOn(HTMLDialogElement.prototype, 'close').mockImplementation(function (this: HTMLDialogElement) { this.open = false; });
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
  for (const action of actions) action.mockReset();
  onPreviewSnapshot.mockReset();
  onCreateSnapshot.mockReturnValue(true); onRestoreSnapshot.mockReturnValue(true); onRenameSnapshot.mockReturnValue(true); onUpdateSnapshot.mockReturnValue(true);
  onSetSnapshotAsBefore.mockReturnValue(true); onResetBeforeSettings.mockReturnValue(true);
  props = { photo: makePhoto(), canWrite: true, onCreateCopy, onCreateSnapshot, onRestoreSnapshot, onDeleteSnapshot, onRenameSnapshot, onUpdateSnapshot, onSetSnapshotAsBefore, onResetBeforeSettings, onPreviewSnapshot };
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('Snapshot names', () => {
  it('opens a named rename dialog and submits its form with trimmed text and the captured target IDs', async () => {
    await mount(); const before = structuredClone(props.photo);
    await click('重命名快照 Warm');
    expect(dialog().getAttribute('aria-label')).toBe('重命名快照'); expect(input('快照新名称').value).toBe('Warm');
    expect(input('快照新名称').maxLength).toBe(100); expect(button('保存快照名称').type).toBe('submit');
    await fill('快照新名称', '  日落暖色  '); await submitDialog();
    expect(onRenameSnapshot).toHaveBeenCalledExactlyOnceWith('photo-a', 'warm', '日落暖色');
    expect(container.querySelector('dialog')).toBeNull(); expect(container.querySelector('[role="status"]')!.textContent).toContain('日落暖色');
    expect(props.photo).toEqual(before); expect(onRestoreSnapshot).not.toHaveBeenCalled(); expect(onUpdateSnapshot).not.toHaveBeenCalled();
  });

  it('allows a case-only rename or an unchanged own name without reporting a duplicate', async () => {
    await mount(); await click('重命名快照 Warm'); await fill('快照新名称', 'warm'); await click('保存快照名称');
    expect(onRenameSnapshot).toHaveBeenLastCalledWith('photo-a', 'warm', 'warm');
    await click('重命名快照 Warm'); await submitDialog(); expect(onRenameSnapshot).toHaveBeenLastCalledWith('photo-a', 'warm', 'Warm');
    expect(onRenameSnapshot).toHaveBeenCalledTimes(2);
  });

  it('rejects names matching a different snapshot and retains the draft for correction', async () => {
    await mount(); await click('重命名快照 黑白'); await fill('快照新名称', '  WARM  '); await submitDialog();
    expect(onRenameSnapshot).not.toHaveBeenCalled(); expect(input('快照新名称').value).toBe('  WARM  ');
    expect(dialog().querySelector('[role="alert"]')!.textContent).toBe('当前照片已有同名快照，请使用其他名称。');
    await fill('快照新名称', '另一版本'); expect(dialog().querySelector('[role="alert"]')).toBeNull(); await submitDialog();
    expect(onRenameSnapshot).toHaveBeenCalledExactlyOnceWith('photo-a', 'mono', '另一版本');
  });

  it('checks the latest photo snapshots on submit rather than the list at dialog opening', async () => {
    await mount(); await click('重命名快照 Warm'); await fill('快照新名称', 'Cool');
    const original = props.photo!;
    await render({ photo: { ...original, snapshots: [...original.snapshots!, { id: 'new', name: 'COOL', createdAt: 30, settings: defaultEdits() }] } });
    await submitDialog(); expect(onRenameSnapshot).not.toHaveBeenCalled(); expect(input('快照新名称').value).toBe('Cool');
    expect(dialog().querySelector('[role="alert"]')!.textContent).toContain('同名快照');
    await render({ photo: original }); await submitDialog(); expect(onRenameSnapshot).toHaveBeenCalledExactlyOnceWith('photo-a', 'warm', 'Cool');
  });

  it('disables an empty name and guards forced form submissions and oversized names', async () => {
    await mount(); await click('重命名快照 Warm'); await fill('快照新名称', '   ');
    expect(button('保存快照名称').disabled).toBe(true); await submitDialog();
    expect(onRenameSnapshot).not.toHaveBeenCalled(); expect(dialog().querySelector('[role="alert"]')!.textContent).toBe('请输入快照名称。');
    await fill('快照新名称', 'a'.repeat(101));
    await act(async () => dialog().querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    expect(onRenameSnapshot).not.toHaveBeenCalled(); expect(dialog().querySelector('[role="alert"]')!.textContent).toBe('快照名称最多 100 个字符。');
  });

  it.each(['false', 'throw'] as const)('retains the rename draft after a %s save failure and permits retry', async failure => {
    if (failure === 'false') onRenameSnapshot.mockReturnValueOnce(false);
    else onRenameSnapshot.mockImplementationOnce(() => { throw new Error('Snapshot could not be saved.'); });
    await mount(); await click('重命名快照 Warm'); await fill('快照新名称', '新名称'); await submitDialog();
    expect(input('快照新名称').value).toBe('新名称'); expect(dialog().querySelector('[role="alert"]')).not.toBeNull();
    expect(container.querySelector('[role="status"]')).toBeNull(); await submitDialog();
    expect(onRenameSnapshot).toHaveBeenCalledTimes(2); expect(container.querySelector('dialog')).toBeNull();
  });
});

describe('Updating snapshot settings', () => {
  it('requires explicit confirmation and forwards only the current photo and snapshot IDs', async () => {
    await mount(); await click('更新快照 Warm');
    expect(dialog().getAttribute('aria-label')).toBe('更新快照'); expect(dialog().textContent).toContain('photo-a.jpg');
    expect(dialog().textContent).toContain('覆盖快照「Warm」'); expect(button('确认更新快照').type).toBe('submit'); expectNoActions();
    const latest = { ...props.photo!, edits: { ...props.photo!.edits, exposure: 2.5 } };
    await render({ photo: latest }); const before = structuredClone(latest); await submitDialog();
    expect(onUpdateSnapshot).toHaveBeenCalledExactlyOnceWith('photo-a', 'warm'); expect(props.photo).toEqual(before);
    expect(onRestoreSnapshot).not.toHaveBeenCalled(); expect(onRenameSnapshot).not.toHaveBeenCalled(); expect(container.querySelector('dialog')).toBeNull();
    expect(container.querySelector('[role="status"]')!.textContent).toBe('已用当前设置更新快照「Warm」');
  });

  it('keeps the confirmation open when updating fails and does not restore or recreate a snapshot', async () => {
    onUpdateSnapshot.mockReturnValueOnce(false); await mount(); await click('更新快照 Warm'); await click('确认更新快照');
    expect(dialog().querySelector('[role="alert"]')!.textContent).toContain('快照未保存');
    expect(onRestoreSnapshot).not.toHaveBeenCalled(); expect(onCreateSnapshot).not.toHaveBeenCalled(); expect(onDeleteSnapshot).not.toHaveBeenCalled();
    await click('确认更新快照'); expect(onUpdateSnapshot).toHaveBeenCalledTimes(2); expect(container.querySelector('dialog')).toBeNull();
  });

  it.each(['重命名快照', '更新快照'])('cancels %s through the Cancel button without writing', async label => {
    await mount(); await click(`${label} Warm`); if (label === '重命名快照') await fill('快照新名称', '未保存草稿');
    await click('取消'); expect(container.querySelector('dialog')).toBeNull(); expectNoActions();
    await click(`${label} Warm`); if (label === '重命名快照') expect(input('快照新名称').value).toBe('Warm');
  });

  it.each(['重命名快照', '更新快照'])('cancels %s through the Escape dialog event without writing', async label => {
    await mount(); await click(`${label} Warm`);
    const event = new Event('cancel', { cancelable: true }); await act(async () => dialog().dispatchEvent(event));
    expect(event.defaultPrevented).toBe(true); expect(container.querySelector('dialog')).toBeNull(); expectNoActions();
  });
});

describe('Snapshot target lifetime and write access', () => {
  it.each(['重命名快照', '更新快照'])('closes %s when switching to a copy with identical snapshot IDs', async label => {
    await mount(); const original = props.photo!; await click(`${label} Warm`);
    if (label === '重命名快照') await fill('快照新名称', '原照片草稿');
    const copy = { ...makePhoto('photo-b'), virtualCopyOf: original.id, copyName: '副本 1' };
    await render({ photo: copy }); expect(container.querySelector('dialog')).toBeNull(); expectNoActions();
    await render({ photo: original }); expect(container.querySelector('dialog')).toBeNull();
    await render({ photo: copy }); await click(`${label} Warm`);
    if (label === '重命名快照') { expect(input('快照新名称').value).toBe('Warm'); await fill('快照新名称', '副本名称'); }
    else expect(dialog().textContent).toContain('副本 1');
    await submitDialog();
    if (label === '重命名快照') expect(onRenameSnapshot).toHaveBeenCalledExactlyOnceWith('photo-b', 'warm', '副本名称');
    else expect(onUpdateSnapshot).toHaveBeenCalledExactlyOnceWith('photo-b', 'warm');
  });

  it.each(['重命名快照', '更新快照'])('discards the %s draft when its target snapshot disappears', async label => {
    await mount(); const original = props.photo!; await click(`${label} Warm`);
    if (label === '重命名快照') await fill('快照新名称', '消失前草稿');
    await render({ photo: { ...original, snapshots: original.snapshots!.filter(snapshot => snapshot.id !== 'warm') } });
    expect(container.querySelector('dialog')).toBeNull(); expectNoActions();
    await render({ photo: original }); expect(container.querySelector('dialog')).toBeNull();
    await click(`${label} Warm`); if (label === '重命名快照') expect(input('快照新名称').value).toBe('Warm');
  });

  it('closes the editor when the selected photo disappears and clears the creation draft', async () => {
    await mount(); const original = props.photo!; await fill('快照名称', '未保存新快照'); await click('重命名快照 Warm');
    await render({ photo: null }); expect(container.querySelector('dialog')).toBeNull(); expect(input('快照名称').value).toBe('');
    expect(button('创建虚拟副本').disabled).toBe(true); expect(button('保存快照').disabled).toBe(true); expectNoActions();
    await render({ photo: original }); expect(container.querySelector('dialog')).toBeNull(); expect(input('快照名称').value).toBe('');
  });

  it('disables every mutation in a read-only catalog and guards direct create submissions', async () => {
    await mount(); await fill('快照名称', '草稿'); await render({ canWrite: false });
    const controls = [...container.querySelectorAll<HTMLButtonElement | HTMLInputElement>('.photo-versions button, .photo-versions input')];
    expect(controls.every(control => control.disabled)).toBe(true);
    for (const control of controls) if (control instanceof HTMLButtonElement) await act(async () => control.click());
    await act(async () => container.querySelector('.photo-versions form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    expectNoActions(); expect(container.querySelector('dialog')).toBeNull();
  });

  it.each(['重命名快照', '更新快照'])('guards %s when write access is lost while its dialog is open', async label => {
    await mount(); await click(`${label} Warm`); if (label === '重命名快照') await fill('快照新名称', '保留草稿');
    await render({ canWrite: false });
    expect(button(label === '重命名快照' ? '保存快照名称' : '确认更新快照').disabled).toBe(true);
    if (label === '重命名快照') expect(input('快照新名称').disabled).toBe(true);
    await submitDialog(); expectNoActions();
    await render({ canWrite: true });
    if (label === '重命名快照') expect(input('快照新名称').value).toBe('保留草稿');
    await submitDialog();
    if (label === '重命名快照') expect(onRenameSnapshot).toHaveBeenCalledExactlyOnceWith('photo-a', 'warm', '保留草稿');
    else expect(onUpdateSnapshot).toHaveBeenCalledExactlyOnceWith('photo-a', 'warm');
  });
});

describe('Existing snapshot actions', () => {
  it('sorts displayed names and reorders renamed snapshots without changing stored order', async () => {
    const photo = makePhoto(); photo.snapshots = [
      { id: 'zulu', name: 'Zulu', createdAt: 10, settings: defaultEdits() },
      { id: 'alpha', name: 'Alpha', createdAt: 20, settings: defaultEdits() },
      { id: 'mike', name: 'Mike', createdAt: 30, settings: defaultEdits() },
    ];
    const before = structuredClone(photo.snapshots); await mount({ photo });
    const names = () => [...container.querySelectorAll('.photo-snapshot-row > button:first-child span')].map(element => element.textContent);
    expect(names()).toEqual(['Alpha', 'Mike', 'Zulu']); expect(photo.snapshots).toEqual(before);
    await click('重命名快照 Zulu'); await fill('快照新名称', 'Bravo'); await submitDialog();
    expect(onRenameSnapshot).toHaveBeenCalledExactlyOnceWith('photo-a', 'zulu', 'Bravo');
    const renamed = { ...photo, snapshots: photo.snapshots.map(snapshot => snapshot.id === 'zulu' ? { ...snapshot, name: 'Bravo' } : snapshot) };
    await render({ photo: renamed }); expect(names()).toEqual(['Alpha', 'Bravo', 'Mike']);
    expect(renamed.snapshots.map(snapshot => snapshot.id)).toEqual(['zulu', 'alpha', 'mike']); expect(photo.snapshots).toEqual(before);
  });

  it('preserves create, restore and delete callbacks and their accessible names', async () => {
    await mount(); await click('创建虚拟副本'); expect(onCreateCopy).toHaveBeenCalledOnce();
    await fill('快照名称', '新快照'); await click('保存快照'); expect(onCreateSnapshot).toHaveBeenCalledExactlyOnceWith('新快照'); expect(input('快照名称').value).toBe('');
    await click('恢复快照 黑白'); expect(onRestoreSnapshot).toHaveBeenCalledExactlyOnceWith('mono');
    await click('删除快照 Warm'); expect(onDeleteSnapshot).toHaveBeenCalledExactlyOnceWith('warm');
    expect(onRenameSnapshot).not.toHaveBeenCalled(); expect(onUpdateSnapshot).not.toHaveBeenCalled();
  });

  it('retains a failed creation draft and enforces the snapshot capacity in the submit handler', async () => {
    onCreateSnapshot.mockReturnValue(false); await mount(); await fill('快照名称', '新快照'); await click('保存快照');
    expect(input('快照名称').value).toBe('新快照'); expect(container.querySelector('[role="status"]')).toBeNull();
    const full = { ...props.photo!, snapshots: Array.from({ length: 100 }, (_, index) => ({ id: String(index), name: `快照 ${index}`, createdAt: index, settings: defaultEdits() })) };
    await render({ photo: full }); expect(button('保存快照').disabled).toBe(true);
    await act(async () => container.querySelector('.photo-versions form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    expect(onCreateSnapshot).toHaveBeenCalledOnce();
  });
});

describe('Snapshot comparison baseline', () => {
  it('copies an explicit snapshot target to Before without restoring the photo', async () => {
    await mount(); const before = structuredClone(props.photo);
    await click('将快照 Warm 用作修改前比较');
    expect(onSetSnapshotAsBefore).toHaveBeenCalledExactlyOnceWith('photo-a', 'warm');
    expect(onRestoreSnapshot).not.toHaveBeenCalled(); expect(onUpdateSnapshot).not.toHaveBeenCalled(); expect(props.photo).toEqual(before);
    expect(container.querySelector('[role="status"]')!.textContent).toBe('已将快照「Warm」用于修改前比较');
    expect(onPreviewSnapshot).toHaveBeenLastCalledWith('photo-a', null);
  });

  it('offers a reset only for an existing custom baseline and forwards the correct photo', async () => {
    await mount(); expect(container.textContent).not.toContain('恢复默认修改前比较');
    await render({ photo: { ...makePhoto('photo-b'), beforeSettings: { ...defaultEdits(), exposure: 1 } } });
    expect(container.textContent).toContain('修改前比较：自定义设置'); await click('恢复默认修改前比较');
    expect(onResetBeforeSettings).toHaveBeenCalledExactlyOnceWith('photo-b');
    expect(container.querySelector('[role="status"]')!.textContent).toBe('已恢复默认修改前比较');
    expect(onRestoreSnapshot).not.toHaveBeenCalled();
  });

  it('does not announce a failed baseline change or reset as successful', async () => {
    onSetSnapshotAsBefore.mockReturnValue(false); onResetBeforeSettings.mockReturnValue(false);
    await mount({ photo: { ...makePhoto(), beforeSettings: defaultEdits() } });
    await click('将快照 Warm 用作修改前比较'); await click('恢复默认修改前比较');
    expect(container.querySelector('[role="status"]')).toBeNull();
  });

  it('blocks both baseline mutations when writes are unavailable', async () => {
    await mount({ photo: { ...makePhoto(), beforeSettings: defaultEdits() }, canWrite: false });
    expect(button('将快照 Warm 用作修改前比较').disabled).toBe(true); expect(button('恢复默认修改前比较').disabled).toBe(true);
    await click('将快照 Warm 用作修改前比较'); await click('恢复默认修改前比较'); expectNoActions();
  });
});

describe('Transient snapshot previews', () => {
  it('previews on mouse entry and clears on leaving without performing any writes', async () => {
    await mount(); await pointer(previewRow(), 'pointerover');
    expect(onPreviewSnapshot).toHaveBeenLastCalledWith('photo-a', 'warm'); expectNoActions();
    await pointer(previewRow(), 'pointerout'); expect(onPreviewSnapshot).toHaveBeenLastCalledWith('photo-a', null);
  });

  it('supports keyboard focus in a read-only catalog and clears when focus leaves the row', async () => {
    await mount({ canWrite: false }); expect(previewRow().tabIndex).toBe(0);
    await focus(previewRow()); expect(onPreviewSnapshot).toHaveBeenLastCalledWith('photo-a', 'warm');
    await focus(previewRow('黑白')); expect(onPreviewSnapshot).toHaveBeenLastCalledWith('photo-a', 'mono');
    await focus(button('副本与快照')); expect(onPreviewSnapshot).toHaveBeenLastCalledWith('photo-a', null); expectNoActions();
  });

  it('keeps preview when moving focus or the mouse between controls inside one row', async () => {
    await mount(); await focus(previewRow()); onPreviewSnapshot.mockClear();
    await focus(button('将快照 Warm 用作修改前比较'));
    expect(onPreviewSnapshot.mock.calls.every(([, id]) => id === 'warm')).toBe(true);
    onPreviewSnapshot.mockClear();
    await pointer(button('恢复快照 Warm'), 'pointerout', 'mouse', button('更新快照 Warm'));
    expect(onPreviewSnapshot).not.toHaveBeenCalled();
  });

  it('clears on pointer leave even when the row still has keyboard focus', async () => {
    await mount(); await focus(previewRow()); await pointer(previewRow(), 'pointerout');
    expect(document.activeElement).toBe(previewRow()); expect(onPreviewSnapshot).toHaveBeenLastCalledWith('photo-a', null);
  });

  it('ignores touch entry and focus but permits subsequent keyboard navigation', async () => {
    await mount(); await pointer(previewRow(), 'pointerover', 'touch'); expect(onPreviewSnapshot).not.toHaveBeenCalled();
    await pointer(previewRow(), 'pointerdown', 'touch'); onPreviewSnapshot.mockClear();
    await focus(button('恢复快照 Warm')); expect(onPreviewSnapshot).not.toHaveBeenCalled(); expectNoActions();
    await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' })));
    await focus(previewRow('黑白')); expect(onPreviewSnapshot).toHaveBeenLastCalledWith('photo-a', 'mono');
  });

  it.each(['重命名快照', '更新快照'])('clears for %s and suppresses automatic return focus after closing', async label => {
    await mount(); await focus(previewRow()); await click(`${label} Warm`);
    expect(onPreviewSnapshot).toHaveBeenLastCalledWith('photo-a', null);
    await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' })));
    await click('取消'); onPreviewSnapshot.mockClear(); await focus(button(`${label} Warm`));
    expect(onPreviewSnapshot).not.toHaveBeenCalled();
    await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' })));
    await focus(button('将快照 Warm 用作修改前比较')); expect(onPreviewSnapshot).toHaveBeenLastCalledWith('photo-a', 'warm');
  });

  it('clears when the panel is collapsed even if no pointer leave or blur event occurs', async () => {
    await mount(); await pointer(previewRow(), 'pointerover'); await click('副本与快照');
    expect(container.querySelector('.photo-snapshot-row')).toBeNull(); expect(onPreviewSnapshot).toHaveBeenLastCalledWith('photo-a', null);
  });
});
