import { expect, test, type Locator, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import type { PhotoRecord } from '../src/types';

type Catalog = Record<string, PhotoRecord>;
const names = ['before-apply-a.png', 'before-apply-b.png'];
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const photoButton = (page: Page, name: string) => button(page, `切换到 ${name}`);
const main = (page: Page) => page.locator('.image-positioner > canvas');
const before = (page: Page) => page.locator('.comparison-before canvas');
const after = (page: Page) => page.locator('.comparison-after canvas');
const applyBefore = (page: Page) => button(page, '将修改前设置应用到当前照片');
const copyBefore = (page: Page) => button(page, '将当前设置用作修改前');
const input = (page: Page, name: string) => page.getByRole('spinbutton', { name: `${name}数值`, exact: true });
const editsOf = (catalog: Catalog) => Object.fromEntries(Object.entries(catalog).map(([name, photo]) => [name, photo.edits]));
const editState = (photo: PhotoRecord) => ({ edits: photo.edits, history: photo.history, historyIndex: photo.historyIndex });
const geometryOf = (photo: PhotoRecord) => Object.fromEntries(['rotation', 'straighten', 'flipHorizontal', 'crop', 'perspective'].map(key => [key, photo.edits[key as keyof PhotoRecord['edits']]]));

function watchErrors(page: Page) { const errors: string[] = []; page.on('pageerror', error => errors.push(error.message)); page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); }); return errors; }
async function ready(page: Page, url = '/') { await page.goto(url); await expect(page.locator('.loading-overlay')).not.toBeVisible(); }
async function saved(page: Page) { await expect(page.locator('.save-status')).toHaveText('已保存到本地'); }
async function records(page: Page): Promise<Catalog> {
  return page.evaluate(() => new Promise<Catalog>((resolve, reject) => {
    const opening = indexedDB.open('classic-web-darkroom'); opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      const db = opening.result; const transaction = db.transaction('photos', 'readonly'); const photos = transaction.objectStore('photos').getAll();
      transaction.oncomplete = () => { db.close(); resolve(Object.fromEntries((photos.result as PhotoRecord[]).map(photo => [photo.copyName ? `${photo.name} · ${photo.copyName}` : photo.name, photo]))); };
      transaction.onerror = transaction.onabort = () => { db.close(); reject(transaction.error); };
    };
  }));
}
async function current(page: Page, name = names[0]) { await saved(page); return (await records(page))[name]; }
async function panel(page: Page, name: string) { const toggle = button(page, name); if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click(); }
async function value(page: Page, name: string, amount: number) { await input(page, name).fill(String(amount)); await input(page, name).press('Enter'); await saved(page); }
async function view(page: Page, mode: 'after' | 'before' | 'compare') {
  const control = button(page, { after: '单张视图', before: '仅修改前', compare: '修改前后对比' }[mode]); if (await control.getAttribute('aria-pressed') !== 'true') await control.click();
  await expect(mode === 'after' ? main(page) : mode === 'before' ? page.locator('.before-photo-positioner > canvas') : before(page)).toHaveAttribute('data-ready', 'true');
}
async function select(page: Page, name = names[0]) { await photoButton(page, name).click(); await page.getByRole('navigation', { name: '工作模块', exact: true }).getByRole('button', { name: '修改照片', exact: true }).click(); await view(page, 'after'); }
async function prepare(page: Page) {
  await ready(page); const files = await page.evaluate(names => names.map((name, index) => {
    const canvas = document.createElement('canvas'); canvas.width = 180; canvas.height = 120; const context = canvas.getContext('2d')!;
    context.fillStyle = index ? '#776d4f' : '#526a87'; context.fillRect(0, 0, 180, 120); context.fillStyle = '#c18563'; context.fillRect(15, 10, 60, 90);
    context.fillStyle = '#3b825d'; context.fillRect(100, 15, 65, 35); context.fillStyle = '#151719'; context.beginPath(); context.arc(126, 60, 4, 0, Math.PI * 2); context.fill();
    return { name, data: canvas.toDataURL('image/png').split(',')[1] };
  }), names);
  await button(page, '添加更多照片').click(); await page.getByTestId('import-files').setInputFiles(files.map(file => ({ name: file.name, mimeType: 'image/png', buffer: Buffer.from(file.data, 'base64') })));
  await expect(page.getByRole('dialog', { name: '导入照片', exact: true })).not.toBeVisible(); await saved(page); await select(page);
}
async function digest(canvas: Locator) {
  await expect(canvas).toHaveAttribute('data-ready', 'true'); return canvas.evaluate(async element => {
    const canvas = element as HTMLCanvasElement; const hash = await crypto.subtle.digest('SHA-256', canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data);
    return { width: canvas.width, height: canvas.height, hash: [...new Uint8Array(hash)].map(byte => byte.toString(16).padStart(2, '0')).join('') };
  });
}
async function expectPixels(canvas: Locator, pixels: Awaited<ReturnType<typeof digest>>) { await expect.poll(() => digest(canvas)).toEqual(pixels); }
async function histogram(page: Page) { return page.locator('.histogram path').evaluateAll(paths => paths.map(path => path.getAttribute('d'))); }
async function exported(page: Page) {
  await page.locator('.header-export').click(); const dialog = page.getByRole('dialog', { name: '导出照片', exact: true }); await dialog.getByLabel('导出格式', { exact: true }).selectOption('png');
  const pending = page.waitForEvent('download'); await dialog.getByRole('button', { name: '导出 1 张照片', exact: true }).click(); const bytes = await readFile((await (await pending).path())!); await expect(dialog).not.toBeVisible();
  return page.evaluate(async bytes => {
    const image = new Image(); image.src = `data:image/png;base64,${bytes}`; await image.decode(); const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height; const context = canvas.getContext('2d')!; context.drawImage(image, 0, 0);
    const hash = await crypto.subtle.digest('SHA-256', context.getImageData(0, 0, canvas.width, canvas.height).data); return { width: canvas.width, height: canvas.height, hash: [...new Uint8Array(hash)].map(byte => byte.toString(16).padStart(2, '0')).join('') };
  }, bytes.toString('base64'));
}
async function undo(page: Page) { await button(page, '撤销').click(); await saved(page); }
async function redo(page: Page) { await button(page, '重做').click(); await saved(page); }
async function apply(page: Page) { await applyBefore(page).click(); await saved(page); await expect(button(page, '修改前后对比')).toHaveAttribute('aria-pressed', 'true'); await expect(after(page)).toHaveAttribute('data-ready', 'true'); }
async function chooseLayout(page: Page, direction: 'left-right' | 'top-bottom', split = true) {
  await button(page, direction === 'left-right' ? '左右对比' : '上下对比').click(); const control = button(page, '分屏对比'); if (await control.getAttribute('aria-pressed') !== String(split)) await control.click(); await expect(before(page)).toHaveAttribute('data-ready', 'true');
}
async function crop(page: Page) {
  await button(page, '裁剪工具').click(); await button(page, '顺时针旋转').click(); await button(page, '水平翻转').click(); await value(page, '拉直角度', 6);
  await page.getByLabel('裁剪宽高比', { exact: true }).selectOption('0'); await expect(main(page)).toHaveAttribute('data-ready', 'true'); const box = (await page.locator('.image-positioner').boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.1, box.y + box.height * 0.1); await page.mouse.down(); await page.mouse.move(box.x + box.width * 0.88, box.y + box.height * 0.9, { steps: 6 }); await page.mouse.up(); await button(page, '完成裁剪').click(); await saved(page);
  await panel(page, '变换'); await value(page, '垂直透视', 12); await value(page, '水平透视', -8);
}
async function complexEdits(page: Page) {
  await button(page, '修复工具').click(); await button(page, '仿制').click(); await value(page, '画笔半径', 8); await value(page, '画笔羽化', 0); await button(page, '选择采样点').click();
  const repair = (await page.locator('.retouch-overlay').boundingBox())!; await page.mouse.click(repair.x + repair.width * 0.2, repair.y + repair.height * 0.5);
  await page.mouse.move(repair.x + repair.width * 0.68, repair.y + repair.height * 0.5); await page.mouse.down(); await page.mouse.move(repair.x + repair.width * 0.72, repair.y + repair.height * 0.5, { steps: 5 }); await page.mouse.up(); await button(page, '完成修复').click();
  await button(page, '局部蒙版工具').click(); await button(page, '径向').click(); await value(page, '局部曝光', 0.6); await value(page, '蒙版角度', 20); await button(page, '完成蒙版').click();
  await value(page, '曝光度', -0.6); await value(page, '色温', 14); await panel(page, '色调曲线'); await button(page, '点曲线模式').click();
  for (const [channel, output] of [['RGB', 60], ['红色', 70], ['绿色', 45], ['蓝色', 62]] as const) { await button(page, `${channel}曲线通道`).click(); await value(page, '曲线输出', output); }
  await button(page, '参数曲线模式').click(); await value(page, '参数曲线阴影', 12); await panel(page, '细节'); await value(page, '锐化', 20); await value(page, '明亮度降噪', 12);
  await panel(page, '颜色混合器 · HSL'); await button(page, '红色通道').click(); await value(page, '分色色相', 15); await crop(page); await saved(page);
}
async function backup(page: Page) {
  await button(page, '目录备份与恢复').click(); const pending = page.waitForEvent('download'); await button(page, '下载目录备份').click(); const bytes = await readFile((await (await pending).path())!);
  await expect(page.getByRole('status').filter({ hasText: '目录备份已下载' })).toBeVisible(); await button(page, '完成').click(); return bytes;
}

test('default Before applies neutral pixels while retaining all current geometry as one undoable step and no-op preserves redo', async ({ page }) => {
  test.setTimeout(120000); const errors = watchErrors(page); await prepare(page); const defaults = (await current(page)).edits; await complexEdits(page); const edited = await current(page); const editedPixels = await digest(main(page));
  expect(edited.edits.retouches).toHaveLength(1); expect(edited.edits.masks).toHaveLength(1); await chooseLayout(page, 'top-bottom'); const defaultPixels = await digest(before(page)); expect(defaultPixels.hash).not.toBe(editedPixels.hash);
  await view(page, 'before'); await apply(page); const applied = await current(page);
  expect(applied.edits).toEqual({ ...defaults, ...geometryOf(edited) }); expect(applied.beforeSettings).toBeUndefined(); expect(applied.history).toHaveLength(edited.history.length + 1);
  expect(applied.historyIndex).toBe(edited.historyIndex + 1); expect(applied.history.at(-1)?.label).toBe('应用修改前设置'); await expectPixels(before(page), defaultPixels); await expectPixels(after(page), defaultPixels); expect(await exported(page)).toEqual(defaultPixels);
  await expect(page.locator('.comparison')).toHaveClass(/comparison-top-bottom/); await expect(page.locator('.comparison')).toHaveClass(/comparison-mode-split/);
  await undo(page); expect((await current(page)).edits).toEqual(edited.edits); await expectPixels(after(page), editedPixels); await redo(page); await expectPixels(after(page), defaultPixels);
  const stable = await records(page); await apply(page); expect(await records(page)).toEqual(stable);
  await value(page, '曝光度', 0.3); const changed = await current(page); await undo(page); const undone = await records(page); await expect(button(page, '重做')).toBeEnabled();
  await view(page, 'after'); await apply(page); expect(await records(page)).toEqual(undone); await expect(button(page, '重做')).toBeEnabled(); await redo(page); expect((await current(page)).edits).toEqual(changed.edits); expect(errors).toEqual([]);
});

test('custom Before restores complete crop, channel curves, repair and mask pixels while its baseline stays independent', async ({ page }) => {
  test.setTimeout(120000); const errors = watchErrors(page); await prepare(page); await complexEdits(page); const baseline = await current(page); const baselinePixels = await digest(main(page)); const baselineHistogram = await histogram(page);
  await copyBefore(page).click(); await saved(page); await button(page, '复位').click(); await saved(page); await view(page, 'after'); await value(page, '曝光度', 0.8); const changed = await current(page); const changedPixels = await digest(main(page)); expect(changedPixels).not.toEqual(baselinePixels);
  await chooseLayout(page, 'left-right'); await apply(page); const applied = await current(page); expect(applied.edits).toEqual(baseline.edits); expect(applied.beforeSettings).toEqual(baseline.edits); expect(applied.history).toHaveLength(changed.history.length + 1);
  await expectPixels(before(page), baselinePixels); await expectPixels(after(page), baselinePixels); await expect.poll(() => histogram(page)).toEqual(baselineHistogram); expect(await exported(page)).toEqual(baselinePixels);
  await page.screenshot({ path: '/tmp/lrc-qa/develop-before-to-after-custom-applied.png' }); await undo(page); expect((await current(page)).edits).toEqual(changed.edits); await expectPixels(after(page), changedPixels); await expectPixels(before(page), baselinePixels);
  await redo(page); await expectPixels(after(page), baselinePixels); await value(page, '曝光度', 1.1); expect((await current(page)).beforeSettings).toEqual(baseline.edits); await expectPixels(before(page), baselinePixels); expect(errors).toEqual([]);
});

test('active virtual copy alone receives Before with Auto Sync enabled and batch history survives interleaved apply and no-op commands', async ({ page }) => {
  test.setTimeout(120000); const errors = watchErrors(page); await prepare(page); await value(page, '曝光度', -0.4); await copyBefore(page).click(); await saved(page); await panel(page, '副本与快照'); await button(page, '创建虚拟副本').click(); const copy = `${names[0]} · 副本 1`;
  await select(page, copy); await value(page, '色温', 15); await copyBefore(page).click(); await saved(page); await view(page, 'after');
  await photoButton(page, names[0]).click(); await photoButton(page, names[1]).click({ modifiers: ['ControlOrMeta'] }); await photoButton(page, copy).click({ modifiers: ['ControlOrMeta'] }); await page.getByRole('switch', { name: '自动同步', exact: true }).check();
  const initial = await records(page); await value(page, '曝光度', 0.9); const batch = await records(page); for (const name of [names[0], names[1], copy]) expect(batch[name].edits.exposure).toBe(0.9);
  await apply(page); const applied = await records(page); expect(applied[copy].edits).toEqual(initial[copy].beforeSettings); expect(applied[copy].beforeSettings).toEqual(initial[copy].beforeSettings);
  for (const name of Object.keys(batch).filter(name => name !== copy)) expect(applied[name]).toEqual(batch[name]); await expect(page.locator('.filmstrip-photo.selected')).toHaveCount(3); await expect(page.getByRole('switch', { name: '自动同步', exact: true })).toBeChecked();
  await undo(page); expect(editsOf(await records(page))).toEqual(editsOf(batch)); await undo(page); expect(editsOf(await records(page))).toEqual(editsOf(initial));
  const beforeNoop = await records(page); await apply(page); expect(await records(page)).toEqual(beforeNoop); await expect(button(page, '重做')).toBeEnabled();
  await redo(page); expect(editsOf(await records(page))).toEqual(editsOf(batch)); await redo(page); expect(editsOf(await records(page))).toEqual(editsOf(applied));
  await value(page, '色调', 12); const nextBatch = await records(page); for (const name of [names[0], names[1], copy]) expect(nextBatch[name].edits.tint).toBe(12);
  await undo(page); expect(editsOf(await records(page))).toEqual(editsOf(applied)); await undo(page); expect(editsOf(await records(page))).toEqual(editsOf(batch)); await redo(page); await redo(page); expect(editsOf(await records(page))).toEqual(editsOf(nextBatch)); expect(errors).toEqual([]);
});

test('applying Before uses the latest committed input on blur and remains a distinct undo step', async ({ page }) => {
  const errors = watchErrors(page); await prepare(page); await value(page, '曝光度', -0.5); await copyBefore(page).click(); await saved(page); await value(page, '曝光度', 0.8);
  const initial = await current(page); await input(page, '曝光度').fill('1.25'); await apply(page); const applied = await current(page);
  expect(applied.edits).toEqual(initial.beforeSettings); expect(applied.beforeSettings).toEqual(initial.beforeSettings); expect(applied.history).toHaveLength(initial.history.length + 2);
  await undo(page); expect((await current(page)).edits.exposure).toBe(1.25); await undo(page); expect((await current(page)).edits).toEqual(initial.edits);
  await redo(page); expect((await current(page)).edits.exposure).toBe(1.25); await redo(page); expect((await current(page)).edits).toEqual(initial.beforeSettings); expect(errors).toEqual([]);
});

test('applied Before and its undo history survive refresh and a ZIP restore into a fresh browser context', async ({ page, browser }) => {
  test.setTimeout(120000); const errors = watchErrors(page); await prepare(page); await value(page, '曝光度', -0.6); const baselinePixels = await digest(main(page)); await copyBefore(page).click(); await saved(page);
  await view(page, 'after'); await value(page, '曝光度', 0.8); const edited = await current(page); const editedPixels = await digest(main(page)); await apply(page); const applied = await current(page);
  await page.reload(); await expect(page.locator('.loading-overlay')).not.toBeVisible(); await select(page); expect(editState(await current(page))).toEqual(editState(applied)); await expectPixels(main(page), baselinePixels);
  await undo(page); expect((await current(page)).edits).toEqual(edited.edits); await expectPixels(main(page), editedPixels); await redo(page); await expectPixels(main(page), baselinePixels);
  const archive = await backup(page); const context = await browser.newContext({ viewport: { width: 1536, height: 1024 } }); const restored = await context.newPage(); const restoreErrors = watchErrors(restored);
  try {
    await ready(restored, page.url()); await button(restored, '目录备份与恢复').click(); await restored.getByTestId('catalog-restore-file').setInputFiles({ name: 'before-to-after.zip', mimeType: 'application/zip', buffer: archive });
    await expect(restored.locator('.catalog-success')).toContainText('已恢复 4 张照片'); await button(restored, '完成').click(); await saved(restored); await restored.reload(); await expect(restored.locator('.loading-overlay')).not.toBeVisible(); await select(restored);
    expect(editState(await current(restored))).toEqual(editState(applied)); expect((await current(restored)).beforeSettings).toEqual(applied.beforeSettings); await expectPixels(main(restored), baselinePixels);
    await undo(restored); await expectPixels(main(restored), editedPixels); expect((await current(restored)).edits).toEqual(edited.edits); await redo(restored); await expectPixels(main(restored), baselinePixels); expect(await exported(restored)).toEqual(baselinePixels); expect(restoreErrors).toEqual([]);
  } finally { await context.close(); }
  expect(errors).toEqual([]);
});

test('a conflicted read-only tab can inspect Before but cannot apply it or overwrite the newer catalog', async ({ page, context }) => {
  test.setTimeout(90000); const errors = watchErrors(page); await prepare(page); await value(page, '曝光度', -0.5); const baselinePixels = await digest(main(page)); await copyBefore(page).click(); await saved(page); await value(page, '曝光度', 0.6);
  const stale = await context.newPage(); const staleErrors = watchErrors(stale);
  try {
    await ready(stale, page.url()); await select(stale); await value(page, '曝光度', 1); const latest = await records(page);
    await input(stale, '曝光度').fill('-1'); await input(stale, '曝光度').press('Enter'); await expect(stale.locator('.error-banner')).toContainText('已停止写入'); await expect(applyBefore(stale)).toBeDisabled();
    await view(stale, 'before'); const mode = await button(stale, '仅修改前').getAttribute('aria-pressed'); await applyBefore(stale).evaluate(element => (element as HTMLButtonElement).click()); await expect(button(stale, '仅修改前')).toHaveAttribute('aria-pressed', mode!);
    await expectPixels(stale.locator('.before-photo-positioner > canvas'), baselinePixels); expect(await records(stale)).toEqual(latest); expect(staleErrors).toEqual([]);
  } finally { await stale.close(); }
  expect(errors).toEqual([]);
});

for (const width of [375, 320]) test(`touch Before to After at ${width}px preserves layout, closes drawers and supports undo without clipped actions`, async ({ browser }) => {
  test.setTimeout(90000); const context = await browser.newContext({ viewport: { width, height: width === 375 ? 667 : 568 }, hasTouch: true, isMobile: true }); const page = await context.newPage(); const errors = watchErrors(page);
  try {
    await prepare(page); await button(page, '打开调整面板').tap(); await value(page, '曝光度', -0.5); await button(page, '打开调整面板').tap(); const baselinePixels = await digest(main(page)); await copyBefore(page).tap(); await saved(page);
    await button(page, '打开调整面板').tap(); await value(page, '曝光度', 0.8); await button(page, '打开调整面板').tap(); const edited = await current(page); await chooseLayout(page, 'top-bottom');
    await view(page, 'before'); await applyBefore(page).tap(); await saved(page); await expectPixels(after(page), baselinePixels); await expectPixels(before(page), baselinePixels); await expect(page.locator('.comparison')).toHaveClass(/comparison-top-bottom/); await expect(page.locator('.comparison')).toHaveClass(/comparison-mode-split/);
    for (const drawer of ['打开目录面板', '打开调整面板']) await expect(button(page, drawer)).toHaveAttribute('aria-expanded', 'false');
    for (const control of [applyBefore(page), copyBefore(page), button(page, '左右对比'), button(page, '上下对比'), button(page, '分屏对比')]) { const box = (await control.boundingBox())!; expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(width); expect(box.y + box.height).toBeLessThanOrEqual(page.viewportSize()!.height); }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width); await page.screenshot({ path: `/tmp/lrc-qa/develop-before-to-after-mobile-${width}.png` });
    await undo(page); expect((await current(page)).edits).toEqual(edited.edits); await redo(page); await expectPixels(after(page), baselinePixels); expect((await current(page)).beforeSettings).toEqual(edited.beforeSettings); expect(await exported(page)).toEqual(baselinePixels); expect(errors).toEqual([]);
  } finally { await context.close(); }
});
