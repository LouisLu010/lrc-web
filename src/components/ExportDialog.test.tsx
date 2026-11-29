// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPhotoRecord } from '../lib/catalog';
import { exportPhotos } from '../lib/export';
import type { ExportOptions, Photo } from '../types';
import { ExportDialog } from './Dialogs';

vi.mock('../lib/export', () => ({ exportPhotos: vi.fn() }));

let root: Root;
let container: HTMLDivElement;
let photos: Photo[];
const onClose = vi.fn();
const onDone = vi.fn();
const exporting = vi.mocked(exportPhotos);

async function render(selected = photos.slice(0, 1), allPhotos = photos) {
  await act(async () => root.render(createElement(ExportDialog, { selected, allPhotos, onClose, onDone })));
}
function input(label: string) {
  const element = container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  expect(element).not.toBeNull(); return element!;
}
function select(label: string) {
  const element = container.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`);
  expect(element).not.toBeNull(); return element!;
}
function button(label: string) {
  const element = [...container.querySelectorAll<HTMLButtonElement>('button')].find(item => item.getAttribute('aria-label') === label || item.textContent === label);
  expect(element).toBeDefined(); return element!;
}
async function choose(label: string, value: string) {
  await act(async () => { const element = select(label); element.value = value; element.dispatchEvent(new Event('change', { bubbles: true })); });
}
async function fill(label: string, value: string) {
  await act(async () => {
    const element = input(label);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function click(label: string) { await act(async () => button(label).click()); }
function deferred() {
  let resolve!: () => void;
  let reject!: (cause: unknown) => void;
  const promise = new Promise<void>((fulfilled, rejected) => { resolve = fulfilled; reject = rejected; });
  return { promise, resolve, reject };
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.spyOn(HTMLDialogElement.prototype, 'showModal').mockImplementation(function (this: HTMLDialogElement) { this.open = true; });
  vi.spyOn(HTMLDialogElement.prototype, 'close').mockImplementation(function (this: HTMLDialogElement) { this.open = false; });
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
  exporting.mockReset(); exporting.mockResolvedValue(undefined); onClose.mockReset(); onDone.mockReset();
  photos = ['a', 'b', 'c'].map(id => ({ ...createPhotoRecord({ id, name: `${id}.jpg`, blob: new Blob([id]), source: '', thumbnail: '', width: 400, height: 300, bytes: 1, mime: 'image/jpeg', importedAt: 1 }), url: `test:${id}` }));
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('Original export options', () => {
  it('retains rendered JPEG defaults and offers an explicit original-file format', async () => {
    await render();
    expect(select('导出格式').value).toBe('jpeg'); expect(select('导出尺寸').value).toBe('0');
    expect(input('导出质量').value).toBe('92'); expect(input('文件名后缀').value).toBe('-edited'); expect(input('文字水印').value).toBe('');
    const original = [...select('导出格式').options].find(option => option.value === 'original');
    expect(original?.textContent).toBe('原文件（不含调整）');
    expect(container.querySelector('.panel-note')!.textContent).toContain('不保留原始 EXIF');
  });

  it('hides render controls and explains exact original contents without adding a default suffix', async () => {
    await render(); await choose('导出格式', 'original');
    for (const label of ['导出尺寸', '导出质量', '文字水印']) expect(container.querySelector(`[aria-label="${label}"]`)).toBeNull();
    expect(input('文件名后缀').value).toBe('');
    const note = container.querySelector('.panel-note')!.textContent;
    expect(note).toContain('原始文件字节及原始 EXIF'); expect(note).toContain('不包含应用内调整或新增元数据');
    expect(note).toContain('不生成 XMP'); expect(note).toContain('多张照片打包为 ZIP');
    expect(select('导出范围').value).toBe('selected'); expect(button('导出 1 张照片').disabled).toBe(false);
  });

  it('remembers original and rendered suffixes independently without losing rendered settings', async () => {
    await render(); await choose('导出尺寸', '1920'); await fill('导出质量', '73');
    await fill('文件名后缀', '-portfolio'); await fill('文字水印', '© Studio');
    await choose('导出格式', 'original'); expect(input('文件名后缀').value).toBe(''); await fill('文件名后缀', '-source');
    for (const format of ['png', 'webp', 'jpeg']) {
      await choose('导出格式', format);
      expect(input('文件名后缀').value).toBe('-portfolio'); expect(select('导出尺寸').value).toBe('1920'); expect(input('文字水印').value).toBe('© Studio');
      if (format === 'png') expect(container.querySelector('[aria-label="导出质量"]')).toBeNull();
      else expect(input('导出质量').value).toBe('73');
      await choose('导出格式', 'original'); expect(input('文件名后缀').value).toBe('-source');
    }
    await click('导出 1 张照片');
    expect(exporting.mock.calls[0][1]).toEqual({ format: 'original', suffix: '-source', quality: 0.73, maxDimension: 1920, watermark: '© Studio' });
  });

  it('passes the selected source records without mutating photos or applying their edits', async () => {
    photos[1].edits.exposure = 2; photos[1].metadata.camera = 'Test Camera'; const selected = [photos[1]];
    const before = structuredClone({ ...selected[0], blob: null }); const originalBlob = selected[0].blob;
    await render(selected); await choose('导出格式', 'original'); await click('导出 1 张照片');
    expect(exporting).toHaveBeenCalledOnce(); expect(exporting.mock.calls[0][0]).toBe(selected);
    expect(exporting.mock.calls[0][1]).toEqual({ format: 'original', suffix: '', quality: 0.92, maxDimension: 0, watermark: '' });
    expect({ ...selected[0], blob: null }).toEqual(before); expect(selected[0].blob).toBe(originalBlob); expect(await selected[0].blob!.text()).toBe('b');
    expect(onDone).toHaveBeenCalledExactlyOnceWith('已导出 1 个原文件'); expect(onClose).toHaveBeenCalledOnce();
  });

  it('retains collection scope across format switches and reports multi-file ZIP completion', async () => {
    await render(); await choose('导出范围', 'all'); await choose('导出格式', 'original'); await choose('导出格式', 'jpeg'); await choose('导出格式', 'original');
    expect(select('导出范围').value).toBe('all'); await click('导出 3 张照片');
    expect(exporting.mock.calls[0][0]).toBe(photos); expect(onDone).toHaveBeenCalledExactlyOnceWith('已导出 3 个原文件（ZIP）');
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('allows an empty selection to switch to a nonempty collection without exporting an empty range', async () => {
    await render([]); await choose('导出格式', 'original');
    expect(button('导出 0 张照片').disabled).toBe(true); await click('导出 0 张照片'); expect(exporting).not.toHaveBeenCalled();
    await choose('导出范围', 'all'); expect(button('导出 3 张照片').disabled).toBe(false); await click('导出 3 张照片');
    expect(exporting.mock.calls[0][0]).toBe(photos);
  });

  it('preserves the rendered-export contract after switching back from originals', async () => {
    await render(photos.slice(0, 2)); await fill('文件名后缀', '-final'); await choose('导出格式', 'original'); await fill('文件名后缀', '-raw');
    await choose('导出格式', 'png'); await click('导出 2 张照片');
    expect(exporting.mock.calls[0][1]).toEqual({ format: 'png', suffix: '-final', quality: 0.92, maxDimension: 0, watermark: '' });
    expect(onDone).toHaveBeenCalledExactlyOnceWith('已导出 2 张照片（ZIP）');
  });
});

describe('Export progress and recovery', () => {
  it.each(['jpeg', 'original'] as const)('locks %s controls and all close paths while exporting', async format => {
    const task = deferred(); exporting.mockReturnValueOnce(task.promise);
    await render(); await choose('导出格式', format);
    await act(async () => { button('导出 1 张照片').click(); button('导出 1 张照片').click(); });
    expect(exporting).toHaveBeenCalledOnce();
    const controls = [...container.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLButtonElement>('.modal-body input, .modal-body select, .modal-footer button')];
    expect(controls.length).toBeGreaterThan(4); expect(controls.every(control => control.disabled)).toBe(true);
    expect(button('关闭对话框').disabled).toBe(true);
    expect(container.querySelector('progress')!.value).toBe(0); expect(container.querySelector('.export-progress')!.textContent).toBe('正在处理 0 / 1');
    await click('取消'); await click('关闭对话框');
    const dialog = container.querySelector('dialog')!;
    await act(async () => {
      dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
      dialog.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: -1, clientY: -1 }));
    });
    expect(onClose).not.toHaveBeenCalled(); expect(onDone).not.toHaveBeenCalled();
    await act(async () => task.resolve()); expect(onClose).toHaveBeenCalledOnce(); expect(onDone).toHaveBeenCalledOnce();
  });

  it('shows original-read errors, resets progress before retry and completes only on success', async () => {
    const first = deferred(); const retry = deferred(); exporting.mockReturnValueOnce(first.promise).mockReturnValueOnce(retry.promise);
    await render(photos); await choose('导出格式', 'original'); await fill('文件名后缀', '-archive'); await click('导出 3 张照片');
    await act(async () => exporting.mock.calls[0][2](2)); expect(container.querySelector('progress')!.value).toBe(2);
    await act(async () => first.reject(new Error('Original image is missing: c.jpg.')));
    expect(container.querySelector('[role="alert"]')!.textContent).toBe('原文件导出失败：Original image is missing: c.jpg.');
    expect(container.querySelector('progress')).toBeNull(); expect(onClose).not.toHaveBeenCalled(); expect(onDone).not.toHaveBeenCalled();
    expect(select('导出格式').disabled).toBe(false); expect(input('文件名后缀').value).toBe('-archive');
    await click('导出 3 张照片');
    expect(container.querySelector('[role="alert"]')).toBeNull(); expect(container.querySelector('progress')!.value).toBe(0);
    expect(exporting.mock.calls[1][1].suffix).toBe('-archive'); expect(onDone).not.toHaveBeenCalled();
    await act(async () => { exporting.mock.calls[1][2](3); retry.resolve(); });
    expect(onDone).toHaveBeenCalledExactlyOnceWith('已导出 3 个原文件（ZIP）'); expect(onClose).toHaveBeenCalledOnce();
  });

  it.each([
    ['jpeg', new Error('Encoding failed.'), '导出失败：Encoding failed.'],
    ['original', null, '原文件导出失败：请重试。'],
  ] satisfies [ExportOptions['format'], unknown, string][])('keeps the %s dialog open with a clear failure message', async (format, cause, message) => {
    exporting.mockRejectedValueOnce(cause); await render(); await choose('导出格式', format); await click('导出 1 张照片');
    expect(container.querySelector('[role="alert"]')!.textContent).toBe(message);
    expect(onDone).not.toHaveBeenCalled(); expect(onClose).not.toHaveBeenCalled(); expect(button('导出 1 张照片').disabled).toBe(false);
    await click('取消'); expect(onClose).toHaveBeenCalledOnce();
  });
});
