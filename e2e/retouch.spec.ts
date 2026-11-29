import { expect, test, type Page } from '@playwright/test';
import { mkdir, readFile } from 'node:fs/promises';

test.use({ hasTouch: true });

async function importBlemishPhoto(page: Page) {
  await page.goto('/');
  await expect(page.locator('.loading-overlay')).not.toBeVisible();
  const data = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 240; canvas.height = 160;
    const context = canvas.getContext('2d')!;
    context.fillStyle = 'rgb(150,150,150)'; context.fillRect(0, 0, 240, 160);
    context.fillStyle = 'rgb(10,10,10)'; context.beginPath(); context.arc(168, 80, 4, 0, Math.PI * 2); context.fill();
    return canvas.toDataURL('image/png').split(',')[1];
  });
  await page.getByRole('button', { name: '导入照片…', exact: true }).click();
  await page.getByTestId('import-files').setInputFiles({ name: 'retouch-spot.png', mimeType: 'image/png', buffer: Buffer.from(data, 'base64') });
  await expect(page.getByRole('dialog', { name: '导入照片', exact: true })).not.toBeVisible();
  await page.getByRole('button', { name: '查看 retouch-spot.png', exact: true }).dblclick();
  await expect(page.locator('.image-positioner canvas')).toHaveAttribute('data-ready', 'true');
}

async function pixel(page: Page, x = 0.7, y = 0.5) {
  return page.locator('.image-positioner canvas').evaluate((element, point) => {
    const canvas = element as HTMLCanvasElement;
    return [...canvas.getContext('2d')!.getImageData(Math.floor(canvas.width * point.x), Math.floor(canvas.height * point.y), 1, 1).data];
  }, { x, y });
}

async function sampleAndStroke(page: Page) {
  const box = (await page.locator('.retouch-overlay').boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.2, box.y + box.height * 0.5);
  await page.mouse.move(box.x + box.width * 0.68, box.y + box.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.72, box.y + box.height * 0.5, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator('.retouch-stroke-row')).toHaveCount(1);
  await expect.poll(() => pixel(page)).toEqual([150, 150, 150, 255]);
}

async function exportPng(page: Page) {
  await page.locator('.header-export').click();
  await page.getByLabel('导出格式', { exact: true }).selectOption('png');
  const ready = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出 1 张照片', exact: true }).click();
  return readFile((await (await ready).path())!);
}

test('修复真实污点，单笔记录历史，取消丢弃，支持撤销重做、刷新和 PNG 输出', async ({ page }) => {
  await importBlemishPhoto(page);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  expect(await pixel(page)).toEqual([10, 10, 10, 255]);
  await page.getByRole('button', { name: '修复工具', exact: true }).click();
  await page.getByRole('spinbutton', { name: '画笔半径数值', exact: true }).fill('8');
  await page.getByRole('spinbutton', { name: '画笔羽化数值', exact: true }).fill('0');
  await sampleAndStroke(page);
  await page.getByRole('button', { name: '历史记录', exact: true }).click();
  await expect(page.locator('.history-row')).toHaveCount(2);
  await page.keyboard.down('Alt');
  await page.locator('.retouch-pin').click();
  await page.keyboard.up('Alt');
  expect(await page.locator('.retouch-source-cross').evaluate((element) => parseFloat((element as HTMLElement).style.left))).toBeCloseTo(68, 0);
  await expect(page.locator('.retouch-stroke-row')).toHaveCount(1);
  await mkdir('/tmp/lrc-qa', { recursive: true });
  await page.screenshot({ path: '/tmp/lrc-qa/retouch-desktop.png' });

  const area = (await page.locator('.retouch-overlay').boundingBox())!;
  await page.mouse.move(area.x + area.width * 0.5, area.y + area.height * 0.7);
  await page.mouse.down();
  await page.mouse.move(area.x + area.width * 0.6, area.y + area.height * 0.7, { steps: 4 });
  await expect(page.locator('.retouch-paths polyline')).toHaveCount(1);
  await page.locator('.retouch-overlay').dispatchEvent('pointercancel', { pointerId: 1, pointerType: 'mouse', isPrimary: true });
  await page.mouse.up();
  await expect(page.locator('.retouch-paths polyline')).toHaveCount(0);
  await expect(page.locator('.retouch-stroke-row')).toHaveCount(1);
  await expect(page.locator('.history-row')).toHaveCount(2);

  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await expect(page.locator('.retouch-stroke-row')).toHaveCount(0);
  await expect.poll(() => pixel(page)).toEqual([10, 10, 10, 255]);
  await page.getByRole('button', { name: '重做', exact: true }).click();
  await expect.poll(() => pixel(page)).toEqual([150, 150, 150, 255]);
  await expect(page.locator('.save-status')).toHaveText('已保存到本地');
  await page.reload();
  await expect(page.locator('.loading-overlay')).not.toBeVisible();
  await page.getByRole('button', { name: '切换到 retouch-spot.png', exact: true }).click();
  await expect.poll(() => pixel(page)).toEqual([150, 150, 150, 255]);

  const png = await exportPng(page);
  const output = await page.evaluate(async (base64) => {
    const image = new Image(); image.src = `data:image/png;base64,${base64}`; await image.decode();
    const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
    const context = canvas.getContext('2d')!; context.drawImage(image, 0, 0);
    return { width: image.width, height: image.height, pixel: [...context.getImageData(168, 80, 1, 1).data] };
  }, png.toString('base64'));
  expect(output).toEqual({ width: 240, height: 160, pixel: [150, 150, 150, 255] });
  await page.getByRole('button', { name: '修复工具', exact: true }).click();
  await page.locator('.retouch-stroke-row').click();
  await page.getByRole('button', { name: '删除笔触', exact: true }).click();
  await expect.poll(() => pixel(page)).toEqual([10, 10, 10, 255]);
  expect(errors).toEqual([]);
});

test('旋转裁剪后修复保持原图坐标，退出恢复几何并正确导出', async ({ page }) => {
  await importBlemishPhoto(page);
  await page.getByRole('button', { name: '裁剪工具', exact: true }).click();
  await page.getByRole('button', { name: '顺时针旋转', exact: true }).click();
  await expect.poll(() => page.locator('.image-positioner canvas').evaluate((canvas) => (canvas as HTMLCanvasElement).width)).toBe(160);
  const area = (await page.locator('.image-positioner').boundingBox())!;
  await page.mouse.move(area.x + area.width * 0.1, area.y + area.height * 0.1);
  await page.mouse.down();
  await page.mouse.move(area.x + area.width * 0.9, area.y + area.height * 0.9, { steps: 8 });
  await page.mouse.up();
  await page.getByRole('button', { name: '完成裁剪', exact: true }).click();
  await expect.poll(() => page.locator('.image-positioner canvas').evaluate((canvas) => (canvas as HTMLCanvasElement).width)).toBeLessThan(160);
  const geometry = await page.locator('.image-positioner canvas').evaluate((canvas) => [(canvas as HTMLCanvasElement).width, (canvas as HTMLCanvasElement).height]);
  expect(geometry[0]).toBeLessThan(160);
  expect(geometry[1]).toBeLessThan(240);
  await page.getByRole('button', { name: '修复工具', exact: true }).click();
  await expect.poll(() => page.locator('.image-positioner canvas').evaluate((canvas) => [(canvas as HTMLCanvasElement).width, (canvas as HTMLCanvasElement).height])).toEqual([240, 160]);
  await page.getByRole('button', { name: '仿制', exact: true }).click();
  await page.getByRole('spinbutton', { name: '画笔半径数值', exact: true }).fill('8');
  await page.getByRole('spinbutton', { name: '画笔羽化数值', exact: true }).fill('0');
  await sampleAndStroke(page);
  await page.getByRole('button', { name: '完成修复', exact: true }).click();
  await expect.poll(() => page.locator('.image-positioner canvas').evaluate((canvas) => [(canvas as HTMLCanvasElement).width, (canvas as HTMLCanvasElement).height])).toEqual(geometry);
  await expect.poll(() => pixel(page, 0.5, 0.75)).toEqual([150, 150, 150, 255]);
  const png = await exportPng(page);
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual(geometry);
  const darkest = await page.evaluate(async (base64) => {
    const image = new Image(); image.src = `data:image/png;base64,${base64}`; await image.decode();
    const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
    const context = canvas.getContext('2d')!; context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, image.width, image.height).data;
    let minimum = 255;
    for (let index = 0; index < pixels.length; index += 4) minimum = Math.min(minimum, pixels[index]);
    return minimum;
  }, png.toString('base64'));
  expect(darkest).toBe(150);
});

test('手机可显式取样并触屏修复，不需要 Alt 键', async ({ page }) => {
  await importBlemishPhoto(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: '打开调整面板', exact: true }).click();
  await page.getByRole('button', { name: '修复工具', exact: true }).click();
  await page.getByRole('spinbutton', { name: '画笔半径数值', exact: true }).fill('8');
  await page.getByRole('spinbutton', { name: '画笔羽化数值', exact: true }).fill('0');
  await page.getByRole('button', { name: '选择采样点', exact: true }).click();
  await page.getByRole('button', { name: '打开调整面板', exact: true }).click();
  const area = (await page.locator('.retouch-overlay').boundingBox())!;
  await page.touchscreen.tap(area.x + area.width * 0.2, area.y + area.height * 0.5);
  await expect(page.locator('.retouch-source-cross')).toHaveCount(1);
  await page.touchscreen.tap(area.x + area.width * 0.7, area.y + area.height * 0.5);
  await expect.poll(() => pixel(page)).toEqual([150, 150, 150, 255]);
  await expect(page.locator('.retouch-pin')).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await mkdir('/tmp/lrc-qa', { recursive: true });
  await page.screenshot({ path: '/tmp/lrc-qa/retouch-mobile.png' });
});
