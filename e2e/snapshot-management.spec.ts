import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import JSZip from 'jszip';
import type { PhotoRecord } from '../src/types';
import { createCfaDng } from '../src/lib/raw/cfa-dng.fixture';

interface ImageFile { name: string; mimeType: string; buffer: Buffer }
type StoredPhotos = Record<string, PhotoRecord>;
const photoButton = (page: Page, name: string) => page.getByRole('button', { name: `切换到 ${name}`, exact: true });
const input = (page: Page, label: string) => page.getByRole('spinbutton', { name: `${label}数值`, exact: true });
const renameDialog = (page: Page) => page.getByRole('dialog', { name: '重命名快照', exact: true });
const updateDialog = (page: Page) => page.getByRole('dialog', { name: '更新快照', exact: true });
const editState = (photo: PhotoRecord) => ({ edits: photo.edits, history: photo.history, historyIndex: photo.historyIndex });
const editsOf = (photos: StoredPhotos) => Object.fromEntries(Object.entries(photos).map(([name, photo]) => [name, photo.edits]));

function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  return errors;
}
async function ready(page: Page, url = '/') {
  await page.goto(url); await expect(page.locator('.loading-overlay')).not.toBeVisible();
  await expect(page.locator('.filmstrip-photo')).toHaveCount(2);
}
async function saved(page: Page) { await expect(page.locator('.save-status')).toHaveText('已保存到本地'); }
async function panel(page: Page) {
  const button = page.getByRole('button', { name: '副本与快照', exact: true });
  if (await button.getAttribute('aria-expanded') === 'false') await button.click();
}
async function develop(page: Page, name: string) {
  await photoButton(page, name).click();
  await page.getByRole('navigation', { name: '工作模块', exact: true }).getByRole('button', { name: '修改照片', exact: true }).click();
  await expect(page.locator('.image-positioner > .photo-canvas')).toHaveAttribute('data-ready', 'true');
}
async function value(page: Page, label: string, amount: number) {
  await input(page, label).fill(String(amount)); await input(page, label).press('Enter'); await saved(page);
}
async function makePng(page: Page, name: string, color = '#526a87'): Promise<ImageFile> {
  const base64 = await page.evaluate(color => {
    const canvas = document.createElement('canvas'); canvas.width = 120; canvas.height = 80;
    const context = canvas.getContext('2d')!; context.fillStyle = color; context.fillRect(0, 0, 120, 80);
    context.fillStyle = '#b48b65'; context.fillRect(20, 15, 60, 40); context.fillStyle = '#294a39'; context.fillRect(85, 40, 20, 30);
    return canvas.toDataURL('image/png').split(',')[1];
  }, color);
  return { name, mimeType: 'image/png', buffer: Buffer.from(base64, 'base64') };
}
async function importPhotos(page: Page, files: ImageFile[]) {
  const before = await page.locator('.filmstrip-photo').count();
  await page.getByRole('button', { name: '添加更多照片', exact: true }).click();
  await page.getByTestId('import-files').setInputFiles(files);
  await expect(page.getByRole('dialog', { name: '导入照片', exact: true })).not.toBeVisible();
  await expect(page.locator('.filmstrip-photo')).toHaveCount(before + files.length); await saved(page);
}
async function records(page: Page): Promise<StoredPhotos> {
  // 只读持久化记录；使用显示名区分共享 snapshotId 的原图与独立虚拟副本。
  return page.evaluate(() => new Promise<StoredPhotos>((resolve, reject) => {
    const opening = indexedDB.open('classic-web-darkroom'); opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      const db = opening.result; const transaction = db.transaction('photos', 'readonly'); const request = transaction.objectStore('photos').getAll();
      transaction.oncomplete = () => {
        db.close(); resolve(Object.fromEntries((request.result as PhotoRecord[]).map(photo => [photo.copyName ? `${photo.name} · ${photo.copyName}` : photo.name, photo])));
      };
      transaction.onerror = transaction.onabort = () => { db.close(); reject(transaction.error); };
    };
  }));
}
async function current(page: Page, name: string) { await saved(page); return (await records(page))[name]; }
async function snapshot(page: Page, name: string) {
  await panel(page); await page.getByRole('textbox', { name: '快照名称', exact: true }).fill(name);
  await page.getByRole('button', { name: '保存快照', exact: true }).click();
  await expect(page.getByRole('button', { name: `恢复快照 ${name}`, exact: true })).toBeVisible(); await saved(page);
}
async function rename(page: Page, name: string, next: string) {
  await page.getByRole('button', { name: `重命名快照 ${name}`, exact: true }).click();
  await renameDialog(page).getByRole('textbox', { name: '快照新名称', exact: true }).fill(next);
  await renameDialog(page).getByRole('button', { name: '保存快照名称', exact: true }).click();
  await expect(renameDialog(page)).not.toBeVisible(); await saved(page);
}
async function update(page: Page, name: string) {
  await page.getByRole('button', { name: `更新快照 ${name}`, exact: true }).click();
  await updateDialog(page).getByRole('button', { name: '确认更新快照', exact: true }).click();
  await expect(updateDialog(page)).not.toBeVisible(); await saved(page);
}
async function frame(page: Page) {
  const canvas = page.locator('.image-positioner > .photo-canvas'); await expect(canvas).toHaveAttribute('data-ready', 'true');
  return canvas.evaluate(element => {
    const canvas = element as HTMLCanvasElement;
    return { width: canvas.width, height: canvas.height, rgba: [...canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data] };
  });
}
async function exportPhoto(page: Page, format: 'png' | 'original', count = 1) {
  await page.locator('.header-export').click(); const dialog = page.getByRole('dialog', { name: '导出照片', exact: true });
  await dialog.getByLabel('导出格式', { exact: true }).selectOption(format);
  const pending = page.waitForEvent('download'); await dialog.getByRole('button', { name: `导出 ${count} 张照片`, exact: true }).click();
  const downloaded = await pending; const bytes = await readFile((await downloaded.path())!);
  await expect(dialog).not.toBeVisible(); return { name: downloaded.suggestedFilename(), bytes };
}
async function pngFrame(page: Page) {
  const output = await exportPhoto(page, 'png');
  return page.evaluate(async base64 => {
    const image = new Image(); image.src = `data:image/png;base64,${base64}`; await image.decode();
    const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
    const context = canvas.getContext('2d')!; context.drawImage(image, 0, 0);
    return { width: canvas.width, height: canvas.height, rgba: [...context.getImageData(0, 0, canvas.width, canvas.height).data] };
  }, output.bytes.toString('base64'));
}
async function many(page: Page, names: string[]) {
  await photoButton(page, names[0]).click();
  for (const name of names.slice(1)) await photoButton(page, name).click({ modifiers: ['ControlOrMeta'] });
  await expect(page.locator('.filmstrip-photo.selected')).toHaveCount(names.length);
  await expect(photoButton(page, names.at(-1)!)).toHaveAttribute('aria-current', 'true');
}
async function backup(page: Page) {
  await saved(page); await page.getByRole('button', { name: '目录备份与恢复', exact: true }).click();
  const pending = page.waitForEvent('download'); await page.getByRole('button', { name: '下载目录备份', exact: true }).click();
  const bytes = await readFile((await (await pending).path())!);
  await expect(page.getByRole('status').filter({ hasText: '目录备份已下载' })).toBeVisible();
  await page.getByRole('button', { name: '完成', exact: true }).click(); return bytes;
}

test('renaming validates drafts, trims names and preserves photo edits, history, snapshot identity and an existing redo command', async ({ page }) => {
  test.setTimeout(120000); const errors = watchErrors(page); await ready(page);
  const file = await makePng(page, 'snapshot-rename.png'); await importPhotos(page, [file]); await develop(page, file.name);
  await value(page, '曝光度', 0.4); await snapshot(page, 'Zebra'); await snapshot(page, 'Alpha');
  await expect(page.locator('.photo-snapshot-row > button:first-child')).toHaveText(['Alpha', 'Zebra']);
  await value(page, '曝光度', 1.3); await page.getByRole('button', { name: '撤销', exact: true }).click();
  await expect(input(page, '曝光度')).toHaveValue('0.4'); const before = await current(page, file.name);
  await expect(page.getByRole('button', { name: '重做', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: '重命名快照 Zebra', exact: true }).click();
  const name = renameDialog(page).getByRole('textbox', { name: '快照新名称', exact: true });
  await expect(name).toHaveValue('Zebra'); await name.fill('   ');
  await expect(renameDialog(page).getByRole('button', { name: '保存快照名称', exact: true })).toBeDisabled();
  await name.press('Enter'); await expect(renameDialog(page)).toBeVisible();
  await name.fill('  Alpha  '); await renameDialog(page).getByRole('button', { name: '保存快照名称', exact: true }).click();
  await expect(renameDialog(page).getByRole('alert')).toContainText('同名快照'); await expect(name).toHaveValue('  Alpha  ');
  expect(await current(page, file.name)).toEqual(before);
  await name.press('Escape'); await expect(renameDialog(page)).not.toBeVisible();
  await page.getByRole('button', { name: '重命名快照 Zebra', exact: true }).click(); await expect(name).toHaveValue('Zebra');
  await name.fill('取消的草稿'); await renameDialog(page).getByRole('button', { name: '取消', exact: true }).click();
  expect(await current(page, file.name)).toEqual(before);
  await page.getByRole('button', { name: '重命名快照 Zebra', exact: true }).click(); await name.fill('  Beta  '); await name.press('Enter');
  await expect(renameDialog(page)).not.toBeVisible(); await expect(page.getByRole('button', { name: '恢复快照 Beta', exact: true })).toBeVisible();
  await expect(page.locator('.photo-snapshot-row > button:first-child')).toHaveText(['Alpha', 'Beta']);
  const renamed = await current(page, file.name); expect(editState(renamed)).toEqual(editState(before));
  expect(renamed.snapshots).toEqual(before.snapshots!.map((item, index) => index === 0 ? { ...item, name: 'Beta' } : item));
  await page.getByRole('button', { name: '重做', exact: true }).click(); await expect(input(page, '曝光度')).toHaveValue('1.3');
  await page.getByRole('button', { name: '撤销', exact: true }).click(); await expect(input(page, '曝光度')).toHaveValue('0.4');
  expect((await current(page, file.name)).snapshots).toEqual(renamed.snapshots); expect(errors).toEqual([]);
});

test('updating a snapshot keeps its identity and current history while a later restore reproduces every target PNG pixel', async ({ page }) => {
  test.setTimeout(120000); const errors = watchErrors(page); await ready(page);
  const file = await makePng(page, 'snapshot-pixels.png'); await importPhotos(page, [file]); await develop(page, file.name);
  await value(page, '曝光度', 0.2); await snapshot(page, '暖色版本'); await snapshot(page, '保留的第二版');
  await value(page, '曝光度', 0.9); await value(page, '对比度', 20); await value(page, '色温', 15);
  const before = await current(page, file.name); const target = await frame(page); const targetPng = await pngFrame(page); expect(targetPng).toEqual(target);
  await page.getByRole('button', { name: '更新快照 暖色版本', exact: true }).click();
  await updateDialog(page).getByRole('button', { name: '取消', exact: true }).click(); expect(await current(page, file.name)).toEqual(before);
  await update(page, '暖色版本'); const updated = await current(page, file.name);
  expect(editState(updated)).toEqual(editState(before));
  expect(updated.snapshots).toEqual(before.snapshots!.map((item, index) => index === 0 ? { ...item, settings: before.edits } : item));
  await update(page, '暖色版本'); expect(await current(page, file.name)).toEqual(updated);
  await value(page, '曝光度', -1); await value(page, '色温', -20);
  const changed = await frame(page); expect(changed.rgba).not.toEqual(target.rgba);
  await page.getByRole('button', { name: '恢复快照 暖色版本', exact: true }).click();
  await expect.poll(() => frame(page)).toEqual(target); expect(await pngFrame(page)).toEqual(targetPng);
  await page.getByRole('button', { name: '撤销', exact: true }).click(); await expect.poll(() => frame(page)).toEqual(changed);
  await page.getByRole('button', { name: '重做', exact: true }).click(); await expect.poll(() => frame(page)).toEqual(target);
  expect((await current(page, file.name)).snapshots).toEqual(updated.snapshots); expect(errors).toEqual([]);
});

test('snapshot management stays on the active virtual copy with auto sync enabled and leaves complete batch undo and redo intact', async ({ page }) => {
  test.setTimeout(120000); const errors = watchErrors(page); await ready(page);
  const a = await makePng(page, 'snapshot-family.png'); const b = await makePng(page, 'snapshot-other.png', '#675b82');
  await importPhotos(page, [a, b]); await develop(page, a.name); await value(page, '曝光度', 0.2); await snapshot(page, '共同快照');
  await page.getByRole('button', { name: '创建虚拟副本', exact: true }).click(); const copyName = `${a.name} · 副本 1`;
  await expect(photoButton(page, copyName)).toHaveAttribute('aria-current', 'true'); await value(page, '曝光度', 0.6);
  await develop(page, b.name); await value(page, '曝光度', -0.4); await snapshot(page, '其他快照');
  await many(page, [a.name, b.name, copyName]); await page.getByRole('switch', { name: '自动同步', exact: true }).check();
  await saved(page); const initial = await records(page);
  expect(initial[a.name].snapshots![0].id).toBe(initial[copyName].snapshots![0].id);
  await value(page, '曝光度', 0.8); const batch = await records(page);
  for (const name of [a.name, b.name, copyName]) expect(batch[name].edits.exposure).toBe(0.8);
  await page.getByRole('button', { name: '撤销', exact: true }).click(); await saved(page); expect(editsOf(await records(page))).toEqual(editsOf(initial));
  const undone = await records(page); await rename(page, '共同快照', '仅副本新名称'); await update(page, '仅副本新名称');
  const managed = await records(page);
  for (const [name, photo] of Object.entries(undone)) {
    expect(editState(managed[name])).toEqual(editState(photo));
    if (name !== copyName) expect(managed[name]).toEqual(photo);
  }
  expect(managed[copyName].snapshots).toEqual([{ ...initial[copyName].snapshots![0], name: '仅副本新名称', settings: initial[copyName].edits }]);
  expect(managed[a.name].snapshots).toEqual(initial[a.name].snapshots); expect(managed[b.name].snapshots).toEqual(initial[b.name].snapshots);
  await expect(page.locator('.filmstrip-photo.selected')).toHaveCount(3); await expect(page.getByRole('switch', { name: '自动同步', exact: true })).toBeChecked();
  await page.getByRole('button', { name: '重做', exact: true }).click(); await saved(page); expect(editsOf(await records(page))).toEqual(editsOf(batch));
  expect((await records(page))[copyName].snapshots).toEqual(managed[copyName].snapshots);
  await page.getByRole('button', { name: '撤销', exact: true }).click(); await saved(page); expect(editsOf(await records(page))).toEqual(editsOf(initial));
  expect((await records(page))[a.name].snapshots![0].name).toBe('共同快照'); expect(errors).toEqual([]);
});

test('renamed and updated snapshots survive refresh and a fresh catalog restore without changing original PNG or RAW bytes', async ({ page, browser }) => {
  test.setTimeout(120000); const errors = watchErrors(page); await ready(page);
  const png = await makePng(page, 'snapshot-archive.png');
  const raw = { name: 'snapshot-archive.dng', mimeType: 'image/x-adobe-dng', buffer: Buffer.from(createCfaDng()) };
  await importPhotos(page, [png, raw]);
  for (const [index, file] of [png, raw].entries()) {
    await develop(page, file.name); await value(page, '曝光度', 0.2); await snapshot(page, '初始快照');
    await value(page, '曝光度', index === 0 ? 0.8 : -0.6); await rename(page, '初始快照', `归档版本 ${index + 1}`); await update(page, `归档版本 ${index + 1}`);
  }
  const before = await records(page); await page.reload(); await expect(page.locator('.loading-overlay')).not.toBeVisible();
  await expect.poll(() => records(page)).toEqual(before); const archive = await backup(page);
  const context = await browser.newContext({ viewport: { width: 1536, height: 1024 } }); const restored = await context.newPage(); const restoredErrors = watchErrors(restored);
  try {
    await ready(restored, page.url()); await restored.getByRole('button', { name: '目录备份与恢复', exact: true }).click();
    await restored.getByTestId('catalog-restore-file').setInputFiles({ name: 'snapshots.zip', mimeType: 'application/zip', buffer: archive });
    await expect(restored.locator('.catalog-success')).toContainText('已恢复 4 张照片'); await restored.getByRole('button', { name: '完成', exact: true }).click();
    await saved(restored); await restored.reload(); await expect(restored.locator('.loading-overlay')).not.toBeVisible();
    const recovered = await records(restored);
    for (const [index, file] of [png, raw].entries()) {
      expect(recovered[file.name].snapshots).toEqual(before[file.name].snapshots);
      await develop(restored, file.name); await panel(restored); await value(restored, '曝光度', 1.5);
      await restored.getByRole('button', { name: `恢复快照 归档版本 ${index + 1}`, exact: true }).click();
      await expect(input(restored, '曝光度')).toHaveValue(index === 0 ? '0.8' : '-0.6');
      expect((await current(restored, file.name)).edits).toEqual(before[file.name].snapshots![0].settings);
    }
    await many(restored, [png.name, raw.name]); const exported = await exportPhoto(restored, 'original', 2); expect(exported.name).toBe('Classic-photos.zip');
    const zip = await JSZip.loadAsync(exported.bytes); expect(Object.keys(zip.files).sort()).toEqual([png.name, raw.name].sort());
    expect(await zip.file(png.name)!.async('nodebuffer')).toEqual(png.buffer); expect(await zip.file(raw.name)!.async('nodebuffer')).toEqual(raw.buffer);
    expect(restoredErrors).toEqual([]);
  } finally { await context.close(); }
  expect(errors).toEqual([]);
});

test('a stale tab disables snapshot management and cannot overwrite another tab after a catalog write conflict', async ({ page, context }) => {
  test.setTimeout(120000); const errors = watchErrors(page); await ready(page);
  const sampleName = (await page.locator('.filmstrip-photo').first().getAttribute('aria-label'))!.slice(4);
  await develop(page, sampleName); await snapshot(page, '跨标签快照'); await saved(page);
  const stale = await context.newPage(); const staleErrors = watchErrors(stale);
  try {
    await ready(stale); await develop(stale, sampleName); await panel(stale);
    await expect(stale.getByRole('button', { name: '重命名快照 跨标签快照', exact: true })).toBeEnabled();
    await value(page, '曝光度', 1); const committed = await records(page);
    await input(stale, '曝光度').fill('-1'); await input(stale, '曝光度').press('Enter');
    await expect(stale.locator('.error-banner')).toContainText('另一个标签页已更新目录'); await expect(stale.locator('.error-banner')).toContainText('已停止写入');
    for (const label of ['重命名快照 跨标签快照', '更新快照 跨标签快照', '恢复快照 跨标签快照', '删除快照 跨标签快照', '创建虚拟副本', '保存快照']) {
      await expect(stale.getByRole('button', { name: label, exact: true })).toBeDisabled();
    }
    await expect(stale.getByRole('textbox', { name: '快照名称', exact: true })).toBeDisabled();
    expect(await records(stale)).toEqual(committed); await stale.reload(); await expect(stale.locator('.loading-overlay')).not.toBeVisible();
    await develop(stale, sampleName); await panel(stale); await expect(input(stale, '曝光度')).toHaveValue('1');
    await expect(stale.getByRole('button', { name: '重命名快照 跨标签快照', exact: true })).toBeEnabled();
    expect(await records(stale)).toEqual(committed); expect(staleErrors).toEqual([]);
  } finally { await stale.close(); }
  expect(errors).toEqual([]);
});

test.describe('mobile snapshot management', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
  test('touch rename drafts cancel cleanly, saved names and updates fit the narrow drawer and survive refresh', async ({ page }) => {
    test.setTimeout(120000); const errors = watchErrors(page); await ready(page);
    const sampleName = (await page.locator('.filmstrip-photo').first().getAttribute('aria-label'))!.slice(4);
    await photoButton(page, sampleName).tap(); await page.getByRole('button', { name: '打开目录面板', exact: true }).tap();
    await snapshot(page, '手机快照'); const before = await current(page, sampleName);
    await page.getByRole('button', { name: '重命名快照 手机快照', exact: true }).tap();
    await renameDialog(page).getByRole('textbox', { name: '快照新名称', exact: true }).fill('未保存的手机草稿');
    await renameDialog(page).getByRole('button', { name: '取消', exact: true }).tap(); expect(await current(page, sampleName)).toEqual(before);
    await page.getByRole('button', { name: '重命名快照 手机快照', exact: true }).tap();
    const name = renameDialog(page).getByRole('textbox', { name: '快照新名称', exact: true }); await expect(name).toHaveValue('手机快照');
    const next = '手机修片 · 第一个更新版本（旅行相册）'; await name.fill(`  ${next}  `);
    await renameDialog(page).getByRole('button', { name: '保存快照名称', exact: true }).tap(); await expect(renameDialog(page)).not.toBeVisible();
    await expect(page.getByRole('button', { name: `恢复快照 ${next}`, exact: true })).toBeVisible();
    await page.getByRole('button', { name: '打开目录面板', exact: true }).tap();
    await page.getByRole('button', { name: '打开调整面板', exact: true }).tap(); await value(page, '曝光度', 0.8);
    await page.getByRole('button', { name: '打开调整面板', exact: true }).tap(); await page.getByRole('button', { name: '打开目录面板', exact: true }).tap();
    const edited = await current(page, sampleName); await page.getByRole('button', { name: `更新快照 ${next}`, exact: true }).tap();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    const bounds = await updateDialog(page).evaluate(element => ({ width: element.clientWidth, scroll: element.scrollWidth })); expect(bounds.scroll).toBeLessThanOrEqual(bounds.width);
    await page.screenshot({ path: '/tmp/lrc-qa/snapshot-management-mobile.png' });
    await updateDialog(page).getByRole('button', { name: '确认更新快照', exact: true }).tap(); await expect(updateDialog(page)).not.toBeVisible();
    const updated = await current(page, sampleName); expect(editState(updated)).toEqual(editState(edited));
    expect(updated.snapshots).toEqual([{ ...before.snapshots![0], name: next, settings: edited.edits }]);
    const listBounds = await page.locator('.photo-snapshot-list').evaluate(element => ({ width: element.clientWidth, scroll: element.scrollWidth }));
    expect(listBounds.scroll).toBeLessThanOrEqual(listBounds.width);
    await page.reload(); await expect(page.locator('.loading-overlay')).not.toBeVisible(); expect((await records(page))[sampleName].snapshots).toEqual(updated.snapshots);
    expect(errors).toEqual([]);
  });
});
