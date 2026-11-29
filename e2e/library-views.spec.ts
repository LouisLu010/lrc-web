import { expect, test, type Locator, type Page } from '@playwright/test';

const photoNames = ['compare-a.png', 'compare-b.png', 'compare-c.png'];

async function preparePhotos(page: Page) {
  await page.goto('/');
  await expect(page.locator('.loading-overlay')).not.toBeVisible();
  const files = await page.evaluate((names) => names.map((name, index) => {
    const canvas = document.createElement('canvas');
    canvas.width = 240; canvas.height = 160;
    const context = canvas.getContext('2d')!;
    context.fillStyle = ['#526a87', '#8a7052', '#638770'][index];
    context.fillRect(0, 0, 240, 160);
    for (let x = 0; x < 240; x += 20) {
      context.fillStyle = `rgba(255,255,255,${0.1 + (x % 60) / 100})`;
      context.fillRect(x, 30, 8, 100);
    }
    return { name, data: canvas.toDataURL('image/png').split(',')[1] };
  }), photoNames);
  await page.getByRole('button', { name: '添加更多照片', exact: true }).click();
  await page.getByTestId('import-files').setInputFiles(files.map(({ name, data }) => ({ name, mimeType: 'image/png', buffer: Buffer.from(data, 'base64') })));
  await expect(page.getByRole('dialog', { name: '导入照片', exact: true })).not.toBeVisible();
  await expect(page.locator('.save-status')).toHaveText('已保存到本地');
  await page.getByRole('textbox', { name: '搜索照片', exact: true }).fill('compare-');
  await page.getByRole('combobox', { name: '照片排序', exact: true }).selectOption('name');
  await expect(page.locator('.photo-card')).toHaveCount(3);
  await page.getByRole('button', { name: '查看 compare-a.png', exact: true }).click();
  await page.getByRole('button', { name: '全选', exact: true }).click();
}

async function viewState(view: Locator) {
  return view.evaluate(element => ({
    id: element.getAttribute('data-photo-id'),
    zoom: element.getAttribute('data-zoom'),
    x: element.getAttribute('data-pan-x'),
    y: element.getAttribute('data-pan-y'),
  }));
}

async function pan(page: Page, viewport: Locator, dx = -64, dy = -32) {
  const box = (await viewport.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + dx, box.y + box.height / 2 + dy, { steps: 8 });
  await page.mouse.up();
}

test('compare keeps a candidate pool, synchronizes zoom and pan, and targets the active photo', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await preparePhotos(page);
  await page.keyboard.press('c');
  const selected = page.getByTestId('compare-select');
  const candidate = page.getByTestId('compare-candidate');
  const selectedViewport = selected.getByTestId('photo-viewport');
  const candidateViewport = candidate.getByTestId('photo-viewport');
  await expect(selected).toContainText('compare-a.png');
  await expect(candidate).toContainText('compare-b.png');
  await expect(page.locator('.filmstrip-photo.selected')).toHaveCount(2);
  await expect(selected.locator('canvas')).toHaveAttribute('data-ready', 'true');
  await expect(candidate.locator('canvas')).toHaveAttribute('data-ready', 'true');
  await page.getByRole('combobox', { name: '选定照片缩放', exact: true }).selectOption('2');
  await expect(candidateViewport).toHaveAttribute('data-zoom', '2');
  await pan(page, selectedViewport);
  const locked = await viewState(selectedViewport);
  expect(Number(locked.x)).not.toBe(0);
  expect(await viewState(candidateViewport)).toMatchObject({ zoom: locked.zoom, x: locked.x, y: locked.y });

  await page.getByRole('button', { name: '锁定缩放与平移', exact: true }).click();
  await expect(page.getByRole('button', { name: '锁定缩放与平移', exact: true })).toHaveAttribute('aria-pressed', 'false');
  await page.getByRole('combobox', { name: '候选照片缩放', exact: true }).selectOption('3');
  await pan(page, candidateViewport, 48, 25);
  expect(await viewState(selectedViewport)).toEqual(locked);
  await page.getByRole('button', { name: '同步缩放与平移', exact: true }).click();
  const synced = await viewState(candidateViewport);
  expect(await viewState(selectedViewport)).toMatchObject({ zoom: synced.zoom, x: synced.x, y: synced.y });

  await page.getByRole('button', { name: '下一张候选', exact: true }).click();
  await expect(selected).toContainText('compare-a.png');
  await expect(candidate).toContainText('compare-c.png');
  await page.getByRole('button', { name: '交换选定与候选', exact: true }).click();
  await expect(selected).toContainText('compare-c.png');
  await expect(candidate).toContainText('compare-a.png');
  await page.getByRole('button', { name: '提升候选为选定', exact: true }).click();
  await expect(selected).toContainText('compare-a.png');
  await expect(candidate).toContainText('compare-b.png');
  await page.getByRole('button', { name: '激活候选照片', exact: true }).click();
  await page.keyboard.press('Control+4');
  await expect(candidate.getByLabel('0 星评级', { exact: true })).toBeVisible();
  await page.keyboard.press('Alt+g');
  await expect(candidate).toBeVisible();
  await page.keyboard.press('5');
  await expect(candidate.getByLabel('5 星评级', { exact: true })).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(candidate).toContainText('compare-c.png');
  await expect(selected).toContainText('compare-a.png');
  await expect(page.locator('.filmstrip-photo.selected')).toHaveCount(2);
  await page.locator('.header-export').click();
  await expect(page.getByRole('button', { name: '导出 2 张照片', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '关闭对话框', exact: true }).click();
  await page.keyboard.press('g');
  await expect(page.locator('.photo-card')).toHaveCount(3);
  await expect(page.locator('.save-status')).toHaveText('已保存到本地');
  await page.reload();
  await expect(page.locator('.loading-overlay')).not.toBeVisible();
  await page.keyboard.press('g');
  await expect(page.locator('.photo-card').filter({ has: page.getByRole('button', { name: '查看 compare-b.png', exact: true }) }).getByLabel('5 星评级', { exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test('survey deselects without deleting photos and survives an empty selection', async ({ page }) => {
  await preparePhotos(page);
  await page.keyboard.press('n');
  await expect(page.getByTestId('survey-item')).toHaveCount(3);
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('survey-item')).toHaveCount(3);
  await expect(page.locator('.filmstrip-photo.selected')).toHaveCount(3);
  await page.getByRole('button', { name: '从筛选视图移除 compare-b.png', exact: true }).click();
  await expect(page.getByTestId('survey-item')).toHaveCount(2);
  await expect(page.locator('.filmstrip-photo')).toHaveCount(3);
  await expect(page.locator('.filmstrip-photo.selected')).toHaveCount(2);
  await page.getByRole('button', { name: '从筛选视图移除 compare-a.png', exact: true }).click();
  await page.getByRole('button', { name: '从筛选视图移除 compare-c.png', exact: true }).click();
  await expect(page.getByTestId('survey-item')).toHaveCount(0);
  await expect(page.locator('.filmstrip-photo')).toHaveCount(3);
  await expect(page.locator('.filmstrip-photo.selected')).toHaveCount(0);
  await page.keyboard.press('g');
  await expect(page.locator('.photo-card')).toHaveCount(3);
  await page.getByRole('button', { name: '查看 compare-b.png', exact: true }).click();
  await page.keyboard.press('e');
  await expect(page.getByTestId('photo-viewport')).toHaveCount(1);
  await page.getByRole('combobox', { name: '单张照片缩放', exact: true }).selectOption('2');
  await pan(page, page.getByTestId('photo-viewport'));
  expect(Number((await viewState(page.getByTestId('photo-viewport'))).x)).not.toBe(0);
  await page.keyboard.press('g');
  await page.getByRole('textbox', { name: '搜索照片', exact: true }).fill('missing-file');
  await page.keyboard.press('Tab');
  await page.keyboard.press('c');
  await expect(page.getByTestId('compare-select')).toHaveCount(0);
  await expect(page.locator('.library-workspace')).toContainText('照片');
});

test('develop panning resets for tools and leaves crop geometry usable', async ({ page }) => {
  await preparePhotos(page);
  await page.getByRole('button', { name: '查看 compare-a.png', exact: true }).dblclick();
  await page.getByRole('button', { name: '放大照片', exact: true }).click();
  await page.getByRole('button', { name: '放大照片', exact: true }).click();
  await expect(page.locator('.image-positioner')).toHaveAttribute('data-zoom', '2');
  await pan(page, page.locator('.photo-stage'));
  expect(Number((await viewState(page.locator('.image-positioner'))).x)).not.toBe(0);
  await page.getByRole('button', { name: '裁剪工具', exact: true }).click();
  await expect(page.locator('.image-positioner')).toHaveAttribute('data-zoom', '1');
  await expect(page.locator('.image-positioner')).toHaveAttribute('data-pan-x', '0');
  await page.getByRole('combobox', { name: '裁剪宽高比', exact: true }).selectOption('1');
  const box = (await page.locator('.image-positioner').boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.1, box.y + box.height * 0.1);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.7, { steps: 6 });
  await page.mouse.up();
  await page.getByRole('button', { name: '完成裁剪', exact: true }).click();
  await expect.poll(() => page.locator('.image-positioner canvas').evaluate(element => {
    const canvas = element as HTMLCanvasElement;
    return canvas.width / canvas.height;
  })).toBe(1);
  expect(await page.locator('.image-positioner canvas').evaluate(element => (element as HTMLCanvasElement).width)).toBeLessThan(240);
});

test('comparison repairs its selection when filters hide photos', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await preparePhotos(page);
  await page.keyboard.press('c');
  await page.getByTestId('compare-candidate').getByRole('button', { name: '评为 5 星', exact: true }).click();
  await page.getByRole('combobox', { name: '评级筛选', exact: true }).selectOption('5');
  await expect(page.getByTestId('compare-select')).toContainText('compare-b.png');
  await expect(page.getByTestId('compare-candidate')).toHaveCount(0);
  await expect(page.locator('.filmstrip-photo.selected')).toHaveCount(1);
  await page.getByRole('combobox', { name: '评级筛选', exact: true }).selectOption('0');
  await expect(page.getByTestId('compare-select')).toContainText('compare-b.png');
  await expect(page.getByTestId('compare-candidate')).toHaveCount(1);
  await expect(page.locator('.filmstrip-photo.selected')).toHaveCount(2);
  await page.getByRole('combobox', { name: '评级筛选', exact: true }).selectOption('5');
  await expect(page.locator('.filmstrip-photo.selected')).toHaveCount(1);
  await page.getByRole('button', { name: '从目录移除所选照片', exact: true }).click();
  await page.getByRole('button', { name: '移除 1 张照片', exact: true }).click();
  await expect(page.getByTestId('compare-select')).toHaveCount(0);
  await page.getByRole('combobox', { name: '评级筛选', exact: true }).selectOption('0');
  await page.getByRole('button', { name: '网格视图', exact: true }).click();
  await expect(page.locator('.photo-card')).toHaveCount(2);
  await expect(page.locator('.save-status')).toHaveText('已保存到本地');
  expect(errors).toEqual([]);
});

test('mobile compare and survey fit the viewport and support touch panning', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  try {
    await preparePhotos(page);
    await page.getByRole('button', { name: '比较视图', exact: true }).tap();
    const selectedViewport = page.getByTestId('compare-select').getByTestId('photo-viewport');
    const candidateViewport = page.getByTestId('compare-candidate').getByTestId('photo-viewport');
    const color = page.getByRole('combobox', { name: '选定照片颜色标签', exact: true });
    await expect(color).toHaveValue('none');
    await color.selectOption('blue');
    await expect(color).toHaveValue('blue');
    await color.selectOption('none');
    await expect(color).toHaveValue('none');
    await page.getByRole('combobox', { name: '选定照片缩放', exact: true }).selectOption('2');
    await expect(candidateViewport).toHaveAttribute('data-zoom', '2');
    const box = (await selectedViewport.boundingBox())!;
    const session = await context.newCDPSession(page);
    const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
    await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: point.x - 40, y: point.y - 20 }] });
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await session.detach();
    const moved = await viewState(selectedViewport);
    expect(Number(moved.x)).not.toBe(0);
    expect(await viewState(candidateViewport)).toMatchObject({ x: moved.x, y: moved.y });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await page.screenshot({ path: '/tmp/lrc-qa/library-compare-mobile.png' });
    await page.getByRole('button', { name: '筛选视图', exact: true }).tap();
    await expect(page.getByTestId('survey-item')).toHaveCount(2);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await page.getByTestId('survey-item').first().getByRole('button', { name: '评为 4 星', exact: true }).tap();
    await expect(page.getByTestId('survey-item').first().getByLabel('4 星评级', { exact: true })).toBeVisible();
    await page.screenshot({ path: '/tmp/lrc-qa/library-survey-mobile.png' });
  } finally { await context.close(); }
});
