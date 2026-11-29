import { expect, test, type Page } from '@playwright/test';

async function openColorGrading(page: Page) {
  await page.goto('/');
  await expect(page.locator('.loading-overlay')).not.toBeVisible();
  await expect(page.locator('.filmstrip-photo')).toHaveCount(2);
  if (await page.getByRole('button', { name: '打开调整面板', exact: true }).isVisible()) {
    await page.getByRole('button', { name: '打开调整面板', exact: true }).click();
  }
  await page.getByRole('button', { name: '色彩分级', exact: true }).click();
  await expect(page.getByRole('group', { name: '中间调色轮', exact: true })).toBeVisible();
}

test('dragging the color wheel updates hue and saturation, and resetting the region clears it', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await openColorGrading(page);
  const wheel = page.getByRole('group', { name: '中间调色轮', exact: true });
  await wheel.scrollIntoViewIfNeeded();
  const area = await wheel.boundingBox();
  expect(area).not.toBeNull();
  await page.mouse.move(area!.x + area!.width * 0.5, area!.y + area!.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(area!.x + area!.width * 0.5, area!.y + area!.height * 0.868, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByRole('spinbutton', { name: '中间调分级色相数值', exact: true })).toHaveValue('90');
  await expect(page.getByRole('spinbutton', { name: '中间调分级饱和度数值', exact: true })).toHaveValue('80');
  await expect(wheel.locator('.grading-wheel-indicator')).toHaveAttribute('style', /left: 50%/);
  await page.getByRole('button', { name: '重置中间调分级', exact: true }).click();
  await expect(page.getByRole('spinbutton', { name: '中间调分级饱和度数值', exact: true })).toHaveValue('0');
  await expect(page.getByRole('spinbutton', { name: '中间调分级色相数值', exact: true })).toHaveValue('0');
  expect(errors).toEqual([]);
});

test('color-wheel keyboard controls adjust the grade without invoking photo navigation', async ({ page }) => {
  await openColorGrading(page);
  const activePhoto = await page.locator('.filmstrip-photo[aria-current="true"]').getAttribute('title');
  const wheel = page.getByRole('group', { name: '中间调色轮', exact: true });
  await wheel.focus();
  await wheel.press('ArrowRight');
  await expect(page.getByRole('spinbutton', { name: '中间调分级色相数值', exact: true })).toHaveValue('1');
  await expect(page.locator('.filmstrip-photo[aria-current="true"]')).toHaveAttribute('title', activePhoto!);
  await wheel.press('Shift+ArrowUp');
  await wheel.press('Shift+ArrowRight');
  await expect(page.getByRole('spinbutton', { name: '中间调分级饱和度数值', exact: true })).toHaveValue('10');
  await expect(page.getByRole('spinbutton', { name: '中间调分级色相数值', exact: true })).toHaveValue('11');
  await wheel.press('ArrowLeft');
  await expect(page.getByRole('spinbutton', { name: '中间调分级色相数值', exact: true })).toHaveValue('10');
  await wheel.press('Home');
  await expect(page.getByRole('spinbutton', { name: '中间调分级饱和度数值', exact: true })).toHaveValue('0');
  await expect(page.locator('.filmstrip-photo[aria-current="true"]')).toHaveAttribute('title', activePhoto!);
});

test.describe('mobile color grading', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('a touch gesture updates the wheel within the narrow adjustment drawer', async ({ page }) => {
    await openColorGrading(page);
    const wheel = page.getByRole('group', { name: '中间调色轮', exact: true });
    await wheel.scrollIntoViewIfNeeded();
    const area = await wheel.boundingBox();
    expect(area).not.toBeNull();
    await page.touchscreen.tap(area!.x + area!.width * 0.868, area!.y + area!.height * 0.5);
    await expect(page.getByRole('spinbutton', { name: '中间调分级色相数值', exact: true })).toHaveValue('0');
    await expect.poll(async () => Number(await page.getByRole('spinbutton', { name: '中间调分级饱和度数值', exact: true }).inputValue())).toBeGreaterThanOrEqual(78);
    const bounds = await page.locator('.color-grading-panel').evaluate(element => ({ scroll: element.scrollWidth, width: element.clientWidth }));
    expect(bounds.scroll).toBeLessThanOrEqual(bounds.width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await page.getByRole('spinbutton', { name: '中间调分级明亮度数值', exact: true }).fill('-15');
    await page.getByRole('spinbutton', { name: '中间调分级明亮度数值', exact: true }).press('Enter');
    await expect(page.getByRole('slider', { name: '中间调分级明亮度', exact: true })).toHaveValue('-15');
    await page.screenshot({ path: '/tmp/lrc-qa/mobile-color-grading.png' });
  });
});
