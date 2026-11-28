import { expect, test, type Page } from '@playwright/test';

async function openCatalog(page: Page) {
  await page.goto('/');
  await expect(page.locator('.loading-overlay')).not.toBeVisible();
  await expect(page.locator('.filmstrip-photo')).toHaveCount(2);
}

test('automatic adjustment remains attached to its source while image decoding is pending', async ({ page }) => {
  await page.addInitScript(() => {
    // 缩略图解码先完成；编辑器通过 decoding=async 加载的第一张图由测试主动放行。
    const descriptor = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src')!;
    const hooks = window as unknown as { __releaseImage?: () => void; __imagePending?: boolean };
    let held = false;
    Object.defineProperty(HTMLImageElement.prototype, 'src', {
      ...descriptor,
      set(this: HTMLImageElement, value: string) {
        if (this.decoding === 'async' && !held) {
          held = true;
          hooks.__imagePending = true;
          hooks.__releaseImage = () => {
            hooks.__imagePending = false;
            descriptor.set!.call(this, value);
          };
        } else descriptor.set!.call(this, value);
      },
    });
  });
  await openCatalog(page);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __imagePending?: boolean }).__imagePending)).toBe(true);
  const originalName = await page.locator('.filmstrip-photo').first().getAttribute('title');
  const nextName = await page.locator('.filmstrip-photo').nth(1).getAttribute('title');
  await page.getByRole('button', { name: '自动', exact: true }).click();
  await page.locator('.filmstrip-photo').nth(1).click();
  await expect(page.locator('.develop-workspace .breadcrumb')).toContainText(nextName!);
  await page.evaluate(() => (window as unknown as { __releaseImage: () => void }).__releaseImage());
  await expect(page.locator('.toast')).toContainText(`已自动调整「${originalName}」`);
  await expect(page.getByRole('spinbutton', { name: '曝光度数值', exact: true })).toHaveValue('0');
  await expect(page.getByRole('spinbutton', { name: '自然饱和度数值', exact: true })).toHaveValue('0');
  await page.locator('.filmstrip-photo').first().click();
  await expect(page.getByRole('spinbutton', { name: '自然饱和度数值', exact: true })).toHaveValue('12');
  await expect(page.locator('.image-positioner canvas')).toHaveAttribute('data-ready', 'true');
});

test('filtering removes invisible photos from selection, synchronization, export and deletion', async ({ page }) => {
  await openCatalog(page);
  await page.getByRole('button', { name: '图库', exact: true }).click();
  await page.locator('.photo-card-image').nth(1).click({ modifiers: ['ControlOrMeta'] });
  await expect(page.locator('.filmstrip-selected')).toHaveText('/ 已选择 2 张');
  await page.getByRole('textbox', { name: '搜索照片', exact: true }).fill('海岸');
  await expect(page.locator('.photo-card')).toHaveCount(1);
  await expect(page.locator('.library-footer')).toContainText('已选择 1 张');
  await expect(page.locator('.filmstrip-selected')).toHaveText('/ 已选择 1 张');
  await expect(page.getByRole('button', { name: '同步设置', exact: true })).toBeDisabled();
  await page.locator('.header-export').click();
  await expect(page.getByRole('button', { name: '导出 1 张照片', exact: true })).toBeVisible();
  await expect(page.locator('dialog select').first()).toHaveText('已选择的 1 张照片当前集合的全部 1 张照片');
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await page.getByRole('button', { name: '从目录移除所选照片', exact: true }).click();
  await expect(page.getByRole('button', { name: '移除 1 张照片', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await page.getByRole('button', { name: '清空搜索', exact: true }).click();
  await expect(page.locator('.filmstrip-photo')).toHaveCount(2);
  await expect(page.locator('.filmstrip-selected')).toHaveText('/ 已选择 1 张');
});

test('negative numbers can be typed character by character and survive blur', async ({ page }) => {
  await openCatalog(page);
  const exposure = page.getByRole('spinbutton', { name: '曝光度数值', exact: true });
  await exposure.focus();
  await exposure.press('ControlOrMeta+A');
  await exposure.pressSequentially('-1');
  await expect(exposure).toHaveValue('-1');
  await exposure.press('Tab');
  await expect(exposure).toHaveValue('-1');
  await expect(page.getByRole('slider', { name: '曝光度', exact: true })).toHaveValue('-1');
  const highlights = page.getByRole('spinbutton', { name: '高光数值', exact: true });
  await highlights.focus();
  await highlights.press('ControlOrMeta+A');
  await highlights.pressSequentially('-35');
  await highlights.press('Enter');
  await expect(highlights).toHaveValue('-35');
  await expect(page.getByRole('slider', { name: '高光', exact: true })).toHaveValue('-35');
});

test('resetting a draft crop restores the full image before finishing the tool', async ({ page }) => {
  await openCatalog(page);
  await expect(page.locator('.image-positioner canvas')).toHaveAttribute('data-ready', 'true');
  const originalSize = await page.locator('.image-positioner canvas').evaluate((element) => {
    const canvas = element as HTMLCanvasElement;
    return { width: canvas.width, height: canvas.height };
  });
  await page.getByRole('button', { name: '裁剪工具', exact: true }).click();
  const area = await page.locator('.image-positioner').boundingBox();
  expect(area).not.toBeNull();
  await page.mouse.move(area!.x + area!.width * 0.2, area!.y + area!.height * 0.2);
  await page.mouse.down();
  await page.mouse.move(area!.x + area!.width * 0.7, area!.y + area!.height * 0.7, { steps: 5 });
  await page.mouse.up();
  await expect.poll(() => page.locator('.crop-outline').evaluate(element => Number.parseFloat((element as HTMLElement).style.width))).toBeCloseTo(50, 0);
  await page.getByRole('button', { name: '重置', exact: true }).click();
  await expect(page.locator('.crop-outline')).toHaveAttribute('style', /inset: 0px/);
  await page.getByRole('button', { name: '完成裁剪', exact: true }).click();
  await expect(page.locator('.image-positioner canvas')).toHaveAttribute('data-ready', 'true');
  await expect.poll(() => page.locator('.image-positioner canvas').evaluate((element) => {
    const canvas = element as HTMLCanvasElement;
    return { width: canvas.width, height: canvas.height };
  })).toEqual(originalSize);
});

test('an unreadable photo clears the previous histogram and selecting a healthy photo recovers', async ({ page }) => {
  await page.addInitScript(() => {
    const descriptor = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src')!;
    const sources: string[] = [];
    let brokenUrl = '';
    Object.defineProperty(HTMLImageElement.prototype, 'src', {
      ...descriptor,
      set(this: HTMLImageElement, value: string) {
        if (this.decoding === 'async' && !sources.includes(value)) {
          sources.push(value);
          if (sources.length === 2) brokenUrl = value;
        }
        descriptor.set!.call(this, value === brokenUrl ? 'data:image/png;base64,aW52YWxpZA==' : value);
      },
    });
  });
  await openCatalog(page);
  await expect(page.locator('.image-positioner canvas')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('.histogram path')).toHaveCount(3);
  await page.locator('.filmstrip-photo').nth(1).click();
  await expect(page.locator('.image-positioner .image-error')).toContainText('无法显示照片');
  await expect(page.locator('.histogram path')).toHaveCount(0);
  await page.locator('.filmstrip-photo').first().click();
  await expect(page.locator('.image-positioner .image-error')).toHaveCount(0);
  await expect(page.locator('.image-positioner canvas')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('.histogram path')).toHaveCount(3);
});
