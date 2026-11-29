import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const preview = (page: Page) => page.locator('.image-positioner > .photo-canvas');
const panel = (page: Page) => page.locator('.user-presets');

async function value(page: Page, label: string, number: string) {
  const input = page.getByRole('spinbutton', { name: `${label}数值`, exact: true });
  await input.fill(number); await input.press('Enter');
}

async function create(page: Page, name: string, group: string, toneOnly = true) {
  await page.getByRole('button', { name: '保存当前调整为预设', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '新建用户预设', exact: true });
  await dialog.getByLabel('预设名称', { exact: true }).fill(name);
  await dialog.getByLabel('预设分组', { exact: true }).fill(group);
  if (toneOnly) { await dialog.getByRole('button', { name: '取消全选预设设置', exact: true }).click(); await dialog.getByLabel('基本色调', { exact: true }).check(); }
  await dialog.getByRole('button', { name: '保存预设', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.getByRole('button', { name: `应用用户预设 ${name}`, exact: true })).toBeVisible();
}

async function exportPresets(page: Page) {
  const ready = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出预设 JSON', exact: true }).click();
  const download = await ready;
  expect(download.suggestedFilename()).toMatch(/^Classic-presets-\d{4}-\d{2}-\d{2}\.json$/);
  const bytes = await readFile((await download.path())!);
  return { bytes, json: JSON.parse(bytes.toString('utf8')) };
}

async function open(page: Page) {
  await page.goto('/');
  await expect(page.locator('.loading-overlay')).not.toBeVisible();
  await expect(page.locator('.filmstrip-photo')).toHaveCount(2);
  await page.getByRole('button', { name: '修改照片', exact: true }).click();
  await expect(preview(page)).toHaveAttribute('data-ready', 'true');
}

test('用户预设选择性应用、更新、分组、撤销与刷新保持真实照片设置', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await open(page);
  await value(page, '曝光度', '1'); await value(page, '色温', '25');
  await create(page, '柔和曝光', '人像');
  await value(page, '曝光度', '2');
  await page.locator('.filmstrip-photo').nth(1).click();
  await value(page, '色温', '-25');
  const beforeRotation = await preview(page).evaluate(canvas => [(canvas as HTMLCanvasElement).width, (canvas as HTMLCanvasElement).height]);
  await page.getByRole('button', { name: '裁剪工具', exact: true }).click();
  await page.getByRole('button', { name: '顺时针旋转', exact: true }).click();
  await page.getByRole('button', { name: '完成裁剪', exact: true }).click();
  await expect.poll(() => preview(page).evaluate(canvas => [(canvas as HTMLCanvasElement).width, (canvas as HTMLCanvasElement).height])).toEqual([...beforeRotation].reverse());
  const dimensions = await preview(page).evaluate(canvas => [(canvas as HTMLCanvasElement).width, (canvas as HTMLCanvasElement).height]);
  await page.getByRole('button', { name: '应用用户预设 柔和曝光', exact: true }).click();
  await expect(page.getByRole('spinbutton', { name: '曝光度数值', exact: true })).toHaveValue('1');
  await expect(page.getByRole('spinbutton', { name: '色温数值', exact: true })).toHaveValue('-25');
  expect(await preview(page).evaluate(canvas => [(canvas as HTMLCanvasElement).width, (canvas as HTMLCanvasElement).height])).toEqual(dimensions);
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await expect(page.getByRole('spinbutton', { name: '曝光度数值', exact: true })).toHaveValue('0');
  await page.getByRole('button', { name: '重做', exact: true }).click();
  await expect(page.getByRole('spinbutton', { name: '曝光度数值', exact: true })).toHaveValue('1');
  await page.getByRole('button', { name: '编辑用户预设 柔和曝光', exact: true }).click();
  const rename = page.getByRole('dialog', { name: '编辑用户预设', exact: true });
  await rename.getByLabel('预设名称', { exact: true }).fill('人像明亮');
  await rename.getByLabel('预设分组', { exact: true }).fill('自定义风格');
  await rename.getByRole('button', { name: '保存预设', exact: true }).click();
  await expect(page.getByRole('region', { name: '预设分组 自定义风格', exact: true })).toBeVisible();
  await value(page, '曝光度', '2');
  await page.getByRole('button', { name: '更新预设设置 人像明亮', exact: true }).click();
  const update = page.getByRole('dialog', { name: '更新预设设置', exact: true });
  await expect(update.getByLabel('基本色调', { exact: true })).toBeChecked();
  await expect(update.getByLabel('白平衡', { exact: true })).not.toBeChecked();
  await update.getByRole('button', { name: '更新所选设置', exact: true }).click();
  await value(page, '曝光度', '-1');
  await page.getByRole('button', { name: '应用用户预设 人像明亮', exact: true }).click();
  await expect(page.getByRole('spinbutton', { name: '曝光度数值', exact: true })).toHaveValue('2');
  await expect(page.locator('.save-status')).toHaveText('已保存到本地');
  const exported = await exportPresets(page);
  expect(exported.json.presets).toHaveLength(1);
  expect(exported.json.presets[0]).toMatchObject({ name: '人像明亮', group: '自定义风格', settings: { exposure: 2 } });
  expect(exported.json.presets[0].settings).not.toHaveProperty('temperature');
  expect(exported.json.presets[0].settings).not.toHaveProperty('crop');
  expect(Object.keys(exported.json.presets[0].settings).sort()).toEqual(['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks'].sort());
  await page.reload(); await expect(page.locator('.loading-overlay')).not.toBeVisible();
  await expect(page.getByRole('button', { name: '应用用户预设 人像明亮', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '应用用户预设 人像明亮', exact: true }).click();
  await expect(page.getByRole('spinbutton', { name: '曝光度数值', exact: true })).toHaveValue('2');
  await page.screenshot({ path: '/tmp/lrc-qa/user-presets-desktop.png' });
  expect(errors).toEqual([]);
});

test('JSON 在新浏览器导入，坏文件不部分导入，重复导入不覆盖，删除须确认', async ({ page, browser }) => {
  await open(page); await value(page, '曝光度', '1'); await create(page, '可移植预设', '旅行');
  const original = await exportPresets(page);
  const context = await browser.newContext({ viewport: { width: 1536, height: 1024 } });
  const other = await context.newPage();
  const errors: string[] = []; other.on('pageerror', error => errors.push(error.message));
  try {
    await other.goto('http://127.0.0.1:5173/');
    await expect(other.locator('.loading-overlay')).not.toBeVisible();
    const corrupt = { ...original.json, presets: [...original.json.presets, { ...original.json.presets[0], id: 'invalid', settings: { exposure: 'broken' } }] };
    await other.getByTestId('user-preset-import').setInputFiles({ name: 'corrupt.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(corrupt)) });
    await expect(panel(other).getByRole('alert')).toContainText('现有预设保持不变');
    await expect(other.locator('.user-preset-row')).toHaveCount(0);
    await other.getByTestId('user-preset-import').setInputFiles({ name: 'presets.json', mimeType: 'application/json', buffer: original.bytes });
    await expect(other.locator('.user-preset-row')).toHaveCount(1);
    await other.getByTestId('user-preset-import').setInputFiles({ name: 'presets.json', mimeType: 'application/json', buffer: original.bytes });
    await expect(other.locator('.user-preset-row')).toHaveCount(2);
    const imported = await exportPresets(other);
    expect(new Set(imported.json.presets.map((preset: { id: string }) => preset.id)).size).toBe(2);
    expect(imported.json.presets.every((preset: { id: string }) => preset.id !== original.json.presets[0].id)).toBe(true);
    await other.getByLabel('搜索用户预设', { exact: true }).fill('不存在');
    await expect(panel(other)).toContainText('没有匹配的预设');
    await other.getByLabel('搜索用户预设', { exact: true }).fill('旅行');
    await expect(other.locator('.user-preset-row')).toHaveCount(2);
    await other.getByRole('button', { name: '删除用户预设 可移植预设', exact: true }).first().click();
    let dialog = other.getByRole('dialog', { name: '删除用户预设', exact: true });
    await dialog.getByRole('button', { name: '取消', exact: true }).click();
    await expect(other.locator('.user-preset-row')).toHaveCount(2);
    await other.getByRole('button', { name: '删除用户预设 可移植预设', exact: true }).first().click();
    dialog = other.getByRole('dialog', { name: '删除用户预设', exact: true });
    await dialog.getByRole('button', { name: '确认删除预设', exact: true }).click();
    await expect(other.locator('.user-preset-row')).toHaveCount(1);
    await other.getByTestId('user-preset-import').setInputFiles({ name: 'large.json', mimeType: 'application/json', buffer: Buffer.alloc(2 * 1024 * 1024 + 1) });
    await expect(panel(other).getByRole('alert')).toContainText('2 MB');
    await expect(other.locator('.user-preset-row')).toHaveCount(1);
    await expect(other.locator('.save-status')).toHaveText('已保存到本地');
    await other.reload(); await expect(other.locator('.loading-overlay')).not.toBeVisible();
    await expect(other.locator('.user-preset-row')).toHaveCount(1);
    expect(errors).toEqual([]);
  } finally { await context.close(); }
});

test('手机可保存和管理预设，空名称或空参数组不可提交，界面无横向溢出', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/'); await expect(page.locator('.loading-overlay')).not.toBeVisible();
  await page.getByRole('button', { name: '打开目录面板', exact: true }).click();
  await page.getByRole('button', { name: '保存当前调整为预设', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '新建用户预设', exact: true });
  await expect(dialog.getByRole('button', { name: '保存预设', exact: true })).toBeDisabled();
  await dialog.getByLabel('预设名称', { exact: true }).fill('手机风格');
  await dialog.getByRole('button', { name: '取消全选预设设置', exact: true }).click();
  await expect(dialog.getByRole('button', { name: '保存预设', exact: true })).toBeDisabled();
  await dialog.getByLabel('色调曲线', { exact: true }).check();
  await dialog.getByLabel('预设分组', { exact: true }).fill('手机收藏');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: '/tmp/lrc-qa/user-presets-mobile-dialog.png' });
  await dialog.getByRole('button', { name: '保存预设', exact: true }).click();
  await expect(page.getByRole('button', { name: '应用用户预设 手机风格', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '应用用户预设 手机风格', exact: true }).click();
  await expect(page.locator('.save-status')).toHaveText('已保存到本地');
  await page.screenshot({ path: '/tmp/lrc-qa/user-presets-mobile-panel.png' });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const output = await exportPresets(page);
  expect(Object.keys(output.json.presets[0].settings).sort()).toEqual(['channelCurves', 'curve', 'parametricCurve']);
  expect(output.json.presets[0].settings.parametricCurve).toEqual({ shadows: 0, darks: 0, lights: 0, highlights: 0, shadowSplit: 25, midtoneSplit: 50, highlightSplit: 75 });
});
