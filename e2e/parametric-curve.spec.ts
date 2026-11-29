import { expect, test, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import JSZip from 'jszip';

const DEFAULTS = { shadows: 0, darks: 0, lights: 0, highlights: 0, shadowSplit: 25, midtoneSplit: 50, highlightSplit: 75 };
const CONFIGURED = { shadows: 60, darks: -35, lights: 45, highlights: -50, shadowSplit: 15, midtoneSplit: 55, highlightSplit: 85 };
const LABELS = {
  shadows: '参数曲线阴影', darks: '参数曲线暗调', lights: '参数曲线亮调', highlights: '参数曲线高光',
  shadowSplit: '参数曲线阴影分界', midtoneSplit: '参数曲线中间调分界', highlightSplit: '参数曲线高光分界',
};
type CurveSettings = typeof DEFAULTS;
interface PixelFrame { width: number; height: number; data: number[] }
const preview = (page: Page) => page.locator('.image-positioner > .photo-canvas');
const editor = (page: Page) => page.getByRole('group', { name: '参数曲线编辑器', exact: true });
const curveValue = (page: Page, key: keyof CurveSettings) => page.getByRole('spinbutton', { name: `${LABELS[key]}数值`, exact: true });
const fingerprint = (frame: PixelFrame) => createHash('sha256').update(Buffer.from(frame.data)).digest('hex');

function trackErrors(page: Page, errors: string[]) {
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
}

async function ready(page: Page, url = '/') {
  await page.goto(url);
  await expect(page.locator('.loading-overlay')).not.toBeVisible();
  await expect(page.locator('.filmstrip-photo')).toHaveCount(2);
}

async function value(page: Page, label: string, number: number) {
  const input = page.getByRole('spinbutton', { name: `${label}数值`, exact: true });
  await input.fill(String(number)); await input.press('Enter');
}

async function saved(page: Page) { await expect(page.locator('.save-status')).toHaveText('已保存到本地'); }

async function selectPhoto(page: Page, name: string) {
  await page.getByRole('button', { name: `切换到 ${name}`, exact: true }).click();
  await page.getByRole('navigation', { name: '工作模块', exact: true }).getByRole('button', { name: '修改照片', exact: true }).click();
  await expect(preview(page)).toHaveAttribute('aria-label', `${name} 编辑预览`);
}

async function openCurve(page: Page, mode: '参数' | '点' = '参数') {
  const panel = page.getByRole('button', { name: '色调曲线', exact: true });
  if (await panel.getAttribute('aria-expanded') === 'false') await panel.click();
  await page.getByRole('button', { name: `${mode}曲线模式`, exact: true }).click();
}

async function setParametric(page: Page, settings = CONFIGURED) {
  await openCurve(page);
  for (const [key, label] of Object.entries(LABELS)) await value(page, label, settings[key as keyof CurveSettings]);
  await expectParametric(page, settings);
}

async function expectParametric(page: Page, settings = CONFIGURED) {
  await openCurve(page);
  for (const key of Object.keys(LABELS) as (keyof CurveSettings)[]) await expect(curveValue(page, key)).toHaveValue(String(settings[key]));
}

async function pointCurve(page: Page, channel: 'RGB' | '红色' | '绿色' | '蓝色', output?: number) {
  await openCurve(page, '点');
  await page.getByRole('button', { name: `${channel}曲线通道`, exact: true }).click();
  if (output !== undefined) await value(page, '曲线输出', output);
}

async function importRamps(page: Page, names: string[]) {
  const images = await page.evaluate(names => names.map((name, variant) => {
    const canvas = document.createElement('canvas'); canvas.width = 256; canvas.height = 32;
    const context = canvas.getContext('2d')!; const frame = context.createImageData(256, 32);
    for (let y = 0; y < 32; y++) for (let x = 0; x < 256; x++) {
      const i = (y * 256 + x) * 4;
      frame.data[i] = frame.data[i + 1] = frame.data[i + 2] = x; frame.data[i + 3] = 255;
    }
    // 只改变角落以防内容去重；测量行仍包含完整的 0 至 255 灰阶。
    frame.data[0] = variant;
    context.putImageData(frame, 0, 0);
    return { name, base64: canvas.toDataURL('image/png').split(',')[1] };
  }), names);
  const files = images.map(image => ({ name: image.name, mimeType: 'image/png', buffer: Buffer.from(image.base64, 'base64') }));
  await page.getByRole('button', { name: '添加更多照片', exact: true }).click();
  await page.getByTestId('import-files').setInputFiles(files);
  await expect(page.getByRole('dialog', { name: '导入照片', exact: true })).not.toBeVisible();
  await expect(page.locator('.filmstrip-photo')).toHaveCount(names.length + 2);
  await selectPhoto(page, names[0]);
  return files;
}

async function pixels(page: Page): Promise<PixelFrame> {
  await expect(preview(page)).toHaveAttribute('data-ready', 'true');
  return preview(page).evaluate(element => {
    const canvas = element as HTMLCanvasElement;
    return { width: canvas.width, height: canvas.height, data: [...canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data] };
  });
}

async function decodePng(page: Page, bytes: Buffer): Promise<PixelFrame> {
  return page.evaluate(async base64 => {
    const image = new Image(); image.src = `data:image/png;base64,${base64}`; await image.decode();
    const canvas = document.createElement('canvas'); canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d', { willReadFrequently: true })!; context.drawImage(image, 0, 0);
    return { width: canvas.width, height: canvas.height, data: [...context.getImageData(0, 0, canvas.width, canvas.height).data] };
  }, bytes.toString('base64'));
}

async function expectPixels(page: Page, expected: PixelFrame) {
  await expect.poll(async () => fingerprint(await pixels(page))).toBe(fingerprint(expected));
  expect(await pixels(page)).toEqual(expected);
}

const gray = (frame: PixelFrame, x: number) => frame.data[(16 * frame.width + x) * 4];

async function exportPresets(page: Page) {
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出预设 JSON', exact: true }).click();
  const bytes = await readFile((await (await downloading).path())!);
  return { bytes, json: JSON.parse(bytes.toString('utf8')) };
}

async function backup(page: Page) {
  await page.getByRole('button', { name: '目录备份与恢复', exact: true }).click();
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: '下载目录备份', exact: true }).click();
  const bytes = await readFile((await (await downloading).path())!);
  await page.getByRole('button', { name: '完成', exact: true }).click();
  const zip = await JSZip.loadAsync(bytes);
  return { bytes, zip, manifest: JSON.parse(await zip.file('manifest.json')!.async('string')) };
}

async function beginRegionDrag(page: Page, region = '暗调', delta = -0.15) {
  const graph = editor(page); await graph.scrollIntoViewIfNeeded();
  const bounds = (await graph.boundingBox())!;
  const band = (await graph.getByRole('slider', { name: `参数曲线${region}区域`, exact: true }).boundingBox())!;
  const x = band.x + band.width / 2; const y = bounds.y + bounds.height * 0.5;
  await page.mouse.move(x, y); await page.mouse.down();
  await page.mouse.move(x, y + bounds.height * delta, { steps: 6 });
}

test('four parametric regions and three splits change image pixels, compose with RGB points, and survive PNG and catalog round trips', async ({ page, browser }) => {
  test.setTimeout(120000);
  const errors: string[] = []; trackErrors(page, errors);
  await ready(page); const [file] = await importRamps(page, ['parametric-ramp.png']);
  const original = await decodePng(page, file.buffer); await expectPixels(page, original);
  await openCurve(page);
  const regions = [
    { key: 'shadows', center: 32, outside: 223 }, { key: 'darks', center: 96, outside: 223 },
    { key: 'lights', center: 159, outside: 32 }, { key: 'highlights', center: 223, outside: 32 },
  ] as const;
  for (const region of regions) {
    await value(page, LABELS[region.key], 65);
    await expect.poll(async () => gray(await pixels(page), region.center)).toBeGreaterThan(region.center);
    const positive = await pixels(page);
    expect(gray(positive, region.outside)).toBe(region.outside);
    expect(gray(positive, 0)).toBe(0); expect(gray(positive, 255)).toBe(255);
    await page.getByRole('button', { name: '撤销', exact: true }).click(); await expectPixels(page, original);
    await page.getByRole('button', { name: '重做', exact: true }).click(); await expectPixels(page, positive);
    await value(page, LABELS[region.key], -65);
    await expect.poll(async () => gray(await pixels(page), region.center)).toBeLessThan(region.center);
    await page.getByRole('button', { name: '重置参数曲线', exact: true }).click(); await expectPixels(page, original);
  }
  for (const key of ['shadows', 'darks', 'lights', 'highlights'] as const) await value(page, LABELS[key], CONFIGURED[key]);
  await saved(page);
  let previous = await pixels(page);
  for (const key of ['shadowSplit', 'midtoneSplit', 'highlightSplit'] as const) {
    await value(page, LABELS[key], CONFIGURED[key]);
    await expect.poll(async () => fingerprint(await pixels(page))).not.toBe(fingerprint(previous));
    previous = await pixels(page);
  }
  await expectParametric(page);
  const parametric = await pixels(page);
  await pointCurve(page, '红色', 70);
  await expect.poll(async () => fingerprint(await pixels(page))).not.toBe(fingerprint(parametric));
  const composed = await pixels(page);
  const middle = (16 * composed.width + 128) * 4;
  expect(composed.data[middle]).toBeGreaterThan(composed.data[middle + 1]);
  expect(composed.data[middle + 1]).toBe(parametric.data[middle + 1]);
  expect(composed.data[middle + 2]).toBe(parametric.data[middle + 2]);
  await expectParametric(page);
  await pointCurve(page, '红色');
  await expect(page.getByRole('spinbutton', { name: '曲线输出数值', exact: true })).toHaveValue('70');
  await saved(page); await page.reload(); await expect(page.locator('.loading-overlay')).not.toBeVisible();
  await selectPhoto(page, file.name); await expectParametric(page); await expectPixels(page, composed);
  await page.locator('.header-export').click();
  await page.getByLabel('导出格式', { exact: true }).selectOption('png');
  await page.getByLabel('导出尺寸', { exact: true }).selectOption('0');
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出 1 张照片', exact: true }).click();
  const exported = await readFile((await (await downloading).path())!);
  expect(await decodePng(page, exported)).toEqual(composed);
  const archive = await backup(page);
  const photo = archive.manifest.photos.find((photo: { name: string }) => photo.name === file.name);
  expect(photo.edits.parametricCurve).toEqual(CONFIGURED);
  expect(photo.edits.channelCurves.red[2].y).toBe(0.7);
  expect(photo.history[0].settings.parametricCurve).toEqual(DEFAULTS);
  expect(photo.history[photo.historyIndex].settings.parametricCurve).toEqual(CONFIGURED);
  expect(await archive.zip.file(photo.asset.path)!.async('nodebuffer')).toEqual(file.buffer);
  await editor(page).scrollIntoViewIfNeeded();
  await page.screenshot({ path: '/tmp/lrc-qa/parametric-curve-desktop.png' });
  const context = await browser.newContext({ viewport: { width: 1536, height: 1024 } });
  try {
    const restored = await context.newPage(); trackErrors(restored, errors);
    await ready(restored, page.url());
    await restored.getByRole('button', { name: '目录备份与恢复', exact: true }).click();
    await restored.getByTestId('catalog-restore-file').setInputFiles({ name: 'parametric.zip', mimeType: 'application/zip', buffer: archive.bytes });
    await expect(restored.locator('.catalog-success')).toContainText('已恢复 3 张照片');
    await restored.getByRole('button', { name: '完成', exact: true }).click();
    await selectPhoto(restored, file.name); await expectParametric(restored); await expectPixels(restored, composed);
    await restored.getByRole('button', { name: '撤销', exact: true }).click(); await expectPixels(restored, parametric);
    await restored.getByRole('button', { name: '重做', exact: true }).click(); await expectPixels(restored, composed);
    await saved(restored); await restored.reload(); await expect(restored.locator('.loading-overlay')).not.toBeVisible();
    await selectPhoto(restored, file.name); await expectParametric(restored); await expectPixels(restored, composed);
  } finally { await context.close(); }
  expect(errors).toEqual([]);
});

test('parametric gestures commit on release, remain separate history steps, and discard cancelled or stale drafts', async ({ page }) => {
  test.setTimeout(120000);
  const errors: string[] = []; trackErrors(page, errors);
  await ready(page); await importRamps(page, ['parametric-gestures.png']); await openCurve(page);
  const original = await pixels(page);
  await beginRegionDrag(page);
  await expect.poll(async () => Number(await curveValue(page, 'darks').inputValue())).toBeGreaterThan(0);
  await expectPixels(page, original); await page.mouse.up();
  await expect.poll(async () => fingerprint(await pixels(page))).not.toBe(fingerprint(original));
  const first = await pixels(page);
  await beginRegionDrag(page, '亮调'); await expectPixels(page, first); await page.mouse.up();
  await expect.poll(async () => fingerprint(await pixels(page))).not.toBe(fingerprint(first));
  const second = await pixels(page);
  await page.getByRole('button', { name: '撤销', exact: true }).click(); await expectPixels(page, first);
  await page.getByRole('button', { name: '重做', exact: true }).click(); await expectPixels(page, second);
  const graph = editor(page); await graph.scrollIntoViewIfNeeded();
  const bounds = (await graph.boundingBox())!;
  const split = graph.getByRole('slider', { name: '参数曲线阴影分界手柄', exact: true });
  const handle = (await split.boundingBox())!;
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2); await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width * 0.33, handle.y + handle.height / 2, { steps: 6 });
  await expectPixels(page, second); await page.mouse.up();
  await expect.poll(async () => Number(await curveValue(page, 'shadowSplit').inputValue())).toBeGreaterThan(25);
  await expect.poll(async () => fingerprint(await pixels(page))).not.toBe(fingerprint(second));
  const movedSplit = await pixels(page);
  const darkValue = await curveValue(page, 'darks').inputValue();
  for (const cancel of ['Escape', 'Control+z', 'Meta+z', 'pointercancel']) {
    await beginRegionDrag(page, '暗调', 0.13);
    await expect(curveValue(page, 'darks')).not.toHaveValue(darkValue);
    if (cancel === 'pointercancel') await graph.dispatchEvent('pointercancel', { pointerId: 1 });
    else await page.keyboard.press(cancel);
    await page.mouse.up(); await expect(curveValue(page, 'darks')).toHaveValue(darkValue);
    await expectPixels(page, movedSplit);
  }
  await beginRegionDrag(page, '暗调', 0.13);
  await page.getByRole('button', { name: '撤销', exact: true }).evaluate(element => (element as HTMLButtonElement).click());
  await page.mouse.up(); await expectPixels(page, second);
  await page.getByRole('button', { name: '重做', exact: true }).click(); await expectPixels(page, movedSplit);
  await beginRegionDrag(page, '暗调', 0.13);
  await page.locator('.filmstrip-photo').first().evaluate(element => (element as HTMLButtonElement).click());
  await page.mouse.up(); await expectParametric(page, DEFAULTS);
  await selectPhoto(page, 'parametric-gestures.png'); await openCurve(page); await expectPixels(page, movedSplit);
  await beginRegionDrag(page, '暗调', 0.13);
  await page.getByRole('button', { name: '点曲线模式', exact: true }).evaluate(element => (element as HTMLButtonElement).click());
  await page.mouse.up(); await openCurve(page); await expectPixels(page, movedSplit);
  await graph.scrollIntoViewIfNeeded();
  const regionKeys = ['shadows', 'darks', 'lights', 'highlights'] as const;
  const regionValues = await Promise.all(regionKeys.map(key => curveValue(page, key).inputValue()));
  const keyboardBounds = (await graph.boundingBox())!;
  const keyboardHandle = (await split.boundingBox())!;
  await page.mouse.move(keyboardHandle.x + keyboardHandle.width / 2, keyboardHandle.y + keyboardHandle.height / 2); await page.mouse.down();
  await page.mouse.move(keyboardBounds.x + keyboardBounds.width * 0.36, keyboardHandle.y + keyboardHandle.height / 2, { steps: 6 });
  await page.mouse.up();
  // 拖动完成后直接用真实焦点微调，不能主动 focus 掩盖焦点落错对象。
  await expect(split).toBeFocused();
  const beforeKey = Number(await curveValue(page, 'shadowSplit').inputValue());
  await page.keyboard.press('ArrowRight');
  await expect(curveValue(page, 'shadowSplit')).toHaveValue(String(beforeKey + 1));
  for (const [index, key] of regionKeys.entries()) await expect(curveValue(page, key)).toHaveValue(regionValues[index]);
  await page.keyboard.press('ArrowLeft');
  await expect(curveValue(page, 'shadowSplit')).toHaveValue(String(beforeKey));
  for (const [index, key] of regionKeys.entries()) await expect(curveValue(page, key)).toHaveValue(regionValues[index]);
  await value(page, LABELS.shadowSplit, 99);
  const splits = await Promise.all((['shadowSplit', 'midtoneSplit', 'highlightSplit'] as const).map(async key => Number(await curveValue(page, key).inputValue())));
  expect(splits[0]).toBeGreaterThanOrEqual(1); expect(splits[2]).toBeLessThanOrEqual(99);
  expect(splits[1] - splits[0]).toBeGreaterThanOrEqual(1); expect(splits[2] - splits[1]).toBeGreaterThanOrEqual(1);
  expect(errors).toEqual([]);
});

test('curve copy, synchronization, preset JSON and catalog include parametric, master and RGB adjustments selectively', async ({ page }) => {
  test.setTimeout(120000);
  const errors: string[] = []; trackErrors(page, errors);
  const names = ['parametric-source.png', 'parametric-copy.png', 'parametric-sync.png'];
  await ready(page); await importRamps(page, names); await setParametric(page);
  await pointCurve(page, 'RGB', 55); await pointCurve(page, '蓝色', 65);
  await page.getByRole('button', { name: '复制设置', exact: true }).click();
  const copy = page.getByRole('dialog', { name: '复制调整设置', exact: true });
  await copy.getByRole('button', { name: '取消全选', exact: true }).click();
  await copy.getByRole('checkbox', { name: '色调曲线', exact: true }).check();
  await copy.getByRole('button', { name: '复制所选设置', exact: true }).click();
  await page.getByRole('button', { name: '保存当前调整为预设', exact: true }).click();
  const preset = page.getByRole('dialog', { name: '新建用户预设', exact: true });
  await preset.getByLabel('预设名称', { exact: true }).fill('区域与通道曲线');
  await preset.getByRole('button', { name: '取消全选预设设置', exact: true }).click();
  await preset.getByRole('checkbox', { name: '色调曲线', exact: true }).check();
  await preset.getByRole('button', { name: '保存预设', exact: true }).click();
  const exported = await exportPresets(page); const settings = exported.json.presets[0].settings;
  expect(Object.keys(settings).sort()).toEqual(['channelCurves', 'curve', 'parametricCurve']);
  expect(settings.parametricCurve).toEqual(CONFIGURED); expect(settings.curve[2].y).toBe(0.55);
  expect(settings.channelCurves.blue[2].y).toBe(0.65);
  await selectPhoto(page, names[1]); await value(page, '色温', -25); await value(page, '曝光度', -0.4); await saved(page);
  const unedited = await pixels(page);
  await page.getByRole('button', { name: '粘贴', exact: true }).click(); await expectParametric(page);
  await pointCurve(page, 'RGB'); await expect(page.getByRole('spinbutton', { name: '曲线输出数值', exact: true })).toHaveValue('55');
  await pointCurve(page, '蓝色'); await expect(page.getByRole('spinbutton', { name: '曲线输出数值', exact: true })).toHaveValue('65');
  await expect(page.getByRole('spinbutton', { name: '色温数值', exact: true })).toHaveValue('-25');
  await expect(page.getByRole('spinbutton', { name: '曝光度数值', exact: true })).toHaveValue('-0.4');
  await expect.poll(async () => fingerprint(await pixels(page))).not.toBe(fingerprint(unedited));
  const copied = await pixels(page);
  await page.getByRole('button', { name: '撤销', exact: true }).click(); await expectParametric(page, DEFAULTS); await expectPixels(page, unedited);
  await page.getByRole('button', { name: '重做', exact: true }).click(); await expectPixels(page, copied);
  await selectPhoto(page, names[2]); await value(page, '色温', -15); await value(page, '曝光度', 0.25);
  await page.getByRole('button', { name: `切换到 ${names[0]}`, exact: true }).click({ modifiers: ['ControlOrMeta'] });
  await page.getByRole('button', { name: '同步设置', exact: true }).click();
  const sync = page.getByRole('dialog', { name: '同步调整设置', exact: true });
  await sync.getByRole('button', { name: '取消全选', exact: true }).click();
  await sync.getByRole('checkbox', { name: '色调曲线', exact: true }).check();
  await sync.getByRole('button', { name: '同步到 1 张照片', exact: true }).click();
  await selectPhoto(page, names[2]); await expectParametric(page); await saved(page);
  const synchronized = await pixels(page);
  await expect(page.getByRole('spinbutton', { name: '色温数值', exact: true })).toHaveValue('-15');
  await expect(page.getByRole('spinbutton', { name: '曝光度数值', exact: true })).toHaveValue('0.25');
  await page.getByRole('button', { name: '撤销', exact: true }).click(); await expectParametric(page, DEFAULTS);
  await page.getByRole('button', { name: '应用用户预设 区域与通道曲线', exact: true }).click();
  await expectParametric(page); await expectPixels(page, synchronized);
  const invalid = { ...exported.json, presets: [exported.json.presets[0], { ...exported.json.presets[0], id: 'bad-split', settings: { parametricCurve: { ...CONFIGURED, shadowSplit: 60, midtoneSplit: 50 } } }] };
  await page.getByTestId('user-preset-import').setInputFiles({ name: 'invalid-splits.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(invalid)) });
  await expect(page.locator('.user-presets').getByRole('alert')).toContainText('现有预设保持不变');
  await expect(page.locator('.user-preset-row')).toHaveCount(1);
  await page.getByTestId('user-preset-import').setInputFiles({ name: 'parametric-presets.json', mimeType: 'application/json', buffer: exported.bytes });
  await expect(page.locator('.user-preset-row')).toHaveCount(2);
  const imported = await exportPresets(page);
  expect(new Set(imported.json.presets.map((preset: { id: string }) => preset.id)).size).toBe(2);
  expect(imported.json.presets.map((preset: { settings: unknown }) => preset.settings)).toEqual([settings, settings]);
  await page.getByRole('button', { name: '撤销', exact: true }).click(); await expectParametric(page, DEFAULTS);
  await page.getByRole('button', { name: '应用用户预设 区域与通道曲线', exact: true }).last().click();
  await expectParametric(page); await expectPixels(page, synchronized); await saved(page);
  await page.reload(); await expect(page.locator('.loading-overlay')).not.toBeVisible();
  await selectPhoto(page, names[2]); await expectParametric(page); await expectPixels(page, synchronized);
  const archive = await backup(page);
  expect(archive.manifest.presets.map((preset: { settings: unknown }) => preset.settings)).toEqual([settings, settings]);
  for (const name of names) expect(archive.manifest.photos.find((photo: { name: string }) => photo.name === name).edits.parametricCurve).toEqual(CONFIGURED);
  expect(errors).toEqual([]);
});

test('mobile touch adjusts a region and split without scrolling the drawer and preserves pixels after refresh', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  try {
    const page = await context.newPage(); const errors: string[] = []; trackErrors(page, errors);
    await ready(page); await importRamps(page, ['parametric-touch.png']);
    await page.getByRole('button', { name: '打开调整面板', exact: true }).click(); await openCurve(page);
    const graph = editor(page); await graph.scrollIntoViewIfNeeded();
    const bounds = (await graph.boundingBox())!;
    const original = await pixels(page);
    const cdp = await context.newCDPSession(page);
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x = 0, y = 0) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
    const dark = (await graph.getByRole('slider', { name: '参数曲线暗调区域', exact: true }).boundingBox())!;
    const x = dark.x + dark.width / 2; const y = bounds.y + bounds.height * 0.5;
    await touch('touchStart', x, y); await touch('touchMove', x, y - bounds.height * 0.18);
    await expectPixels(page, original); await touch('touchEnd');
    await expect.poll(async () => Number(await curveValue(page, 'darks').inputValue())).toBeGreaterThan(0);
    await expect.poll(async () => fingerprint(await pixels(page))).not.toBe(fingerprint(original));
    const shaded = await pixels(page);
    const handle = (await graph.getByRole('slider', { name: '参数曲线阴影分界手柄', exact: true }).boundingBox())!;
    await touch('touchStart', handle.x + handle.width / 2, handle.y + handle.height / 2);
    await touch('touchMove', bounds.x + bounds.width * 0.35, handle.y + handle.height / 2); await touch('touchEnd');
    await expect.poll(async () => Number(await curveValue(page, 'shadowSplit').inputValue())).toBeGreaterThan(25);
    await expect.poll(async () => fingerprint(await pixels(page))).not.toBe(fingerprint(shaded));
    const result = await pixels(page);
    const darkValue = await curveValue(page, 'darks').inputValue(); const splitValue = await curveValue(page, 'shadowSplit').inputValue();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    expect((await graph.boundingBox())!.y).toBeCloseTo(bounds.y, 0);
    await saved(page); await page.screenshot({ path: '/tmp/lrc-qa/parametric-curve-mobile.png' });
    await page.reload(); await expect(page.locator('.loading-overlay')).not.toBeVisible(); await selectPhoto(page, 'parametric-touch.png');
    await page.getByRole('button', { name: '打开调整面板', exact: true }).click(); await openCurve(page);
    await expect(curveValue(page, 'darks')).toHaveValue(darkValue); await expect(curveValue(page, 'shadowSplit')).toHaveValue(splitValue);
    await expectPixels(page, result);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    expect(errors).toEqual([]);
  } finally { await context.close(); }
});
