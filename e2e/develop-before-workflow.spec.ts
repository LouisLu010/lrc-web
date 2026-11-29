import { expect, test, type Locator, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { PhotoRecord } from '../src/types';

interface ImageFile { name: string; mimeType: string; buffer: Buffer }
type StoredPhotos = Record<string, PhotoRecord>;
const photoButton = (page: Page, name: string) => page.getByRole('button', { name: `切换到 ${name}`, exact: true });
const main = (page: Page) => page.locator('.image-positioner > .photo-canvas');
const beforeOnly = (page: Page) => page.locator('.before-photo-positioner > .photo-canvas');
const before = (page: Page) => page.locator('.comparison > div').first().locator('canvas');
const after = (page: Page) => page.locator('.comparison > div').last().locator('canvas');
const input = (page: Page, label: string) => page.getByRole('spinbutton', { name: `${label}数值`, exact: true });
const currentBefore = (page: Page) => page.getByRole('button', { name: '将当前设置用作修改前', exact: true });
const historyBefore = (page: Page, id: string) => page.locator(`.history-entry[data-history-id="${id}"] .history-before-button`);
const editState = (photo: PhotoRecord) => ({ edits: photo.edits, history: photo.history, historyIndex: photo.historyIndex });
const editsOf = (photos: StoredPhotos) => Object.fromEntries(Object.entries(photos).map(([name, photo]) => [name, photo.edits]));

function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  return errors;
}
async function ready(page: Page, url = '/', count = 2) {
  await page.goto(url); await expect(page.locator('.loading-overlay')).not.toBeVisible(); await expect(page.locator('.filmstrip-photo')).toHaveCount(count);
}
async function saved(page: Page) { await expect(page.locator('.save-status')).toHaveText('已保存到本地'); }
async function panel(page: Page, name: string, open = true) {
  const button = page.getByRole('button', { name, exact: true }); if (await button.getAttribute('aria-expanded') !== String(open)) await button.click();
}
async function view(page: Page, mode: 'after' | 'before' | 'compare') {
  const label = { after: '单张视图', before: '仅修改前', compare: '修改前后对比' }[mode]; const button = page.getByRole('button', { name: label, exact: true });
  if (await button.getAttribute('aria-pressed') !== 'true') await button.click(); await expect(button).toHaveAttribute('aria-pressed', 'true');
  await expect(mode === 'after' ? main(page) : mode === 'before' ? beforeOnly(page) : before(page)).toHaveAttribute('data-ready', 'true');
}
async function develop(page: Page, name: string) {
  await photoButton(page, name).click(); await page.getByRole('navigation', { name: '工作模块', exact: true }).getByRole('button', { name: '修改照片', exact: true }).click(); await view(page, 'after');
}
async function value(page: Page, label: string, amount: number) { await input(page, label).fill(String(amount)); await input(page, label).press('Enter'); await saved(page); }
async function makePng(page: Page, name: string, color = '#526a87'): Promise<ImageFile> {
  const base64 = await page.evaluate(color => {
    const canvas = document.createElement('canvas'); canvas.width = 120; canvas.height = 80;
    const drawing = canvas.getContext('2d')!; drawing.fillStyle = color; drawing.fillRect(0, 0, 120, 80);
    drawing.fillStyle = '#b48b65'; drawing.fillRect(20, 15, 60, 40); drawing.fillStyle = '#294a39'; drawing.fillRect(85, 40, 20, 30);
    return canvas.toDataURL('image/png').split(',')[1];
  }, color); return { name, mimeType: 'image/png', buffer: Buffer.from(base64, 'base64') };
}
async function importPhotos(page: Page, files: ImageFile[]) {
  const count = await page.locator('.filmstrip-photo').count(); await page.getByRole('button', { name: '添加更多照片', exact: true }).click();
  await page.getByTestId('import-files').setInputFiles(files); await expect(page.getByRole('dialog', { name: '导入照片', exact: true })).not.toBeVisible();
  await expect(page.locator('.filmstrip-photo')).toHaveCount(count + files.length); await saved(page);
}
async function records(page: Page): Promise<StoredPhotos> {
  // 只读检查当前目录，不通过测试代码修改照片或视图状态。
  return page.evaluate(() => new Promise<StoredPhotos>((resolve, reject) => {
    const opening = indexedDB.open('classic-web-darkroom'); opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      const db = opening.result; const transaction = db.transaction('photos', 'readonly'); const request = transaction.objectStore('photos').getAll();
      transaction.oncomplete = () => { db.close(); resolve(Object.fromEntries((request.result as PhotoRecord[]).map(photo => [photo.copyName ? `${photo.name} · ${photo.copyName}` : photo.name, photo]))); };
      transaction.onerror = transaction.onabort = () => { db.close(); reject(transaction.error); };
    };
  }));
}
async function current(page: Page, name: string) { await saved(page); return (await records(page))[name]; }
async function frame(canvas: Locator) {
  await expect(canvas).toHaveAttribute('data-ready', 'true');
  return canvas.evaluate(element => { const canvas = element as HTMLCanvasElement; return { width: canvas.width, height: canvas.height, rgba: [...canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data] }; });
}
const hash = (image: Awaited<ReturnType<typeof frame>>) => createHash('sha256').update(Buffer.from(image.rgba)).digest('hex');
async function expectFrame(canvas: Locator, expected: Awaited<ReturnType<typeof frame>>) {
  await expect.poll(async () => hash(await frame(canvas))).toBe(hash(expected)); expect(await frame(canvas)).toEqual(expected);
}
async function digest(canvas: Locator) {
  await expect(canvas).toHaveAttribute('data-ready', 'true');
  return canvas.evaluate(async element => {
    const canvas = element as HTMLCanvasElement; const rgba = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
    const bytes = await crypto.subtle.digest('SHA-256', rgba);
    return { width: canvas.width, height: canvas.height, sha256: [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, '0')).join('') };
  });
}
async function histogram(page: Page) { return page.locator('.histogram path').evaluateAll(paths => paths.map(path => path.getAttribute('d'))); }
async function geometry(page: Page, canvas: Locator) {
  const size = await canvas.evaluate(element => { const c = element as HTMLCanvasElement; const box = c.getBoundingClientRect(); return { intrinsic: c.width / c.height, displayed: box.width / box.height }; });
  expect(size.displayed).toBeCloseTo(size.intrinsic, 2); const box = (await canvas.boundingBox())!; const stage = (await page.locator('.photo-stage').boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(stage.x - 1); expect(box.x + box.width).toBeLessThanOrEqual(stage.x + stage.width + 1);
  expect(box.y).toBeGreaterThanOrEqual(stage.y - 1); expect(box.y + box.height).toBeLessThanOrEqual(stage.y + stage.height + 1);
}
async function layout(page: Page, direction: 'left-right' | 'top-bottom') {
  await page.getByRole('button', { name: direction === 'left-right' ? '左右完整对比' : '上下完整对比', exact: true }).click();
  await expect(page.locator('.comparison')).toHaveClass(`comparison comparison-${direction}`); await expect(before(page)).toHaveAttribute('data-ready', 'true'); await expect(after(page)).toHaveAttribute('data-ready', 'true');
  const first = (await before(page).boundingBox())!; const second = (await after(page).boundingBox())!;
  if (direction === 'left-right') expect(first.x + first.width).toBeLessThanOrEqual(second.x); else expect(first.y + first.height).toBeLessThanOrEqual(second.y);
  await geometry(page, before(page)); await geometry(page, after(page));
}
async function crop(page: Page, rotate: boolean, right: number, bottom: number) {
  await page.getByRole('button', { name: '裁剪工具', exact: true }).click(); await page.getByRole('button', { name: '重置', exact: true }).click();
  if (rotate) await page.getByRole('button', { name: '顺时针旋转', exact: true }).click(); await page.getByLabel('裁剪宽高比', { exact: true }).selectOption('0');
  await expect(main(page)).toHaveAttribute('data-ready', 'true'); const box = (await page.locator('.image-positioner').boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.1, box.y + box.height * 0.1); await page.mouse.down();
  await page.mouse.move(box.x + box.width * right, box.y + box.height * bottom, { steps: 6 }); await page.mouse.up();
  await page.getByRole('button', { name: '完成裁剪', exact: true }).click(); await saved(page);
}
async function exportedFrame(page: Page) {
  await page.locator('.header-export').click(); const dialog = page.getByRole('dialog', { name: '导出照片', exact: true }); await dialog.getByLabel('导出格式', { exact: true }).selectOption('png');
  const pending = page.waitForEvent('download'); await dialog.getByRole('button', { name: '导出 1 张照片', exact: true }).click(); const bytes = await readFile((await (await pending).path())!); await expect(dialog).not.toBeVisible();
  return page.evaluate(async base64 => { const image = new Image(); image.src = `data:image/png;base64,${base64}`; await image.decode(); const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height; const drawing = canvas.getContext('2d')!; drawing.drawImage(image, 0, 0); return { width: canvas.width, height: canvas.height, rgba: [...drawing.getImageData(0, 0, canvas.width, canvas.height).data] }; }, bytes.toString('base64'));
}
async function many(page: Page, names: string[]) { await photoButton(page, names[0]).click(); for (const name of names.slice(1)) await photoButton(page, name).click({ modifiers: ['ControlOrMeta'] }); await expect(page.locator('.filmstrip-photo.selected')).toHaveCount(names.length); }
async function backup(page: Page) {
  await saved(page); await page.getByRole('button', { name: '目录备份与恢复', exact: true }).click(); const pending = page.waitForEvent('download'); await page.getByRole('button', { name: '下载目录备份', exact: true }).click();
  const bytes = await readFile((await (await pending).path())!); await expect(page.getByRole('status').filter({ hasText: '目录备份已下载' })).toBeVisible(); await page.getByRole('button', { name: '完成', exact: true }).click(); return bytes;
}

test('default Before Only retains current geometry and independent shortcuts respect input, dialogs, repeat, composition and tool boundaries without writing the catalog', async ({ page }) => {
  test.setTimeout(120000); const errors = watchErrors(page); await ready(page); const file = await makePng(page, 'before-shortcuts.png'); await importPhotos(page, [file]); await develop(page, file.name);
  await crop(page, true, 0.85, 0.9); const geometricOriginal = await frame(main(page)); await value(page, '曝光度', 0.8); const edited = await frame(main(page)); const original = await records(page);
  await page.locator('.photo-stage').click({ position: { x: 8, y: 8 } }); await page.keyboard.press('\\'); await expectFrame(beforeOnly(page), geometricOriginal); await geometry(page, beforeOnly(page));
  await page.keyboard.press('y'); await expectFrame(before(page), geometricOriginal); await expectFrame(after(page), edited);
  await page.keyboard.press('y'); await expectFrame(main(page), edited); await page.keyboard.press('y'); await page.keyboard.press('\\'); await expectFrame(beforeOnly(page), geometricOriginal);
  await page.keyboard.press('\\'); await expectFrame(main(page), edited);
  await page.keyboard.down('\\'); await expect(beforeOnly(page)).toHaveAttribute('data-ready', 'true'); await page.keyboard.down('\\'); await expect(beforeOnly(page)).toHaveAttribute('data-ready', 'true'); await page.keyboard.up('\\');
  await page.keyboard.press('\\'); await expect(main(page)).toHaveAttribute('data-ready', 'true');
  await page.dispatchEvent('body', 'keydown', { key: '\\', code: 'Backslash', isComposing: true }); await page.dispatchEvent('body', 'keydown', { key: 'y', code: 'KeyY', repeat: true }); await expect(main(page)).toHaveAttribute('data-ready', 'true');
  await panel(page, '副本与快照'); const draft = page.getByRole('textbox', { name: '快照名称', exact: true }); await draft.fill('快捷键草稿'); await draft.press('y'); await draft.press('\\'); await expect(main(page)).toHaveAttribute('data-ready', 'true');
  await page.getByRole('button', { name: '使用帮助', exact: true }).click(); await page.keyboard.press('y'); await page.keyboard.press('\\'); await expect(main(page)).toHaveAttribute('data-ready', 'true'); await page.keyboard.press('Escape');
  for (const [tool, done] of [['裁剪工具', '完成裁剪'], ['修复工具', '完成修复'], ['局部蒙版工具', '完成蒙版']]) {
    await view(page, 'before'); await page.getByRole('button', { name: tool, exact: true }).click(); await expect(beforeOnly(page)).toHaveCount(0); await expect(main(page)).toHaveAttribute('data-ready', 'true');
    await page.getByRole('button', { name: done, exact: true }).click(); await expect(page.getByRole('button', { name: '单张视图', exact: true })).toHaveAttribute('aria-pressed', 'true');
  }
  expect(await records(page)).toEqual(original); expect(errors).toEqual([]);
});

test('current and historical Before baselines reproduce every curve and crop pixel, keep their own aspect in all views and leave exports on After', async ({ page }) => {
  test.setTimeout(120000); const errors = watchErrors(page); await ready(page); const file = await makePng(page, 'before-workflow-geometry.png'); await importPhotos(page, [file]); await develop(page, file.name);
  await value(page, '曝光度', -0.6); await panel(page, '色调曲线'); await page.getByRole('button', { name: '点曲线模式', exact: true }).click(); await page.getByRole('button', { name: '红色曲线通道', exact: true }).click(); await value(page, '曲线输出', 75);
  await crop(page, true, 0.85, 0.9); const portrait = await frame(main(page)); const old = await current(page, file.name); const historyId = old.history[old.historyIndex].id;
  expect(portrait.height).toBeGreaterThan(portrait.width); await currentBefore(page).click(); await saved(page); await expectFrame(before(page), portrait); await expectFrame(after(page), portrait);
  expect(editState(await current(page, file.name))).toEqual(editState(old)); expect((await current(page, file.name)).beforeSettings).toEqual(old.edits);
  await crop(page, false, 0.9, 0.65); await value(page, '曝光度', 0.9); await panel(page, '色调曲线'); await page.getByRole('button', { name: '红色曲线通道', exact: true }).click(); await value(page, '曲线输出', 35);
  const landscape = await frame(main(page)); expect(landscape.width).toBeGreaterThan(landscape.height); const edited = await current(page, file.name);
  for (const direction of ['left-right', 'top-bottom'] as const) { await layout(page, direction); await expectFrame(before(page), portrait); await expectFrame(after(page), landscape); }
  await view(page, 'before'); await expectFrame(beforeOnly(page), portrait); await geometry(page, beforeOnly(page)); expect(await exportedFrame(page)).toEqual(landscape);
  await currentBefore(page).click(); await saved(page); await expectFrame(before(page), landscape); await expectFrame(after(page), landscape);
  await panel(page, '历史记录'); await historyBefore(page, historyId).click(); await saved(page); await expectFrame(before(page), portrait); await expectFrame(after(page), landscape);
  const assigned = await current(page, file.name); expect(assigned.beforeSettings).toEqual(old.edits); expect(editState(assigned)).toEqual(editState(edited));
  await view(page, 'before'); await value(page, '曝光度', 0.4); await expectFrame(beforeOnly(page), portrait); expect((await current(page, file.name)).beforeSettings).toEqual(old.edits); expect(errors).toEqual([]);
});

test('history and current settings update only the active virtual copy baseline while preserving selected batch redo and history positions', async ({ page }) => {
  test.setTimeout(120000); const errors = watchErrors(page); await ready(page); const a = await makePng(page, 'before-history-family.png'); const b = await makePng(page, 'before-history-other.png', '#685b84'); await importPhotos(page, [a, b]); await develop(page, a.name);
  await value(page, '曝光度', -0.4);
  await value(page, '色温', 20); await currentBefore(page).click(); await saved(page); await panel(page, '副本与快照'); await page.getByRole('button', { name: '创建虚拟副本', exact: true }).click(); const copyName = `${a.name} · 副本 1`;
  await develop(page, copyName); await value(page, '曝光度', -0.7); const target = await current(page, copyName); const historical = target.history[target.historyIndex]; const historicalFrame = await frame(main(page));
  await value(page, '色调', 15); await many(page, [a.name, b.name, copyName]); await page.getByRole('switch', { name: '自动同步', exact: true }).check(); await saved(page);
  const initial = await records(page); await value(page, '曝光度', 0.8); const batch = await records(page); await page.getByRole('button', { name: '撤销', exact: true }).click(); await saved(page); expect(editsOf(await records(page))).toEqual(editsOf(initial));
  const undone = await records(page); await panel(page, '历史记录'); await historyBefore(page, historical.id).click(); await saved(page); const assigned = await records(page);
  expect(assigned[copyName].beforeSettings).toEqual(historical.settings); await expectFrame(before(page), historicalFrame);
  for (const [name, record] of Object.entries(undone)) { expect(editState(assigned[name])).toEqual(editState(record)); if (name !== copyName) expect(assigned[name]).toEqual(record); }
  await currentBefore(page).click(); await saved(page); const copied = await records(page); expect(copied[copyName].beforeSettings).toEqual(undone[copyName].edits);
  for (const [name, record] of Object.entries(assigned)) { expect(editState(copied[name])).toEqual(editState(record)); if (name !== copyName) expect(copied[name]).toEqual(record); }
  await expect(page.getByRole('button', { name: '重做', exact: true })).toBeEnabled(); await page.getByRole('button', { name: '重做', exact: true }).click(); await saved(page); expect(editsOf(await records(page))).toEqual(editsOf(batch));
  await page.getByRole('button', { name: '撤销', exact: true }).click(); await saved(page); expect(editsOf(await records(page))).toEqual(editsOf(initial));
  expect((await records(page))[copyName].beforeSettings).toEqual(undone[copyName].edits); expect((await records(page))[a.name].beforeSettings).toEqual(initial[a.name].beforeSettings);
  await expect(page.getByRole('switch', { name: '自动同步', exact: true })).toBeChecked(); await expect(page.locator('.filmstrip-photo.selected')).toHaveCount(3); expect(errors).toEqual([]);
});

test('Before Only preserves the edited full-resolution histogram while adjustments and rapid photo switches never substitute baseline pixels', async ({ page }) => {
  test.setTimeout(120000); const errors = watchErrors(page); await ready(page); const names = await page.locator('.filmstrip-photo').evaluateAll(buttons => buttons.map(button => button.getAttribute('aria-label')!.slice(4)));
  const expected: Record<string, { before: Awaited<ReturnType<typeof digest>>; histogram: (string | null)[] }> = {};
  for (const [index, name] of names.entries()) {
    await develop(page, name); await value(page, '曝光度', -0.5); const baseline = await digest(main(page)); await currentBefore(page).click(); await saved(page); await view(page, 'after'); await value(page, '曝光度', index ? 0.3 : 0.7);
    await expect(main(page)).toHaveAttribute('data-ready', 'true'); const afterHistogram = await histogram(page); expect(afterHistogram).toHaveLength(3); expected[name] = { before: baseline, histogram: afterHistogram };
    await view(page, 'before'); await expect.poll(() => digest(beforeOnly(page))).toEqual(baseline); await expect.poll(() => histogram(page)).toEqual(afterHistogram);
  }
  expect(expected[names[0]].histogram).not.toEqual(expected[names[1]].histogram);
  await photoButton(page, names[0]).click(); await expect.poll(() => digest(beforeOnly(page))).toEqual(expected[names[0]].before); await expect.poll(() => histogram(page)).toEqual(expected[names[0]].histogram);
  await value(page, '曝光度', 1.1); await expect.poll(() => digest(beforeOnly(page))).toEqual(expected[names[0]].before); await expect.poll(() => histogram(page)).not.toEqual(expected[names[0]].histogram); const changedHistogram = await histogram(page);
  await view(page, 'after'); await expect.poll(() => histogram(page)).toEqual(changedHistogram); await view(page, 'before');
  await photoButton(page, names[1]).click(); await photoButton(page, names[0]).click(); await photoButton(page, names[1]).click(); await expect.poll(() => digest(beforeOnly(page))).toEqual(expected[names[1]].before); await expect.poll(() => histogram(page)).toEqual(expected[names[1]].histogram);
  expect(errors).toEqual([]);
});

test('historical and current Before assignments survive refresh and a fresh ZIP restore independently of view and layout preferences', async ({ page, browser }) => {
  test.setTimeout(120000); const errors = watchErrors(page); await ready(page); const a = await makePng(page, 'before-history-archive.png'); const b = await makePng(page, 'before-current-archive.png', '#685b84'); await importPhotos(page, [a, b]);
  const expected: Record<string, { before: Awaited<ReturnType<typeof frame>>; after: Awaited<ReturnType<typeof frame>> }> = {};
  for (const [index, file] of [a, b].entries()) {
    await develop(page, file.name); await value(page, '曝光度', -0.5); const baseline = await frame(main(page)); const record = await current(page, file.name);
    if (index) { await currentBefore(page).click(); await saved(page); await view(page, 'after'); }
    await value(page, '曝光度', 0.6); const afterFrame = await frame(main(page));
    if (!index) { await panel(page, '历史记录'); await historyBefore(page, record.history[record.historyIndex].id).click(); await saved(page); }
    expected[file.name] = { before: baseline, after: afterFrame };
  }
  const initial = await records(page); await layout(page, 'top-bottom'); await view(page, 'before'); await page.reload(); await expect(page.locator('.loading-overlay')).not.toBeVisible();
  await expect(page.getByRole('button', { name: '单张视图', exact: true })).toHaveAttribute('aria-pressed', 'true'); await view(page, 'compare'); await expect(page.locator('.comparison-left-right')).toBeVisible();
  for (const file of [a, b]) expect((await records(page))[file.name].beforeSettings).toEqual(initial[file.name].beforeSettings);
  const archive = await backup(page); const context = await browser.newContext({ viewport: { width: 1536, height: 1024 } }); const restored = await context.newPage(); const restoreErrors = watchErrors(restored);
  try {
    await ready(restored, page.url()); await restored.getByRole('button', { name: '目录备份与恢复', exact: true }).click(); await restored.getByTestId('catalog-restore-file').setInputFiles({ name: 'before-workflow.zip', mimeType: 'application/zip', buffer: archive });
    await expect(restored.locator('.catalog-success')).toContainText('已恢复 4 张照片'); await restored.getByRole('button', { name: '完成', exact: true }).click(); await saved(restored); await restored.reload(); await expect(restored.locator('.loading-overlay')).not.toBeVisible();
    for (const file of [a, b]) { await develop(restored, file.name); expect((await records(restored))[file.name].beforeSettings).toEqual(initial[file.name].beforeSettings); await expectFrame(main(restored), expected[file.name].after); await view(restored, 'before'); await expectFrame(beforeOnly(restored), expected[file.name].before); expect(await exportedFrame(restored)).toEqual(expected[file.name].after); }
    expect(restoreErrors).toEqual([]);
  } finally { await context.close(); }
  expect(errors).toEqual([]);
});

test('a stale read-only tab can inspect Before and both layouts but cannot copy current or historical settings over the newer catalog', async ({ page, context }) => {
  test.setTimeout(120000); const errors = watchErrors(page); await ready(page); const file = await makePng(page, 'before-workflow-conflict.png'); await importPhotos(page, [file]); await develop(page, file.name);
  await value(page, '曝光度', -0.4); const baseline = await frame(main(page)); const historical = await current(page, file.name); const historyId = historical.history[historical.historyIndex].id; await currentBefore(page).click(); await saved(page); await view(page, 'after'); await value(page, '曝光度', 0.6);
  const stale = await context.newPage(); const staleErrors = watchErrors(stale);
  try {
    await ready(stale, page.url(), 3); await develop(stale, file.name); await panel(stale, '历史记录'); await value(page, '曝光度', 1); const committed = await records(page);
    await input(stale, '曝光度').fill('-1'); await input(stale, '曝光度').press('Enter'); await expect(stale.locator('.error-banner')).toContainText('已停止写入');
    await expect(currentBefore(stale)).toBeDisabled(); await expect(historyBefore(stale, historyId)).toBeDisabled();
    const local = await frame(main(stale)); const localHistogram = await histogram(stale); await view(stale, 'before'); await expectFrame(beforeOnly(stale), baseline); await expect.poll(() => histogram(stale)).toEqual(localHistogram);
    for (const direction of ['left-right', 'top-bottom'] as const) { await layout(stale, direction); await expectFrame(before(stale), baseline); await expectFrame(after(stale), local); }
    expect(await records(stale)).toEqual(committed); expect(staleErrors).toEqual([]);
  } finally { await stale.close(); }
  expect(errors).toEqual([]);
});

test.describe('mobile Before workflow', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
  test('touch defaults to a vertical comparison, respects explicit horizontal selection across resizes and exposes independent Before without clipped controls', async ({ page }) => {
    test.setTimeout(120000); const errors = watchErrors(page); await ready(page); const sampleName = (await page.locator('.filmstrip-photo').first().getAttribute('aria-label'))!.slice(4); await photoButton(page, sampleName).tap();
    await page.getByRole('button', { name: '打开调整面板', exact: true }).tap(); await value(page, '曝光度', -0.5); const old = await current(page, sampleName); const historyId = old.history[old.historyIndex].id;
    await page.getByRole('button', { name: '打开调整面板', exact: true }).tap(); await currentBefore(page).tap(); await saved(page); await expect(page.locator('.comparison-top-bottom')).toBeVisible();
    await page.getByRole('button', { name: '打开调整面板', exact: true }).tap(); await value(page, '曝光度', 0.7); await page.getByRole('button', { name: '打开目录面板', exact: true }).tap();
    const historyToggle = page.getByRole('button', { name: '历史记录', exact: true }); if (await historyToggle.getAttribute('aria-expanded') !== 'true') await historyToggle.tap(); await historyBefore(page, historyId).tap(); await saved(page);
    for (const name of ['打开目录面板', '打开调整面板']) await expect(page.getByRole('button', { name, exact: true })).toHaveAttribute('aria-expanded', 'false');
    await geometry(page, before(page)); await geometry(page, after(page)); await page.screenshot({ path: '/tmp/lrc-qa/develop-before-mobile-top-bottom.png' });
    await page.getByRole('button', { name: '左右完整对比', exact: true }).tap(); await expect(page.locator('.comparison-left-right')).toBeVisible();
    const first = (await before(page).boundingBox())!; const second = (await after(page).boundingBox())!; expect(first.x + first.width).toBeLessThanOrEqual(second.x); await geometry(page, before(page)); await geometry(page, after(page));
    await page.setViewportSize({ width: 900, height: 900 }); await page.setViewportSize({ width: 390, height: 844 }); await expect(page.locator('.comparison-left-right')).toBeVisible(); await page.screenshot({ path: '/tmp/lrc-qa/develop-before-mobile-left-right.png' });
    await page.getByRole('button', { name: '仅修改前', exact: true }).tap(); await expect(beforeOnly(page)).toHaveAttribute('data-ready', 'true'); await geometry(page, beforeOnly(page)); await page.screenshot({ path: '/tmp/lrc-qa/develop-before-mobile-only.png' });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    for (const button of [currentBefore(page), page.getByRole('button', { name: '仅修改前', exact: true }), page.getByRole('button', { name: '左右完整对比', exact: true }), page.getByRole('button', { name: '上下完整对比', exact: true })]) { const box = (await button.boundingBox())!; expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(390); }
    expect((await current(page, sampleName)).beforeSettings).toEqual(old.edits); expect(errors).toEqual([]);
  });
});
