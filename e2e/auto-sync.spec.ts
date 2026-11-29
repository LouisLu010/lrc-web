import { expect, test, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import type { EditSettings, PhotoRecord } from '../src/types';

type StoredPhotos = Record<string, PhotoRecord>;
const toggle = (page: Page) => page.getByRole('switch', { name: '自动同步', exact: true });
const photoButton = (page: Page, name: string) => page.getByRole('button', { name: `切换到 ${name}`, exact: true });
const input = (page: Page, label: string) => page.getByRole('spinbutton', { name: `${label}数值`, exact: true });
const preview = (page: Page) => page.locator('.image-positioner > .photo-canvas');
const editsOf = (records: StoredPhotos) => Object.fromEntries(Object.entries(records).map(([name, photo]) => [name, photo.edits]));

function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  return errors;
}

async function ready(page: Page, prefix: string, grays = [80, 140, 220]) {
  await page.goto('/'); await expect(page.locator('.loading-overlay')).not.toBeVisible();
  await expect(page.locator('.filmstrip-photo')).toHaveCount(2);
  await expect(toggle(page)).not.toBeChecked();
  const names = grays.map((_, index) => `${prefix}-${index + 1}.png`);
  const images = await page.evaluate(({ grays, names }) => grays.map((gray, index) => {
    const canvas = document.createElement('canvas'); canvas.width = 240; canvas.height = 160;
    const context = canvas.getContext('2d')!;
    context.fillStyle = `rgb(${gray},${gray},${gray})`; context.fillRect(0, 0, 240, 160);
    context.fillStyle = 'rgb(10,10,10)'; context.beginPath(); context.arc(168, 80, 4, 0, Math.PI * 2); context.fill();
    return { name: names[index], base64: canvas.toDataURL('image/png').split(',')[1] };
  }), { grays, names });
  await page.getByRole('button', { name: '添加更多照片', exact: true }).click();
  await page.getByTestId('import-files').setInputFiles(images.map(image => ({ name: image.name, mimeType: 'image/png', buffer: Buffer.from(image.base64, 'base64') })));
  await expect(page.getByRole('dialog', { name: '导入照片', exact: true })).not.toBeVisible();
  await expect(page.locator('.filmstrip-photo')).toHaveCount(names.length + 2);
  await select(page, names[0]);
  return names;
}

async function select(page: Page, name: string) {
  await photoButton(page, name).click();
  await page.getByRole('navigation', { name: '工作模块', exact: true }).getByRole('button', { name: '修改照片', exact: true }).click();
  await expect(preview(page)).toHaveAttribute('aria-label', `${name} 编辑预览`);
}

async function selectMany(page: Page, names: string[]) {
  await select(page, names[0]);
  for (const name of names.slice(1)) await photoButton(page, name).click({ modifiers: ['ControlOrMeta'] });
  await expect(page.locator('.filmstrip-photo.selected')).toHaveCount(names.length);
  await expect(photoButton(page, names.at(-1)!)).toHaveAttribute('aria-current', 'true');
}

async function setAuto(page: Page, enabled: boolean) {
  if (await toggle(page).isChecked() !== enabled) await toggle(page).click();
  await expect(toggle(page)).toBeChecked({ checked: enabled });
}

async function panel(page: Page, title: string) {
  const button = page.getByRole('button', { name: title, exact: true });
  if (await button.getAttribute('aria-expanded') === 'false') await button.click();
}

async function value(page: Page, label: string, amount: number) {
  await input(page, label).fill(String(amount)); await input(page, label).press('Enter');
}

async function curve(page: Page, mode: '参数' | '点') {
  await panel(page, '色调曲线'); await page.getByRole('button', { name: `${mode}曲线模式`, exact: true }).click();
}

async function point(page: Page, channel: 'RGB' | '红色' | '绿色' | '蓝色', output: number) {
  await curve(page, '点'); await page.getByRole('button', { name: `${channel}曲线通道`, exact: true }).click();
  await value(page, '曲线输出', output);
}

async function saved(page: Page) { await expect(page.locator('.save-status')).toHaveText('已保存到本地'); }

async function records(page: Page, names: string[]): Promise<StoredPhotos> {
  await saved(page);
  // 只读持久化数据，检查未激活目标；不通过切图改变当前多选或注入编辑状态。
  return page.evaluate(names => new Promise<StoredPhotos>((resolve, reject) => {
    const opening = indexedDB.open('classic-web-darkroom');
    opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      const db = opening.result; const transaction = db.transaction('photos', 'readonly');
      const request = transaction.objectStore('photos').getAll();
      transaction.oncomplete = () => { db.close(); resolve(Object.fromEntries((request.result as PhotoRecord[]).filter(photo => names.includes(photo.name)).map(photo => [photo.name, photo]))); };
      transaction.onerror = transaction.onabort = () => { db.close(); reject(transaction.error); };
    };
  }), names);
}

async function expectEdits(page: Page, expected: Record<string, EditSettings>) {
  await expect.poll(async () => editsOf(await records(page, Object.keys(expected)))).toEqual(expected);
}

async function frame(page: Page) {
  await expect(preview(page)).toHaveAttribute('data-ready', 'true');
  return preview(page).evaluate(element => {
    const canvas = element as HTMLCanvasElement;
    return { width: canvas.width, height: canvas.height, data: [...canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data] };
  });
}
const fingerprint = (image: Awaited<ReturnType<typeof frame>>) => createHash('sha256').update(Buffer.from(image.data)).digest('hex');

async function copyGroup(page: Page, group: string) {
  await page.getByRole('button', { name: '复制设置', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '复制调整设置', exact: true });
  await dialog.getByRole('button', { name: '取消全选', exact: true }).click();
  await dialog.getByRole('checkbox', { name: group, exact: true }).check();
  await dialog.getByRole('button', { name: '复制所选设置', exact: true }).click();
}

async function retouch(page: Page, y = 0.5) {
  await page.getByRole('button', { name: '修复工具', exact: true }).click();
  await page.getByRole('button', { name: '仿制', exact: true }).click();
  await value(page, '画笔半径', 8); await value(page, '画笔羽化', 0);
  await page.getByRole('button', { name: '选择采样点', exact: true }).click();
  const box = (await page.locator('.retouch-overlay').boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.2, box.y + box.height * y);
  await page.mouse.move(box.x + box.width * 0.68, box.y + box.height * y); await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.72, box.y + box.height * y, { steps: 6 }); await page.mouse.up();
}

test('auto sync preserves unrelated detail, HSL, RGB-channel and parametric leaves and broadcasts a same-value reset', async ({ page }) => {
  test.setTimeout(120000); const errors = watchErrors(page);
  const names = await ready(page, 'auto-leaves'); const [a, b, c] = names;
  await select(page, b); await value(page, '曝光度', 1);
  await panel(page, '细节'); await value(page, '颜色降噪', 75); await value(page, '明亮度降噪', 20); await value(page, '锐化半径', 2);
  await panel(page, '颜色混合器 · HSL'); await page.getByRole('button', { name: '蓝色通道', exact: true }).click();
  await value(page, '分色色相', -20); await page.getByRole('button', { name: '红色通道', exact: true }).click(); await value(page, '分色饱和度', 35);
  await point(page, '蓝色', 65); await point(page, '绿色', 40);
  await curve(page, '参数'); await value(page, '参数曲线亮调', -20); await value(page, '参数曲线阴影分界', 30);
  await value(page, '参数曲线中间调分界', 60); await value(page, '参数曲线高光分界', 80);
  await select(page, c); await value(page, '曝光度', -0.5);
  await selectMany(page, [b, c, a]);
  const before = await records(page, names); await setAuto(page, true);
  await expect(page.getByLabel('自动同步目标', { exact: true })).toContainText('已选 3 张');
  expect(await records(page, names)).toEqual(before);
  await input(page, '曝光度').focus(); await input(page, '曝光度').press('Tab');
  expect(await records(page, names)).toEqual(before);
  // 源图已经是 0，双击重置仍表达用户意图，必须同步不同初值的目标。
  await page.locator('label[for="slider-曝光度"]').dblclick();
  const expected = structuredClone(editsOf(before));
  for (const name of names) expected[name].exposure = 0;
  await expectEdits(page, expected);
  await value(page, '曝光度', 1.2); for (const name of names) expected[name].exposure = 1.2;
  await panel(page, '细节'); await value(page, '明亮度降噪', 60);
  for (const name of names) expected[name].detail.luminanceNoise = 60;
  await expectEdits(page, expected);
  await panel(page, '颜色混合器 · HSL'); await page.getByRole('button', { name: '红色通道', exact: true }).click(); await value(page, '分色色相', 45);
  for (const name of names) expected[name].hsl.red.hue = 45;
  await expectEdits(page, expected);
  await point(page, '红色', 70);
  for (const name of names) expected[name].channelCurves.red[2].y = 0.7;
  await expectEdits(page, expected);
  await curve(page, '参数'); await value(page, '参数曲线阴影', 40);
  for (const name of names) expected[name].parametricCurve.shadows = 40;
  await expectEdits(page, expected);
  await setAuto(page, false); await value(page, '参数曲线高光', 35); expected[a].parametricCurve.highlights = 35;
  await expectEdits(page, expected); await saved(page); await page.reload();
  await expect(page.locator('.loading-overlay')).not.toBeVisible(); await expectEdits(page, expected);
  await select(page, b); await panel(page, '细节');
  await expect(input(page, '颜色降噪')).toHaveValue('75'); await expect(input(page, '明亮度降噪')).toHaveValue('60');
  await curve(page, '参数'); await expect(input(page, '参数曲线阴影分界')).toHaveValue('30'); await expect(input(page, '参数曲线亮调')).toHaveValue('-20');
  expect(errors).toEqual([]);
});

test('batch undo and redo survive selection changes and interleaved single-photo edits', async ({ page }) => {
  test.setTimeout(120000); const errors = watchErrors(page);
  const names = await ready(page, 'auto-history'); const [a, b, c] = names;
  await select(page, b); await value(page, '曝光度', -1); await select(page, c); await value(page, '曝光度', 0.5);
  const initial = editsOf(await records(page, names));
  await selectMany(page, [b, a]); await setAuto(page, true); await value(page, '曝光度', 1);
  const batch = structuredClone(initial); batch[a].exposure = batch[b].exposure = 1; await expectEdits(page, batch);
  await select(page, c); await expect(page.getByLabel('自动同步目标', { exact: true })).toContainText('已选 1 张');
  await page.getByRole('button', { name: '撤销', exact: true }).click(); await expectEdits(page, initial);
  await page.getByRole('button', { name: '重做', exact: true }).click(); await expectEdits(page, batch);
  await value(page, '对比度', 17); const single = structuredClone(batch); single[c].contrast = 17; await expectEdits(page, single);
  await select(page, a); await page.getByRole('button', { name: '撤销', exact: true }).click(); await expectEdits(page, batch);
  await page.getByRole('button', { name: '撤销', exact: true }).click(); await expectEdits(page, initial);
  await page.getByRole('button', { name: '重做', exact: true }).click(); await expectEdits(page, batch);
  await page.getByRole('button', { name: '重做', exact: true }).click(); await expectEdits(page, single);
  await setAuto(page, false); await selectMany(page, [b, a]); await value(page, '色温', 28);
  const final = structuredClone(single); final[a].temperature = 28; await expectEdits(page, final);
  await page.getByRole('button', { name: '撤销', exact: true }).click(); await expectEdits(page, single);
  await page.getByRole('button', { name: '重做', exact: true }).click(); await expectEdits(page, final);
  await saved(page); await page.reload(); await expect(page.locator('.loading-overlay')).not.toBeVisible(); await expectEdits(page, final);
  expect(errors).toEqual([]);
});

test('manual synchronization, copied groups, presets and reset keep their explicit scopes with auto sync enabled', async ({ page }) => {
  test.setTimeout(120000); const errors = watchErrors(page);
  const names = await ready(page, 'auto-explicit'); const [a, b, c] = names;
  const defaults = editsOf(await records(page, names));
  await value(page, '曝光度', 1); await value(page, '色温', 20); await copyGroup(page, '白平衡');
  await page.getByRole('button', { name: '保存当前调整为预设', exact: true }).click();
  const preset = page.getByRole('dialog', { name: '新建用户预设', exact: true });
  await preset.getByLabel('预设名称', { exact: true }).fill('自动同步色调');
  await preset.getByRole('button', { name: '取消全选预设设置', exact: true }).click();
  await preset.getByRole('checkbox', { name: '基本色调', exact: true }).check(); await preset.getByRole('button', { name: '保存预设', exact: true }).click();
  await select(page, b); await value(page, '曝光度', -0.5); await value(page, '色温', -25);
  await select(page, c); await value(page, '对比度', 10);
  const original = editsOf(await records(page, names)); const expected = structuredClone(original);
  await selectMany(page, [b, c]); await setAuto(page, true); await page.getByRole('button', { name: '粘贴', exact: true }).click();
  expected[b].temperature = expected[c].temperature = 20; await expectEdits(page, expected);
  await selectMany(page, [b, a]); await page.getByRole('button', { name: '同步设置', exact: true }).click();
  const sync = page.getByRole('dialog', { name: '同步调整设置', exact: true });
  await sync.getByRole('button', { name: '取消全选', exact: true }).click(); await sync.getByRole('checkbox', { name: '基本色调', exact: true }).check();
  await sync.getByRole('button', { name: '同步到 1 张照片', exact: true }).click(); expected[b].exposure = 1;
  await expectEdits(page, expected);
  const beforeCopy = await records(page, names); await copyGroup(page, '色调曲线'); expect(await records(page, names)).toEqual(beforeCopy);
  await selectMany(page, [b, c]); await page.getByRole('button', { name: '应用用户预设 自动同步色调', exact: true }).click();
  expected[c].exposure = 1; expected[c].contrast = 0; await expectEdits(page, expected);
  await page.getByRole('button', { name: '复位', exact: true }).click(); expected[b] = defaults[b]; expected[c] = defaults[c];
  await expectEdits(page, expected); expect(expected[a]).toEqual(original[a]);
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  const undone = structuredClone(expected); undone[b] = { ...original[b], exposure: 1, temperature: 20 }; undone[c] = { ...original[c], exposure: 1, contrast: 0, temperature: 20 };
  await expectEdits(page, undone);
  await page.getByRole('button', { name: '重做', exact: true }).click(); await expectEdits(page, expected);
  expect(errors).toEqual([]);
});

test('auto-synced masks and retouch append without replacing target layers, and crop applies to the same selected batch', async ({ page }) => {
  test.setTimeout(120000); const errors = watchErrors(page);
  const names = await ready(page, 'auto-local'); const [a, b, c] = names;
  await select(page, b); await page.getByRole('button', { name: '局部蒙版工具', exact: true }).click();
  await page.getByRole('button', { name: '线性', exact: true }).click(); await value(page, '局部色温', -30);
  await retouch(page, 0.25); await page.getByRole('button', { name: '完成修复', exact: true }).click();
  const baseline = editsOf(await records(page, names));
  await selectMany(page, [b, a]); await setAuto(page, true);
  await page.getByRole('button', { name: '局部蒙版工具', exact: true }).click(); await page.getByRole('button', { name: '径向', exact: true }).click();
  await value(page, '局部曝光', 0.8);
  let actual = editsOf(await records(page, names));
  expect(actual[a].masks).toHaveLength(1); expect(actual[b].masks).toHaveLength(2);
  expect(actual[b].masks[0]).toEqual(baseline[b].masks[0]); expect(actual[b].masks[1]).toEqual(actual[a].masks[0]);
  expect(actual[b].masks[1].exposure).toBe(0.8); expect(actual[c]).toEqual(baseline[c]);
  await setAuto(page, false); await select(page, b);
  await page.getByRole('button', { name: '径向蒙版 2', exact: true }).click();
  await value(page, '蒙版横向半径', 42); await value(page, '蒙版纵向半径', 17); await value(page, '蒙版角度', -23);
  const distinctGeometry = editsOf(await records(page, names));
  await selectMany(page, [b, a]); await setAuto(page, true);
  await page.getByRole('button', { name: '径向蒙版 1', exact: true }).click();
  const center = (await page.getByRole('button', { name: '拖动蒙版中心', exact: true }).boundingBox())!;
  const overlay = (await page.locator('.local-mask-overlay').boundingBox())!;
  await page.mouse.move(center.x + center.width / 2, center.y + center.height / 2); await page.mouse.down();
  await page.mouse.move(overlay.x + overlay.width * 0.65, overlay.y + overlay.height * 0.6, { steps: 8 }); await page.mouse.up();
  actual = editsOf(await records(page, names));
  expect(actual[a].masks[0].x).toBeCloseTo(0.65, 2); expect(actual[a].masks[0].y).toBeCloseTo(0.6, 2);
  expect(actual[b].masks[1]).toEqual({ ...distinctGeometry[b].masks[1], x: actual[a].masks[0].x, y: actual[a].masks[0].y });
  expect(actual[b].masks[0]).toEqual(baseline[b].masks[0]);
  await retouch(page); actual = editsOf(await records(page, names));
  expect(actual[a].retouches).toHaveLength(1); expect(actual[b].retouches).toHaveLength(2);
  expect(actual[b].retouches[0]).toEqual(baseline[b].retouches[0]); expect(actual[b].retouches[1]).toEqual(actual[a].retouches[0]);
  expect(actual[b].masks[0]).toEqual(baseline[b].masks[0]); expect(actual[c]).toEqual(baseline[c]);
  await page.getByRole('button', { name: '完成修复', exact: true }).click(); const beforeCrop = editsOf(await records(page, names));
  await page.getByRole('button', { name: '裁剪工具', exact: true }).click();
  const box = (await page.locator('.image-positioner').boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.1, box.y + box.height * 0.15); await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.85, box.y + box.height * 0.8, { steps: 8 }); await page.mouse.up();
  await page.getByRole('button', { name: '完成裁剪', exact: true }).click();
  const cropped = editsOf(await records(page, names));
  expect(cropped[a].crop).not.toBeNull(); expect(cropped[b].crop).toEqual(cropped[a].crop);
  expect(cropped[b].masks).toEqual(beforeCrop[b].masks); expect(cropped[b].retouches).toEqual(beforeCrop[b].retouches); expect(cropped[c]).toEqual(baseline[c]);
  await select(page, c); await page.getByRole('button', { name: '撤销', exact: true }).click(); await expectEdits(page, beforeCrop);
  await page.getByRole('button', { name: '重做', exact: true }).click(); await expectEdits(page, cropped);
  await saved(page); await page.reload(); await expect(page.locator('.loading-overlay')).not.toBeVisible(); await expectEdits(page, cropped);
  expect(errors).toEqual([]);
});

test('Auto computes each selected photo separately, commits one undoable batch, and preserves exact pixels after refresh', async ({ page }) => {
  test.setTimeout(120000); const errors = watchErrors(page);
  const names = await ready(page, 'auto-analysis', [45, 130, 235]); const [dark, middle, bright] = names;
  const initial = editsOf(await records(page, names));
  await selectMany(page, [bright, middle, dark]); await setAuto(page, true);
  await page.getByRole('button', { name: '自动', exact: true }).click();
  await expect.poll(async () => (await records(page, names))[dark].edits.exposure).toBeGreaterThan(0);
  const adjusted = editsOf(await records(page, names));
  expect(adjusted[bright].exposure).toBeLessThan(0);
  expect(new Set(names.map(name => adjusted[name].exposure)).size).toBe(3);
  await select(page, middle); await page.getByRole('button', { name: '撤销', exact: true }).click(); await expectEdits(page, initial);
  await page.getByRole('button', { name: '重做', exact: true }).click(); await expectEdits(page, adjusted);
  const frames: Record<string, Awaited<ReturnType<typeof frame>>> = {};
  for (const name of names) { await select(page, name); frames[name] = await frame(page); }
  const sample = (image: Awaited<ReturnType<typeof frame>>) => image.data[(80 * image.width + 60) * 4];
  expect(sample(frames[dark])).toBeGreaterThan(45); expect(sample(frames[bright])).toBeLessThan(235);
  await saved(page); await page.reload(); await expect(page.locator('.loading-overlay')).not.toBeVisible(); await expectEdits(page, adjusted);
  for (const name of names) {
    await select(page, name); await expect.poll(async () => fingerprint(await frame(page))).toBe(fingerprint(frames[name]));
    expect(await frame(page)).toEqual(frames[name]);
  }
  expect(errors).toEqual([]);
});

test('Develop auto sync stays independent from Library relative grid and active-photo adjustments', async ({ page }) => {
  test.setTimeout(120000); const errors = watchErrors(page);
  const names = await ready(page, 'auto-library'); const [a, b] = names;
  await selectMany(page, [b, a]); await setAuto(page, true); const before = editsOf(await records(page, names));
  await page.getByRole('navigation', { name: '工作模块', exact: true }).getByRole('button', { name: '图库', exact: true }).click();
  await expect(toggle(page)).toHaveCount(0); await expect(page.locator('.quick-develop-targets')).toHaveText('将调整 2 张照片');
  await page.getByRole('button', { name: '曝光度大幅增加，Shift 点击减半', exact: true }).click();
  const expected = structuredClone(before); expected[a].exposure = expected[b].exposure = 1; await expectEdits(page, expected);
  await page.getByRole('button', { name: '单张视图', exact: true }).click();
  await expect(page.locator('.quick-develop-targets')).toHaveText('将调整 1 张照片');
  await page.getByRole('button', { name: '曝光度大幅减少，Shift 点击减半', exact: true }).click({ modifiers: ['Shift'] });
  expected[a].exposure = 0.5; await expectEdits(page, expected);
  await page.getByRole('navigation', { name: '工作模块', exact: true }).getByRole('button', { name: '修改照片', exact: true }).click();
  await expect(toggle(page)).toBeChecked(); await value(page, '对比度', 15);
  expected[a].contrast = expected[b].contrast = 15; await expectEdits(page, expected);
  await page.screenshot({ path: '/tmp/lrc-qa/auto-sync-desktop.png' });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(toggle(page)).toBeVisible(); expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: '/tmp/lrc-qa/auto-sync-mobile.png' });
  expect(errors).toEqual([]);
});

test('two rapid slider and color-wheel gestures remain separate complete batch undo steps with a fixed clock', async ({ page }) => {
  test.setTimeout(120000); const errors = watchErrors(page);
  const names = await ready(page, 'auto-gestures'); const [a, b] = names;
  await selectMany(page, [b, a]); await setAuto(page, true);
  const initial = editsOf(await records(page, names));
  // 所有编辑使用同一时间戳，明确落在 800 ms 合并窗口内。
  await page.clock.setFixedTime(new Date('2026-11-29T08:00:00Z'));
  const slider = page.getByRole('slider', { name: '曝光度', exact: true });
  await slider.scrollIntoViewIfNeeded(); const area = (await slider.boundingBox())!;
  const dragSlider = async (from: number, to: number) => {
    await page.mouse.move(area.x + area.width * from, area.y + area.height / 2); await page.mouse.down();
    await page.mouse.move(area.x + area.width * to, area.y + area.height / 2, { steps: 8 }); await page.mouse.up();
  };
  await dragSlider(0.5, 0.62);
  const first = editsOf(await records(page, names)); expect(first[a].exposure).toBeGreaterThan(0); expect(first[b].exposure).toBe(first[a].exposure);
  await dragSlider(0.62, 0.76);
  const second = editsOf(await records(page, names)); expect(second[a].exposure).toBeGreaterThan(first[a].exposure); expect(second[b].exposure).toBe(second[a].exposure);
  await page.getByRole('button', { name: '撤销', exact: true }).click(); await expectEdits(page, first);
  await page.getByRole('button', { name: '撤销', exact: true }).click(); await expectEdits(page, initial);
  await page.getByRole('button', { name: '重做', exact: true }).click(); await expectEdits(page, first);
  await page.getByRole('button', { name: '重做', exact: true }).click(); await expectEdits(page, second);
  await panel(page, '色彩分级'); const wheel = page.getByRole('group', { name: '中间调色轮', exact: true });
  await wheel.scrollIntoViewIfNeeded(); const wheelArea = (await wheel.boundingBox())!;
  const dragWheel = async (from: [number, number], to: [number, number]) => {
    await page.mouse.move(wheelArea.x + wheelArea.width * from[0], wheelArea.y + wheelArea.height * from[1]); await page.mouse.down();
    await page.mouse.move(wheelArea.x + wheelArea.width * to[0], wheelArea.y + wheelArea.height * to[1], { steps: 8 }); await page.mouse.up();
  };
  await dragWheel([0.5, 0.5], [0.5, 0.8]);
  const firstWheel = editsOf(await records(page, names)); expect(firstWheel[a].colorGrading).not.toEqual(second[a].colorGrading); expect(firstWheel[b].colorGrading).toEqual(firstWheel[a].colorGrading);
  await dragWheel([0.5, 0.8], [0.8, 0.5]);
  const secondWheel = editsOf(await records(page, names)); expect(secondWheel[a].colorGrading).not.toEqual(firstWheel[a].colorGrading); expect(secondWheel[b].colorGrading).toEqual(secondWheel[a].colorGrading);
  await page.getByRole('button', { name: '撤销', exact: true }).click(); await expectEdits(page, firstWheel);
  await page.getByRole('button', { name: '撤销', exact: true }).click(); await expectEdits(page, second);
  await page.getByRole('button', { name: '重做', exact: true }).click(); await expectEdits(page, firstWheel);
  await page.getByRole('button', { name: '重做', exact: true }).click(); await expectEdits(page, secondWheel);
  expect(errors).toEqual([]);
});

test('an unchanged rounded color-wheel position keeps the whole drag in one batch undo step', async ({ page }) => {
  test.setTimeout(120000); const errors = watchErrors(page);
  const names = await ready(page, 'auto-wheel-noop'); const [a, b, c] = names;
  await selectMany(page, [b, a]); await setAuto(page, true); await panel(page, '色彩分级');
  const initial = editsOf(await records(page, names));
  await page.clock.setFixedTime(new Date('2026-11-29T08:00:00Z'));
  const wheel = page.getByRole('group', { name: '中间调色轮', exact: true });
  await wheel.scrollIntoViewIfNeeded(); const area = (await wheel.boundingBox())!;
  await page.mouse.move(area.x + area.width * 0.5, area.y + area.height * 0.5); await page.mouse.down();
  // 只观察真实事件；两个不同坐标都落在同一满饱和度方向，产生 A → A → B。
  await wheel.evaluate(element => {
    let moves = 0;
    element.addEventListener('pointermove', () => { element.setAttribute('data-qa-pointer-moves', String(++moves)); });
  });
  await page.mouse.move(area.x + area.width * 0.98, area.y + area.height * 0.5);
  await expect(wheel).toHaveAttribute('data-qa-pointer-moves', '1');
  const first = await records(page, names);
  expect(first[a].edits.colorGrading.midtones).toMatchObject({ hue: 0, saturation: 100 });
  expect(first[b].edits.colorGrading).toEqual(first[a].edits.colorGrading);
  await page.mouse.move(area.x + area.width * 0.99, area.y + area.height * 0.5);
  await expect(wheel).toHaveAttribute('data-qa-pointer-moves', '2');
  expect(await records(page, names)).toEqual(first);
  await page.mouse.move(area.x + area.width * 0.5, area.y + area.height * 0.868); await page.mouse.up();
  const final = editsOf(await records(page, names));
  expect(final[a].colorGrading.midtones).toMatchObject({ hue: 90, saturation: 80 });
  expect(final[b].colorGrading).toEqual(final[a].colorGrading); expect(final[c]).toEqual(initial[c]);
  await page.getByRole('button', { name: '撤销', exact: true }).click(); await expectEdits(page, initial);
  await page.getByRole('button', { name: '重做', exact: true }).click(); await expectEdits(page, final);
  expect(errors).toEqual([]);
});

test('an untouched focused mask number follows an external drag on blur without broadcasting its old value', async ({ page }) => {
  test.setTimeout(120000); const errors = watchErrors(page);
  const names = await ready(page, 'auto-focused-number'); const [a, b, c] = names;
  await selectMany(page, [b, a]); await setAuto(page, true);
  await page.getByRole('button', { name: '局部蒙版工具', exact: true }).click();
  await page.getByRole('button', { name: '径向', exact: true }).click();
  const initial = editsOf(await records(page, names));
  const radius = input(page, '蒙版横向半径'); await radius.focus();
  const oldValue = await radius.inputValue();
  const area = (await page.locator('.local-mask-overlay').boundingBox())!;
  await page.mouse.move(area.x + area.width * 0.2, area.y + area.height * 0.25); await page.mouse.down();
  await page.mouse.move(area.x + area.width * 0.7, area.y + area.height * 0.65, { steps: 8 }); await page.mouse.up();
  await expect(radius).toBeFocused();
  const drawn = await records(page, names); const latest = String(Number((drawn[a].edits.masks[0].radius * 100).toFixed(2)));
  expect(latest).not.toBe(oldValue); expect(drawn[a].edits.masks[0].radius).toBeCloseTo(0.25, 2);
  expect(drawn[b].edits.masks).toEqual(drawn[a].edits.masks); expect(drawn[c].edits).toEqual(initial[c]);
  await radius.press('Tab'); await expect(radius).not.toBeFocused(); await expect(radius).toHaveValue(latest);
  expect(await records(page, names)).toEqual(drawn);
  await page.getByRole('button', { name: '撤销', exact: true }).click(); await expectEdits(page, initial);
  await page.getByRole('button', { name: '重做', exact: true }).click(); await expectEdits(page, editsOf(drawn));
  expect(errors).toEqual([]);
});
