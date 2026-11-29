import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

async function ready(page: Page) {
  await page.goto('/');
  await expect(page.locator('.loading-overlay')).not.toBeVisible();
  await expect(page.locator('.filmstrip-photo')).toHaveCount(2);
  await expect(page.locator('.image-positioner canvas')).toHaveAttribute('data-ready', 'true');
}
async function saved(page: Page) { await expect(page.locator('.save-status')).toHaveText('已保存到本地'); }
function openCollection(page: Page, name: string) { return page.getByRole('button', { name: `打开智能收藏夹 ${name}`, exact: true }); }
async function createDialog(page: Page, name: string) {
  await page.getByRole('button', { name: '新建智能收藏夹', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '新建智能收藏夹', exact: true });
  await dialog.getByRole('textbox', { name: '智能收藏夹名称', exact: true }).fill(name);
  return dialog;
}
async function allPhotos(page: Page) { await page.locator('.sidebar').getByRole('button', { name: /^所有照片/ }).click(); }

test('smart collection membership responds to ratings and survives edits, reload, and removal', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await ready(page);
  const dialog = await createDialog(page, '四星精选');
  await expect(dialog.getByTestId('smart-match-count')).toHaveText('当前匹配 0 张照片');
  await dialog.getByRole('button', { name: '创建智能收藏夹', exact: true }).click();
  await expect(page.locator('.filmstrip-photo')).toHaveCount(0);
  await allPhotos(page);
  await page.locator('.photo-card').first().getByRole('button', { name: '评为 4 星', exact: true }).click();
  await expect(openCollection(page, '四星精选').locator('small')).toHaveText('1');
  await page.locator('.photo-card').nth(1).getByRole('button', { name: '评为 5 星', exact: true }).click();
  await expect(openCollection(page, '四星精选').locator('small')).toHaveText('2');
  await openCollection(page, '四星精选').click();
  await expect(page.locator('.photo-card')).toHaveCount(2);
  await page.locator('.photo-card').first().getByRole('button', { name: '评为 1 星', exact: true }).click();
  await expect(page.locator('.photo-card')).toHaveCount(1);
  await expect(page.locator('.filmstrip-photo')).toHaveCount(1);
  await expect(page.locator('.filmstrip-photo').first()).toHaveAttribute('aria-label', '切换到 海岸 · 午后.jpg');
  await saved(page);
  await page.reload();
  await expect(page.locator('.loading-overlay')).not.toBeVisible();
  await openCollection(page, '四星精选').click();
  await expect(page.locator('.filmstrip-photo')).toHaveCount(1);
  await page.getByRole('button', { name: '编辑智能收藏夹 四星精选', exact: true }).click();
  const editing = page.getByRole('dialog', { name: '编辑智能收藏夹', exact: true });
  await expect(editing.getByLabel('条件 1 取值', { exact: true })).toHaveValue('4');
  await editing.getByRole('textbox', { name: '智能收藏夹名称', exact: true }).fill('不会保存');
  await editing.getByRole('button', { name: '取消', exact: true }).click();
  await expect(openCollection(page, '四星精选')).toBeVisible();
  await expect(openCollection(page, '不会保存')).toHaveCount(0);
  await page.getByRole('button', { name: '编辑智能收藏夹 四星精选', exact: true }).click();
  await editing.getByRole('textbox', { name: '智能收藏夹名称', exact: true }).fill('五星精选');
  await editing.getByLabel('条件 1 取值', { exact: true }).fill('5');
  await editing.getByRole('button', { name: '保存智能收藏夹', exact: true }).click();
  await expect(openCollection(page, '四星精选')).toHaveCount(0);
  await expect(openCollection(page, '五星精选').locator('small')).toHaveText('1');
  await page.getByRole('button', { name: '删除智能收藏夹 五星精选', exact: true }).click();
  await page.getByRole('dialog', { name: '删除智能收藏夹', exact: true }).getByRole('button', { name: '取消', exact: true }).click();
  await expect(openCollection(page, '五星精选')).toBeVisible();
  await page.getByRole('button', { name: '删除智能收藏夹 五星精选', exact: true }).click();
  await page.getByRole('button', { name: '确认删除智能收藏夹', exact: true }).click();
  await expect(openCollection(page, '五星精选')).toHaveCount(0);
  await expect(page.locator('.filmstrip-photo')).toHaveCount(2);
  await saved(page);
  await page.reload();
  await expect(page.locator('.loading-overlay')).not.toBeVisible();
  await expect(openCollection(page, '五星精选')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('rule builder previews all, any, none, and dates, and rejects incomplete conditions', async ({ page }) => {
  await ready(page);
  const dialog = await createDialog(page, '条件预览');
  await dialog.getByRole('button', { name: '添加条件', exact: true }).click();
  await dialog.getByLabel('条件 2 字段', { exact: true }).selectOption('name');
  await expect(dialog.getByRole('button', { name: '创建智能收藏夹', exact: true })).toBeDisabled();
  await dialog.getByLabel('条件 2 取值', { exact: true }).fill('海岸');
  await expect(dialog.getByTestId('smart-match-count')).toHaveText('当前匹配 0 张照片');
  await dialog.getByLabel('智能收藏夹匹配方式', { exact: true }).selectOption('any');
  await expect(dialog.getByTestId('smart-match-count')).toHaveText('当前匹配 1 张照片');
  await dialog.getByLabel('智能收藏夹匹配方式', { exact: true }).selectOption('none');
  await expect(dialog.getByTestId('smart-match-count')).toHaveText('当前匹配 1 张照片');
  await dialog.getByRole('button', { name: '删除条件 2', exact: true }).click();
  await dialog.getByLabel('智能收藏夹匹配方式', { exact: true }).selectOption('all');
  await dialog.getByLabel('条件 1 字段', { exact: true }).selectOption('importedAt');
  const today = await page.evaluate(() => new Date().toISOString().slice(0, 10));
  await dialog.getByLabel('条件 1 日期', { exact: true }).fill(today);
  await dialog.getByLabel('条件 1 结束日期', { exact: true }).fill('2000-01-01');
  await expect(dialog.getByRole('alert')).toContainText('不能早于开始日期');
  await expect(dialog.getByRole('button', { name: '创建智能收藏夹', exact: true })).toBeDisabled();
  await dialog.getByLabel('条件 1 结束日期', { exact: true }).fill(today);
  await expect(dialog.getByTestId('smart-match-count')).toHaveText('当前匹配 2 张照片');
  await dialog.getByLabel('条件 1 字段', { exact: true }).selectOption('capturedAt');
  await dialog.getByLabel('条件 1 比较', { exact: true }).selectOption('onOrBefore');
  await dialog.getByLabel('条件 1 日期', { exact: true }).fill(today);
  await expect(dialog.getByTestId('smart-match-count')).toHaveText('当前匹配 0 张照片');
  await dialog.getByRole('button', { name: '删除条件 1', exact: true }).click();
  await dialog.getByLabel('智能收藏夹匹配方式', { exact: true }).selectOption('none');
  await expect(dialog.getByTestId('smart-match-count')).toHaveText('请完善条件后预览');
  await expect(dialog.getByRole('button', { name: '创建智能收藏夹', exact: true })).toBeDisabled();
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  await expect(openCollection(page, '条件预览')).toHaveCount(0);
});

test('imported matches and smart rules survive a real catalog ZIP restore in a fresh browser', async ({ page, browser }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await ready(page);
  const dialog = await createDialog(page, '自动收集导入');
  await dialog.getByLabel('条件 1 字段', { exact: true }).selectOption('name');
  await dialog.getByLabel('条件 1 取值', { exact: true }).fill('SMART-IMPORT');
  await dialog.getByRole('button', { name: '创建智能收藏夹', exact: true }).click();
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas'); canvas.width = 80; canvas.height = 60;
    const context = canvas.getContext('2d')!; context.fillStyle = '#3d725b'; context.fillRect(0, 0, 80, 60); context.fillStyle = '#d9aa67'; context.fillRect(10, 10, 30, 20);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  await page.getByRole('button', { name: '添加更多照片', exact: true }).click();
  await page.getByTestId('import-files').setInputFiles({ name: 'smart-import-scene.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await expect(page.getByRole('dialog', { name: '导入照片', exact: true })).not.toBeVisible();
  await expect(openCollection(page, '自动收集导入').locator('small')).toHaveText('1');
  await openCollection(page, '自动收集导入').click();
  await expect(page.locator('.photo-card')).toHaveCount(1);
  await page.locator('.photo-card').getByRole('button', { name: '评为 4 星', exact: true }).click();
  await page.getByRole('button', { name: '编辑智能收藏夹 自动收集导入', exact: true }).click();
  const editing = page.getByRole('dialog', { name: '编辑智能收藏夹', exact: true });
  await editing.getByRole('button', { name: '添加条件', exact: true }).click();
  await expect(editing.getByTestId('smart-match-count')).toHaveText('当前匹配 1 张照片');
  await editing.getByRole('button', { name: '保存智能收藏夹', exact: true }).click();
  await saved(page);
  await page.getByRole('button', { name: '目录备份与恢复', exact: true }).click();
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: '下载目录备份', exact: true }).click();
  const zip = await readFile((await (await downloading).path())!);
  await page.getByRole('button', { name: '完成', exact: true }).click();
  const context = await browser.newContext({ baseURL: new URL(page.url()).origin, viewport: { width: 1536, height: 1024 } });
  const restored = await context.newPage(); restored.on('pageerror', error => errors.push(error.message));
  try {
    await ready(restored);
    await restored.getByRole('button', { name: '目录备份与恢复', exact: true }).click();
    await restored.getByTestId('catalog-restore-file').setInputFiles({ name: 'smart-catalog.zip', mimeType: 'application/zip', buffer: zip });
    await expect(restored.locator('.catalog-success')).toContainText('已恢复 3 张照片和 2 个收藏夹');
    await restored.getByRole('button', { name: '完成', exact: true }).click();
    await restored.getByRole('navigation', { name: '工作模块' }).getByRole('button', { name: '图库', exact: true }).click();
    await openCollection(restored, '自动收集导入').click();
    await expect(restored.locator('.photo-card')).toHaveCount(1);
    await expect(restored.locator('.filmstrip-photo')).toHaveAttribute('aria-label', '切换到 smart-import-scene.png');
    await restored.getByRole('button', { name: '编辑智能收藏夹 自动收集导入', exact: true }).click();
    const restoredDialog = restored.getByRole('dialog', { name: '编辑智能收藏夹', exact: true });
    await expect(restoredDialog.getByTestId('smart-collection-rule')).toHaveCount(2);
    await expect(restoredDialog.getByLabel('条件 1 取值', { exact: true })).toHaveValue('SMART-IMPORT');
    await expect(restoredDialog.getByLabel('条件 2 取值', { exact: true })).toHaveValue('4');
    await restoredDialog.getByRole('button', { name: '取消', exact: true }).click();
    await restored.locator('.photo-card').getByRole('button', { name: '评为 1 星', exact: true }).click();
    await expect(restored.locator('.photo-card')).toHaveCount(0);
    await expect(openCollection(restored, '自动收集导入').locator('small')).toHaveText('0');
    await allPhotos(restored);
    await expect(restored.locator('.filmstrip-photo')).toHaveCount(5);
    await saved(restored);
    await restored.reload();
    await expect(restored.locator('.loading-overlay')).not.toBeVisible();
    await openCollection(restored, '自动收集导入').click();
    await expect(restored.locator('.filmstrip-photo')).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally { await context.close(); }
});

test('mobile rule editing fits the viewport and works from the directory drawer', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await ready(page);
  await page.getByRole('button', { name: '打开目录面板', exact: true }).click();
  const dialog = await createDialog(page, '手机海岸');
  await dialog.getByLabel('条件 1 字段', { exact: true }).selectOption('name');
  await dialog.getByLabel('条件 1 取值', { exact: true }).fill('海岸');
  await expect(dialog.getByTestId('smart-match-count')).toHaveText('当前匹配 1 张照片');
  const box = await dialog.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: '/tmp/lrc-qa/smart-collection-mobile-dialog.png' });
  await dialog.getByRole('button', { name: '创建智能收藏夹', exact: true }).click();
  await expect(openCollection(page, '手机海岸').locator('small')).toHaveText('1');
  await expect(page.locator('.filmstrip-photo')).toHaveCount(1);
  await page.getByRole('button', { name: '编辑智能收藏夹 手机海岸', exact: true }).click();
  await page.getByRole('dialog', { name: '编辑智能收藏夹', exact: true }).getByRole('button', { name: '取消', exact: true }).click();
  await openCollection(page, '手机海岸').scrollIntoViewIfNeeded();
  await page.screenshot({ path: '/tmp/lrc-qa/smart-collection-mobile-directory.png' });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
