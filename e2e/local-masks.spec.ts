import { expect, test, type Page } from '@playwright/test';
import { mkdir, readFile } from 'node:fs/promises';

test.use({ hasTouch: true });
const preview = (page: Page) => page.locator('.image-positioner > .photo-canvas');

async function setup(page: Page, colored = false) {
  await page.goto('/');
  await expect(page.locator('.loading-overlay')).not.toBeVisible();
  const data = await page.evaluate(color => {
    const canvas = document.createElement('canvas'); canvas.width = 240; canvas.height = 160;
    const context = canvas.getContext('2d')!;
    const colors = color ? ['rgb(50,50,50)', 'rgb(150,150,150)', 'rgb(150,20,20)', 'rgb(20,20,150)'] : ['rgb(100,100,100)'];
    colors.forEach((value, index) => { context.fillStyle = value; context.fillRect(index * 240 / colors.length, 0, 240 / colors.length, 160); });
    return canvas.toDataURL('image/png').split(',')[1];
  }, colored);
  await page.getByRole('button', { name: '导入照片…', exact: true }).click();
  await page.getByTestId('import-files').setInputFiles({ name: 'mask-test.png', mimeType: 'image/png', buffer: Buffer.from(data, 'base64') });
  await expect(page.getByRole('dialog', { name: '导入照片', exact: true })).not.toBeVisible();
  await page.getByRole('button', { name: '查看 mask-test.png', exact: true }).dblclick();
  await expect(preview(page)).toHaveAttribute('data-ready', 'true');
  await page.getByRole('button', { name: '局部蒙版工具', exact: true }).click();
}

async function red(page: Page, x = 0.5, y = 0.5) {
  return preview(page).evaluate((element, point) => { const canvas = element as HTMLCanvasElement; return canvas.getContext('2d')!.getImageData(Math.floor(point.x * canvas.width), Math.floor(point.y * canvas.height), 1, 1).data[0]; }, { x, y });
}

async function drag(page: Page, from: [number, number], to: [number, number]) {
  const box = (await page.locator('.local-mask-overlay').boundingBox())!;
  await page.mouse.move(box.x + box.width * from[0], box.y + box.height * from[1]); await page.mouse.down();
  await page.mouse.move(box.x + box.width * to[0], box.y + box.height * to[1], { steps: 8 }); await page.mouse.up();
}

async function value(page: Page, label: string, number: string) {
  const input = page.getByRole('spinbutton', { name: `${label}数值`, exact: true });
  await input.fill(number); await input.press('Enter');
}

async function exportPixels(page: Page, points: [number, number][]) {
  await page.locator('.header-export').click();
  await page.getByLabel('导出格式', { exact: true }).selectOption('png');
  const ready = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出 1 张照片', exact: true }).click();
  const file = await readFile((await (await ready).path())!);
  return page.evaluate(async ({ data, samples }) => {
    const image = new Image(); image.src = `data:image/png;base64,${data}`; await image.decode();
    const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
    const context = canvas.getContext('2d')!; context.drawImage(image, 0, 0);
    return { width: canvas.width, height: canvas.height, red: samples.map(([x, y]) => context.getImageData(Math.floor(x * canvas.width), Math.floor(y * canvas.height), 1, 1).data[0]) };
  }, { data: file.toString('base64'), samples: points });
}

test('画笔真实涂抹与擦除，一笔一次历史，取消不保存，刷新及 PNG 保持效果', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await setup(page);
  await page.getByRole('button', { name: '画笔', exact: true }).click();
  await value(page, '蒙版画笔半径', '10'); await value(page, '蒙版画笔羽化', '0'); await value(page, '局部曝光', '1');
  await page.getByRole('button', { name: '历史记录', exact: true }).click();
  const history = await page.locator('.history-row').count();
  await drag(page, [0.2, 0.5], [0.8, 0.5]);
  await expect(page.locator('.history-row')).toHaveCount(history + 1);
  await expect.poll(() => red(page)).toBe(137); expect(await red(page, 0.5, 0.2)).toBe(100);
  await page.getByRole('button', { name: '擦除', exact: true }).click();
  await drag(page, [0.5, 0.5], [0.5, 0.5]);
  await expect.poll(() => red(page)).toBe(100); expect(await red(page, 0.25, 0.5)).toBe(137);
  await page.getByRole('button', { name: '撤销', exact: true }).click(); await expect.poll(() => red(page)).toBe(137);
  await page.getByRole('button', { name: '重做', exact: true }).click(); await expect.poll(() => red(page)).toBe(100);
  await page.getByRole('button', { name: '涂抹', exact: true }).click();
  const beforeCancel = await page.locator('.history-row').count();
  const box = (await page.locator('.local-mask-overlay').boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.2); await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.2, { steps: 4 });
  await page.locator('.local-mask-overlay').dispatchEvent('pointercancel', { pointerId: 1, pointerType: 'mouse', isPrimary: true }); await page.mouse.up();
  await expect(page.locator('.history-row')).toHaveCount(beforeCancel); expect(await red(page, 0.3, 0.2)).toBe(100);
  await expect(page.locator('.local-mask-stroke-summary')).toContainText('笔触 2 / 100');
  await expect(page.locator('.save-status')).toHaveText('已保存到本地');
  await page.reload(); await expect(page.locator('.loading-overlay')).not.toBeVisible();
  await page.getByRole('button', { name: '切换到 mask-test.png', exact: true }).click();
  await expect.poll(() => red(page, 0.25, 0.5)).toBe(137);
  expect(await exportPixels(page, [[0.25, 0.5], [0.5, 0.5], [0.5, 0.2]])).toEqual({ width: 240, height: 160, red: [137, 100, 100] });
  expect(errors).toEqual([]);
});

test('椭圆径向支持角度、羽化、停用，线性渐变可拖动旋转并反转', async ({ page }) => {
  await setup(page);
  await page.getByRole('button', { name: '径向', exact: true }).click();
  await value(page, '局部曝光', '1'); await value(page, '蒙版羽化', '0');
  await drag(page, [0.2, 0.4], [0.8, 0.6]);
  await expect.poll(() => red(page)).toBe(137); expect(await red(page, 0.5, 0.8)).toBe(100);
  await value(page, '蒙版角度', '90'); await expect.poll(() => red(page, 0.5, 0.8)).toBe(137); expect(await red(page, 0.75, 0.5)).toBe(100);
  await value(page, '蒙版羽化', '100'); await expect.poll(() => red(page, 0.5, 0.8)).toBeLessThan(137); expect(await red(page, 0.5, 0.8)).toBeGreaterThan(100);
  await page.getByLabel('启用蒙版', { exact: true }).uncheck(); await expect.poll(() => red(page)).toBe(100);
  await page.getByRole('button', { name: '删除蒙版 1', exact: true }).click();
  await page.getByRole('button', { name: '线性', exact: true }).click(); await value(page, '局部曝光', '1');
  await drag(page, [0.2, 0.5], [0.8, 0.5]);
  await expect(page.getByRole('spinbutton', { name: '蒙版角度数值', exact: true })).toHaveValue('90');
  await expect.poll(() => red(page, 0.1, 0.5)).toBe(137); expect(await red(page, 0.9, 0.5)).toBe(100);
  await page.getByLabel('反转蒙版', { exact: true }).check(); await expect.poll(() => red(page, 0.1, 0.5)).toBe(100); expect(await red(page, 0.9, 0.5)).toBe(137);
  await mkdir('/tmp/lrc-qa', { recursive: true }); await page.screenshot({ path: '/tmp/lrc-qa/local-masks-desktop.png' });
});

test('亮度和颜色范围按真实像素选取，颜色可从原图点击采样', async ({ page }) => {
  await setup(page, true);
  await page.getByRole('button', { name: '亮度范围', exact: true }).click();
  await value(page, '亮度下限', '40'); await value(page, '亮度上限', '70'); await value(page, '亮度过渡', '0'); await value(page, '局部曝光', '1');
  await expect.poll(() => red(page, 0.375)).toBe(206); expect(await red(page, 0.125)).toBe(50); expect(await red(page, 0.625)).toBe(150);
  await page.getByRole('button', { name: '删除蒙版 1', exact: true }).click();
  await page.getByRole('button', { name: '颜色范围', exact: true }).click(); await value(page, '颜色容差', '0'); await value(page, '颜色过渡', '0'); await value(page, '局部曝光', '1');
  const box = (await page.locator('.local-mask-overlay').boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.625, box.y + box.height * 0.5);
  await expect(page.getByLabel('蒙版采样颜色', { exact: true })).toHaveValue('#961414');
  await expect.poll(() => red(page, 0.625)).toBe(206); expect(await red(page, 0.375)).toBe(150); expect(await red(page, 0.875)).toBe(20);
  expect((await exportPixels(page, [[0.625, 0.5], [0.375, 0.5], [0.875, 0.5]])).red).toEqual([206, 150, 20]);
});

test('原图画笔在旋转裁剪后保持同一位置，导出与预览相同', async ({ page }) => {
  await setup(page); await page.getByRole('button', { name: '画笔', exact: true }).click();
  await value(page, '蒙版画笔半径', '10'); await value(page, '蒙版画笔羽化', '0'); await value(page, '局部曝光', '1');
  await drag(page, [0.25, 0.5], [0.25, 0.5]); await expect.poll(() => red(page, 0.25, 0.5)).toBe(137);
  await page.getByRole('button', { name: '完成蒙版', exact: true }).click();
  await page.getByRole('button', { name: '裁剪工具', exact: true }).click(); await page.getByRole('button', { name: '顺时针旋转', exact: true }).click();
  await expect.poll(() => preview(page).evaluate(canvas => (canvas as HTMLCanvasElement).width)).toBe(160);
  const box = (await page.locator('.image-positioner').boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.1, box.y + box.height * 0.1); await page.mouse.down(); await page.mouse.move(box.x + box.width * 0.9, box.y + box.height * 0.9, { steps: 8 }); await page.mouse.up();
  await page.getByRole('button', { name: '完成裁剪', exact: true }).click();
  await expect.poll(() => preview(page).evaluate(canvas => (canvas as HTMLCanvasElement).width)).toBeLessThan(160);
  await expect.poll(() => red(page, 0.5, 0.1875)).toBe(137); expect(await red(page, 0.5, 0.8)).toBe(100);
  const dimensions = await preview(page).evaluate(canvas => [(canvas as HTMLCanvasElement).width, (canvas as HTMLCanvasElement).height]);
  const exported = await exportPixels(page, [[0.5, 0.1875], [0.5, 0.8]]); expect([exported.width, exported.height]).toEqual(dimensions); expect(exported.red).toEqual([137, 100]);
  await page.getByRole('button', { name: '局部蒙版工具', exact: true }).click();
  await expect.poll(() => preview(page).evaluate(canvas => [(canvas as HTMLCanvasElement).width, (canvas as HTMLCanvasElement).height])).toEqual([240, 160]);
  await expect.poll(() => red(page, 0.25, 0.5)).toBe(137);
});

test('手机可触屏涂抹和擦除，显示叠加可切换，无横向溢出', async ({ page }) => {
  await setup(page); await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: '打开调整面板', exact: true }).click(); await page.getByRole('button', { name: '画笔', exact: true }).click();
  await value(page, '蒙版画笔半径', '10'); await value(page, '蒙版画笔羽化', '0'); await value(page, '局部曝光', '1');
  await page.getByRole('button', { name: '打开调整面板', exact: true }).click();
  const box = (await page.locator('.local-mask-overlay').boundingBox())!;
  await page.touchscreen.tap(box.x + box.width * 0.5, box.y + box.height * 0.5); await expect.poll(() => red(page)).toBe(137);
  await page.getByLabel('显示叠加', { exact: true }).uncheck(); await expect(page.locator('.local-mask-tint')).toHaveCount(0);
  await page.getByRole('button', { name: '打开调整面板', exact: true }).click(); await page.getByRole('button', { name: '擦除', exact: true }).click(); await page.getByRole('button', { name: '打开调整面板', exact: true }).click();
  await page.touchscreen.tap(box.x + box.width * 0.5, box.y + box.height * 0.5); await expect.poll(() => red(page)).toBe(100);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await mkdir('/tmp/lrc-qa', { recursive: true }); await page.screenshot({ path: '/tmp/lrc-qa/local-masks-mobile.png' });
});

test('浏览器真实 Canvas 中蒙版同时跟随翻转、旋转、拉直、裁剪和透视', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { renderPhoto } = await import('/src/lib/image-engine.ts');
    const { defaultEdits } = await import('/src/lib/defaults.ts');
    const { createLocalMask } = await import('/src/lib/local-masks.ts');
    const source = document.createElement('canvas'); source.width = 240; source.height = 160;
    const context = source.getContext('2d')!; context.fillStyle = 'rgb(100,100,100)'; context.fillRect(0, 0, 240, 160);
    context.fillStyle = 'rgb(100,20,20)'; context.fillRect(36, 32, 48, 48);
    const mask = { ...createLocalMask('brush'), exposure: 1, strokes: [{ id: 'one', mode: 'paint' as const, radius: 0.06, feather: 0, opacity: 100, points: [{ x: 0.25, y: 0.35 }] }] };
    const edits = { ...defaultEdits(), masks: [mask], rotation: 90, flipHorizontal: true, straighten: 12, crop: { x: 0.1, y: 0.1, width: 0.8, height: 0.8 }, perspective: { vertical: 20, horizontal: -25, aspect: 15, scale: 120, offsetX: 5, offsetY: -4 } };
    const before = renderPhoto(source, edits, { maxDimension: 0, before: true });
    const after = renderPhoto(source, edits, { maxDimension: 0 });
    const baseline = before.getContext('2d')!.getImageData(0, 0, before.width, before.height).data;
    const changed = after.getContext('2d')!.getImageData(0, 0, after.width, after.height).data;
    let modified = 0; let outsideSourceRegion = 0;
    for (let i = 0; i < changed.length; i += 4) if (changed[i] - baseline[i] > 5) {
      modified++;
      if (baseline[i + 1] > 30 || baseline[i + 2] > 30) outsideSourceRegion++;
    }
    return { width: after.width, height: after.height, modified, outsideSourceRegion };
  });
  expect(result.width).toBe(128); expect(result.height).toBe(192);
  expect(result.modified).toBeGreaterThan(100); expect(result.outsideSourceRegion).toBe(0);
});
