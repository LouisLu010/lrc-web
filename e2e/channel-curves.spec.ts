import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import JSZip from 'jszip';

async function ready(page: Page) {
  await page.goto('/');
  await expect(page.locator('.loading-overlay')).not.toBeVisible();
  await expect(page.locator('.filmstrip-photo')).toHaveCount(2);
}
async function importGray(page: Page, name = 'curve-gray.png') {
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement('canvas'); canvas.width = 120; canvas.height = 80;
    const context = canvas.getContext('2d')!; context.fillStyle = '#808080'; context.fillRect(0, 0, 120, 80);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  await page.getByRole('button', { name: '添加更多照片', exact: true }).click();
  await page.getByTestId('import-files').setInputFiles({ name, mimeType: 'image/png', buffer: Buffer.from(base64, 'base64') });
  await expect(page.getByRole('dialog', { name: '导入照片', exact: true })).not.toBeVisible();
  await page.getByRole('button', { name: `查看 ${name}`, exact: true }).dblclick();
}
async function pixel(page: Page) {
  const canvas = page.locator('.image-positioner canvas');
  await expect(canvas).toHaveAttribute('data-ready', 'true');
  return canvas.evaluate(element => [...(element as HTMLCanvasElement).getContext('2d')!.getImageData(60, 40, 1, 1).data]);
}
async function openCurve(page: Page, channel: 'RGB' | '红色' | '绿色' | '蓝色') {
  const toggle = page.getByRole('button', { name: '色调曲线', exact: true });
  if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
  await page.getByRole('button', { name: `${channel}曲线通道`, exact: true }).click();
}
async function output(page: Page, value: number) {
  const input = page.getByRole('spinbutton', { name: '曲线输出数值', exact: true });
  await input.fill(String(value)); await input.press('Enter');
}

test('channel curves change independent pixels, persist, transfer, export and survive backup restoration', async ({ page, browser }) => {
  test.setTimeout(90000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await ready(page); await importGray(page);
  await expect.poll(() => pixel(page)).toEqual([128, 128, 128, 255]);
  await openCurve(page, '红色'); await output(page, 75);
  await expect.poll(() => pixel(page)).toEqual([191, 128, 128, 255]);
  await openCurve(page, '绿色'); await output(page, 30);
  await expect.poll(() => pixel(page)).toEqual([191, 77, 128, 255]);
  await openCurve(page, '蓝色'); await output(page, 65);
  const expected = [191, 77, 166, 255];
  await expect.poll(() => pixel(page)).toEqual(expected);
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await expect.poll(() => pixel(page)).toEqual([191, 77, 128, 255]);
  await page.getByRole('button', { name: '重做', exact: true }).click();
  await expect.poll(() => pixel(page)).toEqual(expected);
  await expect(page.locator('.save-status')).toHaveText('已保存到本地');
  await page.reload();
  await page.getByRole('button', { name: '切换到 curve-gray.png', exact: true }).click();
  await expect.poll(() => pixel(page)).toEqual(expected);

  await page.getByRole('button', { name: '复制设置', exact: true }).click();
  const copy = page.getByRole('dialog', { name: '复制调整设置', exact: true });
  await copy.getByRole('button', { name: '取消全选' }).click();
  await copy.getByRole('checkbox', { name: '色调曲线', exact: true }).check();
  await copy.getByRole('button', { name: '复制所选设置' }).click();
  await page.locator('.filmstrip-photo').first().click();
  await page.getByRole('button', { name: '粘贴', exact: true }).click();
  await openCurve(page, '红色');
  await expect(page.getByRole('spinbutton', { name: '曲线输出数值', exact: true })).toHaveValue('75');
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await expect(page.getByRole('spinbutton', { name: '曲线输出数值', exact: true })).toHaveValue('50');
  await page.getByRole('button', { name: '切换到 curve-gray.png', exact: true }).click();

  await page.locator('.header-export').click();
  await page.getByLabel('导出格式', { exact: true }).selectOption('png');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出 1 张照片', exact: true }).click();
  const bytes = await readFile((await (await download).path())!);
  const result = await page.evaluate(async encoded => {
    const image = new Image(); image.src = `data:image/png;base64,${encoded}`; await image.decode();
    const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
    const context = canvas.getContext('2d')!; context.drawImage(image, 0, 0);
    return [...context.getImageData(60, 40, 1, 1).data];
  }, bytes.toString('base64'));
  expect(result).toEqual(expected);

  await page.getByRole('button', { name: '目录备份与恢复', exact: true }).click();
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: '下载目录备份', exact: true }).click();
  const archive = await readFile((await (await downloading).path())!);
  const zip = await JSZip.loadAsync(archive);
  const manifest = JSON.parse(await zip.file('manifest.json')!.async('string'));
  expect(manifest.photos.find((photo: { name: string }) => photo.name === 'curve-gray.png').edits.channelCurves.blue[2].y).toBe(0.65);
  await page.getByRole('button', { name: '完成', exact: true }).click();
  await openCurve(page, '蓝色');
  await page.screenshot({ path: '/tmp/lrc-qa/channel-curves-desktop.png' });
  const context = await browser.newContext({ baseURL: new URL(page.url()).origin, viewport: { width: 1536, height: 1024 } });
  try {
    const restored = await context.newPage(); restored.on('pageerror', error => errors.push(error.message));
    await ready(restored);
    await restored.getByRole('button', { name: '目录备份与恢复', exact: true }).click();
    await restored.getByTestId('catalog-restore-file').setInputFiles({ name: 'curves.zip', mimeType: 'application/zip', buffer: archive });
    await expect(restored.locator('.catalog-success')).toContainText('已恢复 3 张照片');
    await restored.getByRole('button', { name: '完成', exact: true }).click();
    await restored.getByRole('button', { name: '切换到 curve-gray.png', exact: true }).click();
    await expect.poll(() => pixel(restored)).toEqual(expected);
    await expect(restored.locator('.save-status')).toHaveText('已保存到本地');
    await restored.reload();
    await restored.getByRole('button', { name: '切换到 curve-gray.png', exact: true }).click();
    await expect.poll(() => pixel(restored)).toEqual(expected);
  } finally { await context.close(); }
  expect(errors).toEqual([]);
});

test('curve point gestures add, move and remove with keyboard support and cancellation', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await ready(page); await importGray(page); await openCurve(page, '红色');
  const editor = page.getByRole('group', { name: '红色曲线编辑器', exact: true });
  const points = editor.getByRole('button');
  await page.getByRole('button', { name: '删除点', exact: true }).click();
  await expect(points).toHaveCount(4);
  await editor.scrollIntoViewIfNeeded();
  const bounds = (await editor.boundingBox())!;
  await page.mouse.click(bounds.x + bounds.width * 0.4, bounds.y + bounds.height * 0.2);
  await expect(points).toHaveCount(5);
  await expect.poll(async () => (await pixel(page))[0]).toBeGreaterThan(128);
  const added = await pixel(page);
  await page.mouse.move(bounds.x + bounds.width * 0.4, bounds.y + bounds.height * 0.2);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width * 0.43, bounds.y + bounds.height * 0.1, { steps: 8 });
  await expect.poll(() => pixel(page)).toEqual(added);
  await page.mouse.up();
  await expect.poll(async () => (await pixel(page))[0]).toBeGreaterThan(added[0]);
  const moved = await pixel(page);
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await expect.poll(() => pixel(page)).toEqual(added);
  await page.getByRole('button', { name: '重做', exact: true }).click();
  await expect.poll(() => pixel(page)).toEqual(moved);
  await editor.scrollIntoViewIfNeeded();
  const current = await points.nth(2).boundingBox();
  await page.mouse.move(current!.x + current!.width / 2, current!.y + current!.height / 2);
  await page.mouse.down(); await page.mouse.move(bounds.x + bounds.width * 0.3, bounds.y + bounds.height * 0.7);
  await page.keyboard.press('Escape'); await page.mouse.up();
  await expect.poll(() => pixel(page)).toEqual(moved);
  const cancelPoint = (await points.nth(2).boundingBox())!;
  await page.mouse.move(cancelPoint.x + cancelPoint.width / 2, cancelPoint.y + cancelPoint.height / 2);
  await page.mouse.down(); await page.mouse.move(bounds.x + bounds.width * 0.3, bounds.y + bounds.height * 0.6);
  await editor.dispatchEvent('pointercancel', { pointerId: 1 }); await page.mouse.up();
  await expect.poll(() => pixel(page)).toEqual(moved);
  await points.nth(2).focus();
  const beforeKey = Number(await page.getByRole('spinbutton', { name: '曲线输出数值', exact: true }).inputValue());
  await page.keyboard.press('ArrowDown');
  await expect.poll(async () => Number(await page.getByRole('spinbutton', { name: '曲线输出数值', exact: true }).inputValue())).toBeLessThan(beforeKey);
  const beforeX = Number(await page.getByRole('spinbutton', { name: '曲线输入数值', exact: true }).inputValue());
  await page.keyboard.press('ArrowLeft');
  await expect.poll(async () => Number(await page.getByRole('spinbutton', { name: '曲线输入数值', exact: true }).inputValue())).toBeLessThan(beforeX);
  await page.keyboard.press('Delete');
  await expect(points).toHaveCount(4);
  await expect.poll(() => pixel(page)).toEqual([128, 128, 128, 255]);
  await points.first().focus(); await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('spinbutton', { name: '曲线输出数值', exact: true })).toHaveValue('0.39');
  await page.keyboard.press('Delete'); await expect(points).toHaveCount(4);
  await page.keyboard.press('Home');
  await expect(page.getByRole('spinbutton', { name: '曲线输出数值', exact: true })).toHaveValue('0');
  await page.getByRole('button', { name: '添加点', exact: true }).click(); await expect(points).toHaveCount(5);
  await page.getByRole('button', { name: '删除点', exact: true }).click(); await expect(points).toHaveCount(4);
  expect(errors).toEqual([]);
});

test('undo cancels an active curve gesture and external history or photo changes cannot receive its stale draft', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await ready(page); await importGray(page); await openCurve(page, '红色'); await output(page, 75);
  const editor = page.getByRole('group', { name: '红色曲线编辑器', exact: true });
  const begin = async () => {
    await editor.scrollIntoViewIfNeeded();
    const bounds = (await editor.boundingBox())!; const point = (await editor.getByRole('button').nth(2).boundingBox())!;
    await page.mouse.move(point.x + point.width / 2, point.y + point.height / 2); await page.mouse.down();
    await page.mouse.move(bounds.x + bounds.width * 0.5, bounds.y + bounds.height * 0.1);
    await expect.poll(async () => Number(await page.getByRole('spinbutton', { name: '曲线输出数值', exact: true }).inputValue())).toBeGreaterThan(85);
  };
  for (const shortcut of ['Control+z', 'Meta+z']) {
    await begin(); await page.keyboard.press(shortcut); await page.mouse.up();
    await expect.poll(() => pixel(page)).toEqual([191, 128, 128, 255]);
    await expect(page.getByRole('spinbutton', { name: '曲线输出数值', exact: true })).toHaveValue('75');
  }
  await page.keyboard.press('Control+z');
  await expect.poll(() => pixel(page)).toEqual([128, 128, 128, 255]);
  await page.keyboard.press('Control+Shift+z');
  await expect.poll(() => pixel(page)).toEqual([191, 128, 128, 255]);
  await begin();
  // 手势仍按住时触发独立的历史变更，验证草稿在下一次 pointerup 前已作废。
  await page.getByRole('button', { name: '撤销', exact: true }).evaluate(element => (element as HTMLButtonElement).click());
  await expect(page.getByRole('spinbutton', { name: '曲线输出数值', exact: true })).toHaveValue('50');
  await page.mouse.up();
  await expect.poll(() => pixel(page)).toEqual([128, 128, 128, 255]);
  await page.getByRole('button', { name: '重做', exact: true }).click();
  await expect.poll(() => pixel(page)).toEqual([191, 128, 128, 255]);
  await begin();
  await page.locator('.filmstrip-photo').first().evaluate(element => (element as HTMLButtonElement).click());
  await page.mouse.up(); await openCurve(page, '红色');
  await expect(page.getByRole('spinbutton', { name: '曲线输出数值', exact: true })).toHaveValue('50');
  await page.getByRole('button', { name: '切换到 curve-gray.png', exact: true }).click(); await openCurve(page, '红色');
  await expect(page.getByRole('spinbutton', { name: '曲线输出数值', exact: true })).toHaveValue('75');
  await expect.poll(() => pixel(page)).toEqual([191, 128, 128, 255]);
  expect(errors).toEqual([]);
});

test('a full legacy curve with missing endpoints remains editable, preset-compatible and backup-compatible', async ({ page }) => {
  test.setTimeout(90000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await ready(page); await importGray(page);
  const curve = Array.from({ length: 256 }, (_, index) => ({ x: (index + 1) / 257, y: ((index * 73) % 251) / 250 }));
  const presets = { format: 'classic-web-darkroom-presets', version: 1, createdAt: 1, presets: [{ id: 'legacy', name: '旧曲线', group: '曲线边界', settings: { curve } }] };
  await page.getByTestId('user-preset-import').setInputFiles({ name: 'legacy-curve.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(presets)) });
  await page.getByRole('button', { name: '应用用户预设 旧曲线', exact: true }).click(); await openCurve(page, 'RGB');
  const editor = page.getByRole('group', { name: 'RGB曲线编辑器', exact: true });
  await expect(editor.getByRole('button')).toHaveCount(256);
  await expect(page.getByRole('button', { name: '添加点', exact: true })).toBeDisabled();
  const selection = page.getByLabel('选择曲线控制点', { exact: true });
  await selection.selectOption({ value: '128' }); await expect(selection).toHaveValue('128'); await output(page, 60);
  await expect.poll(() => pixel(page)).toEqual([153, 153, 153, 255]);
  await page.getByRole('button', { name: '保存当前调整为预设', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '新建用户预设', exact: true });
  await dialog.getByLabel('预设名称', { exact: true }).fill('已编辑旧曲线');
  await dialog.getByRole('button', { name: '取消全选预设设置', exact: true }).click();
  await dialog.getByRole('checkbox', { name: '色调曲线', exact: true }).check();
  await dialog.getByRole('button', { name: '保存预设', exact: true }).click(); await expect(dialog).not.toBeVisible();
  const exporting = page.waitForEvent('download'); await page.getByRole('button', { name: '导出预设 JSON', exact: true }).click();
  const exported = JSON.parse((await readFile((await (await exporting).path())!)).toString('utf8'));
  const savedCurve = exported.presets.find((preset: { name: string }) => preset.name === '已编辑旧曲线').settings.curve;
  expect(savedCurve).toHaveLength(256); expect(savedCurve[0].x).toBe(0); expect(savedCurve[255].x).toBe(1);
  await page.getByRole('button', { name: '目录备份与恢复', exact: true }).click();
  const backingUp = page.waitForEvent('download'); await page.getByRole('button', { name: '下载目录备份', exact: true }).click();
  const archive = await JSZip.loadAsync(await readFile((await (await backingUp).path())!));
  const manifest = JSON.parse(await archive.file('manifest.json')!.async('string'));
  const photo = manifest.photos.find((photo: { name: string }) => photo.name === 'curve-gray.png');
  expect(photo.edits.curve).toEqual(savedCurve);
  expect(photo.history.every((entry: { settings: { curve: unknown[] } }) => entry.settings.curve.length <= 256)).toBe(true);
  expect(errors).toEqual([]);
});

test('touch curve editing fits the mobile drawer and preserves its result after refresh', async ({ browser }) => {
  const context = await browser.newContext({ baseURL: 'http://127.0.0.1:5173', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  try {
    const page = await context.newPage(); const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
    await ready(page);
    await page.getByRole('button', { name: '打开调整面板', exact: true }).click(); await openCurve(page, '蓝色');
    const editor = page.getByRole('group', { name: '蓝色曲线编辑器', exact: true });
    await editor.scrollIntoViewIfNeeded(); const bounds = (await editor.boundingBox())!;
    const cdp = await context.newCDPSession(page);
    const touch = async (type: 'touchStart' | 'touchMove' | 'touchEnd', x = 0, y = 0) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
    await touch('touchStart', bounds.x + bounds.width * 0.5, bounds.y + bounds.height * 0.5);
    await touch('touchMove', bounds.x + bounds.width * 0.5, bounds.y + bounds.height * 0.2);
    await touch('touchEnd');
    await expect.poll(async () => Number(await page.getByRole('spinbutton', { name: '曲线输出数值', exact: true }).inputValue())).toBeGreaterThan(75);
    const value = await page.getByRole('spinbutton', { name: '曲线输出数值', exact: true }).inputValue();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await page.screenshot({ path: '/tmp/lrc-qa/channel-curves-mobile.png' });
    await expect(page.locator('.save-status')).toHaveText('已保存到本地');
    await page.reload();
    await page.getByRole('button', { name: '打开调整面板', exact: true }).click(); await openCurve(page, '蓝色');
    await expect(page.getByRole('spinbutton', { name: '曲线输出数值', exact: true })).toHaveValue(value);
    expect(errors).toEqual([]);
  } finally { await context.close(); }
});
