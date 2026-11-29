import { expect, test, type Locator, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

interface CanvasSnapshot {
  width: number;
  height: number;
  hash: number;
  alphaHash: number;
  samples: number[][];
}

async function waitForSaved(page: Page) {
  await expect(page.locator('.save-status')).toHaveText('已保存到本地');
}

async function importSyntheticPhoto(page: Page, kind: 'gray' | 'grid', name: string) {
  const encoded = await page.evaluate((pattern) => {
    const canvas = document.createElement('canvas');
    canvas.width = pattern === 'gray' ? 300 : 320;
    canvas.height = pattern === 'gray' ? 180 : 240;
    const context = canvas.getContext('2d')!;
    if (pattern === 'gray') {
      [40, 128, 220].forEach((value, index) => {
        context.fillStyle = `rgb(${value}, ${value}, ${value})`;
        context.fillRect(index * 100, 0, 100, 180);
      });
    } else {
      const pixels = context.createImageData(canvas.width, canvas.height);
      for (let y = 0; y < canvas.height; y++) for (let x = 0; x < canvas.width; x++) {
        const index = (y * canvas.width + x) * 4;
        const gridLine = x % 32 < 2 || y % 24 < 2;
        pixels.data.set(gridLine ? [15, 15, 15, 255] : [Math.round(x / 319 * 220) + 20, Math.round(y / 239 * 220) + 20, 110, 255], index);
      }
      context.putImageData(pixels, 0, 0);
    }
    return canvas.toDataURL('image/png').split(',')[1];
  }, kind);
  await page.getByRole('button', { name: '导入照片…', exact: true }).click();
  await page.getByTestId('import-files').setInputFiles({ name, mimeType: 'image/png', buffer: Buffer.from(encoded, 'base64') });
  await expect(page.getByRole('dialog', { name: '导入照片', exact: true })).not.toBeVisible();
  await waitForSaved(page);
  await page.getByRole('button', { name: `查看 ${name}`, exact: true }).dblclick();
  await expect(page.locator('.image-positioner canvas')).toHaveAttribute('data-ready', 'true');
}

async function snapshot(canvas: Locator): Promise<CanvasSnapshot> {
  await expect(canvas).toHaveAttribute('data-ready', 'true');
  return canvas.evaluate((element) => {
    const image = element as HTMLCanvasElement;
    const data = image.getContext('2d')!.getImageData(0, 0, image.width, image.height).data;
    let hash = 2166136261;
    let alphaHash = 2166136261;
    for (let index = 0; index < data.length; index++) {
      hash = Math.imul(hash ^ data[index], 16777619);
      if (index % 4 === 3) alphaHash = Math.imul(alphaHash ^ data[index], 16777619);
    }
    const samples = [1 / 6, 0.5, 5 / 6].map((position) => {
      const index = (Math.floor(image.height * 0.5) * image.width + Math.floor(image.width * position)) * 4;
      return [...data.slice(index, index + 4)];
    });
    return { width: image.width, height: image.height, hash: hash >>> 0, alphaHash: alphaHash >>> 0, samples };
  });
}

const mainSnapshot = (page: Page) => snapshot(page.locator('.image-positioner canvas'));

async function setNumber(page: Page, label: string, value: number) {
  const field = page.getByRole('spinbutton', { name: `${label}数值`, exact: true });
  await field.fill(String(value));
  await field.press('Enter');
  await expect(field).toHaveValue(String(value));
}

async function openPanel(page: Page, name: string) {
  const button = page.getByRole('button', { name, exact: true });
  if (await button.getAttribute('aria-expanded') === 'false') await button.click();
}

async function exportPngSnapshot(page: Page): Promise<CanvasSnapshot> {
  await page.locator('.header-export').click();
  await page.getByLabel('导出格式', { exact: true }).selectOption('png');
  await page.getByLabel('导出尺寸', { exact: true }).selectOption('0');
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出 1 张照片', exact: true }).click();
  const downloaded = await downloading;
  expect(downloaded.suggestedFilename()).toMatch(/-edited\.png$/);
  const data = await readFile((await downloaded.path())!);
  return page.evaluate(async (encoded) => {
    const image = new Image();
    image.src = `data:image/png;base64,${encoded}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    let hash = 2166136261;
    let alphaHash = 2166136261;
    for (let index = 0; index < pixels.length; index++) {
      hash = Math.imul(hash ^ pixels[index], 16777619);
      if (index % 4 === 3) alphaHash = Math.imul(alphaHash ^ pixels[index], 16777619);
    }
    const samples = [1 / 6, 0.5, 5 / 6].map((position) => {
      const index = (Math.floor(canvas.height * 0.5) * canvas.width + Math.floor(canvas.width * position)) * 4;
      return [...pixels.slice(index, index + 4)];
    });
    return { width: canvas.width, height: canvas.height, hash: hash >>> 0, alphaHash: alphaHash >>> 0, samples };
  }, data.toString('base64'));
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.loading-overlay')).not.toBeVisible();
  await expect(page.locator('.filmstrip-photo')).toHaveCount(2);
  await expect(page.locator('.image-positioner canvas')).toHaveAttribute('data-ready', 'true');
});

test('split color grading changes real gray pixels, survives history and refresh, and matches PNG export', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await importSyntheticPhoto(page, 'gray', 'grading-gray.png');
  const original = await mainSnapshot(page);
  expect(original.samples).toEqual([[40, 40, 40, 255], [128, 128, 128, 255], [220, 220, 220, 255]]);
  await openPanel(page, '色彩分级');
  const regions = page.getByRole('group', { name: '色彩分级区域', exact: true });
  await regions.getByRole('button', { name: '阴影', exact: true }).click();
  await setNumber(page, '阴影分级色相', 240);
  await setNumber(page, '阴影分级饱和度', 70);
  await expect.poll(async () => { const color = (await mainSnapshot(page)).samples[0]; return color[2] - color[0]; }).toBeGreaterThan(10);
  await regions.getByRole('button', { name: '高光', exact: true }).click();
  await setNumber(page, '高光分级色相', 45);
  await setNumber(page, '高光分级饱和度', 60);
  await expect.poll(async () => { const color = (await mainSnapshot(page)).samples[2]; return color[0] - color[2]; }).toBeGreaterThan(10);
  const splitGraded = await mainSnapshot(page);
  expect(splitGraded.hash).not.toBe(original.hash);
  await setNumber(page, '分级平衡', 30);
  await expect.poll(async () => (await mainSnapshot(page)).hash).not.toBe(splitGraded.hash);
  const balanced = await mainSnapshot(page);
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await expect.poll(() => mainSnapshot(page)).toEqual(splitGraded);
  await page.getByRole('button', { name: '重做', exact: true }).click();
  await expect.poll(() => mainSnapshot(page)).toEqual(balanced);
  await waitForSaved(page);
  await page.reload();
  await expect(page.locator('.loading-overlay')).not.toBeVisible();
  await page.getByRole('button', { name: '切换到 grading-gray.png', exact: true }).click();
  await expect.poll(() => mainSnapshot(page)).toEqual(balanced);
  await openPanel(page, '色彩分级');
  await expect(page.getByRole('spinbutton', { name: '分级平衡数值', exact: true })).toHaveValue('30');
  expect(await exportPngSnapshot(page)).toEqual(balanced);
  expect(errors).toEqual([]);
});

test('manual perspective changes geometry, resets cleanly, composes with crop, and keeps before geometry', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await importSyntheticPhoto(page, 'grid', 'perspective-grid.png');
  const original = await mainSnapshot(page);
  expect([original.width, original.height]).toEqual([320, 240]);
  await openPanel(page, '变换');
  await setNumber(page, '垂直透视', 45);
  await expect.poll(async () => (await mainSnapshot(page)).hash).not.toBe(original.hash);
  await page.locator('label[for="slider-垂直透视"]').dblclick();
  await expect(page.getByRole('spinbutton', { name: '垂直透视数值', exact: true })).toHaveValue('0');
  await expect.poll(() => mainSnapshot(page)).toEqual(original);
  await setNumber(page, '垂直透视', 35);
  await setNumber(page, '水平透视', -20);
  await setNumber(page, '变换缩放', 115);
  await setNumber(page, '水平偏移', 5);
  await expect.poll(async () => (await mainSnapshot(page)).hash).not.toBe(original.hash);
  const transformed = await mainSnapshot(page);
  expect([transformed.width, transformed.height]).toEqual([320, 240]);
  await page.getByRole('button', { name: '重置透视变换', exact: true }).click();
  await expect.poll(() => mainSnapshot(page)).toEqual(original);
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await expect.poll(() => mainSnapshot(page)).toEqual(transformed);
  await page.getByRole('button', { name: '裁剪工具', exact: true }).click();
  await page.getByLabel('裁剪宽高比', { exact: true }).selectOption('0');
  const area = await page.locator('.image-positioner').boundingBox();
  expect(area).not.toBeNull();
  await page.mouse.move(area!.x + area!.width * 0.2, area!.y + area!.height * 0.2);
  await page.mouse.down();
  await page.mouse.move(area!.x + area!.width * 0.8, area!.y + area!.height * 0.8, { steps: 6 });
  await page.mouse.up();
  await page.getByRole('button', { name: '完成裁剪', exact: true }).click();
  await expect.poll(async () => (await mainSnapshot(page)).width).toBeLessThan(320);
  const cropped = await mainSnapshot(page);
  expect(cropped.width).toBeGreaterThan(180);
  expect(cropped.height).toBeGreaterThan(135);
  expect(cropped.height).toBeLessThan(150);
  await setNumber(page, '曝光度', 0.7);
  await expect.poll(async () => (await mainSnapshot(page)).hash).not.toBe(cropped.hash);
  const edited = await mainSnapshot(page);
  expect([edited.width, edited.height]).toEqual([cropped.width, cropped.height]);
  await page.getByRole('button', { name: '修改前后对比', exact: true }).click();
  await expect(page.locator('.comparison canvas')).toHaveCount(2);
  await expect.poll(() => snapshot(page.locator('.comparison canvas').first())).toEqual(cropped);
  await expect.poll(() => snapshot(page.locator('.comparison canvas').nth(1))).toEqual(edited);
  expect(edited.alphaHash).toBe(cropped.alphaHash);
  expect(await exportPngSnapshot(page)).toEqual(edited);
  await waitForSaved(page);
  await page.reload();
  await expect(page.locator('.loading-overlay')).not.toBeVisible();
  await page.getByRole('button', { name: '切换到 perspective-grid.png', exact: true }).click();
  await expect.poll(() => mainSnapshot(page)).toEqual(edited);
  expect(errors).toEqual([]);
});

test('legacy catalog records and history gain new editing defaults without losing prior edits', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await importSyntheticPhoto(page, 'gray', 'legacy-catalog.png');
  const original = await mainSnapshot(page);
  await setNumber(page, '曝光度', 0.75);
  await setNumber(page, '对比度', 15);
  await expect.poll(async () => (await mainSnapshot(page)).hash).not.toBe(original.hash);
  const edited = await mainSnapshot(page);
  await waitForSaved(page);
  const legacy = await page.evaluate(() => new Promise<{ exposure: number; contrast: number; histories: number; hasNewFields: boolean }>((resolve, reject) => {
    const opening = indexedDB.open('classic-web-darkroom');
    opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      const db = opening.result;
      const transaction = db.transaction('photos', 'readwrite');
      const request = transaction.objectStore('photos').openCursor();
      let result: { exposure: number; contrast: number; histories: number; hasNewFields: boolean } | undefined;
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return;
        const record = cursor.value;
        if (record.name === 'legacy-catalog.png') {
          for (const settings of [record.edits, ...record.history.map((entry: { settings: Record<string, unknown> }) => entry.settings)]) {
            delete settings.colorGrading;
            delete settings.perspective;
            delete settings.retouches;
          }
          cursor.update(record);
          result = { exposure: record.edits.exposure, contrast: record.edits.contrast, histories: record.history.length, hasNewFields: 'colorGrading' in record.edits || 'perspective' in record.edits || 'retouches' in record.edits };
        }
        cursor.continue();
      };
      transaction.oncomplete = () => { db.close(); if (result) resolve(result); else reject(new Error('Legacy test record was not found.')); };
      transaction.onerror = () => { db.close(); reject(transaction.error); };
      transaction.onabort = () => { db.close(); reject(transaction.error); };
    };
  }));
  expect(legacy).toEqual({ exposure: 0.75, contrast: 15, histories: 3, hasNewFields: false });
  await page.reload();
  await expect(page.locator('.loading-overlay')).not.toBeVisible();
  await page.getByRole('button', { name: '切换到 legacy-catalog.png', exact: true }).click();
  await expect(page.getByRole('spinbutton', { name: '曝光度数值', exact: true })).toHaveValue('0.75');
  await expect(page.getByRole('spinbutton', { name: '对比度数值', exact: true })).toHaveValue('15');
  await expect.poll(() => mainSnapshot(page)).toEqual(edited);
  await openPanel(page, '色彩分级');
  await expect(page.getByRole('spinbutton', { name: '中间调分级饱和度数值', exact: true })).toHaveValue('0');
  await openPanel(page, '变换');
  await expect(page.getByRole('spinbutton', { name: '变换缩放数值', exact: true })).toHaveValue('100');
  await expect(page.getByRole('button', { name: '重置透视变换', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: '重置透视变换', exact: true }).click();
  await expect.poll(() => mainSnapshot(page)).toEqual(edited);
  await page.getByRole('button', { name: '修复工具', exact: true }).click();
  await expect(page.getByRole('group', { name: '修复画笔模式', exact: true })).toBeVisible();
  await expect(page.locator('.image-error')).toHaveCount(0);
  await page.getByRole('button', { name: '调整参数', exact: true }).click();
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await expect(page.getByRole('spinbutton', { name: '对比度数值', exact: true })).toHaveValue('0');
  await expect(page.getByRole('spinbutton', { name: '曝光度数值', exact: true })).toHaveValue('0.75');
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await expect.poll(() => mainSnapshot(page)).toEqual(original);
  await expect(page.getByRole('spinbutton', { name: '曝光度数值', exact: true })).toHaveValue('0');
  await page.getByRole('button', { name: '重做', exact: true }).click();
  await page.getByRole('button', { name: '重做', exact: true }).click();
  await expect.poll(() => mainSnapshot(page)).toEqual(edited);
  await waitForSaved(page);
  expect(errors).toEqual([]);
});

test('downscaled retouch preserves high-frequency pixels outside the brush, zero-opacity pixels, and source alpha', async ({ page }) => {
  const results = await page.evaluate(async () => {
    // 使用真实浏览器 Canvas 验证采样行为，避免 DOM 模拟器掩盖重采样回归。
    const enginePath = '/src/lib/image-engine.ts';
    const defaultsPath = '/src/lib/defaults.ts';
    const { renderPhoto } = await import(enginePath) as typeof import('../src/lib/image-engine');
    const { defaultEdits } = await import(defaultsPath) as typeof import('../src/lib/defaults');
    const source = document.createElement('canvas');
    source.width = 1536;
    source.height = 1024;
    const context = source.getContext('2d')!;
    const original = context.createImageData(source.width, source.height);
    const results = [];
    for (const withAlpha of [false, true]) {
      for (let y = 0; y < source.height; y++) for (let x = 0; x < source.width; x++) {
        const index = (y * source.width + x) * 4;
        original.data[index] = (x * 17 + y * 3) % 256;
        original.data[index + 1] = (x * 5 + y * 13) % 256;
        original.data[index + 2] = (x * 7 + y * 19) % 256;
        original.data[index + 3] = withAlpha ? 40 + ((x + y) % 216) : 255;
      }
      context.putImageData(original, 0, 0);
      for (const maxDimension of [1000, 1400]) {
        const settings = defaultEdits();
        const stroke = { id: 'sampling-regression', mode: 'clone' as const, radius: 0.03, feather: 0, opacity: 100, points: [{ x: 0.7, y: 0.5 }], source: { x: 0.2, y: 0.5 } };
        const before = renderPhoto(source, settings, { maxDimension });
        const after = renderPhoto(source, { ...settings, retouches: [stroke] }, { maxDimension });
        const noOp = renderPhoto(source, { ...settings, retouches: [{ ...stroke, opacity: 0 }] }, { maxDimension });
        const beforePixels = before.getContext('2d')!.getImageData(0, 0, before.width, before.height).data;
        const afterPixels = after.getContext('2d')!.getImageData(0, 0, after.width, after.height).data;
        const noOpPixels = noOp.getContext('2d')!.getImageData(0, 0, noOp.width, noOp.height).data;
        let outsideChanges = 0;
        let insideChanges = 0;
        let alphaChanges = 0;
        let noOpChanges = 0;
        for (let y = 0; y < before.height; y++) for (let x = 0; x < before.width; x++) {
          const index = (y * before.width + x) * 4;
          // 为局部边缘插值保留余量，检验远离笔触的全部像素。
          const inside = x > 0.65 * before.width && x < 0.75 * before.width && y > 0.43 * before.height && y < 0.57 * before.height;
          for (let channel = 0; channel < 4; channel++) {
            if (beforePixels[index + channel] !== noOpPixels[index + channel]) noOpChanges++;
            if (beforePixels[index + channel] === afterPixels[index + channel]) continue;
            if (channel === 3) alphaChanges++;
            else if (inside) insideChanges++;
            else outsideChanges++;
          }
        }
        results.push({ maxDimension, withAlpha, outsideChanges, insideChanges, alphaChanges, noOpChanges });
        before.width = 0;
        after.width = 0;
        noOp.width = 0;
      }
    }
    return results;
  });
  for (const result of results) {
    expect(result.outsideChanges, JSON.stringify(result)).toBe(0);
    expect(result.insideChanges, JSON.stringify(result)).toBeGreaterThan(0);
    expect(result.alphaChanges, JSON.stringify(result)).toBe(0);
    expect(result.noOpChanges, JSON.stringify(result)).toBe(0);
  }
});
