import { expect, test, type Locator, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import type { PhotoRecord } from '../src/types';

type Side = 'reference' | 'active';
type Fixture = { name: string; width?: number; height?: number; colors?: string[] };
const names = ['color-a.png', 'color-b.png', 'color-c.png'];
const palettes = [['#000000', '#808080', '#ffff00', '#00ffff'], ['#ff0000', '#00ff00', '#0000ff', '#ffffff'], ['#203040', '#a06020', '#40b080', '#8060c0']];
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const photoButton = (page: Page, name: string) => button(page, `切换到 ${name}`);
const filmReference = (page: Page, name: string) => page.locator('.filmstrip').getByRole('button', { name: `设为参考照片：${name}`, exact: true });
const canvas = (page: Page, side: Side) => page.locator(side === 'reference' ? '.reference-photo-positioner > .photo-canvas' : '.reference-active-pane .image-positioner > .photo-canvas');
const frame = (page: Page, side: Side) => page.locator(side === 'reference' ? '.reference-photo-frame' : '.reference-active-frame');
const main = (page: Page) => page.locator('.image-positioner > .photo-canvas');
const selector = (page: Page) => page.getByRole('combobox', { name: '颜色读数格式', exact: true });
const empty = [['--', '--'], ['--', '--'], ['--', '--']];
const rgb = (pixel: number[] | null) => pixel ? pixel.slice(0, 3).map(value => `${(value / 255 * 100).toFixed(1)}%`) : ['--', '--', '--'];
const pairs = (reference: string[], active: string[]) => reference.map((value, index) => [value, active[index]]);
function watchErrors(page: Page) { const errors: string[] = []; page.on('pageerror', error => errors.push(error.message)); page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); }); return errors; }
async function ready(page: Page, url = '/') { await page.goto(url); await expect(page.locator('.loading-overlay')).not.toBeVisible(); }
async function saved(page: Page) { await expect(page.locator('.save-status')).toHaveText('已保存到本地'); }
async function table(page: Page) { return page.locator('.reference-color-panel tbody tr').evaluateAll(rows => rows.map(row => [...row.querySelectorAll('td')].map(cell => cell.textContent))); }
async function expectEmpty(page: Page) { await expect.poll(() => table(page)).toEqual(empty); }
async function records(page: Page): Promise<Record<string, PhotoRecord>> { return page.evaluate(() => new Promise((resolve, reject) => { const request = indexedDB.open('classic-web-darkroom'); request.onerror = () => reject(request.error); request.onsuccess = () => { const db = request.result; const transaction = db.transaction('photos', 'readonly'); const read = transaction.objectStore('photos').getAll(); transaction.oncomplete = () => { db.close(); resolve(Object.fromEntries(read.result.map((photo: PhotoRecord) => [photo.name, photo]))); }; transaction.onerror = () => reject(transaction.error); }; })); }
async function currentName(page: Page) { return (await page.locator('.filmstrip-photo.current').getAttribute('aria-label'))!.slice(4); }
async function value(page: Page, name: string, amount: number) { const input = page.getByRole('spinbutton', { name: `${name}数值`, exact: true }); await input.fill(String(amount)); await input.press('Enter'); await saved(page); }
async function select(page: Page, name: string) { await photoButton(page, name).click(); await page.getByRole('navigation', { name: '工作模块', exact: true }).getByRole('button', { name: '修改照片', exact: true }).click(); await expect(main(page)).toHaveAttribute('data-ready', 'true'); }
async function prepare(page: Page, fixtures: Fixture[] = names.map((name, index) => ({ name, colors: palettes[index] }))) {
  await ready(page); const files = await page.evaluate(fixtures => fixtures.map(fixture => {
    const canvas = document.createElement('canvas'); canvas.width = fixture.width ?? 180; canvas.height = fixture.height ?? 120; const context = canvas.getContext('2d')!; const colors = fixture.colors ?? ['#969696'];
    for (let index = 0; index < 4; index++) { context.fillStyle = colors[index % colors.length]; context.fillRect(index % 2 * canvas.width / 2, Math.floor(index / 2) * canvas.height / 2, canvas.width / 2, canvas.height / 2); }
    return { name: fixture.name, data: canvas.toDataURL('image/png').split(',')[1] };
  }), fixtures);
  await button(page, '添加更多照片').click(); await page.getByTestId('import-files').setInputFiles(files.map(file => ({ name: file.name, mimeType: 'image/png', buffer: Buffer.from(file.data, 'base64') }))); await expect(page.getByRole('dialog', { name: '导入照片', exact: true })).not.toBeVisible(); await saved(page); await select(page, fixtures[0].name); await filmReference(page, fixtures[1].name).click(); await expect(canvas(page, 'reference')).toHaveAttribute('data-ready', 'true'); await expect(canvas(page, 'active')).toHaveAttribute('data-ready', 'true');
}
async function samplePixels(target: Locator, x: number, y: number) { return target.evaluate((element, point) => { const canvas = element as HTMLCanvasElement; return [...canvas.getContext('2d')!.getImageData(Math.min(canvas.width - 1, Math.floor(point.x * canvas.width)), Math.min(canvas.height - 1, Math.floor(point.y * canvas.height)), 1, 1).data]; }, { x, y }); }
async function move(page: Page, side: Side, x = 0.25, y = 0.25) { await expect(canvas(page, side)).toHaveAttribute('data-ready', 'true'); const box = (await canvas(page, side).boundingBox())!; await page.mouse.move(box.x + box.width * x, box.y + box.height * y); }
async function expectRgb(page: Page, reference: number[] | null, active: number[] | null) { await expect.poll(() => table(page)).toEqual(pairs(rgb(reference), rgb(active))); }
async function verifyPixels(page: Page, side: Side, x = 0.25, y = 0.25, matched = true) { await expect(canvas(page, 'reference')).toHaveAttribute('data-ready', 'true'); await expect(canvas(page, 'active')).toHaveAttribute('data-ready', 'true'); const hovered = await samplePixels(canvas(page, side), x, y); const other = await samplePixels(canvas(page, side === 'reference' ? 'active' : 'reference'), x, y); await move(page, side, x, y); const own = hovered[3] === 255 ? hovered : null; const counterpart = matched && other[3] === 255 ? other : null; await expectRgb(page, side === 'reference' ? own : counterpart, side === 'active' ? own : counterpart); }
async function digest(target: Locator) { await expect(target).toHaveAttribute('data-ready', 'true'); return target.evaluate(async element => { const canvas = element as HTMLCanvasElement; const hash = await crypto.subtle.digest('SHA-256', canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data); return { width: canvas.width, height: canvas.height, hash: [...new Uint8Array(hash)].map(byte => byte.toString(16).padStart(2, '0')).join('') }; }); }
async function exported(page: Page) { await page.locator('.header-export').click(); const dialog = page.getByRole('dialog', { name: '导出照片', exact: true }); await dialog.getByLabel('导出格式', { exact: true }).selectOption('png'); const pending = page.waitForEvent('download'); await dialog.getByRole('button', { name: '导出 1 张照片', exact: true }).click(); const bytes = await readFile((await (await pending).path())!); return page.evaluate(async bytes => { const image = new Image(); image.src = `data:image/png;base64,${bytes}`; await image.decode(); const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height; const context = canvas.getContext('2d')!; context.drawImage(image, 0, 0); const hash = await crypto.subtle.digest('SHA-256', context.getImageData(0, 0, canvas.width, canvas.height).data); return { width: canvas.width, height: canvas.height, hash: [...new Uint8Array(hash)].map(byte => byte.toString(16).padStart(2, '0')).join('') }; }, bytes.toString('base64')); }
async function hoverVisible(page: Page, side: Side) {
  const image = (await canvas(page, side).boundingBox())!; const bounds = (await frame(page, side).boundingBox())!; const x = (Math.max(image.x, bounds.x) + Math.min(image.x + image.width, bounds.x + bounds.width)) / 2 + 5; const y = (Math.max(image.y, bounds.y) + Math.min(image.y + image.height, bounds.y + bounds.height)) / 2 - 5;
  const nx = (x - image.x) / image.width; const ny = (y - image.y) / image.height; const reference = await samplePixels(canvas(page, 'reference'), nx, ny); const active = await samplePixels(canvas(page, 'active'), nx, ny); await page.mouse.move(x, y); await expectRgb(page, reference, active);
}
async function pan(page: Page, side: Side) { const box = (await frame(page, side).boundingBox())!; await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down(); await expectEmpty(page); await page.mouse.move(box.x + box.width / 2 - 60, box.y + box.height / 2 - 30, { steps: 6 }); await expectEmpty(page); await page.mouse.up(); await expectEmpty(page); }
async function cropHalf(page: Page) { await button(page, '裁剪工具').click(); await page.getByRole('dialog', { name: '裁剪将退出参考视图', exact: true }).getByRole('button', { name: '继续裁剪', exact: true }).click(); await page.getByLabel('裁剪宽高比', { exact: true }).selectOption('0'); const box = (await page.locator('.image-positioner').boundingBox())!; await page.mouse.move(box.x + box.width * 0.25, box.y + box.height * 0.25); await page.mouse.down(); await page.mouse.move(box.x + box.width * 0.75, box.y + box.height * 0.75, { steps: 5 }); await page.mouse.up(); await button(page, '完成裁剪').click(); await saved(page); }

test('same-size quadrant photos show exact paired RGB percentages and standard D50 Lab values without writing the catalog', async ({ page }) => {
  const errors = watchErrors(page); await prepare(page); const original = await records(page); await expectEmpty(page);
  for (const side of ['reference', 'active'] as const) for (const [x, y] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) await verifyPixels(page, side, x, y);
  await selector(page).selectOption('lab'); const standards = [[54.3, 80.8, 69.9], [87.8, -79.3, 81], [29.6, 68.3, -112], [100, 0, 0]];
  for (const [index, [x, y]] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]].entries()) { await move(page, 'reference', x, y); await expect.poll(async () => (await table(page)).map(row => Number(row[0]))).toEqual(standards[index]); }
  await page.locator('.workspace-heading').hover(); await expectEmpty(page); expect(await records(page)).toEqual(original); expect(errors).toEqual([]);
});

test('different full output sizes with identical 1400px previews sample only the hovered side', async ({ page }) => {
  test.setTimeout(120000); const errors = watchErrors(page); await prepare(page, [{ name: names[0], width: 2800, height: 1400, colors: ['#204060'] }, { name: names[1], width: 4200, height: 2100, colors: ['#804020'] }]);
  expect(await digest(canvas(page, 'reference'))).toMatchObject({ width: 1400, height: 700 }); expect(await digest(canvas(page, 'active'))).toMatchObject({ width: 1400, height: 700 });
  await verifyPixels(page, 'reference', 0.25, 0.25, false); await expect(page.locator('.reference-color-hint')).toContainText('照片输出尺寸相同'); await verifyPixels(page, 'active', 0.75, 0.75, false); expect(errors).toEqual([]);
});

test('equal cropped outputs pair samples while a differently sized custom Before samples only Active', async ({ page }) => {
  test.setTimeout(90000); const errors = watchErrors(page); await prepare(page); await button(page, '单张视图').click(); await button(page, '将当前设置用作修改前').click(); await saved(page); await filmReference(page, names[1]).click(); await cropHalf(page); const activeCrop = await digest(main(page)); await filmReference(page, names[1]).click(); await photoButton(page, names[1]).click(); await cropHalf(page); const refCrop = await digest(main(page)); expect([refCrop.width, refCrop.height]).toEqual([activeCrop.width, activeCrop.height]);
  await photoButton(page, names[0]).click(); await filmReference(page, names[1]).click(); await verifyPixels(page, 'reference', 0.25, 0.25); const edited = await digest(canvas(page, 'active')); await button(page, '仅修改前').click(); await expect(page.locator('.reference-color-panel thead')).toContainText('当前 · 修改前'); expect(await digest(canvas(page, 'active'))).toMatchObject({ width: 180, height: 120 }); await verifyPixels(page, 'active', 0.75, 0.75, false); expect(await exported(page)).toEqual(edited); await button(page, '仅修改前').click(); await verifyPixels(page, 'reference', 0.25, 0.75); expect(errors).toEqual([]);
});

test('transparent and semitransparent pixels display unavailable while opaque counterpart values remain exact', async ({ page }) => {
  const errors = watchErrors(page); await prepare(page, [{ name: names[0], colors: ['#808080'] }, { name: names[1], colors: ['rgba(255,0,0,0)', 'rgba(0,255,0,0.5)', '#0000ff', '#ffffff'] }]);
  for (const side of ['reference', 'active'] as const) { await verifyPixels(page, side, 0.25, 0.25); await verifyPixels(page, side, 0.75, 0.25); await verifyPixels(page, side, 0.25, 0.75); }
  expect((await samplePixels(canvas(page, 'reference'), 0.25, 0.25))[3]).toBe(0); expect((await samplePixels(canvas(page, 'reference'), 0.75, 0.25))[3]).toBeLessThan(255); await selector(page).selectOption('lab'); await move(page, 'reference', 0.25, 0.25); await expect.poll(async () => (await table(page)).map(row => row[0])).toEqual(['--', '--', '--']); expect(errors).toEqual([]);
});

test('default and custom Before read their actual pixels while histogram and export retain the edited After', async ({ page }) => {
  const errors = watchErrors(page); await prepare(page); await value(page, '曝光度', 0.8); const edited = await digest(canvas(page, 'active')); const histogram = await page.locator('.histogram path').evaluateAll(paths => paths.map(path => path.getAttribute('d'))); await verifyPixels(page, 'reference', 0.75, 0.25); await button(page, '仅修改前').click(); await expectEmpty(page); await verifyPixels(page, 'reference', 0.75, 0.25); expect((await table(page))[0][1]).toBe('50.2%'); expect(await page.locator('.histogram path').evaluateAll(paths => paths.map(path => path.getAttribute('d')))).toEqual(histogram); expect(await exported(page)).toEqual(edited);
  await button(page, '单张视图').click(); await button(page, '将当前设置用作修改前').click(); await saved(page); await value(page, '曝光度', -0.5); await filmReference(page, names[1]).click(); await button(page, '仅修改前').click(); expect(await digest(canvas(page, 'active'))).toEqual(edited); await verifyPixels(page, 'active', 0.75, 0.25); await button(page, '仅修改前').click(); await verifyPixels(page, 'reference', 0.75, 0.25); expect(await digest(canvas(page, 'active'))).not.toEqual(edited); expect(errors).toEqual([]);
});

test('zoom, independent pan, layout, resize and letterbox clear old values and preserve correct visible coordinates', async ({ page }) => {
  const errors = watchErrors(page); await prepare(page); await verifyPixels(page, 'reference'); await button(page, '放大参考照片').click(); await button(page, '放大参考照片').click(); await expectEmpty(page); await pan(page, 'reference'); await hoverVisible(page, 'reference'); await button(page, '放大当前照片').click(); await button(page, '放大当前照片').click(); await expectEmpty(page); await pan(page, 'active'); await hoverVisible(page, 'active');
  await button(page, '参考照片适合窗口').click(); await button(page, '当前照片适合窗口').click(); await verifyPixels(page, 'active'); const refBox = (await frame(page, 'reference').boundingBox())!; await page.mouse.move(refBox.x + 2, refBox.y + 2); await expectEmpty(page);
  await verifyPixels(page, 'reference'); await button(page, '参考照片上下排列').click(); await expectEmpty(page); await verifyPixels(page, 'active', 0.75, 0.75); await page.setViewportSize({ width: 1440, height: 900 }); await expectEmpty(page); await verifyPixels(page, 'reference', 0.25, 0.75);
  const frameBox = (await frame(page, 'reference').boundingBox())!; await frame(page, 'reference').dispatchEvent('pointermove', { pointerId: 1, pointerType: 'mouse', isPrimary: true, buttons: 0, clientX: frameBox.x - 1, clientY: frameBox.y + 4 }); await expectEmpty(page); expect(errors).toEqual([]);
});

test('histogram context menu handles keyboard locally and the visible selector works without touching image selection', async ({ page }) => {
  const errors = watchErrors(page); await prepare(page); const original = await records(page); await verifyPixels(page, 'reference'); await page.locator('.histogram').click({ button: 'right' }); const menu = page.getByRole('menu', { name: '取样颜色空间', exact: true }); await expect(menu).toBeVisible(); await expect(page.getByRole('menuitemradio', { name: '预览 sRGB', exact: true })).toBeFocused();
  for (const key of ['d', 'y', 'Shift+R', '\\', 'ArrowRight', '5']) await page.keyboard.press(key); await expect(page.locator('.reference-workspace')).toBeVisible(); expect(await currentName(page)).toBe(names[0]); await expect(button(page, '仅修改前')).toHaveAttribute('aria-pressed', 'false'); expect(await records(page)).toEqual(original);
  await page.keyboard.press('ArrowDown'); await expect(page.getByRole('menuitemradio', { name: 'Lab D50', exact: true })).toBeFocused(); await page.keyboard.press('Enter'); await expect(menu).toHaveCount(0); await expect(selector(page)).toHaveValue('lab'); await expect(selector(page)).toBeFocused(); await move(page, 'reference'); await expect.poll(async () => (await table(page))[0][0]).toBe('54.3');
  await page.locator('.histogram').click({ button: 'right' }); await page.keyboard.press('Escape'); await expect(menu).toHaveCount(0); await expect(selector(page)).toBeFocused(); await page.locator('.histogram').click({ button: 'right' }); await page.keyboard.press('Tab'); await expect(menu).toHaveCount(0); await selector(page).selectOption('rgb'); await verifyPixels(page, 'reference'); await page.locator('.histogram').click({ button: 'right' }); await page.locator('.workspace-heading').click(); await expect(menu).toHaveCount(0); expect(errors).toEqual([]);
});

test('editing, undo, rapid active and reference switches, module exit and refresh never retain stale colors', async ({ page }) => {
  const errors = watchErrors(page); await prepare(page); await verifyPixels(page, 'reference', 0.75, 0.25); const original = await table(page); await value(page, '曝光度', 1); await expectEmpty(page); await verifyPixels(page, 'reference', 0.75, 0.25); expect(await table(page)).not.toEqual(original); await button(page, '撤销').click(); await saved(page); await expectEmpty(page); await verifyPixels(page, 'reference', 0.75, 0.25); expect(await table(page)).toEqual(original);
  await photoButton(page, names[2]).click(); await photoButton(page, names[0]).click(); await photoButton(page, names[2]).click(); await expectEmpty(page); await verifyPixels(page, 'reference', 0.75, 0.75); await filmReference(page, names[0]).click(); await filmReference(page, names[1]).click(); await expectEmpty(page); await verifyPixels(page, 'active', 0.25, 0.75);
  await button(page, '单张视图').click(); await expect(page.locator('.reference-color-panel')).toHaveCount(0); await button(page, '参考视图').click(); await expectEmpty(page); await verifyPixels(page, 'reference'); await page.reload(); await expect(page.locator('.loading-overlay')).not.toBeVisible(); await filmReference(page, names[1]).click(); await expectEmpty(page); await verifyPixels(page, 'active', 0.25, 0.25, false); await photoButton(page, names[0]).click(); await expectEmpty(page); await verifyPixels(page, 'active'); expect(errors).toEqual([]);
});

test('mask and retouch drawing disables readouts and returning to Adjust restores the unchanged reference sample', async ({ page }) => {
  test.setTimeout(90000); const errors = watchErrors(page); await prepare(page, [{ name: names[0], colors: ['#969696'] }, { name: names[1], colors: ['#804020'] }]); await verifyPixels(page, 'reference'); const fixed = await digest(canvas(page, 'reference'));
  await button(page, '局部蒙版工具').click(); await button(page, '画笔').click(); await value(page, '蒙版画笔半径', 10); await value(page, '蒙版画笔羽化', 0); await value(page, '局部曝光', 1); const box = (await page.locator('.local-mask-overlay').boundingBox())!; await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.5); await page.mouse.down(); await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.5, { steps: 5 }); await page.mouse.up(); await saved(page); await move(page, 'reference'); await expectEmpty(page); await expect(page.locator('.reference-color-hint')).toContainText('使用调整工具'); await button(page, '仅修改前').click(); await move(page, 'reference'); await expectEmpty(page);
  await button(page, '完成蒙版').click();
  await expect.poll(() => samplePixels(canvas(page, 'active'), 0.3, 0.5)).toEqual([150, 150, 150, 255]);
  await verifyPixels(page, 'reference', 0.3, 0.5); expect((await table(page))[0][1]).toBe('58.8%');
  await button(page, '仅修改前').click();
  await expect.poll(() => samplePixels(canvas(page, 'active'), 0.3, 0.5)).toEqual([206, 206, 206, 255]);
  await verifyPixels(page, 'reference', 0.3, 0.5); expect((await table(page))[0][1]).toBe('80.8%');
  await button(page, '修复工具').click(); await value(page, '画笔半径', 8); await button(page, '选择采样点').click(); const repair = (await page.locator('.retouch-overlay').boundingBox())!; await page.mouse.click(repair.x + repair.width * 0.8, repair.y + repair.height * 0.5); await page.mouse.click(repair.x + repair.width * 0.3, repair.y + repair.height * 0.5); await saved(page); await move(page, 'reference'); await expectEmpty(page);
  await button(page, '完成修复').click();
  // 修复工具完成时会切换渲染来源，先等待确定的 After 像素，避免缓存过渡帧。
  await expect.poll(() => samplePixels(canvas(page, 'active'), 0.3, 0.5)).toEqual([206, 206, 206, 255]);
  await verifyPixels(page, 'reference', 0.3, 0.5); expect((await table(page))[0][1]).toBe('80.8%'); expect(await digest(canvas(page, 'reference'))).toEqual(fixed); expect(errors).toEqual([]);
});

test('continuous pointer moves, layout and zoom do not redraw either PhotoCanvas or write history', async ({ page }) => {
  const errors = watchErrors(page); await prepare(page); const original = await records(page); await verifyPixels(page, 'reference');
  await page.evaluate(() => { const probe = window as typeof window & { e2ePhotoDraws: number }; probe.e2ePhotoDraws = 0; const original = CanvasRenderingContext2D.prototype.drawImage; CanvasRenderingContext2D.prototype.drawImage = function (...args: Parameters<typeof original>) { if (this.canvas.matches('.reference-photo-positioner > .photo-canvas, .reference-active-pane .image-positioner > .photo-canvas')) probe.e2ePhotoDraws++; return Reflect.apply(original, this, args); }; });
  for (const side of ['reference', 'active'] as const) { const box = (await canvas(page, side).boundingBox())!; for (let index = 0; index < 20; index++) await page.mouse.move(box.x + box.width * (0.2 + index / 40), box.y + box.height * (0.25 + index / 50)); }
  await button(page, '放大参考照片').click(); await button(page, '放大当前照片').click(); await button(page, '参考照片上下排列').click(); await button(page, '参考照片左右排列').click(); await button(page, '参考照片适合窗口').click(); await button(page, '当前照片适合窗口').click(); await verifyPixels(page, 'reference');
  expect(await page.evaluate(() => (window as typeof window & { e2ePhotoDraws: number }).e2ePhotoDraws)).toBe(0); expect(await records(page)).toEqual(original); expect(errors).toEqual([]);
});

for (const width of [375, 320]) test('touch color panel and RGB Lab selector remain reachable at ' + width + 'px without inventing hover samples', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width, height: width === 375 ? 667 : 568 }, hasTouch: true, isMobile: true }); const page = await context.newPage(); const errors = watchErrors(page);
  try { await prepare(page); await button(page, '打开调整面板').tap(); await expect(page.locator('.reference-color-panel')).toBeVisible(); await expectEmpty(page); await selector(page).selectOption('lab'); await expect(page.locator('.reference-color-panel table')).toHaveAttribute('aria-label', /Lab D50/); await expectEmpty(page); const box = (await selector(page).boundingBox())!; expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(width); expect(box.y + box.height).toBeLessThanOrEqual(page.viewportSize()!.height); await page.screenshot({ path: `/tmp/lrc-qa/reference-color-touch-${width}.png` }); await selector(page).selectOption('rgb'); await button(page, '打开调整面板').tap(); await button(page, '仅修改前').tap(); await button(page, '打开调整面板').tap(); await expect(page.locator('.reference-color-panel thead')).toContainText('当前 · 修改前'); await expectEmpty(page); expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width); expect(errors).toEqual([]); }
  finally { await context.close(); }
});
