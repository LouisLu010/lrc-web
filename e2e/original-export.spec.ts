import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import JSZip from 'jszip';
import { createCfaDng } from '../src/lib/raw/cfa-dng.fixture';

interface ImageFile { name: string; mimeType: string; buffer: Buffer }
const photoButton = (page: Page, name: string) => page.getByRole('button', { name: `切换到 ${name}`, exact: true });
const dialog = (page: Page) => page.getByRole('dialog', { name: '导出照片', exact: true });
const fingerprint = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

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
async function makePng(page: Page, name: string, color = '#526a87'): Promise<ImageFile> {
  const base64 = await page.evaluate(color => {
    const canvas = document.createElement('canvas'); canvas.width = 120; canvas.height = 80;
    const context = canvas.getContext('2d')!; context.fillStyle = color; context.fillRect(0, 0, 120, 80);
    context.fillStyle = '#b48b65'; context.fillRect(60, 0, 60, 80);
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
async function develop(page: Page, name: string) {
  await photoButton(page, name).click();
  await page.getByRole('navigation', { name: '工作模块', exact: true }).getByRole('button', { name: '修改照片', exact: true }).click();
  await expect(page.locator('.image-positioner > .photo-canvas')).toHaveAttribute('data-ready', 'true');
}
async function exposure(page: Page, amount: number) {
  const input = page.getByRole('spinbutton', { name: '曝光度数值', exact: true });
  await input.fill(String(amount)); await input.press('Enter'); await saved(page);
}
async function many(page: Page, names: string[]) {
  await photoButton(page, names[0]).click();
  for (const name of names.slice(1)) await photoButton(page, name).click({ modifiers: ['ControlOrMeta'] });
  await expect(page.locator('.filmstrip-photo.selected')).toHaveCount(names.length);
}
async function originalDialog(page: Page) {
  await page.locator('.header-export').click(); await dialog(page).getByLabel('导出格式', { exact: true }).selectOption('original');
  await expect(dialog(page).getByRole('option', { name: '原文件（不含调整）', exact: true })).toHaveAttribute('value', 'original');
  await expect(dialog(page).getByLabel('导出尺寸', { exact: true })).toHaveCount(0);
  await expect(dialog(page).getByLabel('导出质量', { exact: true })).toHaveCount(0);
  await expect(dialog(page).getByLabel('文字水印', { exact: true })).toHaveCount(0);
  await expect(dialog(page).getByLabel('文件名后缀', { exact: true })).toHaveValue('');
}
async function download(page: Page, count: number) {
  const pending = page.waitForEvent('download'); await dialog(page).getByRole('button', { name: `导出 ${count} 张照片`, exact: true }).click();
  const downloaded = await pending; const bytes = await readFile((await downloaded.path())!);
  await expect(dialog(page)).not.toBeVisible();
  return { name: downloaded.suggestedFilename(), bytes };
}
async function exportOriginal(page: Page, count = 1, suffix = '') {
  await originalDialog(page); if (suffix) await dialog(page).getByLabel('文件名后缀', { exact: true }).fill(suffix);
  return download(page, count);
}
async function zipFiles(bytes: Buffer) {
  const zip = await JSZip.loadAsync(bytes); const entries = Object.values(zip.files);
  expect(entries.every(entry => !entry.dir)).toBe(true);
  return Object.fromEntries(await Promise.all(entries.map(async entry => [entry.name, await entry.async('nodebuffer')] as const)));
}
async function copy(page: Page) {
  const panel = page.getByRole('button', { name: '副本与快照', exact: true });
  if (await panel.getAttribute('aria-expanded') === 'false') await panel.click();
  await page.getByRole('button', { name: '创建虚拟副本', exact: true }).click(); await saved(page);
}
async function backup(page: Page) {
  await saved(page); await page.getByRole('button', { name: '目录备份与恢复', exact: true }).click();
  const pending = page.waitForEvent('download'); await page.getByRole('button', { name: '下载目录备份', exact: true }).click();
  const bytes = await readFile((await (await pending).path())!);
  await expect(page.getByRole('status').filter({ hasText: '目录备份已下载' })).toBeVisible();
  await page.getByRole('button', { name: '完成', exact: true }).click(); return bytes;
}

test('original PNG downloads retain every source byte after exposure and crop, with independent original suffix and hidden rendering options', async ({ page }) => {
  test.setTimeout(120000); const errors = watchErrors(page); await ready(page);
  const file = await makePng(page, '原件·海岸.PNG'); await importPhotos(page, [file]); await develop(page, file.name); await exposure(page, 1);
  await page.getByRole('button', { name: '裁剪工具', exact: true }).click(); const area = (await page.locator('.image-positioner').boundingBox())!;
  await page.mouse.move(area.x + area.width * 0.1, area.y + area.height * 0.1); await page.mouse.down();
  await page.mouse.move(area.x + area.width * 0.75, area.y + area.height * 0.7, { steps: 6 }); await page.mouse.up();
  await page.getByRole('button', { name: '完成裁剪', exact: true }).click();
  await expect.poll(() => page.locator('.image-positioner > .photo-canvas').evaluate(element => (element as HTMLCanvasElement).width)).toBeLessThan(120);
  await page.locator('.header-export').click(); const modal = dialog(page);
  await modal.getByLabel('文件名后缀', { exact: true }).fill('-rendered'); await modal.getByLabel('文字水印', { exact: true }).fill('edited-only');
  await modal.getByLabel('导出尺寸', { exact: true }).selectOption('1200'); await modal.getByLabel('导出格式', { exact: true }).selectOption('original');
  await expect(modal.getByLabel('文件名后缀', { exact: true })).toHaveValue('');
  for (const name of ['导出尺寸', '导出质量', '文字水印']) await expect(modal.getByLabel(name, { exact: true })).toHaveCount(0);
  await modal.getByLabel('文件名后缀', { exact: true }).fill('-存档'); await modal.getByLabel('导出格式', { exact: true }).selectOption('png');
  await expect(modal.getByLabel('文件名后缀', { exact: true })).toHaveValue('-rendered'); await expect(modal.getByLabel('文字水印', { exact: true })).toHaveValue('edited-only');
  await expect(modal.getByLabel('导出尺寸', { exact: true })).toHaveValue('1200'); await modal.getByLabel('导出格式', { exact: true }).selectOption('original');
  await expect(modal.getByLabel('文件名后缀', { exact: true })).toHaveValue('-存档'); await modal.getByLabel('文件名后缀', { exact: true }).fill('');
  const original = await download(page, 1); expect(original.name).toBe(file.name); expect(original.bytes).toEqual(file.buffer);
  const suffixed = await exportOriginal(page, 1, '-存档'); expect(suffixed.name).toBe('原件·海岸-存档.PNG'); expect(suffixed.bytes).toEqual(file.buffer);
  await saved(page); await page.reload(); await expect(page.locator('.loading-overlay')).not.toBeVisible(); await develop(page, file.name);
  expect((await exportOriginal(page)).bytes).toEqual(file.buffer); expect(errors).toEqual([]);
});

test('CFA DNG original export returns the sensor file instead of its PNG editing preview before and after refresh', async ({ page }) => {
  test.setTimeout(120000); const errors = watchErrors(page); await ready(page);
  const file = { name: 'sensor-original.DNG', mimeType: 'image/x-adobe-dng', buffer: Buffer.from(createCfaDng()) };
  await importPhotos(page, [file]); await develop(page, file.name); await exposure(page, -1);
  const original = await exportOriginal(page); expect(original.name).toBe(file.name); expect(original.bytes).toEqual(file.buffer);
  expect([...original.bytes.subarray(0, 4)]).toEqual([73, 73, 42, 0]);
  await page.locator('.header-export').click(); await dialog(page).getByLabel('导出格式', { exact: true }).selectOption('png');
  const rendered = await download(page, 1); expect(rendered.name).toBe('sensor-original-edited.png');
  expect([...rendered.bytes.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]); expect(rendered.bytes).not.toEqual(file.buffer);
  await saved(page); await page.reload(); await expect(page.locator('.loading-overlay')).not.toBeVisible(); await develop(page, file.name);
  expect((await exportOriginal(page)).bytes).toEqual(file.buffer); expect(errors).toEqual([]);
});

test('selected and collection ZIPs keep virtual copies, extensionless Unicode names and existing numeric suffixes without losing files', async ({ page }) => {
  test.setTimeout(120000); const errors = watchErrors(page); await ready(page);
  const files = await Promise.all([
    makePng(page, '旅途·夏日.PNG', '#526a87'), makePng(page, '旅途·夏日-2.PNG', '#735941'),
    makePng(page, '无扩展名', '#215c38'), makePng(page, '结尾.照片.png', '#592a73'),
  ]);
  await importPhotos(page, files); await develop(page, files[0].name); await copy(page); await exposure(page, 1);
  await develop(page, files[2].name); await copy(page); await exposure(page, -1);
  const names = [files[0].name, `${files[0].name} · 副本 1`, files[1].name, files[2].name, `${files[2].name} · 副本 1`, files[3].name];
  await many(page, names); await page.getByRole('button', { name: '加入收藏夹', exact: true }).click();
  await page.getByLabel('收藏夹名称', { exact: true }).fill('原件命名测试'); await page.getByRole('button', { name: '创建收藏夹', exact: true }).click();
  await page.getByRole('button', { name: '原件命名测试 6', exact: true }).click(); await expect(page.locator('.filmstrip-photo')).toHaveCount(6);
  await many(page, [names[0], names[4]]); const selected = await exportOriginal(page, 2); expect(selected.name).toBe('Classic-photos.zip');
  const selectedFiles = await zipFiles(selected.bytes); expect(Object.keys(selectedFiles).sort()).toEqual(['旅途·夏日.PNG', '无扩展名'].sort());
  expect(selectedFiles['旅途·夏日.PNG']).toEqual(files[0].buffer); expect(selectedFiles['无扩展名']).toEqual(files[2].buffer);
  await originalDialog(page); await dialog(page).getByLabel('导出范围', { exact: true }).selectOption('all');
  const all = await download(page, 6); const entries = await zipFiles(all.bytes); const entryNames = Object.keys(entries);
  expect(entryNames).toHaveLength(6); expect(new Set(entryNames.map(name => name.normalize('NFKC').toUpperCase())).size).toBe(6);
  expect(entryNames).toEqual(expect.arrayContaining(['旅途·夏日.PNG', '无扩展名', '无扩展名-2', '结尾.照片.png']));
  expect(entryNames.filter(name => name.startsWith('旅途·夏日')).every(name => name.endsWith('.PNG'))).toBe(true);
  expect(Object.values(entries).map(fingerprint).sort()).toEqual([files[0], files[0], files[1], files[2], files[2], files[3]].map(file => fingerprint(file.buffer)).sort());
  expect(Object.entries(entries).find(([, bytes]) => fingerprint(bytes) === fingerprint(files[1].buffer))?.[0]).toMatch(/^旅途·夏日-2(?:-\d+)?\.PNG$/);
  expect(errors).toEqual([]);
});

test('catalog backup and restore preserve downloadable PNG and DNG original bytes in a fresh browser', async ({ page, browser }) => {
  test.setTimeout(120000); const errors = watchErrors(page); await ready(page);
  const png = await makePng(page, 'archive-original.png');
  const raw = { name: 'archive-sensor.dng', mimeType: 'image/x-adobe-dng', buffer: Buffer.from(createCfaDng()) };
  await importPhotos(page, [png, raw]); await develop(page, png.name); await exposure(page, 0.8); await develop(page, raw.name); await exposure(page, -0.6);
  const archive = await backup(page); const context = await browser.newContext({ viewport: { width: 1536, height: 1024 } }); const restored = await context.newPage();
  const restoredErrors = watchErrors(restored);
  try {
    await ready(restored, page.url()); await restored.getByRole('button', { name: '目录备份与恢复', exact: true }).click();
    await restored.getByTestId('catalog-restore-file').setInputFiles({ name: 'originals.zip', mimeType: 'application/zip', buffer: archive });
    await expect(restored.locator('.catalog-success')).toContainText('已恢复 4 张照片'); await restored.getByRole('button', { name: '完成', exact: true }).click();
    await saved(restored); await restored.reload(); await expect(restored.locator('.loading-overlay')).not.toBeVisible();
    await many(restored, [png.name, raw.name]); const output = await exportOriginal(restored, 2); const entries = await zipFiles(output.bytes);
    expect(Object.keys(entries).sort()).toEqual([png.name, raw.name].sort()); expect(entries[png.name]).toEqual(png.buffer); expect(entries[raw.name]).toEqual(raw.buffer);
    await develop(restored, raw.name); await expect(restored.getByRole('spinbutton', { name: '曝光度数值', exact: true })).toHaveValue('-0.6');
    expect((await exportOriginal(restored)).bytes).toEqual(raw.buffer); expect(restoredErrors).toEqual([]);
  } finally { await context.close(); }
  expect(errors).toEqual([]);
});

test('a missing RAW original fails the whole export without downloading a partial ZIP or substituting its healthy preview', async ({ page }) => {
  test.setTimeout(120000); const errors = watchErrors(page); await ready(page);
  const png = await makePng(page, 'healthy-original.png');
  const raw = { name: 'missing-original.dng', mimeType: 'image/x-adobe-dng', buffer: Buffer.from(createCfaDng()) };
  await importPhotos(page, [png, raw]); await saved(page);
  // 故障注入仅移除测试目录中的原始 Blob，保留 RAW 派生预览，验证禁止替代或部分下载。
  await page.evaluate(name => new Promise<void>((resolve, reject) => {
    const opening = indexedDB.open('classic-web-darkroom'); opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      const db = opening.result; const transaction = db.transaction(['photos', 'originals'], 'readwrite');
      const photos = transaction.objectStore('photos').getAll();
      photos.onsuccess = () => {
        const photo = photos.result.find(photo => photo.name === name); const originals = transaction.objectStore('originals'); const reading = originals.get(photo.id);
        reading.onsuccess = () => originals.put({ ...reading.result, blob: null });
      };
      transaction.oncomplete = () => { db.close(); resolve(); }; transaction.onerror = transaction.onabort = () => { db.close(); reject(transaction.error); };
    };
  }), raw.name);
  await page.reload(); await expect(page.locator('.loading-overlay')).not.toBeVisible(); await develop(page, raw.name);
  await expect(page.locator('.image-positioner > .photo-canvas')).toHaveAttribute('data-ready', 'true');
  await many(page, [png.name, raw.name]); await originalDialog(page);
  const unexpectedDownloads: string[] = []; const onDownload = (downloaded: { suggestedFilename(): string }) => unexpectedDownloads.push(downloaded.suggestedFilename());
  page.on('download', onDownload);
  await dialog(page).getByRole('button', { name: '导出 2 张照片', exact: true }).click();
  await expect(dialog(page).getByRole('alert')).toContainText('原文件导出失败'); await expect(dialog(page).getByRole('button', { name: '导出 2 张照片', exact: true })).toBeEnabled();
  expect(unexpectedDownloads).toEqual([]); await expect(dialog(page)).toBeVisible();
  await dialog(page).getByRole('button', { name: '导出 2 张照片', exact: true }).click();
  await expect(dialog(page).getByRole('alert')).toContainText('原文件导出失败'); await expect(dialog(page).getByRole('button', { name: '导出 2 张照片', exact: true })).toBeEnabled();
  expect(unexpectedDownloads).toEqual([]); page.off('download', onDownload);
  await dialog(page).getByRole('button', { name: '取消', exact: true }).click();
  await page.evaluate(({ name, base64 }) => new Promise<void>((resolve, reject) => {
    const opening = indexedDB.open('classic-web-darkroom'); opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      const db = opening.result; const transaction = db.transaction(['photos', 'originals'], 'readwrite'); const photos = transaction.objectStore('photos').getAll();
      photos.onsuccess = () => {
        const photo = photos.result.find(photo => photo.name === name); const originals = transaction.objectStore('originals'); const reading = originals.get(photo.id);
        reading.onsuccess = () => originals.put({ ...reading.result, blob: new Blob([Uint8Array.from(atob(base64), character => character.charCodeAt(0))], { type: 'image/x-adobe-dng' }) });
      };
      transaction.oncomplete = () => { db.close(); resolve(); }; transaction.onerror = transaction.onabort = () => { db.close(); reject(transaction.error); };
    };
  }), { name: raw.name, base64: raw.buffer.toString('base64') });
  await page.reload(); await expect(page.locator('.loading-overlay')).not.toBeVisible(); await many(page, [png.name, raw.name]);
  const recovered = await zipFiles((await exportOriginal(page, 2)).bytes);
  expect(recovered[png.name]).toEqual(png.buffer); expect(recovered[raw.name]).toEqual(raw.buffer); expect(errors).toEqual([]);
});

test.describe('mobile original export', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
  test('the original export dialog fits a phone and touch download keeps the source bytes', async ({ page }) => {
    test.setTimeout(120000); const errors = watchErrors(page); await ready(page);
    const file = await makePng(page, '手机原件.png'); await importPhotos(page, [file]); await photoButton(page, file.name).tap();
    await page.locator('.header-export').tap(); await dialog(page).getByLabel('导出格式', { exact: true }).selectOption('original');
    for (const name of ['导出尺寸', '导出质量', '文字水印']) await expect(dialog(page).getByLabel(name, { exact: true })).toHaveCount(0);
    await expect(dialog(page).getByLabel('文件名后缀', { exact: true })).toHaveValue('');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    const bounds = await dialog(page).evaluate(element => ({ width: element.clientWidth, scroll: element.scrollWidth })); expect(bounds.scroll).toBeLessThanOrEqual(bounds.width);
    await page.screenshot({ path: '/tmp/lrc-qa/original-export-mobile.png' });
    const pending = page.waitForEvent('download'); await dialog(page).getByRole('button', { name: '导出 1 张照片', exact: true }).tap();
    const downloaded = await pending; expect(downloaded.suggestedFilename()).toBe(file.name); expect(await readFile((await downloaded.path())!)).toEqual(file.buffer);
    await expect(dialog(page)).not.toBeVisible(); expect(errors).toEqual([]);
  });
});
