import { expect, test, type Page } from '@playwright/test';
import JSZip from 'jszip';
import { readFile } from 'node:fs/promises';

async function waitForSaved(page: Page) {
  await expect(page.locator('.save-status')).toHaveText('已保存到本地');
}

async function makePhoto(page: Page, name = 'studio-test.png', color = '#526a87') {
  const base64 = await page.evaluate((fill) => {
    const canvas = document.createElement('canvas');
    canvas.width = 240; canvas.height = 160;
    const context = canvas.getContext('2d')!;
    context.fillStyle = fill; context.fillRect(0, 0, 240, 160);
    context.fillStyle = '#b48b65'; context.fillRect(120, 0, 120, 160);
    return canvas.toDataURL('image/png').split(',')[1];
  }, color);
  return { name, mimeType: 'image/png', buffer: Buffer.from(base64, 'base64') };
}

async function importPhotos(page: Page, files: { name: string; mimeType: string; buffer: Buffer }[]) {
  await page.getByRole('button', { name: '导入照片…', exact: true }).click();
  await page.getByTestId('import-files').setInputFiles(files);
  await expect(page.getByRole('dialog', { name: '导入照片', exact: true })).not.toBeVisible();
  await waitForSaved(page);
}

async function mainPixel(page: Page) {
  const canvas = page.locator('.image-positioner canvas');
  await expect(canvas).toHaveAttribute('data-ready', 'true');
  return canvas.evaluate((element) => {
    const canvas = element as HTMLCanvasElement;
    return [...canvas.getContext('2d')!.getImageData(Math.round(canvas.width * 0.25), Math.round(canvas.height * 0.5), 1, 1).data];
  });
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.loading-overlay')).not.toBeVisible();
  await expect(page.locator('.filmstrip-photo')).toHaveCount(2);
  await expect(page.locator('.image-positioner canvas')).toHaveAttribute('data-ready', 'true');
});

test('real import, pixel editing, undo, redo, persistence and PNG export', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await importPhotos(page, [await makePhoto(page)]);
  await expect(page.locator('.photo-card')).toHaveCount(3);
  await page.getByRole('button', { name: '查看 studio-test.png', exact: true }).dblclick();
  const original = await mainPixel(page);
  expect(original).toEqual([82, 106, 135, 255]);
  await page.getByRole('spinbutton', { name: '曝光度数值', exact: true }).fill('1');
  await expect.poll(async () => (await mainPixel(page))[0]).toBeGreaterThan(original[0]);
  const edited = await mainPixel(page);
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await expect.poll(() => mainPixel(page)).toEqual(original);
  await page.getByRole('button', { name: '重做', exact: true }).click();
  await expect.poll(() => mainPixel(page)).toEqual(edited);
  await waitForSaved(page);
  await page.reload();
  await expect(page.locator('.loading-overlay')).not.toBeVisible();
  await page.getByRole('button', { name: '切换到 studio-test.png', exact: true }).click();
  await expect(page.getByRole('spinbutton', { name: '曝光度数值', exact: true })).toHaveValue('1');
  await expect.poll(() => mainPixel(page)).toEqual(edited);
  await page.locator('.header-export').click();
  await page.getByLabel('导出格式', { exact: true }).selectOption('png');
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出 1 张照片', exact: true }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('studio-test-edited.png');
  const contents = await readFile((await download.path())!);
  const decoded = await page.evaluate(async (data) => {
    const image = new Image(); image.src = `data:image/png;base64,${data}`; await image.decode();
    const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
    const context = canvas.getContext('2d')!; context.drawImage(image, 0, 0);
    return { width: image.width, height: image.height, pixel: [...context.getImageData(60, 80, 1, 1).data] };
  }, contents.toString('base64'));
  expect(decoded).toEqual({ width: 240, height: 160, pixel: edited });
  expect(errors).toEqual([]);
});

test('ratings, text search, albums and duplicate import stay consistent', async ({ page }) => {
  const photo = await makePhoto(page);
  await importPhotos(page, [photo]);
  await page.getByLabel('搜索照片', { exact: true }).fill('studio-test');
  await expect(page.locator('.photo-card')).toHaveCount(1);
  await page.locator('.photo-card').getByRole('button', { name: '评为 5 星', exact: true }).click();
  await page.getByLabel('评级筛选', { exact: true }).selectOption('5');
  await expect(page.locator('.photo-card')).toHaveCount(1);
  await page.getByRole('button', { name: '新建收藏夹', exact: true }).click();
  await page.getByLabel('收藏夹名称', { exact: true }).fill('测试作品');
  await page.getByRole('button', { name: '创建收藏夹', exact: true }).click();
  await page.getByRole('button', { name: '测试作品 1', exact: true }).click();
  await expect(page.locator('.photo-card')).toHaveCount(1);
  await importPhotos(page, [photo]);
  await expect(page.locator('.filmstrip-photo')).toHaveCount(3);
  await expect(page.getByRole('alert')).toContainText('已跳过 1 张');
  await waitForSaved(page);
  await page.reload();
  await expect(page.getByRole('button', { name: '测试作品 1', exact: true })).toBeVisible();
});

test('crop changes actual PNG output geometry and compare shows both versions', async ({ page }) => {
  await importPhotos(page, [await makePhoto(page)]);
  await page.getByRole('button', { name: '查看 studio-test.png', exact: true }).dblclick();
  await page.getByRole('button', { name: '裁剪工具', exact: true }).click();
  await page.getByLabel('裁剪宽高比', { exact: true }).selectOption('1');
  const area = await page.locator('.image-positioner').boundingBox();
  expect(area).not.toBeNull();
  await page.mouse.move(area!.x + area!.width * 0.1, area!.y + area!.height * 0.1);
  await page.mouse.down();
  await page.mouse.move(area!.x + area!.width * 0.5, area!.y + area!.height * 0.7, { steps: 6 });
  await page.mouse.up();
  await page.getByRole('button', { name: '完成裁剪', exact: true }).click();
  await expect.poll(async () => page.locator('.image-positioner canvas').evaluate((canvas) => { const c = canvas as HTMLCanvasElement; return c.width / c.height; })).toBe(1);
  await page.getByRole('button', { name: '修改前后对比', exact: true }).click();
  await expect(page.locator('.comparison canvas')).toHaveCount(2);
  await expect(page.locator('.comparison-label').first()).toHaveText('修改前');
  await page.locator('.header-export').click();
  await page.getByLabel('导出格式', { exact: true }).selectOption('png');
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出 1 张照片', exact: true }).click();
  const content = await readFile((await (await downloadPromise).path())!);
  expect(content.readUInt32BE(16)).toBe(content.readUInt32BE(20));
  expect(content.readUInt32BE(16)).toBeLessThan(240);
});

test('multi-selection syncs edits and exports a valid ZIP', async ({ page }) => {
  await page.getByRole('spinbutton', { name: '曝光度数值', exact: true }).fill('0.5');
  await page.locator('.filmstrip-photo').nth(1).click({ modifiers: ['ControlOrMeta'] });
  await expect(page.getByRole('button', { name: '同步设置', exact: true })).toBeEnabled();
  await page.getByRole('spinbutton', { name: '对比度数值', exact: true }).fill('18');
  await page.getByRole('button', { name: '同步设置', exact: true }).click();
  await page.getByRole('button', { name: '同步到 1 张照片', exact: true }).click();
  await page.locator('.filmstrip-photo').first().click();
  await expect(page.getByRole('spinbutton', { name: '对比度数值', exact: true })).toHaveValue('18');
  await page.locator('.filmstrip-photo').nth(1).click({ modifiers: ['ControlOrMeta'] });
  await page.locator('.header-export').click();
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出 2 张照片', exact: true }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('Classic-photos.zip');
  const zip = await JSZip.loadAsync(await readFile((await download.path())!));
  expect(Object.keys(zip.files)).toHaveLength(2);
  for (const entry of Object.values(zip.files)) {
    const bytes = await entry.async('uint8array');
    expect([...bytes.slice(0, 2)]).toEqual([255, 216]);
  }
});

test('corrupt RAW is rejected and deleting every photo persists an empty catalog', async ({ page }) => {
  await importPhotos(page, [{ name: 'camera.CR3', mimeType: 'application/octet-stream', buffer: Buffer.from('invalid-raw-sensor-data') }]);
  await expect(page.getByRole('alert')).toContainText('RAW 解码失败');
  await expect(page.locator('.photo-card')).toHaveCount(2);
  await page.getByRole('button', { name: '全选', exact: true }).click();
  await page.getByRole('button', { name: '从目录移除所选照片', exact: true }).click();
  await page.getByRole('button', { name: '移除 2 张照片', exact: true }).click();
  await expect(page.locator('.filmstrip-photo')).toHaveCount(0);
  await waitForSaved(page);
  await page.reload();
  await expect(page.locator('.loading-overlay')).not.toBeVisible();
  await expect(page.locator('.filmstrip-photo')).toHaveCount(0);
  await expect(page.getByText('你的下一张好照片，从这里开始。')).toBeVisible();
});

test('mobile editor has no horizontal overflow and adjustment drawer works', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('.image-positioner canvas')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.getByRole('button', { name: '打开调整面板', exact: true }).click();
  await expect(page.locator('.inspector')).toBeVisible();
  await page.getByRole('spinbutton', { name: '曝光度数值', exact: true }).fill('0.3');
  await page.getByRole('button', { name: '打开调整面板', exact: true }).click();
  await expect(page.locator('.inspector')).not.toBeVisible();
  await page.screenshot({ path: '/tmp/lrc-qa/mobile-editor.png' });
});
