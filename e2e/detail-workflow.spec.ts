import { expect, test, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import JSZip from 'jszip';

const WIDTH = 96;
const HEIGHT = 64;
const DETAIL = {
  sharpeningRadius: 2.1,
  sharpeningDetail: 40,
  sharpeningMasking: 20,
  luminanceNoise: 80,
  luminanceDetail: 35,
  luminanceContrast: 15,
  colorNoise: 80,
  colorDetail: 45,
  colorSmoothness: 70,
};
const DEFAULT_DETAIL = {
  sharpeningRadius: 1,
  sharpeningDetail: 25,
  sharpeningMasking: 0,
  luminanceNoise: 0,
  luminanceDetail: 50,
  luminanceContrast: 0,
  colorNoise: 0,
  colorDetail: 50,
  colorSmoothness: 50,
};
const LABELS: Record<keyof typeof DETAIL, string> = {
  sharpeningRadius: '锐化半径',
  sharpeningDetail: '锐化细节',
  sharpeningMasking: '锐化蒙版',
  luminanceNoise: '明亮度降噪',
  luminanceDetail: '明亮度细节',
  luminanceContrast: '明亮度对比度',
  colorNoise: '颜色降噪',
  colorDetail: '颜色细节',
  colorSmoothness: '颜色平滑度',
};

async function ready(page: Page, url = '/') {
  await page.goto(url);
  await expect(page.locator('.loading-overlay')).not.toBeVisible();
  await expect(page.locator('.filmstrip-photo')).toHaveCount(2);
}

function trackErrors(page: Page, errors: string[]) {
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
}

async function openPanel(page: Page, title: string) {
  const button = page.getByRole('button', { name: title, exact: true });
  if (await button.getAttribute('aria-expanded') === 'false') await button.click();
}

async function value(page: Page, label: string, number: number) {
  const input = page.getByRole('spinbutton', { name: `${label}数值`, exact: true });
  await input.fill(String(number));
  await input.press('Enter');
}

async function selectPhoto(page: Page, name: string) {
  await page.getByRole('button', { name: `切换到 ${name}`, exact: true }).click();
  await page.getByRole('button', { name: '修改照片', exact: true }).click();
  await expect(page.locator('.image-positioner > .photo-canvas')).toHaveAttribute('aria-label', `${name} 编辑预览`);
}

async function noisyPng(page: Page, variant = 0) {
  const base64 = await page.evaluate(({ width, height, variant }) => {
    const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
    const context = canvas.getContext('2d')!;
    const image = context.createImageData(width, height);
    let seed = 1937;
    const noise = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return ((seed >>> 16) % 49) - 24; };
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const index = (y * width + x) * 4;
      const base = x < width / 2 ? 100 : 160;
      if (y < height / 2) {
        const luminance = base + noise();
        image.data[index] = image.data[index + 1] = image.data[index + 2] = luminance;
      } else {
        const red = base + noise(); const blue = base + noise();
        image.data[index] = red; image.data[index + 2] = blue;
        image.data[index + 1] = Math.round((base - 0.2126 * red - 0.0722 * blue) / 0.7152);
      }
      image.data[index + 3] = 255;
    }
    // 每张文件仅修改边角像素，防止内容去重，同时保持测量区域完全一致。
    image.data[0] = 100 + variant;
    context.putImageData(image, 0, 0);
    return canvas.toDataURL('image/png').split(',')[1];
  }, { width: WIDTH, height: HEIGHT, variant });
  return Buffer.from(base64, 'base64');
}

async function importPngs(page: Page, names: string[]) {
  const files = [];
  for (const [index, name] of names.entries()) files.push({ name, mimeType: 'image/png', buffer: await noisyPng(page, index) });
  await page.getByRole('button', { name: '添加更多照片', exact: true }).click();
  await page.getByTestId('import-files').setInputFiles(files);
  await expect(page.getByRole('dialog', { name: '导入照片', exact: true })).not.toBeVisible();
  await expect(page.locator('.filmstrip-photo')).toHaveCount(names.length + 2);
  await selectPhoto(page, names[0]);
  return files;
}

function summarizePixels(frame: { width: number; height: number; data: number[] }) {
  const samples: number[] = []; let chroma = 0;
  // 远离图像边缘和中央阶跃，分别测量灰度噪声与近似等亮度彩色噪声。
  for (let y = 8; y < 24; y++) for (let x = 8; x < 40; x++) {
    const i = (y * frame.width + x) * 4;
    samples.push(frame.data[i] * 0.2126 + frame.data[i + 1] * 0.7152 + frame.data[i + 2] * 0.0722);
  }
  for (let y = 40; y < 56; y++) for (let x = 8; x < 40; x++) {
    const i = (y * frame.width + x) * 4;
    chroma += (frame.data[i] - frame.data[i + 1]) ** 2 + (frame.data[i + 2] - frame.data[i + 1]) ** 2;
  }
  const mean = samples.reduce((sum, value) => sum + value, 0) / samples.length;
  return {
    width: frame.width,
    height: frame.height,
    hash: createHash('sha256').update(Buffer.from(frame.data)).digest('hex'),
    luminanceVariance: samples.reduce((sum, value) => sum + (value - mean) ** 2, 0) / samples.length,
    chromaEnergy: chroma / samples.length,
  };
}

async function pixels(page: Page) {
  const canvas = page.locator('.image-positioner > .photo-canvas');
  await expect(canvas).toHaveAttribute('data-ready', 'true');
  return summarizePixels(await canvas.evaluate(element => {
    const canvas = element as HTMLCanvasElement;
    return { width: canvas.width, height: canvas.height, data: [...canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data] };
  }));
}

async function decodedPng(page: Page, bytes: Buffer) {
  return summarizePixels(await page.evaluate(async base64 => {
    const image = new Image(); image.src = `data:image/png;base64,${base64}`; await image.decode();
    const canvas = document.createElement('canvas'); canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d')!; context.drawImage(image, 0, 0);
    return { width: canvas.width, height: canvas.height, data: [...context.getImageData(0, 0, canvas.width, canvas.height).data] };
  }, bytes.toString('base64')));
}

async function expectDetail(page: Page, detail = DETAIL, sharpness = 125) {
  await openPanel(page, '细节');
  await expect(page.getByRole('spinbutton', { name: '锐化数值', exact: true })).toHaveValue(String(sharpness));
  for (const [key, label] of Object.entries(LABELS)) {
    await expect(page.getByRole('spinbutton', { name: `${label}数值`, exact: true })).toHaveValue(String(detail[key as keyof typeof DETAIL]));
  }
}

async function setDetail(page: Page) {
  await openPanel(page, '细节');
  await value(page, '锐化', 125);
  for (const [key, label] of Object.entries(LABELS)) await value(page, label, DETAIL[key as keyof typeof DETAIL]);
  await expectDetail(page);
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

test('detail denoising changes real PNG pixels and survives history, refresh, export, snapshots and catalog restore', async ({ page, browser }) => {
  test.setTimeout(120000);
  const errors: string[] = []; trackErrors(page, errors);
  await ready(page);
  const [file] = await importPngs(page, ['detail-noise.png']);
  const original = await decodedPng(page, file.buffer);
  await expect.poll(() => pixels(page)).toEqual(original);
  await openPanel(page, '细节');
  await value(page, '明亮度降噪', 80);
  await expect.poll(async () => (await pixels(page)).luminanceVariance).toBeLessThan(original.luminanceVariance * 0.9);
  const luminance = await pixels(page);
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await expect.poll(() => pixels(page)).toEqual(original);
  await page.getByRole('button', { name: '重做', exact: true }).click();
  await expect.poll(() => pixels(page)).toEqual(luminance);
  await value(page, '颜色降噪', 80);
  await expect.poll(async () => (await pixels(page)).chromaEnergy).toBeLessThan(luminance.chromaEnergy * 0.9);
  const denoised = await pixels(page);
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await expect.poll(() => pixels(page)).toEqual(luminance);
  await page.getByRole('button', { name: '重做', exact: true }).click();
  await expect.poll(() => pixels(page)).toEqual(denoised);
  await setDetail(page);
  await expect.poll(async () => (await pixels(page)).hash).not.toBe(denoised.hash);
  await expect(page.locator('.save-status')).toHaveText('已保存到本地');
  const edited = await pixels(page);
  await page.reload(); await expect(page.locator('.loading-overlay')).not.toBeVisible();
  await selectPhoto(page, file.name); await expectDetail(page);
  await expect.poll(() => pixels(page)).toEqual(edited);
  await openPanel(page, '副本与快照');
  await page.getByRole('textbox', { name: '快照名称', exact: true }).fill('细节完整快照');
  await page.getByRole('button', { name: '保存快照', exact: true }).click();
  await value(page, '明亮度降噪', 0);
  await expect.poll(async () => (await pixels(page)).hash).not.toBe(edited.hash);
  await page.getByRole('button', { name: '恢复快照 细节完整快照', exact: true }).click();
  await expectDetail(page); await expect.poll(() => pixels(page)).toEqual(edited);
  await page.locator('.header-export').click();
  await page.getByLabel('导出格式', { exact: true }).selectOption('png');
  await page.getByLabel('导出尺寸', { exact: true }).selectOption('0');
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出 1 张照片', exact: true }).click();
  const exported = await readFile((await (await downloading).path())!);
  expect(await decodedPng(page, exported)).toEqual(edited);
  const archive = await backup(page);
  const photo = archive.manifest.photos.find((photo: { name: string }) => photo.name === file.name);
  expect(photo.edits).toMatchObject({ sharpness: 125, detail: DETAIL });
  expect(photo.history[0].settings.detail).toEqual(DEFAULT_DETAIL);
  expect(photo.history[photo.historyIndex].settings.detail).toEqual(DETAIL);
  expect(photo.snapshots[0].settings).toMatchObject({ sharpness: 125, detail: DETAIL });
  expect(await archive.zip.file(photo.asset.path)!.async('nodebuffer')).toEqual(file.buffer);
  await page.screenshot({ path: '/tmp/lrc-qa/detail-desktop.png' });
  const context = await browser.newContext({ viewport: { width: 1536, height: 1024 } });
  try {
    const restored = await context.newPage(); trackErrors(restored, errors);
    await ready(restored, page.url());
    await restored.getByRole('button', { name: '目录备份与恢复', exact: true }).click();
    await restored.getByTestId('catalog-restore-file').setInputFiles({ name: 'detail.zip', mimeType: 'application/zip', buffer: archive.bytes });
    await expect(restored.locator('.catalog-success')).toContainText('已恢复 3 张照片');
    await restored.getByRole('button', { name: '完成', exact: true }).click();
    await selectPhoto(restored, file.name); await expectDetail(restored);
    await expect.poll(() => pixels(restored)).toEqual(edited);
    await restored.getByRole('button', { name: '撤销', exact: true }).click();
    await expect(restored.getByRole('spinbutton', { name: '明亮度降噪数值', exact: true })).toHaveValue('0');
    await restored.getByRole('button', { name: '重做', exact: true }).click();
    await expect.poll(() => pixels(restored)).toEqual(edited);
    await expect(restored.locator('.save-status')).toHaveText('已保存到本地');
    await restored.reload(); await expect(restored.locator('.loading-overlay')).not.toBeVisible();
    await selectPhoto(restored, file.name); await expectDetail(restored);
    await expect.poll(() => pixels(restored)).toEqual(edited);
  } finally { await context.close(); }
  expect(errors).toEqual([]);
});

test('detail copy, synchronization and user preset transfer every control without replacing white balance or exposure', async ({ page }) => {
  test.setTimeout(120000);
  const errors: string[] = []; trackErrors(page, errors);
  await ready(page);
  const names = ['detail-source.png', 'detail-copy.png', 'detail-sync.png'];
  await importPngs(page, names);
  await value(page, '曝光度', 0.6); await value(page, '色温', 23); await setDetail(page);
  await page.getByRole('button', { name: '复制设置', exact: true }).click();
  const copy = page.getByRole('dialog', { name: '复制调整设置', exact: true });
  await copy.getByRole('button', { name: '取消全选', exact: true }).click();
  await copy.getByRole('checkbox', { name: '细节', exact: true }).check();
  await copy.getByRole('button', { name: '复制所选设置', exact: true }).click();
  await page.getByRole('button', { name: '保存当前调整为预设', exact: true }).click();
  const preset = page.getByRole('dialog', { name: '新建用户预设', exact: true });
  await preset.getByLabel('预设名称', { exact: true }).fill('降噪与锐化');
  await preset.getByRole('button', { name: '取消全选预设设置', exact: true }).click();
  await preset.getByRole('checkbox', { name: '细节', exact: true }).check();
  await preset.getByRole('button', { name: '保存预设', exact: true }).click();
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出预设 JSON', exact: true }).click();
  const jsonBytes = await readFile((await (await downloading).path())!);
  const exported = JSON.parse(jsonBytes.toString('utf8'));
  expect(exported.presets[0].settings).toEqual({ sharpness: 125, detail: DETAIL });
  await selectPhoto(page, names[1]);
  await value(page, '曝光度', -0.4); await value(page, '色温', -25);
  await expect(page.locator('.save-status')).toHaveText('已保存到本地');
  const unedited = await pixels(page);
  await page.getByRole('button', { name: '粘贴', exact: true }).click();
  await expectDetail(page);
  await expect(page.getByRole('spinbutton', { name: '曝光度数值', exact: true })).toHaveValue('-0.4');
  await expect(page.getByRole('spinbutton', { name: '色温数值', exact: true })).toHaveValue('-25');
  await expect.poll(async () => (await pixels(page)).hash).not.toBe(unedited.hash);
  const copied = await pixels(page);
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await expectDetail(page, DEFAULT_DETAIL, 0); await expect.poll(() => pixels(page)).toEqual(unedited);
  await page.getByRole('button', { name: '重做', exact: true }).click();
  await expectDetail(page); await expect.poll(() => pixels(page)).toEqual(copied);
  await selectPhoto(page, names[2]);
  await value(page, '曝光度', 0.25); await value(page, '色温', -15);
  await page.getByRole('button', { name: `切换到 ${names[0]}`, exact: true }).click({ modifiers: ['ControlOrMeta'] });
  await page.getByRole('button', { name: '同步设置', exact: true }).click();
  const sync = page.getByRole('dialog', { name: '同步调整设置', exact: true });
  await sync.getByRole('button', { name: '取消全选', exact: true }).click();
  await sync.getByRole('checkbox', { name: '细节', exact: true }).check();
  await sync.getByRole('button', { name: '同步到 1 张照片', exact: true }).click();
  await selectPhoto(page, names[2]); await expectDetail(page);
  await expect(page.getByRole('spinbutton', { name: '曝光度数值', exact: true })).toHaveValue('0.25');
  await expect(page.getByRole('spinbutton', { name: '色温数值', exact: true })).toHaveValue('-15');
  await expect(page.locator('.save-status')).toHaveText('已保存到本地');
  const synchronized = await pixels(page);
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await expectDetail(page, DEFAULT_DETAIL, 0);
  await page.getByRole('button', { name: '应用用户预设 降噪与锐化', exact: true }).click();
  await expectDetail(page); await expect.poll(() => pixels(page)).toEqual(synchronized);
  await expect(page.getByRole('spinbutton', { name: '曝光度数值', exact: true })).toHaveValue('0.25');
  await expect(page.getByRole('spinbutton', { name: '色温数值', exact: true })).toHaveValue('-15');
  const invalid = { ...exported, presets: [exported.presets[0], { ...exported.presets[0], id: 'invalid-detail', settings: { detail: { luminanceNoise: null } } }] };
  await page.getByTestId('user-preset-import').setInputFiles({ name: 'invalid-detail.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(invalid)) });
  await expect(page.locator('.user-presets').getByRole('alert')).toContainText('现有预设保持不变');
  await expect(page.locator('.user-preset-row')).toHaveCount(1);
  await page.getByTestId('user-preset-import').setInputFiles({ name: 'detail-presets.json', mimeType: 'application/json', buffer: jsonBytes });
  await expect(page.locator('.user-preset-row')).toHaveCount(2);
  await page.getByRole('button', { name: '撤销', exact: true }).click(); await expectDetail(page, DEFAULT_DETAIL, 0);
  await page.getByRole('button', { name: '应用用户预设 降噪与锐化', exact: true }).last().click();
  await expectDetail(page); await expect.poll(() => pixels(page)).toEqual(synchronized);
  await expect(page.locator('.save-status')).toHaveText('已保存到本地');
  await page.reload(); await expect(page.locator('.loading-overlay')).not.toBeVisible();
  await selectPhoto(page, names[2]); await expectDetail(page);
  await expect.poll(() => pixels(page)).toEqual(synchronized);
  const archive = await backup(page);
  expect(archive.manifest.presets).toHaveLength(2);
  expect(archive.manifest.presets.map((preset: { settings: unknown }) => preset.settings)).toEqual([{ sharpness: 125, detail: DETAIL }, { sharpness: 125, detail: DETAIL }]);
  expect(errors).toEqual([]);
});

test('mobile detail controls remain reachable and retain nondefault settings after refresh', async ({ page }) => {
  const errors: string[] = []; trackErrors(page, errors);
  await ready(page); await importPngs(page, ['detail-mobile.png']);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: '打开调整面板', exact: true }).click();
  await setDetail(page);
  await expect(page.getByRole('spinbutton', { name: '颜色平滑度数值', exact: true })).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await expect(page.locator('.save-status')).toHaveText('已保存到本地');
  await page.screenshot({ path: '/tmp/lrc-qa/detail-mobile.png' });
  await page.reload(); await expect(page.locator('.loading-overlay')).not.toBeVisible();
  await selectPhoto(page, 'detail-mobile.png');
  await page.getByRole('button', { name: '打开调整面板', exact: true }).click();
  await expectDetail(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  expect(errors).toEqual([]);
});
