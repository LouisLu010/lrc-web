import { expect, test, type Locator, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const files = ['clipping-patches.png', 'clipping-neutral.png', 'clipping-isolated.png'];
const colors = [[0, 100, 100, 255], [100, 0, 100, 255], [100, 100, 0, 255], [255, 100, 100, 255], [100, 255, 100, 255], [100, 100, 255, 255], [0, 255, 128, 255], [128, 128, 128, 255], [0, 0, 0, 0], [255, 0, 128, 128], [1, 254, 128, 255], [64, 96, 160, 255]];
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const indicator = (page: Page, side: 'shadows' | 'highlights') => page.getByRole('button', { name: side === 'shadows' ? '阴影剪切警告' : '高光剪切警告', exact: true, includeHidden: true });
const main = (page: Page) => page.locator('.image-positioner > .photo-canvas');
const overlay = (page: Page) => page.locator('.clipping-overlay');
const photoButton = (page: Page, name: string) => button(page, `切换到 ${name}`);
const filmReference = (page: Page, name: string) => page.locator('.filmstrip').getByRole('button', { name: `设为参考照片：${name}`, exact: true });
function watchErrors(page: Page) { const errors: string[] = []; page.on('pageerror', error => errors.push(error.message)); page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); }); return errors; }
async function ready(page: Page, url = '/') { await page.goto(url); await expect(page.locator('.loading-overlay')).not.toBeVisible(); }
async function saved(page: Page) { await expect(page.locator('.save-status')).toHaveText('已保存到本地'); }
async function settle(page: Page) { await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))); }
async function away(page: Page) { await page.locator('.workspace-heading').click(); }
async function select(page: Page, name: string) { await photoButton(page, name).click(); await page.getByRole('navigation', { name: '工作模块', exact: true }).getByRole('button', { name: '修改照片', exact: true }).click(); await expect(main(page)).toHaveAttribute('data-ready', 'true'); await expect(indicator(page, 'shadows')).toBeEnabled(); }
async function prepare(page: Page) {
  await ready(page);
  const fixtures = await page.evaluate(({ files, colors }) => files.map((name, index) => {
    const canvas = document.createElement('canvas'); canvas.width = 360; canvas.height = 240; const context = canvas.getContext('2d')!; const image = context.createImageData(360, 240);
    for (let y = 0; y < 240; y++) for (let x = 0; x < 360; x++) image.data.set(index === 0 ? colors[Math.floor(y / 80) * 4 + Math.floor(x / 90)] : [128, 128, 128, 255], (y * 360 + x) * 4);
    if (index === 2) image.data.set([0, 255, 128, 255], (71 * 360 + 113) * 4);
    context.putImageData(image, 0, 0); return { name, data: canvas.toDataURL('image/png').split(',')[1] };
  }), { files, colors });
  await button(page, '添加更多照片').click(); await page.getByTestId('import-files').setInputFiles(fixtures.map(file => ({ name: file.name, mimeType: 'image/png', buffer: Buffer.from(file.data, 'base64') }))); await expect(page.getByRole('dialog', { name: '导入照片', exact: true })).not.toBeVisible(); await saved(page); await select(page, files[0]);
}
async function pixel(target: Locator, x: number, y: number) { return target.evaluate((element, point) => [...(element as HTMLCanvasElement).getContext('2d')!.getImageData(point.x, point.y, 1, 1).data], { x, y }); }
async function channels(page: Page, shadows: number, highlights: number) { await expect(indicator(page, 'shadows')).toHaveAttribute('data-channels', String(shadows)); await expect(indicator(page, 'highlights')).toHaveAttribute('data-channels', String(highlights)); }
async function pins(page: Page, shadows: boolean, highlights: boolean) { await expect(indicator(page, 'shadows')).toHaveAttribute('aria-pressed', String(shadows)); await expect(indicator(page, 'highlights')).toHaveAttribute('aria-pressed', String(highlights)); }
async function visible(page: Page, shadows: boolean, highlights: boolean) { await expect(indicator(page, 'shadows')).toHaveAttribute('data-visible', String(shadows)); await expect(indicator(page, 'highlights')).toHaveAttribute('data-visible', String(highlights)); }
async function value(page: Page, name: string, amount: number) { const input = page.getByRole('spinbutton', { name: `${name}数值`, exact: true }); await input.fill(String(amount)); await input.press('Enter'); await saved(page); }
async function records(page: Page) { return page.evaluate(() => new Promise((resolve, reject) => { const request = indexedDB.open('classic-web-darkroom'); request.onerror = () => reject(request.error); request.onsuccess = () => { const db = request.result; const transaction = db.transaction('photos', 'readonly'); const read = transaction.objectStore('photos').getAll(); transaction.oncomplete = () => { db.close(); resolve(read.result); }; transaction.onerror = () => reject(transaction.error); }; })); }
async function digest(target: Locator) { await expect(target).toHaveAttribute('data-ready', 'true'); return target.evaluate(async element => { const canvas = element as HTMLCanvasElement; const bytes = await crypto.subtle.digest('SHA-256', canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data); return { width: canvas.width, height: canvas.height, hash: [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, '0')).join('') }; }); }
async function exported(page: Page) { await page.locator('.header-export').click(); const dialog = page.getByRole('dialog', { name: '导出照片', exact: true }); await dialog.getByLabel('导出格式', { exact: true }).selectOption('png'); const download = page.waitForEvent('download'); await dialog.getByRole('button', { name: '导出 1 张照片', exact: true }).click(); const bytes = await readFile((await (await download).path())!); return page.evaluate(async data => { const image = new Image(); image.src = `data:image/png;base64,${data}`; await image.decode(); const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height; const context = canvas.getContext('2d')!; context.drawImage(image, 0, 0); const bytes = await crypto.subtle.digest('SHA-256', context.getImageData(0, 0, canvas.width, canvas.height).data); return { width: canvas.width, height: canvas.height, hash: [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, '0')).join('') }; }, bytes.toString('base64')); }
async function exactOverlay(page: Page, shadows = true, highlights = true) {
  await expect(overlay(page)).toBeVisible();
  await expect.poll(() => overlay(page).evaluate((element, enabled) => {
    const top = element as HTMLCanvasElement; const bottom = top.parentElement!.querySelector('.photo-canvas') as HTMLCanvasElement;
    if (top.width !== bottom.width || top.height !== bottom.height || bottom.dataset.ready !== 'true') return { ready: false };
    const raw = bottom.getContext('2d')!.getImageData(0, 0, bottom.width, bottom.height).data; const warning = top.getContext('2d')!.getImageData(0, 0, top.width, top.height).data; let mismatches = 0; let red = 0; let blue = 0;
    for (let i = 0; i < raw.length; i += 4) {
      const channels = [raw[i], raw[i + 1], raw[i + 2]]; const high = raw[i + 3] === 255 && enabled.highlights && channels.includes(255); const low = raw[i + 3] === 255 && enabled.shadows && channels.includes(0);
      const expected = high ? [255, 0, 0, 255] : low ? [0, 0, 255, 255] : [0, 0, 0, 0]; if (high) red++; else if (low) blue++;
      if (expected.some((value, offset) => value !== warning[i + offset])) mismatches++;
    }
    return { ready: true, mismatches, red, blue };
  }, { shadows, highlights })).toMatchObject({ ready: true, mismatches: 0 });
  const boxes = await overlay(page).evaluate(element => { const a = element.getBoundingClientRect(); const b = element.parentElement!.querySelector('.photo-canvas')!.getBoundingClientRect(); return [a.toJSON(), b.toJSON()]; }); expect(boxes[0]).toEqual(boxes[1]); await expect(overlay(page)).toHaveAttribute('aria-hidden', 'true'); expect(await overlay(page).evaluate(element => getComputedStyle(element).pointerEvents)).toBe('none');
}
async function screenOverlay(page: Page, region: Locator) {
  await settle(page); const png = await page.screenshot({ scale: 'css' });
  const result = await region.evaluate(async (element, base64) => {
    const image = new Image(); image.src = `data:image/png;base64,${base64}`; await image.decode(); const buffer = document.createElement('canvas'); buffer.width = image.width; buffer.height = image.height; const context = buffer.getContext('2d')!; context.drawImage(image, 0, 0); const screenshot = context.getImageData(0, 0, buffer.width, buffer.height).data;
    const source = element.querySelector('.photo-canvas') as HTMLCanvasElement; const warning = element.querySelector('.clipping-overlay') as HTMLCanvasElement ?? source; const rect = source.getBoundingClientRect(); const frame = element.getBoundingClientRect(); const pixels = warning.getContext('2d')!.getImageData(0, 0, warning.width, warning.height).data; const labels = [...element.querySelectorAll('.comparison-label')].map(label => label.getBoundingClientRect()); const mismatches: unknown[] = []; let count = 0;
    const comparison = element.closest('.comparison-mode-split'); const compareBounds = comparison?.getBoundingClientRect();
    for (let y = Math.ceil(Math.max(rect.top, frame.top) + 12); y < Math.min(rect.bottom, frame.bottom, image.height) - 12; y += 13) for (let x = Math.ceil(Math.max(rect.left, frame.left) + 12); x < Math.min(rect.right, frame.right, image.width) - 12; x += 13) {
      if (labels.some(label => x >= label.left - 3 && x <= label.right + 3 && y >= label.top - 3 && y <= label.bottom + 3)) continue;
      if (comparison && compareBounds) { const coordinate = comparison.classList.contains('comparison-left-right') ? x - compareBounds.left : y - compareBounds.top; const middle = (comparison.classList.contains('comparison-left-right') ? compareBounds.width : compareBounds.height) / 2; const after = element.classList.contains('comparison-after'); if (Math.abs(coordinate - middle) < 4 || after !== (coordinate > middle)) continue; }
      const sx = Math.floor((x + 0.5 - rect.left) / rect.width * warning.width); const sy = Math.floor((y + 0.5 - rect.top) / rect.height * warning.height); if (sx < 3 || sy < 3 || sx >= warning.width - 3 || sy >= warning.height - 3) continue;
      const offset = (sy * warning.width + sx) * 4; if (pixels[offset + 3] !== 255) continue; const expected = [...pixels.slice(offset, offset + 3)]; let flat = true;
      for (const dx of [-3, 0, 3]) for (const dy of [-3, 0, 3]) { const near = ((sy + dy) * warning.width + sx + dx) * 4; if (pixels[near + 3] !== 255 || expected.some((v, i) => v !== pixels[near + i])) flat = false; }
      if (!flat) continue; const actual = [...screenshot.slice((y * image.width + x) * 4, (y * image.width + x) * 4 + 3)]; count++; if (actual.some((v, i) => Math.abs(v - expected[i]) > 2) && mismatches.length < 10) mismatches.push({ x, y, actual, expected });
    }
    return { count, mismatches };
  }, png.toString('base64')); expect(result.mismatches, JSON.stringify(result)).toEqual([]); expect(result.count).toBeGreaterThan(10);
}

test('fixed opaque endpoints, transparent patches and overlap produce exact isolated red and blue warning pixels', async ({ page }) => {
  const errors = watchErrors(page); await prepare(page); await channels(page, 7, 7); await expect(overlay(page)).toBeHidden(); await away(page); await page.keyboard.press('j'); await pins(page, true, true); await exactOverlay(page);
  expect(await pixel(overlay(page), 45, 40)).toEqual([0, 0, 255, 255]); expect(await pixel(overlay(page), 315, 40)).toEqual([255, 0, 0, 255]); expect(await pixel(overlay(page), 225, 120)).toEqual([255, 0, 0, 255]);
  for (const point of [[45, 200], [135, 200], [225, 200], [315, 120]]) expect(await pixel(overlay(page), point[0], point[1])).toEqual([0, 0, 0, 0]);
  await indicator(page, 'highlights').click(); await away(page); await exactOverlay(page, true, false); expect(await pixel(overlay(page), 225, 120)).toEqual([0, 0, 255, 255]); expect(errors).toEqual([]);
});

test('a single clipped pixel remains detectable independently of downsampled histogram endpoints', async ({ page }) => {
  const errors = watchErrors(page); await prepare(page); await select(page, files[2]); await channels(page, 1, 2); await expect(indicator(page, 'shadows')).toHaveAttribute('title', /红通道/); await expect(indicator(page, 'highlights')).toHaveAttribute('title', /绿通道/); await away(page); await page.keyboard.press('j'); await exactOverlay(page); expect(await pixel(overlay(page), 113, 71)).toEqual([255, 0, 0, 255]); expect(await pixel(overlay(page), 114, 71)).toEqual([0, 0, 0, 0]); await select(page, files[1]); await channels(page, 0, 0); await exactOverlay(page); expect(errors).toEqual([]);
});

test('hover is temporary, pinned states combine, and J switches both ends without retaining pointer previews', async ({ page }) => {
  const errors = watchErrors(page); await prepare(page); await indicator(page, 'shadows').hover(); await visible(page, true, false); await pins(page, false, false); await exactOverlay(page, true, false); await away(page); await visible(page, false, false); await expect(overlay(page)).toBeHidden();
  await indicator(page, 'shadows').click(); await away(page); await visible(page, true, false); await indicator(page, 'highlights').hover(); await visible(page, true, true); await away(page); await visible(page, true, false); await page.keyboard.press('j'); await pins(page, true, true); await page.keyboard.press('j'); await pins(page, false, false); await visible(page, false, false);
  await indicator(page, 'shadows').click(); await indicator(page, 'shadows').click(); await pins(page, false, false); await visible(page, true, false); await away(page); await visible(page, false, false); expect(errors).toEqual([]);
});

test('keyboard focus previews, Space and Enter pin, and modifiers, fields, dialogs and Library isolate J', async ({ page }) => {
  const errors = watchErrors(page); await prepare(page); await away(page); await indicator(page, 'shadows').focus(); await page.keyboard.press('Tab'); await expect(indicator(page, 'highlights')).toBeFocused(); await visible(page, false, true); await page.keyboard.press('Space'); await pins(page, false, true); await page.keyboard.press('Enter'); await pins(page, false, false); await page.keyboard.press('Tab'); await visible(page, false, false); await away(page);
  for (const key of ['Shift+J', 'Alt+j', 'Control+j', 'Meta+j']) { await page.keyboard.press(key); await pins(page, false, false); }
  await page.getByRole('spinbutton', { name: '曝光度数值', exact: true }).focus(); await page.keyboard.press('j'); await pins(page, false, false); await button(page, '使用帮助').click(); await page.keyboard.press('j'); await pins(page, false, false); await page.keyboard.press('Escape'); await away(page); await page.keyboard.press('j'); await pins(page, true, true);
  await page.getByRole('navigation', { name: '工作模块', exact: true }).getByRole('button', { name: '图库', exact: true }).click(); await page.keyboard.press('j'); await select(page, files[0]); await pins(page, true, true); expect(errors).toEqual([]);
});

test('editing, undo, rapid photo changes and render failure never show a previous image warning', async ({ page }) => {
  const errors = watchErrors(page); await prepare(page); await select(page, files[1]); await away(page); await page.keyboard.press('j'); await channels(page, 0, 0); await value(page, '曝光度', 4); await channels(page, 0, 7); await exactOverlay(page); await button(page, '撤销').click(); await saved(page); await channels(page, 0, 0); await exactOverlay(page);
  await photoButton(page, files[0]).click(); await photoButton(page, files[2]).click(); await photoButton(page, files[1]).click(); await channels(page, 0, 0); await exactOverlay(page);
  await page.evaluate(() => { const original = CanvasRenderingContext2D.prototype.drawImage; (window as typeof window & { restoreDraw?: () => void }).restoreDraw = () => { CanvasRenderingContext2D.prototype.drawImage = original; }; CanvasRenderingContext2D.prototype.drawImage = function (...args: Parameters<typeof original>) { if (this.canvas.matches('.photo-canvas')) throw new Error('E2E image render failure'); return Reflect.apply(original, this, args); }; });
  await photoButton(page, files[0]).click(); await expect(page.getByRole('main').getByRole('alert')).toContainText('E2E image render failure'); await expect(indicator(page, 'shadows')).toBeDisabled(); await expect(overlay(page)).toHaveCount(0); await page.evaluate(() => (window as typeof window & { restoreDraw: () => void }).restoreDraw()); await select(page, files[2]); await channels(page, 1, 2); await exactOverlay(page); expect(errors).toEqual([]);
});

test('all four Before After layouts restrict warning overlays to After and preserve source images', async ({ page }) => {
  const errors = watchErrors(page); await prepare(page); const original = await digest(main(page)); await away(page); await page.keyboard.press('j');
  for (const direction of ['左右对比', '上下对比']) for (const split of [false, true]) {
    await button(page, direction).click(); if (await button(page, '分屏对比').getAttribute('aria-pressed') !== String(split)) await button(page, '分屏对比').click(); await expect(page.locator('.comparison-before .clipping-overlay')).toHaveCount(0); await expect(page.locator('.comparison-after .clipping-overlay')).toHaveCount(1); await exactOverlay(page); expect(await digest(page.locator('.comparison-before .photo-canvas'))).toEqual(original); expect(await digest(page.locator('.comparison-after .photo-canvas'))).toEqual(original);
    await screenOverlay(page, page.locator('.comparison-before')); await screenOverlay(page, page.locator('.comparison-after'));
  }
  await button(page, '放大照片').click(); await button(page, '放大照片').click(); const box = (await page.locator('.comparison').boundingBox())!; await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.65); await page.mouse.down(); await page.mouse.move(box.x + box.width * 0.6 - 33, box.y + box.height * 0.65 - 21, { steps: 6 }); await page.mouse.up(); await exactOverlay(page); await screenOverlay(page, page.locator('.comparison-before')); await screenOverlay(page, page.locator('.comparison-after'));
  expect(errors).toEqual([]);
});

test('Reference only warns on Active After and restores pins after Before, crop, retouch and mask exits', async ({ page }) => {
  const errors = watchErrors(page); await prepare(page); await away(page); await page.keyboard.press('j'); await filmReference(page, files[2]).click(); await expect(page.locator('.reference-photo-pane .clipping-overlay')).toHaveCount(0); await exactOverlay(page);
  await button(page, '仅修改前').click(); await expect(overlay(page)).toHaveCount(0); await expect(indicator(page, 'shadows')).toBeDisabled(); await away(page); await page.keyboard.press('j'); await pins(page, true, true); await button(page, '仅修改前').click(); await exactOverlay(page);
  for (const [tool, done] of [['修复工具', '完成修复'], ['局部蒙版工具', '完成蒙版']]) { await button(page, tool).click(); await expect(overlay(page)).toHaveCount(0); await expect(indicator(page, 'highlights')).toBeDisabled(); await button(page, done).click(); await exactOverlay(page); }
  await button(page, '裁剪工具').click(); await page.getByRole('dialog', { name: '裁剪将退出参考视图', exact: true }).getByRole('button', { name: '继续裁剪', exact: true }).click(); await expect(overlay(page)).toHaveCount(0); await button(page, '完成裁剪').click(); await exactOverlay(page); await button(page, '仅修改前').click(); await expect(overlay(page)).toHaveCount(0); await button(page, '单张视图').click(); await exactOverlay(page); expect(errors).toEqual([]);
});

test('warning geometry follows zoom, pan, crop and rotation without blocking photo gestures', async ({ page }) => {
  const errors = watchErrors(page); await prepare(page); await away(page); await page.keyboard.press('j'); await exactOverlay(page); await screenOverlay(page, page.locator('.photo-stage')); await button(page, '放大照片').click(); await button(page, '放大照片').click(); const bounds = (await page.locator('.photo-stage').boundingBox())!; await page.mouse.move(bounds.x + bounds.width * 0.55, bounds.y + bounds.height * 0.55); await page.mouse.down(); await page.mouse.move(bounds.x + bounds.width * 0.55 - 45, bounds.y + bounds.height * 0.55 - 30, { steps: 6 }); await page.mouse.up(); expect(await page.locator('.image-positioner').getAttribute('data-pan-x')).not.toBe('0'); await exactOverlay(page); await screenOverlay(page, page.locator('.photo-stage'));
  await button(page, '适合窗口').click(); await button(page, '裁剪工具').click(); await button(page, '顺时针旋转').click(); await page.getByLabel('裁剪宽高比', { exact: true }).selectOption('0'); await expect(main(page)).toHaveAttribute('data-ready', 'true'); const crop = (await page.locator('.image-positioner').boundingBox())!; await page.mouse.move(crop.x + crop.width * 0.1, crop.y + crop.height * 0.1); await page.mouse.down(); await page.mouse.move(crop.x + crop.width * 0.9, crop.y + crop.height * 0.85, { steps: 6 }); await page.mouse.up(); await button(page, '完成裁剪').click(); await saved(page); await exactOverlay(page); await screenOverlay(page, page.locator('.photo-stage')); expect((await digest(main(page))).height).toBeGreaterThan((await digest(main(page))).width); expect(errors).toEqual([]);
});

test('warning toggles do not redraw originals or change history, histogram, RGB samples or PNG export', async ({ page }) => {
  const errors = watchErrors(page); await prepare(page); await filmReference(page, files[0]).click(); const original = await digest(main(page)); const catalog = await records(page); const graph = await page.locator('.histogram path').evaluateAll(paths => paths.map(path => path.getAttribute('d')));
  await page.evaluate(() => { const probe = window as typeof window & { warningDraws: number }; probe.warningDraws = 0; const original = CanvasRenderingContext2D.prototype.drawImage; CanvasRenderingContext2D.prototype.drawImage = function (...args: Parameters<typeof original>) { if (this.canvas.matches('.photo-canvas')) probe.warningDraws++; return Reflect.apply(original, this, args); }; });
  for (let index = 0; index < 3; index++) { await away(page); await page.keyboard.press('j'); await exactOverlay(page); await page.keyboard.press('j'); await expect(overlay(page)).toBeHidden(); }
  await page.keyboard.press('j'); await exactOverlay(page); const ref = (await page.locator('.reference-photo-positioner > .photo-canvas').boundingBox())!; await page.mouse.move(ref.x + ref.width * 0.125, ref.y + ref.height / 6); await expect.poll(() => page.locator('.reference-color-panel tbody tr').evaluateAll(rows => rows.map(row => [...row.querySelectorAll('td')].map(cell => cell.textContent)))).toEqual([['0.0%', '0.0%'], ['39.2%', '39.2%'], ['39.2%', '39.2%']]);
  expect(await digest(main(page))).toEqual(original); expect(await records(page)).toEqual(catalog); expect(await page.locator('.histogram path').evaluateAll(paths => paths.map(path => path.getAttribute('d')))).toEqual(graph); expect(await page.evaluate(() => (window as typeof window & { warningDraws: number }).warningDraws)).toBe(0); expect(await exported(page)).toEqual(original); expect(errors).toEqual([]);
});

test('warning state is session only and refresh preserves edits without retaining pinned overlays', async ({ page }) => {
  const errors = watchErrors(page); await prepare(page); await value(page, '曝光度', 0.4); const original = await records(page); await away(page); await page.keyboard.press('j'); await exactOverlay(page); await page.reload(); await expect(page.locator('.loading-overlay')).not.toBeVisible(); await select(page, files[0]); await pins(page, false, false); await visible(page, false, false); await expect(overlay(page)).toBeHidden(); expect(await records(page)).toEqual(original); expect(errors).toEqual([]);
});

for (const width of [375, 320]) test(`touch warning buttons toggle without sticky focus previews at ${width}px`, async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width, height: width === 375 ? 667 : 568 }, hasTouch: true, isMobile: true }); const page = await context.newPage(); const errors = watchErrors(page);
  try { await prepare(page); await button(page, '打开调整面板').tap(); await indicator(page, 'shadows').tap(); await pins(page, true, false); await visible(page, true, false); await indicator(page, 'shadows').tap(); await pins(page, false, false); await visible(page, false, false); await indicator(page, 'highlights').tap(); await pins(page, false, true); await visible(page, false, true); await indicator(page, 'highlights').tap(); await visible(page, false, false); for (const side of ['shadows', 'highlights'] as const) { const box = (await indicator(page, side).boundingBox())!; expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(width); } await page.screenshot({ path: `/tmp/lrc-qa/clipping-touch-${width}.png` }); expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width); expect(errors).toEqual([]); }
  finally { await context.close(); }
});
