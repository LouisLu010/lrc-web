import { expect, test, type Page } from '@playwright/test';
import { mkdir, readFile } from 'node:fs/promises';

const screenshotDirectory = '/tmp/lrc-qa';

async function openModule(page: Page, name: string) {
  await page.locator('.module-navigation').getByRole('button', { name, exact: true }).click();
  await expect(page.locator('.publication-workspace')).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveTitle('Classic — Web 暗房');
  await expect(page.locator('.filmstrip-photo')).toHaveCount(2);
  await expect(page.locator('.loading-overlay')).toHaveCount(0);
});

test('画册可改标题、调整布局与页序，并打印全部编辑后照片', async ({ page }) => {
  await mkdir(screenshotDirectory, { recursive: true });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.getByRole('spinbutton', { name: '曝光度数值', exact: true }).fill('0.6');
  await openModule(page, '画册');
  await page.getByLabel('作品标题').fill('山海之间');
  await expect(page.locator('.publication-paper h2')).toHaveText('山海之间');
  await expect(page.locator('.publication-page-controls')).toContainText('第 1 页 / 共 2 页');
  await page.getByRole('button', { name: '下一页', exact: true }).click();
  const secondName = await page.locator('.publication-paper canvas').getAttribute('aria-label');
  await page.getByRole('button', { name: '前移', exact: true }).click();
  await expect(page.locator('.publication-page-controls')).toContainText('第 1 页 / 共 2 页');
  await expect(page.locator('.publication-paper canvas')).toHaveAttribute('aria-label', secondName!);

  await page.getByLabel('每页照片数量').selectOption('2');
  await expect(page.locator('.publication-page-controls')).toContainText('共 1 页');
  await expect(page.locator('.publication-paper canvas')).toHaveCount(2);
  await page.getByLabel('每页照片数量').selectOption('1');
  await expect(page.locator('.publication-paper canvas[data-ready="true"]')).toHaveCount(1);
  await page.screenshot({ path: `${screenshotDirectory}/publication-book.png` });

  await page.evaluate(() => {
    const target = window as Window & { printCalls: number };
    target.printCalls = 0;
    window.print = () => { target.printCalls += 1; };
  });
  await page.getByRole('button', { name: '打印 / 保存 PDF', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as Window & { printCalls: number }).printCalls)).toBe(1);
  await expect(page.locator('.publication-print-page')).toHaveCount(2);
  await expect(page.locator('.publication-print-root img')).toHaveCount(2);
  const printedImages = await page.locator('.publication-print-root img').evaluateAll((images) => images.map((image) => ({ source: (image as HTMLImageElement).src, width: (image as HTMLImageElement).naturalWidth })));
  expect(printedImages.every((image) => image.source.startsWith('data:image/jpeg;base64,') && image.width > 1000)).toBe(true);
  const brightness = await page.evaluate(async (source) => {
    async function average(url: string) {
      const image = new Image();
      image.src = url;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = 100;
      canvas.height = 100;
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0, 100, 100);
      const pixels = context.getImageData(0, 0, 100, 100).data;
      let total = 0;
      for (let index = 0; index < pixels.length; index += 4) total += (pixels[index] + pixels[index + 1] + pixels[index + 2]) / 3;
      return total / 10000;
    }
    return { original: await average('/samples/alpine.jpg'), printed: await average(source) };
  }, printedImages[0].source);
  expect(brightness.printed).toBeGreaterThan(brightness.original + 5);
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('.app-shell')).not.toBeVisible();
  await expect(page.locator('.publication-print-root')).toBeVisible();
  await page.screenshot({ path: `${screenshotDirectory}/publication-print.png`, fullPage: true });
  await page.emulateMedia({ media: 'screen' });
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  await expect(page.locator('.publication-print-root')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('联系表的列数与纸张设置反映到预览和打印内容', async ({ page }) => {
  await openModule(page, '打印');
  await page.getByLabel('打印列数').selectOption('2');
  await page.getByLabel('纸张大小').selectOption('Letter');
  await page.getByLabel('显示照片文件名').check();
  await expect(page.locator('.publication-paper figcaption')).toHaveCount(2);
  const gridColumns = await page.locator('.publication-photo-grid').evaluate((element) => getComputedStyle(element).gridTemplateColumns.split(' ').length);
  expect(gridColumns).toBe(2);
  await expect(page.locator('.publication-paper footer')).toContainText('Letter');
  await page.evaluate(() => { window.print = () => undefined; });
  await page.getByRole('button', { name: '打印 / 保存 PDF', exact: true }).click();
  await expect(page.locator('.publication-print-page')).toHaveCount(1);
  await expect(page.locator('.publication-print-root img')).toHaveCount(2);
  await expect(page.locator('.publication-print-root figcaption')).toHaveCount(2);
  const style = await page.locator('.publication-print-root style').textContent();
  expect(style).toContain('Letter portrait');
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
});

test('幻灯片按所选间隔播放、暂停，并支持手动切换', async ({ page }) => {
  await openModule(page, '幻灯片');
  await page.getByLabel('幻灯片间隔').selectOption('2');
  const before = await page.locator('.publication-slide-stage canvas').getAttribute('aria-label');
  await page.getByRole('button', { name: '开始放映', exact: true }).click();
  await expect(page.getByRole('button', { name: '暂停放映', exact: true })).toBeVisible();
  await expect(page.locator('.publication-slide-stage canvas')).not.toHaveAttribute('aria-label', before!, { timeout: 4000 });
  await page.getByRole('button', { name: '暂停放映', exact: true }).click();
  const paused = await page.locator('.publication-slide-stage canvas').getAttribute('aria-label');
  await page.waitForTimeout(2300);
  await expect(page.locator('.publication-slide-stage canvas')).toHaveAttribute('aria-label', paused!);
  await page.getByRole('button', { name: '下一张幻灯片', exact: true }).click();
  await expect(page.locator('.publication-slide-stage canvas')).not.toHaveAttribute('aria-label', paused!);
  await page.getByLabel('幻灯片间隔').selectOption('6');
  await expect(page.getByLabel('幻灯片间隔')).toHaveValue('6');
  await page.getByRole('button', { name: '全屏放映', exact: true }).click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement?.classList.contains('publication-slideshow'))).toBe(true);
  await page.getByRole('button', { name: '退出全屏', exact: true }).click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement === null)).toBe(true);
});

test('Web 画廊导出可离线浏览的图片与安全标题', async ({ page, browser }) => {
  await mkdir(screenshotDirectory, { recursive: true });
  await openModule(page, 'Web');
  const title = '<img src=x onerror="window.injected=1"> 旅行';
  await page.getByLabel('作品标题').fill(title);
  await page.getByLabel('画廊主题').selectOption('light');
  await expect(page.locator('.publication-gallery')).toHaveClass(/gallery-light/);
  await expect(page.locator('.publication-gallery h1')).toHaveText(title);
  await page.locator('.publication-gallery-grid button').first().click();
  await expect(page.locator('.publication-gallery-dialog')).toBeVisible();
  await page.locator('.publication-gallery-dialog').getByRole('button', { name: '关闭', exact: true }).click();
  await expect(page.locator('.publication-gallery-dialog')).not.toBeVisible();
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出 Web 画廊', exact: true }).click();
  const download = await downloadPromise;
  const html = await readFile((await download.path())!, 'utf8');
  expect(html).toContain('data:image/jpeg;base64,');
  expect(html).not.toContain('<img src=x onerror=');
  const context = await browser.newContext({ offline: true });
  const gallery = await context.newPage();
  const errors: string[] = [];
  gallery.on('pageerror', (error) => errors.push(error.message));
  await gallery.setContent(html);
  await expect(gallery.getByRole('heading', { level: 1 })).toHaveText(title);
  await expect(gallery.locator('figure img')).toHaveCount(2);
  expect(await gallery.locator('figure img').evaluateAll((images) => images.every((image) => (image as HTMLImageElement).naturalWidth > 0))).toBe(true);
  await gallery.locator('button.photo').first().click();
  await expect(gallery.locator('dialog')).toBeVisible();
  await gallery.getByRole('button', { name: '关闭', exact: true }).click();
  await expect(gallery.locator('dialog')).not.toBeVisible();
  expect(await gallery.evaluate(() => (window as Window & { injected?: number }).injected)).toBeUndefined();
  expect(errors).toEqual([]);
  await gallery.screenshot({ path: `${screenshotDirectory}/publication-gallery-offline.png`, fullPage: true });
  await context.close();
});

test('手机上所有发布模块没有横向溢出，设置可滚动到达', async ({ page }) => {
  await mkdir(screenshotDirectory, { recursive: true });
  await page.setViewportSize({ width: 390, height: 844 });
  for (const name of ['画册', '幻灯片', '打印', 'Web']) {
    await openModule(page, name);
    const width = await page.evaluate(() => ({ document: document.documentElement.scrollWidth, viewport: window.innerWidth }));
    expect(width.document).toBeLessThanOrEqual(width.viewport);
    const workspace = page.locator('.publication-workspace');
    const dimensions = await workspace.evaluate((element) => ({ client: element.clientWidth, scroll: element.scrollWidth }));
    expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.client + 1);
    await page.locator('.publication-output .button').scrollIntoViewIfNeeded();
    await expect(page.locator('.publication-output .button')).toBeVisible();
    await workspace.evaluate((element) => { element.scrollTop = 0; });
    if (name === '打印') {
      const layout = await page.locator('.publication-paper-stage').evaluate((element) => ({ available: element.clientHeight, content: element.scrollHeight }));
      expect(layout.content).toBeLessThanOrEqual(layout.available + 1);
    }
    await page.screenshot({ path: `${screenshotDirectory}/publication-mobile-${name === 'Web' ? 'web' : name === '画册' ? 'book' : name === '打印' ? 'print' : 'slideshow'}.png` });
  }
});

