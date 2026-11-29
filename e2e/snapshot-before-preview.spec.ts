import { expect, test, type Locator, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import JSZip from 'jszip';
import type { PhotoRecord } from '../src/types';
import { createCfaDng } from '../src/lib/raw/cfa-dng.fixture';

interface ImageFile { name: string; mimeType: string; buffer: Buffer }
type StoredPhotos = Record<string, PhotoRecord>;
const photoButton = (page: Page, name: string) => page.getByRole('button', { name: `切换到 ${name}`, exact: true });
const input = (page: Page, label: string) => page.getByRole('spinbutton', { name: `${label}数值`, exact: true });
const row = (page: Page, name: string) => page.getByRole('group', { name: `预览快照 ${name}`, exact: true });
const main = (page: Page) => page.locator('.image-positioner > .photo-canvas');
const navigator = (page: Page) => page.locator('.navigator-preview');
const before = (page: Page, custom = true) => page.getByLabel(`修改前比较：${custom ? '自定义设置' : '默认'}`, { exact: true }).locator('canvas');
const after = (page: Page) => page.locator('.comparison > div').last().locator('canvas');
const setBeforeButton = (page: Page, name: string) => page.getByRole('button', { name: `将快照 ${name} 用作修改前比较`, exact: true });
const editState = (photo: PhotoRecord) => ({ edits: photo.edits, history: photo.history, historyIndex: photo.historyIndex });
const editsOf = (photos: StoredPhotos) => Object.fromEntries(Object.entries(photos).map(([name, photo]) => [name, photo.edits]));

function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  return errors;
}
async function ready(page: Page, url = '/', count = 2) {
  await page.goto(url); await expect(page.locator('.loading-overlay')).not.toBeVisible();
  await expect(page.locator('.filmstrip-photo')).toHaveCount(count);
}
async function saved(page: Page) { await expect(page.locator('.save-status')).toHaveText('已保存到本地'); }
async function panel(page: Page, name = '副本与快照', open = true) {
  const button = page.getByRole('button', { name, exact: true });
  if (await button.getAttribute('aria-expanded') !== String(open)) await button.click();
}
async function compactSidebar(page: Page) {
  for (const name of ['目录', '收藏夹', '智能收藏夹', '预设', '用户预设', '历史记录']) await panel(page, name, false);
  await panel(page, '导航器'); await panel(page); await page.locator('.sidebar-scroll').evaluate(element => { element.scrollTop = 0; });
}
async function develop(page: Page, name: string) {
  await photoButton(page, name).click(); await page.getByRole('navigation', { name: '工作模块', exact: true }).getByRole('button', { name: '修改照片', exact: true }).click();
  await page.getByRole('button', { name: '单张视图', exact: true }).click(); await expect(main(page)).toHaveAttribute('data-ready', 'true');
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
  const count = await page.locator('.filmstrip-photo').count(); await page.getByRole('button', { name: '添加更多照片', exact: true }).click();
  await page.getByTestId('import-files').setInputFiles(files); await expect(page.getByRole('dialog', { name: '导入照片', exact: true })).not.toBeVisible();
  await expect(page.locator('.filmstrip-photo')).toHaveCount(count + files.length); await saved(page);
}
async function records(page: Page): Promise<StoredPhotos> {
  // 只读检查元数据与编辑历史，保持当前活动图和多选状态。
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
async function snapshot(page: Page, name: string) {
  await panel(page); await page.getByRole('textbox', { name: '快照名称', exact: true }).fill(name);
  await page.getByRole('button', { name: '保存快照', exact: true }).click(); await expect(row(page, name)).toBeVisible(); await saved(page);
}
async function frame(canvas: Locator) {
  await expect(canvas).toHaveAttribute('data-ready', 'true');
  return canvas.evaluate(element => {
    const canvas = element as HTMLCanvasElement;
    return { width: canvas.width, height: canvas.height, rgba: [...canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data] };
  });
}
const fingerprint = (image: Awaited<ReturnType<typeof frame>>) => createHash('sha256').update(Buffer.from(image.rgba)).digest('hex');
async function expectFrame(canvas: Locator, expected: Awaited<ReturnType<typeof frame>>) {
  await expect.poll(async () => fingerprint(await frame(canvas))).toBe(fingerprint(expected)); expect(await frame(canvas)).toEqual(expected);
}
async function histogram(page: Page) { return page.locator('.histogram path').evaluateAll(paths => paths.map(path => path.getAttribute('d'))); }
async function setBefore(page: Page, name: string) { await setBeforeButton(page, name).click(); await expect(before(page)).toHaveAttribute('data-ready', 'true'); await saved(page); }
async function many(page: Page, names: string[]) {
  await photoButton(page, names[0]).click(); for (const name of names.slice(1)) await photoButton(page, name).click({ modifiers: ['ControlOrMeta'] });
  await expect(page.locator('.filmstrip-photo.selected')).toHaveCount(names.length); await expect(photoButton(page, names.at(-1)!)).toHaveAttribute('aria-current', 'true');
}
async function exportPhotos(page: Page, format: 'png' | 'original', count = 1) {
  await page.locator('.header-export').click(); const dialog = page.getByRole('dialog', { name: '导出照片', exact: true });
  await dialog.getByLabel('导出格式', { exact: true }).selectOption(format);
  const pending = page.waitForEvent('download'); await dialog.getByRole('button', { name: `导出 ${count} 张照片`, exact: true }).click();
  const downloaded = await pending; const bytes = await readFile((await downloaded.path())!); await expect(dialog).not.toBeVisible();
  return { name: downloaded.suggestedFilename(), bytes };
}
async function pngFrame(page: Page) {
  const output = await exportPhotos(page, 'png');
  return page.evaluate(async base64 => {
    const image = new Image(); image.src = `data:image/png;base64,${base64}`; await image.decode();
    const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
    const drawing = canvas.getContext('2d')!; drawing.drawImage(image, 0, 0);
    return { width: canvas.width, height: canvas.height, rgba: [...drawing.getImageData(0, 0, canvas.width, canvas.height).data] };
  }, output.bytes.toString('base64'));
}
async function crop(page: Page, rotate: boolean, right: number, bottom: number) {
  await page.getByRole('button', { name: '裁剪工具', exact: true }).click();
  await page.getByRole('button', { name: '重置', exact: true }).click();
  if (rotate) await page.getByRole('button', { name: '顺时针旋转', exact: true }).click();
  await page.getByLabel('裁剪宽高比', { exact: true }).selectOption('0');
  await expect(main(page)).toHaveAttribute('data-ready', 'true'); const area = (await page.locator('.image-positioner').boundingBox())!;
  await page.mouse.move(area.x + area.width * 0.1, area.y + area.height * 0.1); await page.mouse.down();
  await page.mouse.move(area.x + area.width * right, area.y + area.height * bottom, { steps: 6 }); await page.mouse.up();
  await page.getByRole('button', { name: '完成裁剪', exact: true }).click(); await saved(page);
}
async function backup(page: Page) {
  await saved(page); await page.getByRole('button', { name: '目录备份与恢复', exact: true }).click();
  const pending = page.waitForEvent('download'); await page.getByRole('button', { name: '下载目录备份', exact: true }).click();
  const bytes = await readFile((await (await pending).path())!); await expect(page.getByRole('status').filter({ hasText: '目录备份已下载' })).toBeVisible();
  await page.getByRole('button', { name: '完成', exact: true }).click(); return bytes;
}

test('snapshot pointer and keyboard previews change only Navigator pixels, preserve histogram and history, and do not move the hovered row', async ({ page }) => {
  test.setTimeout(120000); const errors = watchErrors(page); await ready(page);
  const file = await makePng(page, 'navigator-snapshot.png'); await importPhotos(page, [file]); await develop(page, file.name);
  await value(page, '曝光度', -0.6); await snapshot(page, '较暗快照'); const snapshotFrame = await frame(main(page));
  await value(page, '曝光度', 0.9); const currentFrame = await frame(main(page)); expect(currentFrame.rgba).not.toEqual(snapshotFrame.rgba);
  await compactSidebar(page); await page.locator('.photo-stage').hover(); await expectFrame(navigator(page).locator('canvas'), currentFrame);
  await row(page, '较暗快照').scrollIntoViewIfNeeded();
  const original = await current(page, file.name); const originalHistogram = await histogram(page); const bounds = (await row(page, '较暗快照').boundingBox())!;
  const captionBounds = await page.locator('.navigator-caption').boundingBox(); const scrollTop = await page.locator('.sidebar-scroll').evaluate(element => element.scrollTop);
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + 15); await expect(navigator(page)).toHaveAttribute('aria-label', '快照预览：较暗快照');
  await expectFrame(navigator(page).locator('canvas'), snapshotFrame); await expectFrame(main(page), currentFrame);
  expect(await histogram(page)).toEqual(originalHistogram);
  expect(await current(page, file.name)).toEqual(original); expect(await row(page, '较暗快照').boundingBox()).toEqual(bounds);
  expect(await page.locator('.navigator-caption').boundingBox()).toEqual(captionBounds); expect(await page.locator('.sidebar-scroll').evaluate(element => element.scrollTop)).toBe(scrollTop);
  await page.locator('.photo-stage').hover(); await expect(navigator(page)).toHaveAttribute('aria-label', '当前照片预览'); await expectFrame(navigator(page).locator('canvas'), currentFrame);
  await row(page, '较暗快照').focus(); await expect(navigator(page)).toHaveAttribute('aria-label', '快照预览：较暗快照'); await expectFrame(navigator(page).locator('canvas'), snapshotFrame);
  await page.getByRole('textbox', { name: '快照名称', exact: true }).focus(); await expect(navigator(page)).toHaveAttribute('aria-label', '当前照片预览');
  await row(page, '较暗快照').hover(); await page.getByRole('button', { name: '重命名快照 较暗快照', exact: true }).click();
  await expect(navigator(page)).toHaveAttribute('aria-label', '当前照片预览'); await page.getByRole('dialog', { name: '重命名快照', exact: true }).getByRole('button', { name: '取消', exact: true }).click();
  await expect(navigator(page)).toHaveAttribute('aria-label', '当前照片预览'); await page.locator('.photo-stage').hover(); await row(page, '较暗快照').hover();
  await panel(page, '副本与快照', false); await expect(navigator(page)).toHaveAttribute('aria-label', '当前照片预览'); await panel(page);
  await row(page, '较暗快照').focus(); await page.locator('.header-export').click(); await expect(navigator(page)).toHaveAttribute('aria-label', '当前照片预览');
  await page.getByRole('dialog', { name: '导出照片', exact: true }).getByRole('button', { name: '取消', exact: true }).click();
  expect(await current(page, file.name)).toEqual(original); expect(await histogram(page)).toEqual(originalHistogram);
  await row(page, '较暗快照').hover(); await page.locator('.filmstrip-photo').first().click(); await expect(navigator(page)).toHaveAttribute('aria-label', '当前照片预览'); expect(errors).toEqual([]);
});

test('a snapshot supplies an independent cropped Before image that survives snapshot edits and deletion while exports retain the current After pixels', async ({ page }) => {
  test.setTimeout(120000); const errors = watchErrors(page); await ready(page);
  const file = await makePng(page, 'before-geometry.png'); await importPhotos(page, [file]); await develop(page, file.name);
  await value(page, '曝光度', -0.6); await panel(page, '色调曲线'); await page.getByRole('button', { name: '点曲线模式', exact: true }).click();
  await page.getByRole('button', { name: '红色曲线通道', exact: true }).click(); await value(page, '曲线输出', 75);
  await crop(page, true, 0.85, 0.9); await snapshot(page, '竖幅暗调'); const portrait = await frame(main(page));
  expect(portrait.height).toBeGreaterThan(portrait.width); const stored = await current(page, file.name); const snapshotSettings = stored.snapshots![0].settings;
  await crop(page, false, 0.9, 0.65); await value(page, '曝光度', 0.9); await panel(page, '色调曲线');
  await page.getByRole('button', { name: '红色曲线通道', exact: true }).click(); await value(page, '曲线输出', 35);
  const landscape = await frame(main(page)); expect(landscape.width).toBeGreaterThan(landscape.height);
  await page.getByRole('button', { name: '修改前后对比', exact: true }).click(); const defaultFrame = await frame(before(page, false));
  expect([defaultFrame.width, defaultFrame.height]).toEqual([landscape.width, landscape.height]); await page.getByRole('button', { name: '单张视图', exact: true }).click();
  const edits = await current(page, file.name); const targetPng = await pngFrame(page); expect(targetPng).toEqual(landscape);
  await page.getByRole('navigation', { name: '工作模块', exact: true }).getByRole('button', { name: '图库', exact: true }).click();
  await setBefore(page, '竖幅暗调'); await expectFrame(before(page), portrait); await expectFrame(after(page), landscape);
  const assigned = await current(page, file.name); expect(assigned.beforeSettings).toEqual(snapshotSettings); expect(editState(assigned)).toEqual(editState(edits));
  expect(await pngFrame(page)).toEqual(targetPng);
  for (const canvas of [before(page), after(page)]) {
    const actual = await canvas.evaluate(element => { const c = element as HTMLCanvasElement; const box = c.getBoundingClientRect(); return { intrinsic: c.width / c.height, visible: box.width / box.height }; });
    expect(actual.visible).toBeCloseTo(actual.intrinsic, 2);
    const stage = (await page.locator('.photo-stage').boundingBox())!; const box = (await canvas.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(stage.y - 1); expect(box.y + box.height).toBeLessThanOrEqual(stage.y + stage.height + 1);
  }
  await page.getByRole('button', { name: '重命名快照 竖幅暗调', exact: true }).click(); const rename = page.getByRole('dialog', { name: '重命名快照', exact: true });
  await rename.getByRole('textbox', { name: '快照新名称', exact: true }).fill('已改名'); await rename.getByRole('button', { name: '保存快照名称', exact: true }).click();
  await page.getByRole('button', { name: '更新快照 已改名', exact: true }).click(); await page.getByRole('dialog', { name: '更新快照', exact: true }).getByRole('button', { name: '确认更新快照', exact: true }).click();
  await page.getByRole('button', { name: '删除快照 已改名', exact: true }).click(); await expect(row(page, '已改名')).toHaveCount(0);
  expect((await current(page, file.name)).beforeSettings).toEqual(snapshotSettings); await expectFrame(before(page), portrait); await expectFrame(after(page), landscape);
  await page.getByRole('button', { name: '恢复默认修改前比较', exact: true }).click(); await expectFrame(before(page, false), defaultFrame); await expectFrame(after(page), landscape);
  expect((await current(page, file.name)).beforeSettings).toBeUndefined(); expect(editState(await current(page, file.name))).toEqual(editState(edits)); expect(errors).toEqual([]);
});

test('Before metadata stays independent across copied snapshots and auto-synced selections without consuming batch redo', async ({ page }) => {
  test.setTimeout(120000); const errors = watchErrors(page); await ready(page);
  const a = await makePng(page, 'before-family.png'); const b = await makePng(page, 'before-other.png', '#685b84'); await importPhotos(page, [a, b]);
  await develop(page, a.name); await value(page, '曝光度', -0.2); await snapshot(page, '共享标识快照'); await setBefore(page, '共享标识快照');
  const original = await current(page, a.name); await page.getByRole('button', { name: '创建虚拟副本', exact: true }).click(); const copyName = `${a.name} · 副本 1`;
  await develop(page, copyName); expect((await current(page, copyName)).beforeSettings).toEqual(original.beforeSettings);
  await value(page, '曝光度', 0.6); await snapshot(page, '仅副本基准'); const copySettings = (await current(page, copyName)).edits;
  await develop(page, b.name); await value(page, '曝光度', -0.4); await many(page, [a.name, b.name, copyName]);
  await page.getByRole('switch', { name: '自动同步', exact: true }).check(); await saved(page); const initial = await records(page);
  expect(initial[a.name].snapshots![0].id).toBe(initial[copyName].snapshots![0].id);
  await value(page, '曝光度', 0.8); const batch = await records(page); await page.getByRole('button', { name: '撤销', exact: true }).click(); await saved(page);
  expect(editsOf(await records(page))).toEqual(editsOf(initial)); const undone = await records(page); await setBefore(page, '仅副本基准');
  const assigned = await records(page); expect(assigned[copyName].beforeSettings).toEqual(copySettings);
  for (const [name, record] of Object.entries(undone)) { expect(editState(assigned[name])).toEqual(editState(record)); if (name !== copyName) expect(assigned[name]).toEqual(record); }
  await page.getByRole('button', { name: '恢复默认修改前比较', exact: true }).click(); await saved(page); const reset = await records(page);
  expect(reset[copyName].beforeSettings).toBeUndefined(); expect(reset[a.name].beforeSettings).toEqual(original.beforeSettings);
  await expect(page.getByRole('switch', { name: '自动同步', exact: true })).toBeChecked(); await expect(page.locator('.filmstrip-photo.selected')).toHaveCount(3);
  await page.getByRole('button', { name: '重做', exact: true }).click(); await saved(page); expect(editsOf(await records(page))).toEqual(editsOf(batch));
  await page.getByRole('button', { name: '撤销', exact: true }).click(); await saved(page); expect(editsOf(await records(page))).toEqual(editsOf(initial));
  expect((await records(page))[a.name].beforeSettings).toEqual(original.beforeSettings); expect((await records(page))[copyName].beforeSettings).toBeUndefined(); expect(errors).toEqual([]);
});

test('custom Before settings survive refresh and a fresh catalog ZIP restore with PNG and DNG source bytes intact', async ({ page, browser }) => {
  test.setTimeout(120000); const errors = watchErrors(page); await ready(page);
  const png = await makePng(page, 'before-archive.png'); const raw = { name: 'before-archive.dng', mimeType: 'image/x-adobe-dng', buffer: Buffer.from(createCfaDng()) };
  await importPhotos(page, [png, raw]); const frames: Record<string, { before: Awaited<ReturnType<typeof frame>>; after: Awaited<ReturnType<typeof frame>> }> = {};
  for (const [index, file] of [png, raw].entries()) {
    await develop(page, file.name); await value(page, '曝光度', -0.5); await snapshot(page, '备份基准'); const beforeFrame = await frame(main(page));
    await value(page, '曝光度', index === 0 ? 0.8 : 0.4); const afterFrame = await frame(main(page)); await setBefore(page, '备份基准');
    await expectFrame(before(page), beforeFrame); await expectFrame(after(page), afterFrame); frames[file.name] = { before: beforeFrame, after: afterFrame };
  }
  const initial = await records(page); await page.reload(); await expect(page.locator('.loading-overlay')).not.toBeVisible();
  for (const file of [png, raw]) expect((await records(page))[file.name].beforeSettings).toEqual(initial[file.name].beforeSettings);
  const archive = await backup(page); const context = await browser.newContext({ viewport: { width: 1536, height: 1024 } }); const restored = await context.newPage(); const restoredErrors = watchErrors(restored);
  try {
    await ready(restored, page.url()); await restored.getByRole('button', { name: '目录备份与恢复', exact: true }).click();
    await restored.getByTestId('catalog-restore-file').setInputFiles({ name: 'before.zip', mimeType: 'application/zip', buffer: archive });
    await expect(restored.locator('.catalog-success')).toContainText('已恢复 4 张照片'); await restored.getByRole('button', { name: '完成', exact: true }).click();
    await saved(restored); await restored.reload(); await expect(restored.locator('.loading-overlay')).not.toBeVisible();
    for (const file of [png, raw]) {
      await develop(restored, file.name); expect((await records(restored))[file.name].beforeSettings).toEqual(initial[file.name].beforeSettings);
      await restored.getByRole('button', { name: '修改前后对比', exact: true }).click(); await expectFrame(before(restored), frames[file.name].before); await expectFrame(after(restored), frames[file.name].after);
    }
    await many(restored, [png.name, raw.name]); const output = await exportPhotos(restored, 'original', 2); const zip = await JSZip.loadAsync(output.bytes);
    expect(Object.keys(zip.files).sort()).toEqual([png.name, raw.name].sort()); expect(await zip.file(png.name)!.async('nodebuffer')).toEqual(png.buffer); expect(await zip.file(raw.name)!.async('nodebuffer')).toEqual(raw.buffer);
    expect(restoredErrors).toEqual([]);
  } finally { await context.close(); }
  expect(errors).toEqual([]);
});

test('a conflicted read-only tab can preview snapshot pixels but cannot assign or reset Before or overwrite the newer catalog', async ({ page, context }) => {
  test.setTimeout(120000); const errors = watchErrors(page); await ready(page);
  const file = await makePng(page, 'before-conflict.png'); await importPhotos(page, [file]); await develop(page, file.name);
  await value(page, '曝光度', -0.4); await snapshot(page, '只读预览'); const snapshotFrame = await frame(main(page)); await setBefore(page, '只读预览');
  await develop(page, file.name); await value(page, '曝光度', 0.6); const stale = await context.newPage(); const staleErrors = watchErrors(stale);
  try {
    await ready(stale, page.url(), 3); await develop(stale, file.name); await compactSidebar(stale);
    await value(page, '曝光度', 1); const committed = await records(page);
    await input(stale, '曝光度').fill('-1'); await input(stale, '曝光度').press('Enter'); await expect(stale.locator('.error-banner')).toContainText('已停止写入');
    await expect(setBeforeButton(stale, '只读预览')).toBeDisabled(); await expect(stale.getByRole('button', { name: '恢复默认修改前比较', exact: true })).toBeDisabled();
    const localFrame = await frame(main(stale)); const localHistogram = await histogram(stale); await row(stale, '只读预览').hover();
    await expect(navigator(stale)).toHaveAttribute('aria-label', '快照预览：只读预览'); await expectFrame(navigator(stale).locator('canvas'), snapshotFrame);
    await expectFrame(main(stale), localFrame); expect(await histogram(stale)).toEqual(localHistogram); expect(await records(stale)).toEqual(committed);
    await stale.locator('.photo-stage').hover(); await expect(navigator(stale)).toHaveAttribute('aria-label', '当前照片预览'); expect(staleErrors).toEqual([]);
  } finally { await stale.close(); }
  expect(errors).toEqual([]);
});

test.describe('mobile snapshot Before', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
  test('touch assignment closes both drawers, shows the real sample comparison and permits a default reset without overflow', async ({ page }) => {
    test.setTimeout(120000); const errors = watchErrors(page); await ready(page);
    const sampleName = (await page.locator('.filmstrip-photo').first().getAttribute('aria-label'))!.slice(4); await photoButton(page, sampleName).tap();
    await page.getByRole('button', { name: '打开调整面板', exact: true }).tap(); await value(page, '曝光度', -0.5);
    await page.getByRole('button', { name: '打开目录面板', exact: true }).tap(); await compactSidebar(page); await snapshot(page, '旅行 · 修改前');
    await page.getByRole('button', { name: '打开调整面板', exact: true }).tap(); await value(page, '曝光度', 0.7);
    await page.getByRole('button', { name: '打开目录面板', exact: true }).tap(); const edited = await current(page, sampleName);
    await expect(navigator(page)).toHaveAttribute('aria-label', '当前照片预览');
    await page.evaluate(() => {
      const probe = window as typeof window & { snapshotPreviewLabels: string[]; snapshotPreviewObserver: MutationObserver };
      const navigator = document.querySelector('.navigator-preview')!; probe.snapshotPreviewLabels = [];
      probe.snapshotPreviewObserver = new MutationObserver(() => { probe.snapshotPreviewLabels.push(navigator.getAttribute('aria-label')!); });
      probe.snapshotPreviewObserver.observe(navigator, { attributes: true, attributeFilter: ['aria-label'] });
    });
    await setBeforeButton(page, '旅行 · 修改前').tap(); await expect(before(page)).toHaveAttribute('data-ready', 'true'); await expect(after(page)).toHaveAttribute('data-ready', 'true');
    const previewLabels = await page.evaluate(() => { const probe = window as typeof window & { snapshotPreviewLabels: string[]; snapshotPreviewObserver: MutationObserver }; probe.snapshotPreviewObserver.disconnect(); return probe.snapshotPreviewLabels; });
    expect(previewLabels.some(label => label.startsWith('快照预览：'))).toBe(false);
    await expect(page.getByRole('button', { name: '打开目录面板', exact: true })).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByRole('button', { name: '打开调整面板', exact: true })).toHaveAttribute('aria-expanded', 'false');
    const assigned = await current(page, sampleName); expect(editState(assigned)).toEqual(editState(edited)); expect(assigned.beforeSettings).toEqual(edited.snapshots![0].settings);
    expect(fingerprint(await frame(before(page)))).not.toBe(fingerprint(await frame(after(page))));
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    for (const canvas of [before(page), after(page)]) {
      const box = (await canvas.boundingBox())!; const stage = (await page.locator('.photo-stage').boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(390);
      expect(box.y).toBeGreaterThanOrEqual(stage.y - 1); expect(box.y + box.height).toBeLessThanOrEqual(stage.y + stage.height + 1);
    }
    await page.screenshot({ path: '/tmp/lrc-qa/snapshot-before-mobile.png' });
    await page.getByRole('button', { name: '打开目录面板', exact: true }).tap(); await page.getByRole('button', { name: '恢复默认修改前比较', exact: true }).tap();
    await expect(page.getByRole('button', { name: '打开目录面板', exact: true })).toHaveAttribute('aria-expanded', 'true');
    await page.getByRole('button', { name: '打开目录面板', exact: true }).tap(); await expect(before(page, false)).toHaveAttribute('data-ready', 'true');
    expect((await current(page, sampleName)).beforeSettings).toBeUndefined(); expect(errors).toEqual([]);
  });
});
