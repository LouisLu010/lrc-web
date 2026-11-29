import { expect, test, type Locator, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import type { PhotoRecord } from '../src/types';

const names = ['reference-a.png', 'reference-b.png', 'reference-c.png'];
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const photoButton = (page: Page, name: string) => button(page, `切换到 ${name}`);
const filmReference = (page: Page, name: string) => page.locator('.filmstrip').getByRole('button', { name: `设为参考照片：${name}`, exact: true });
const main = (page: Page) => page.locator('.image-positioner > .photo-canvas');
const reference = (page: Page) => page.locator('.reference-photo-positioner > .photo-canvas');
const active = (page: Page) => page.locator('.reference-active-pane .image-positioner > .photo-canvas');
const refFrame = (page: Page) => page.locator('.reference-photo-frame');
const activeFrame = (page: Page) => page.locator('.reference-active-pane .image-positioner');
const input = (page: Page, name: string) => page.getByRole('spinbutton', { name: `${name}数值`, exact: true });
const lockButton = (page: Page) => button(page, '离开修改照片模块时保留参考照片');
function watchErrors(page: Page) { const errors: string[] = []; page.on('pageerror', error => errors.push(error.message)); page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); }); return errors; }
async function ready(page: Page, url = '/') { await page.goto(url); await expect(page.locator('.loading-overlay')).not.toBeVisible(); }
async function saved(page: Page) { await expect(page.locator('.save-status')).toHaveText('已保存到本地'); }
async function records(page: Page): Promise<Record<string, PhotoRecord>> {
  return page.evaluate(() => new Promise((resolve, reject) => {
    const opening = indexedDB.open('classic-web-darkroom'); opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      const db = opening.result; const transaction = db.transaction('photos', 'readonly'); const request = transaction.objectStore('photos').getAll();
      transaction.oncomplete = () => { db.close(); resolve(Object.fromEntries((request.result as PhotoRecord[]).map(photo => [photo.copyName ? `${photo.name} · ${photo.copyName}` : photo.name, photo]))); };
      transaction.onerror = transaction.onabort = () => { db.close(); reject(transaction.error); };
    };
  }));
}
async function revision(page: Page) { return page.evaluate(() => new Promise<number>((resolve, reject) => { const opening = indexedDB.open('classic-web-darkroom'); opening.onerror = () => reject(opening.error); opening.onsuccess = () => { const db = opening.result; const transaction = db.transaction('catalog', 'readonly'); const request = transaction.objectStore('catalog').get('revision'); transaction.oncomplete = () => { db.close(); resolve(request.result?.value ?? 0); }; transaction.onerror = () => reject(transaction.error); }; })); }
async function current(page: Page, name = names[0]) { await saved(page); return (await records(page))[name]; }
async function selection(page: Page) { return page.locator('.filmstrip-photo.selected').evaluateAll(elements => elements.map(element => element.getAttribute('aria-label')!.slice(4)).sort()); }
async function currentName(page: Page) { return (await page.locator('.filmstrip-photo.current').getAttribute('aria-label'))!.slice(4); }
async function moduleTo(page: Page, name: string) { await page.getByRole('navigation', { name: '工作模块', exact: true }).getByRole('button', { name, exact: true }).click(); }
async function value(page: Page, name: string, amount: number) { await input(page, name).fill(String(amount)); await input(page, name).press('Enter'); await saved(page); }
async function panel(page: Page, name: string) { const toggle = button(page, name); if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click(); }
async function shortcut(page: Page, key: string) { await page.locator('.workspace-heading').click(); await page.keyboard.press(key); }
async function select(page: Page, name = names[0]) { await photoButton(page, name).click(); await moduleTo(page, '修改照片'); }
async function enter(page: Page) { if (await button(page, '参考视图').getAttribute('aria-pressed') !== 'true') await button(page, '参考视图').click(); await expect(active(page)).toHaveAttribute('data-ready', 'true'); }
async function choose(page: Page, name: string) { await button(page, '选择参考照片').click(); const dialog = page.getByRole('dialog', { name: '选择参考照片', exact: true }); await dialog.getByRole('textbox', { name: '搜索参考照片', exact: true }).fill(name); await dialog.getByRole('button', { name: `用作参考：${name}`, exact: true }).click(); await expect(dialog).not.toBeVisible(); await expect(reference(page)).toHaveAttribute('data-ready', 'true'); }
async function prepare(page: Page) {
  await ready(page); const files = await page.evaluate(names => names.map((name, index) => {
    const canvas = document.createElement('canvas'); canvas.width = index === 2 ? 120 : 180; canvas.height = index === 2 ? 180 : 120; const context = canvas.getContext('2d')!;
    context.fillStyle = ['#969696', '#49775d', '#72588c'][index]; context.fillRect(0, 0, canvas.width, canvas.height);
    if (index !== 0) { context.fillStyle = '#b98961'; context.fillRect(12, 10, 45, 80); context.fillStyle = '#6087b1'; context.fillRect(70, 10, 35, 40); }
    context.fillStyle = '#0a0a0a'; context.beginPath(); context.arc(canvas.width * 0.7, canvas.height * 0.5, 4, 0, Math.PI * 2); context.fill();
    return { name, data: canvas.toDataURL('image/png').split(',')[1] };
  }), names);
  await button(page, '添加更多照片').click(); await page.getByTestId('import-files').setInputFiles(files.map(file => ({ name: file.name, mimeType: 'image/png', buffer: Buffer.from(file.data, 'base64') })));
  await expect(page.getByRole('dialog', { name: '导入照片', exact: true })).not.toBeVisible(); await saved(page); await select(page); await expect(main(page)).toHaveAttribute('data-ready', 'true');
}
async function digest(canvas: Locator) { await expect(canvas).toHaveAttribute('data-ready', 'true'); return canvas.evaluate(async element => { const canvas = element as HTMLCanvasElement; const hash = await crypto.subtle.digest('SHA-256', canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data); return { width: canvas.width, height: canvas.height, hash: [...new Uint8Array(hash)].map(byte => byte.toString(16).padStart(2, '0')).join('') }; }); }
async function expectPixels(canvas: Locator, pixels: Awaited<ReturnType<typeof digest>>) { await expect.poll(() => digest(canvas)).toEqual(pixels); }
async function pixel(canvas: Locator, x = 0.7, y = 0.5) { return canvas.evaluate((element, point) => { const canvas = element as HTMLCanvasElement; return [...canvas.getContext('2d')!.getImageData(Math.floor(canvas.width * point.x), Math.floor(canvas.height * point.y), 1, 1).data]; }, { x, y }); }
async function histogram(page: Page) { return page.locator('.histogram path').evaluateAll(paths => paths.map(path => path.getAttribute('d'))); }
async function exported(page: Page) {
  await page.locator('.header-export').click(); const dialog = page.getByRole('dialog', { name: '导出照片', exact: true }); await dialog.getByLabel('导出格式', { exact: true }).selectOption('png'); const pending = page.waitForEvent('download'); await dialog.getByRole('button', { name: '导出 1 张照片', exact: true }).click(); const bytes = await readFile((await (await pending).path())!); await expect(dialog).not.toBeVisible();
  return page.evaluate(async bytes => { const image = new Image(); image.src = `data:image/png;base64,${bytes}`; await image.decode(); const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height; const context = canvas.getContext('2d')!; context.drawImage(image, 0, 0); const hash = await crypto.subtle.digest('SHA-256', context.getImageData(0, 0, canvas.width, canvas.height).data); return { width: canvas.width, height: canvas.height, hash: [...new Uint8Array(hash)].map(byte => byte.toString(16).padStart(2, '0')).join('') }; }, bytes.toString('base64'));
}
async function state(frame: Locator) { return frame.evaluate(element => ({ zoom: element.getAttribute('data-zoom'), x: element.getAttribute('data-pan-x'), y: element.getAttribute('data-pan-y') })); }
async function pan(page: Page, frame: Locator, dx = -60, dy = -25) { const box = (await frame.boundingBox())!; await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down(); await page.mouse.move(box.x + box.width / 2 + dx, box.y + box.height / 2 + dy, { steps: 6 }); await page.mouse.up(); }
async function touchPan(page: Page, frame: Locator) {
  await frame.scrollIntoViewIfNeeded(); const box = (await frame.boundingBox())!; const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 }; const session = await page.context().newCDPSession(page);
  try { await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] }); await expect(frame).toHaveClass(/is-panning/); await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: point.x - 20, y: point.y - 15 }] }); await expect.poll(async () => Number((await state(frame)).y)).not.toBe(0); await session.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] }); await expect(frame).not.toHaveClass(/is-panning/); }
  finally { await session.detach(); }
}
async function stroke(page: Page, overlay: Locator, from: [number, number], to: [number, number]) { const box = (await overlay.boundingBox())!; await page.mouse.move(box.x + box.width * from[0], box.y + box.height * from[1]); await page.mouse.down(); await page.mouse.move(box.x + box.width * to[0], box.y + box.height * to[1], { steps: 6 }); await page.mouse.up(); await saved(page); }

test('Library, filmstrip and searchable chooser fix a reference without changing active photo, selection or catalog', async ({ page }) => {
  const errors = watchErrors(page); await prepare(page); await select(page, names[1]); const refPixels = await digest(main(page)); await select(page, names[2]); const activePixels = await digest(main(page)); await moduleTo(page, '图库');
  await button(page, `查看 ${names[0]}`).click(); await button(page, `查看 ${names[2]}`).click({ modifiers: ['ControlOrMeta'] }); const selected = await selection(page); const unchanged = await records(page); const rev = await revision(page);
  await page.locator('.photo-grid').getByRole('button', { name: `设为参考照片：${names[1]}`, exact: true }).click(); expect(await currentName(page)).toBe(names[2]); expect(await selection(page)).toEqual(selected); await expect(page.locator('.library-workspace')).toBeVisible();
  await button(page, '在参考视图中打开').click(); await expectPixels(reference(page), refPixels); await expectPixels(active(page), activePixels); expect(await currentName(page)).toBe(names[2]); expect(await selection(page)).toEqual(selected);
  await choose(page, names[0]); await expect(page.locator('.reference-photo-pane')).toContainText(names[0]); expect(await currentName(page)).toBe(names[2]); expect(await selection(page)).toEqual(selected);
  await filmReference(page, names[1]).click(); await expectPixels(reference(page), refPixels); await expectPixels(active(page), activePixels); expect(await records(page)).toEqual(unchanged); expect(await revision(page)).toBe(rev); expect(errors).toEqual([]);
});

test('Auto Sync edits only explicit selected photos and updates a reference when it is explicitly selected', async ({ page }) => {
  test.setTimeout(90000); const errors = watchErrors(page); await prepare(page); await photoButton(page, names[2]).click({ modifiers: ['ControlOrMeta'] }); await filmReference(page, names[1]).click(); const before = await records(page); const fixedPixels = await digest(reference(page));
  await page.getByRole('switch', { name: '自动同步', exact: true }).check(); await value(page, '曝光度', 0.7); const batch = await records(page); expect(batch[names[0]].edits.exposure).toBe(0.7); expect(batch[names[2]].edits.exposure).toBe(0.7); expect(batch[names[1]]).toEqual(before[names[1]]); await expectPixels(reference(page), fixedPixels);
  await button(page, '撤销').click(); await saved(page); for (const name of names) expect((await records(page))[name].edits).toEqual(before[name].edits); await button(page, '重做').click(); await saved(page);
  await photoButton(page, names[1]).click({ modifiers: ['ControlOrMeta'] }); await photoButton(page, names[2]).dragTo(page.locator('.reference-active-pane')); expect(await currentName(page)).toBe(names[2]); expect(await selection(page)).toEqual([...names].sort());
  await value(page, '色温', 20); const all = await records(page); for (const name of names) expect(all[name].edits.temperature).toBe(20); expect(await digest(reference(page))).not.toEqual(fixedPixels);
  await button(page, '撤销').click(); await saved(page); for (const name of names) expect((await records(page))[name].edits).toEqual(batch[name].edits); await expectPixels(reference(page), fixedPixels);
  await button(page, '重做').click(); await saved(page); await page.getByRole('switch', { name: '自动同步', exact: true }).uncheck(); await photoButton(page, names[2]).click(); const refRecord = await current(page, names[1]); await value(page, '曝光度', -0.5); expect(await current(page, names[1])).toEqual(refRecord); expect(await exported(page)).toEqual(await digest(active(page))); expect(errors).toEqual([]);
});

test('Shift+R, D, Y and backslash honor keyboard boundaries and only switch the active Before image', async ({ page }) => {
  const errors = watchErrors(page); await prepare(page); const neutral = await digest(main(page)); await value(page, '曝光度', 0.8); const edited = await digest(main(page)); const afterHistogram = await histogram(page); await filmReference(page, names[1]).click(); const fixed = await digest(reference(page)); const unchanged = await records(page); const rev = await revision(page);
  await shortcut(page, '\\'); await expect(page.locator('.reference-active-pane')).toHaveAttribute('aria-label', '当前照片：修改前'); await expectPixels(active(page), neutral); await expectPixels(reference(page), fixed); await expect.poll(() => histogram(page)).toEqual(afterHistogram); expect(await exported(page)).toEqual(edited);
  await shortcut(page, '\\'); await expectPixels(active(page), edited); await shortcut(page, 'y'); await expect(page.locator('.comparison')).toBeVisible(); await shortcut(page, 'Shift+R'); await expectPixels(reference(page), fixed); await shortcut(page, 'd'); await expect(page.locator('.reference-workspace')).toHaveCount(0); await expectPixels(main(page), edited); await shortcut(page, 'Shift+R');
  await shortcut(page, 'd'); await input(page, '曝光度').focus(); await page.keyboard.press('Shift+R'); await expect(page.locator('.reference-workspace')).toHaveCount(0); await shortcut(page, 'Shift+R');
  for (const event of [{ key: 'r', shiftKey: true, repeat: true }, { key: 'y', isComposing: true }, { key: 'd', altKey: true }, { key: 'y', ctrlKey: true }]) await page.dispatchEvent('body', 'keydown', event);
  await expect(page.locator('.reference-workspace')).toBeVisible(); await button(page, '选择参考照片').click(); await page.keyboard.press('y'); await expect(page.getByRole('dialog', { name: '选择参考照片', exact: true })).toBeVisible(); await button(page, '取消').click();
  expect(await records(page)).toEqual(unchanged); expect(await revision(page)).toBe(rev); expect(errors).toEqual([]);
});

test('locking preserves reference across modules while unlocked departure clears it and refresh resets the session', async ({ page }) => {
  const errors = watchErrors(page); await prepare(page); await filmReference(page, names[1]).click(); await lockButton(page).click(); const initial = await records(page); const rev = await revision(page);
  for (const module of ['图库', '画册', '幻灯片', '打印', 'Web']) { await moduleTo(page, module); await moduleTo(page, '修改照片'); await expect(page.locator('.reference-photo-pane')).toContainText(names[1]); await expect(lockButton(page)).toHaveAttribute('aria-pressed', 'true'); }
  await lockButton(page).click(); await moduleTo(page, '图库'); await moduleTo(page, '修改照片'); await expect(page.locator('.reference-empty')).toBeVisible(); await choose(page, names[2]); await lockButton(page).click(); await page.reload(); await expect(page.locator('.loading-overlay')).not.toBeVisible(); await enter(page); await expect(page.locator('.reference-empty')).toBeVisible(); await expect(lockButton(page)).toHaveAttribute('aria-pressed', 'false'); expect(await records(page)).toEqual(initial); expect(await revision(page)).toBe(rev); expect(errors).toEqual([]);
});

test('internal drag assigns each pane correctly, preserves selected targets, and ignores unknown and external text IDs', async ({ page }) => {
  const errors = watchErrors(page); await prepare(page); await enter(page); const initial = await records(page); const rev = await revision(page); await photoButton(page, names[1]).dragTo(page.locator('.reference-photo-pane')); expect(await currentName(page)).toBe(names[0]); expect(await selection(page)).toEqual([names[0]]); await expect(page.locator('.reference-photo-pane')).toContainText(names[1]);
  await photoButton(page, names[2]).dragTo(page.locator('.reference-active-pane')); expect(await currentName(page)).toBe(names[2]); expect(await selection(page)).toEqual([names[2]]); await expect(page.locator('.reference-photo-pane')).toContainText(names[1]);
  await photoButton(page, names[0]).click({ modifiers: ['ControlOrMeta'] }); await photoButton(page, names[2]).dragTo(page.locator('.reference-active-pane')); expect(await currentName(page)).toBe(names[2]); expect(await selection(page)).toEqual([names[0], names[2]]);
  for (const [type, data] of [['application/x-classic-photo-id', 'missing-photo'], ['text/plain', initial[names[0]].id]]) { const transfer = await page.evaluateHandle(({ type, data }) => { const transfer = new DataTransfer(); transfer.setData(type, data); return transfer; }, { type, data }); for (const target of ['.reference-photo-pane', '.reference-active-pane']) await page.locator(target).dispatchEvent('drop', { dataTransfer: transfer }); await transfer.dispose(); }
  expect(await currentName(page)).toBe(names[2]); await expect(page.locator('.reference-photo-pane')).toContainText(names[1]); expect(await records(page)).toEqual(initial); expect(await revision(page)).toBe(rev); await expect(page.locator('.drop-overlay')).toHaveCount(0); expect(errors).toEqual([]);
});

test('reference and active zoom and pan stay independent in both layouts and reset on photo changes without rerendering pixels', async ({ page }) => {
  const errors = watchErrors(page); await prepare(page); await filmReference(page, names[2]).click(); const refPixels = await digest(reference(page)); const activePixels = await digest(active(page)); const initial = await records(page); const rev = await revision(page);
  for (const direction of ['左右', '上下']) {
    await button(page, `参考照片${direction}排列`).click(); await button(page, '参考照片适合窗口').click(); await button(page, '当前照片适合窗口').click(); const activeStart = await state(activeFrame(page)); await button(page, '放大参考照片').click(); await button(page, '放大参考照片').click(); await pan(page, refFrame(page), -55, -30); const refState = await state(refFrame(page)); expect(refState.zoom).toBe('2'); expect(Number(refState.y)).not.toBe(0); expect(await state(activeFrame(page))).toEqual(activeStart);
    await button(page, '放大当前照片').click(); await button(page, '放大当前照片').click(); await pan(page, activeFrame(page), 42, 24); expect((await state(activeFrame(page))).zoom).toBe('2'); expect(await state(refFrame(page))).toEqual(refState); await expectPixels(reference(page), refPixels); await expectPixels(active(page), activePixels);
  }
  const fixedState = await state(refFrame(page)); await photoButton(page, names[1]).click(); expect(await state(activeFrame(page))).toEqual({ zoom: '1', x: '0', y: '0' }); expect(await state(refFrame(page))).toEqual(fixedState); await filmReference(page, names[0]).click(); expect(await state(refFrame(page))).toEqual({ zoom: '1', x: '0', y: '0' }); expect(await records(page)).toEqual(initial); expect(await revision(page)).toBe(rev); expect(errors).toEqual([]);
});

test('custom cropped Active Before keeps its own aspect while reference, histogram and PNG stay tied to the correct photos', async ({ page }) => {
  test.setTimeout(90000); const errors = watchErrors(page); await prepare(page); await value(page, '曝光度', -0.6); await button(page, '裁剪工具').click(); await button(page, '顺时针旋转').click(); await button(page, '完成裁剪').click(); await saved(page); const custom = await digest(main(page)); await button(page, '将当前设置用作修改前').click(); await saved(page); await button(page, '复位').click(); await saved(page); await value(page, '曝光度', 0.8); await button(page, '单张视图').click(); const edited = await digest(main(page)); const afterHistogram = await histogram(page); const baseline = (await current(page)).beforeSettings;
  await filmReference(page, names[1]).click(); const fixed = await digest(reference(page)); await button(page, '仅修改前').click(); await expectPixels(active(page), custom); await expectPixels(reference(page), fixed); await expect.poll(() => histogram(page)).toEqual(afterHistogram); expect(await exported(page)).toEqual(edited);
  const box = (await activeFrame(page).boundingBox())!; expect(box.width / box.height).toBeCloseTo(custom.width / custom.height, 2); await value(page, '曝光度', 1.1); await expectPixels(active(page), custom); expect((await current(page)).beforeSettings).toEqual(baseline); await expect.poll(() => histogram(page)).not.toEqual(afterHistogram);
  await button(page, '仅修改前').click(); const latest = await digest(active(page)); expect(latest).not.toEqual(edited); expect(await exported(page)).toEqual(latest); await expectPixels(reference(page), fixed); expect(errors).toEqual([]);
});

test('retouch and masks edit the Active pane in place while crop asks before leaving Reference', async ({ page }) => {
  test.setTimeout(90000); const errors = watchErrors(page); await prepare(page); await filmReference(page, names[1]).click(); const fixed = await digest(reference(page)); const refRecord = await current(page, names[1]); await button(page, '修复工具').click(); await expect(page.locator('.reference-workspace')).toBeVisible(); await value(page, '画笔半径', 8); await value(page, '画笔羽化', 0); await button(page, '选择采样点').click();
  const box = (await page.locator('.retouch-overlay').boundingBox())!; await page.mouse.click(box.x + box.width * 0.2, box.y + box.height * 0.5); await stroke(page, page.locator('.retouch-overlay'), [0.68, 0.5], [0.72, 0.5]); await expect.poll(() => pixel(active(page))).toEqual([150, 150, 150, 255]); await button(page, '完成修复').click(); await expect(page.locator('.reference-workspace')).toBeVisible();
  await button(page, '局部蒙版工具').click(); await button(page, '画笔').click(); await value(page, '蒙版画笔半径', 10); await value(page, '蒙版画笔羽化', 0); await value(page, '局部曝光', 1); await stroke(page, page.locator('.local-mask-overlay'), [0.2, 0.5], [0.4, 0.5]); await expect.poll(() => pixel(active(page), 0.3)).toEqual([206, 206, 206, 255]); await button(page, '完成蒙版').click(); await expectPixels(reference(page), fixed);
  const edited = await digest(active(page)); expect(await exported(page)).toEqual(edited); const stateBeforeCrop = await records(page); await button(page, '裁剪工具').click(); const dialog = page.getByRole('dialog', { name: '裁剪将退出参考视图', exact: true }); await expect(dialog).toBeVisible(); await dialog.getByRole('button', { name: '取消', exact: true }).click(); await expect(page.locator('.reference-workspace')).toBeVisible(); expect(await records(page)).toEqual(stateBeforeCrop);
  await button(page, '裁剪工具').click(); await dialog.getByRole('button', { name: '继续裁剪', exact: true }).click(); await expect(page.locator('.reference-workspace')).toHaveCount(0); await expect(page.locator('.crop-outline')).toBeVisible(); await button(page, '顺时针旋转').click(); await button(page, '完成裁剪').click(); await saved(page); const cropped = await digest(main(page)); expect(cropped.width).toBe(120); expect(await exported(page)).toEqual(cropped); await enter(page); await expectPixels(reference(page), fixed); expect(await current(page, names[1])).toEqual(refRecord); expect(errors).toEqual([]);
});

test('filtering retains a locked reference outside the filmstrip, deleting it clears the pane, and the session never enters catalog metadata', async ({ page }) => {
  const errors = watchErrors(page); await prepare(page); await filmReference(page, names[1]).click(); await lockButton(page).click(); const fixed = await digest(reference(page)); await moduleTo(page, '图库'); await page.getByRole('textbox', { name: '搜索照片', exact: true }).fill(names[0]); await expect(page.locator('.filmstrip-photo')).toHaveCount(1); await button(page, '在参考视图中打开').click(); await expectPixels(reference(page), fixed); expect(await currentName(page)).toBe(names[0]); await expect(filmReference(page, names[1])).toHaveCount(0);
  await choose(page, names[2]); await expect(page.locator('.reference-photo-pane')).toContainText(names[2]); await moduleTo(page, '图库'); await button(page, '清空搜索').click(); await button(page, `查看 ${names[2]}`).click(); await moduleTo(page, '修改照片'); await button(page, '从目录移除所选照片').click(); const dialog = page.getByRole('dialog', { name: '从目录中移除照片', exact: true }); await dialog.getByRole('button', { name: '移除 1 张照片', exact: true }).click(); await expect(dialog).not.toBeVisible(); await saved(page); await expect(page.locator('.reference-empty')).toBeVisible(); expect((await records(page))[names[2]]).toBeUndefined();
  for (const photo of Object.values(await records(page))) { expect(photo).not.toHaveProperty('referenceId'); expect(photo).not.toHaveProperty('referenceLocked'); } expect(errors).toEqual([]);
});

for (const width of [375, 320]) test('touch Reference at ' + width + 'px keeps both panes, chooser, zoom, Before and crop controls usable', async ({ browser }) => {
  test.setTimeout(90000); const context = await browser.newContext({ viewport: { width, height: width === 375 ? 667 : 568 }, hasTouch: true, isMobile: true }); const page = await context.newPage(); const errors = watchErrors(page);
  try {
    await prepare(page); await button(page, '打开调整面板').tap(); await value(page, '曝光度', 0.7); await button(page, '打开调整面板').tap(); const edited = await digest(main(page)); await filmReference(page, names[1]).tap(); await expect(page.locator('.reference-pair')).toHaveClass(/reference-top-bottom/); const fixed = await digest(reference(page));
    await button(page, '放大参考照片').tap(); await expect(refFrame(page)).toHaveAttribute('data-zoom', '1.5'); await expect(activeFrame(page)).toHaveAttribute('data-zoom', '1'); const activeStart = await state(activeFrame(page)); await touchPan(page, refFrame(page)); expect(await state(activeFrame(page))).toEqual(activeStart); await button(page, '放大当前照片').tap(); await expect(activeFrame(page)).toHaveAttribute('data-zoom', '1.5'); await button(page, '参考照片适合窗口').tap(); await button(page, '当前照片适合窗口').tap();
    await button(page, '仅修改前').tap(); expect(await digest(active(page))).not.toEqual(edited); await expectPixels(reference(page), fixed); expect(await exported(page)).toEqual(edited); await button(page, '仅修改前').tap(); await choose(page, names[2]); expect(await currentName(page)).toBe(names[0]); await lockButton(page).tap();
    for (const direction of ['左右', '上下']) { await button(page, `参考照片${direction}排列`).tap(); for (const canvas of [reference(page), active(page)]) expect((await canvas.boundingBox())!.height).toBeGreaterThanOrEqual(78); for (const control of [button(page, '选择参考照片'), lockButton(page), button(page, '清除参考照片'), button(page, '放大参考照片'), button(page, '放大当前照片')]) { await control.scrollIntoViewIfNeeded(); const box = (await control.boundingBox())!; expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(width); expect(box.y).toBeGreaterThanOrEqual(0); expect(box.y + box.height).toBeLessThanOrEqual(page.viewportSize()!.height); } }
    const region = page.locator('.reference-pair'); await region.evaluate(element => { element.scrollTop = 0; }); await region.focus(); await page.keyboard.press('ArrowDown'); await expect.poll(() => region.evaluate(element => element.scrollTop)).toBeGreaterThan(0); await active(page).scrollIntoViewIfNeeded();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width); await page.screenshot({ path: `/tmp/lrc-qa/reference-touch-${width}.png` });
    for (const [tool, done] of [['修复工具', '完成修复'], ['局部蒙版工具', '完成蒙版']]) { await button(page, '打开调整面板').tap(); await button(page, tool).tap(); await button(page, '打开调整面板').tap(); await button(page, done).tap(); await expect(page.locator('.reference-workspace')).toBeVisible(); }
    await button(page, '打开调整面板').tap(); await button(page, '裁剪工具').tap(); const dialog = page.getByRole('dialog', { name: '裁剪将退出参考视图', exact: true }); await dialog.getByRole('button', { name: '取消', exact: true }).tap(); await button(page, '打开调整面板').tap(); await expect(page.locator('.reference-workspace')).toBeVisible(); expect(errors).toEqual([]);
  } finally { await context.close(); }
});
