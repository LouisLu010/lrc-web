import { expect, test, type Locator, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import type { PhotoRecord } from '../src/types';

type Direction = 'left-right' | 'top-bottom';
type Mode = 'full' | 'split';
const root = (page: Page) => page.locator('.comparison');
const before = (page: Page) => page.locator('.comparison-before .photo-canvas');
const after = (page: Page) => page.locator('.comparison-after .photo-canvas');
const main = (page: Page) => page.locator('.image-positioner > .photo-canvas');
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const photoButton = (page: Page, name: string) => button(page, `切换到 ${name}`);
const files = ['comparison-coordinates.png', 'comparison-other.png'];

function errorsOf(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  return errors;
}
async function saved(page: Page) { await expect(page.locator('.save-status')).toHaveText('已保存到本地'); }
async function settle(page: Page) { await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))); }
async function records(page: Page) {
  return page.evaluate(() => new Promise<PhotoRecord[]>((resolve, reject) => {
    const request = indexedDB.open('classic-web-darkroom'); request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result; const transaction = db.transaction('photos', 'readonly'); const photos = transaction.objectStore('photos').getAll();
      transaction.oncomplete = () => { db.close(); resolve(photos.result as PhotoRecord[]); };
      transaction.onerror = transaction.onabort = () => { db.close(); reject(transaction.error); };
    };
  }));
}
async function prepare(page: Page) {
  await page.goto('/'); await expect(page.locator('.loading-overlay')).not.toBeVisible();
  const fixture = await page.evaluate(names => names.map((name, index) => {
    const canvas = document.createElement('canvas'); canvas.width = 360; canvas.height = 240; const drawing = canvas.getContext('2d')!;
    // 每个位置颜色独立，中心十字与四边可识别，不能让错误缩放凭对称图案通过。
    for (let y = 0; y < 6; y++) for (let x = 0; x < 9; x++) {
      drawing.fillStyle = `rgb(${35 + x * 20}, ${30 + y * 32}, ${45 + ((x * 3 + y * 2 + index) % 9) * 18})`;
      drawing.fillRect(x * 40, y * 40, 40, 40);
    }
    drawing.fillStyle = '#f1ead6'; drawing.fillRect(176, 12, 8, 216); drawing.fillRect(12, 116, 336, 8);
    drawing.fillStyle = '#cf462b'; drawing.fillRect(0, 0, 360, 6); drawing.fillStyle = '#39c793'; drawing.fillRect(0, 234, 360, 6);
    drawing.fillStyle = '#344acc'; drawing.fillRect(0, 6, 6, 228); drawing.fillStyle = '#d3ad32'; drawing.fillRect(354, 6, 6, 228);
    return { name, data: canvas.toDataURL('image/png').split(',')[1] };
  }), files);
  await button(page, '添加更多照片').click(); await page.getByTestId('import-files').setInputFiles(fixture.map(file => ({ name: file.name, mimeType: 'image/png', buffer: Buffer.from(file.data, 'base64') })));
  await expect(page.getByRole('dialog', { name: '导入照片', exact: true })).not.toBeVisible(); await saved(page);
  await photoButton(page, files[0]).click(); await page.getByRole('navigation', { name: '工作模块', exact: true }).getByRole('button', { name: '修改照片', exact: true }).click();
  await expect(main(page)).toHaveAttribute('data-ready', 'true');
}
async function exposure(page: Page, value: number) {
  const input = page.getByRole('spinbutton', { name: '曝光度数值', exact: true }); await input.fill(String(value)); await input.press('Enter'); await saved(page);
}
async function layout(page: Page, direction: Direction, mode: Mode) {
  await button(page, direction === 'left-right' ? '左右对比' : '上下对比').click();
  const split = button(page, '分屏对比'); if (await split.getAttribute('aria-pressed') !== String(mode === 'split')) await split.click();
  await expect(root(page)).toHaveClass(new RegExp(`\\bcomparison-${direction}\\b`)); await expect(root(page)).toHaveClass(new RegExp(`\\bcomparison-mode-${mode}\\b`));
  await expect(before(page)).toHaveAttribute('data-ready', 'true'); await expect(after(page)).toHaveAttribute('data-ready', 'true'); await settle(page);
}
async function digest(canvas: Locator) {
  await expect(canvas).toHaveAttribute('data-ready', 'true');
  return canvas.evaluate(async element => {
    const image = element as HTMLCanvasElement; const bytes = await crypto.subtle.digest('SHA-256', image.getContext('2d')!.getImageData(0, 0, image.width, image.height).data);
    return { width: image.width, height: image.height, hash: [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, '0')).join('') };
  });
}
async function histogram(page: Page) { return page.locator('.histogram path').evaluateAll(paths => paths.map(path => path.getAttribute('d'))); }
async function state(page: Page) { return root(page).evaluate(element => ({ zoom: Number(element.getAttribute('data-zoom')), x: Number(element.getAttribute('data-pan-x')), y: Number(element.getAttribute('data-pan-y')) })); }
async function zoom2(page: Page) { await button(page, '适合窗口').click(); await button(page, '放大照片').click(); await button(page, '放大照片').click(); await expect(root(page)).toHaveAttribute('data-zoom', '2'); await settle(page); }
async function pan(page: Page, dx: number, dy: number) {
  const box = (await root(page).boundingBox())!; const point = { x: box.x + box.width * 0.28, y: box.y + box.height * 0.62 };
  await page.mouse.move(point.x, point.y); await page.mouse.down(); await page.mouse.move(point.x + dx, point.y + dy, { steps: 6 }); await page.mouse.up(); await settle(page);
}
async function sameTransform(page: Page, expected?: { x: number; y: number }) {
  const transforms = await page.locator('.comparison-photo-positioner').evaluateAll(elements => elements.map(element => {
    const matrix = new DOMMatrix(getComputedStyle(element).transform); return { x: matrix.e, y: matrix.f };
  }));
  expect(transforms).toHaveLength(2); expect(transforms[0]).toEqual(transforms[1]);
  if (expected) { expect(transforms[0].x).toBeCloseTo(expected.x, 3); expect(transforms[0].y).toBeCloseTo(expected.y, 3); }
}
async function fixedSeam(page: Page, direction: Direction) {
  const box = (await root(page).boundingBox())!; const seam = (await page.locator('.comparison-seam').boundingBox())!;
  if (direction === 'left-right') { expect(seam.x + seam.width / 2).toBeCloseTo(box.x + box.width / 2, 0); expect(seam.height).toBeCloseTo(box.height, 0); }
  else { expect(seam.y + seam.height / 2).toBeCloseTo(box.y + box.height / 2, 0); expect(seam.width).toBeCloseTo(box.width, 0); }
  return seam;
}

async function screenshotPixels(page: Page, direction: Direction, mode: Mode, zoom = 1, shift = { x: 0, y: 0 }, path?: string) {
  if (mode === 'split') {
    const viewport = (await root(page).boundingBox())!;
    for (const pane of await page.locator('.comparison-pane').all()) {
      const box = (await pane.boundingBox())!;
      for (const key of ['x', 'y', 'width', 'height'] as const) expect(box[key]).toBeCloseTo(viewport[key], 1);
    }
  }
  await settle(page); const screenshot = await page.screenshot({ path, scale: 'css' });
  const result = await page.evaluate(async ({ screenshot, direction, mode, zoom, shift }) => {
    const picture = new Image(); picture.src = `data:image/png;base64,${screenshot}`; await picture.decode();
    const buffer = document.createElement('canvas'); buffer.width = picture.width; buffer.height = picture.height; const drawing = buffer.getContext('2d')!; drawing.drawImage(picture, 0, 0);
    const screen = drawing.getImageData(0, 0, buffer.width, buffer.height).data;
    const comparison = document.querySelector('.comparison')!; const viewport = comparison.getBoundingClientRect();
    const labels = [...comparison.querySelectorAll('.comparison-label')].map(element => element.getBoundingClientRect());
    const canvases = [...comparison.querySelectorAll('.photo-canvas')].map(element => element as HTMLCanvasElement);
    const sources = canvases.map(canvas => ({ width: canvas.width, height: canvas.height, pixels: canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data }));
    const panes = [...comparison.querySelectorAll('.comparison-pane')].map(element => element.getBoundingClientRect());
    const counts = [0, 0]; const blanks = [0, 0]; const mismatches: unknown[] = [];
    const background = [...comparison.querySelectorAll('.comparison-side')].map(element => getComputedStyle(element).backgroundColor.match(/[\d.]+/g)!.slice(0, 3).map(Number));
    for (let py = Math.ceil(viewport.top + 8); py < viewport.bottom - 8; py += 13) for (let px = Math.ceil(viewport.left + 8); px < viewport.right - 8; px += 13) {
      if (labels.some(label => px >= label.left - 3 && px <= label.right + 3 && py >= label.top - 3 && py <= label.bottom + 3)) continue;
      let side: number;
      if (mode === 'split') {
        const coordinate = direction === 'left-right' ? px + 0.5 - viewport.left : py + 0.5 - viewport.top; const midpoint = (direction === 'left-right' ? viewport.width : viewport.height) / 2;
        if (Math.abs(coordinate - midpoint) <= 3) continue; side = coordinate < midpoint ? 0 : 1;
      } else {
        side = panes.findIndex(pane => px > pane.left + 3 && px < pane.right - 3 && py > pane.top + 3 && py < pane.bottom - 3); if (side < 0) continue;
      }
      // 仅从整观察框与原始像素计算 contain；不读取产品的 canvas 布局或 geometry 函数。
      const pane = mode === 'split' ? viewport : panes[side]; const source = sources[side]; const factor = Math.min(pane.width / source.width, pane.height / source.height) * zoom;
      const width = source.width * factor; const height = source.height * factor;
      const sx = (px + 0.5 - (pane.left + (pane.width - width) / 2 + shift.x)) / factor;
      const sy = (py + 0.5 - (pane.top + (pane.height - height) / 2 + shift.y)) / factor;
      let expected: number[];
      if (sx < -3 || sx > source.width + 3 || sy < -3 || sy > source.height + 3) { expected = background[side]; blanks[side]++; }
      else {
        const x = Math.floor(sx); const y = Math.floor(sy); if (x < 3 || y < 3 || x >= source.width - 3 || y >= source.height - 3) continue;
        const offset = (y * source.width + x) * 4; expected = [...source.pixels.slice(offset, offset + 3)];
        let flat = true;
        for (const dx of [-3, 0, 3]) for (const dy of [-3, 0, 3]) {
          const neighbor = ((y + dy) * source.width + x + dx) * 4;
          if (expected.some((channel, index) => Math.abs(channel - source.pixels[neighbor + index]) > 1)) flat = false;
        }
        if (!flat) continue; counts[side]++;
      }
      const offset = (py * buffer.width + px) * 4; const actual = [...screen.slice(offset, offset + 3)];
      if (actual.some((channel, index) => Math.abs(channel - expected[index]) > 2) && mismatches.length < 12) mismatches.push({ side, px, py, source: { x: sx, y: sy }, actual, expected });
    }
    return { counts, blanks, mismatches, viewport: { width: viewport.width, height: viewport.height } };
  }, { screenshot: screenshot.toString('base64'), direction, mode, zoom, shift });
  expect(result.mismatches, JSON.stringify(result)).toEqual([]); for (const count of result.counts) expect(count).toBeGreaterThan(8); return result;
}

async function exportDigest(page: Page) {
  await page.locator('.header-export').click(); const dialog = page.getByRole('dialog', { name: '导出照片', exact: true }); await dialog.getByLabel('导出格式', { exact: true }).selectOption('png');
  const pending = page.waitForEvent('download'); await dialog.getByRole('button', { name: '导出 1 张照片', exact: true }).click(); const bytes = await readFile((await (await pending).path())!); await expect(dialog).not.toBeVisible();
  return page.evaluate(async data => {
    const image = new Image(); image.src = `data:image/png;base64,${data}`; await image.decode(); const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
    const context = canvas.getContext('2d')!; context.drawImage(image, 0, 0); const bytes = await crypto.subtle.digest('SHA-256', context.getImageData(0, 0, canvas.width, canvas.height).data);
    return { width: canvas.width, height: canvas.height, hash: [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, '0')).join('') };
  }, bytes.toString('base64'));
}
async function crop(page: Page, portrait: boolean) {
  await button(page, '裁剪工具').click(); await button(page, '重置').click(); if (portrait) await button(page, '顺时针旋转').click();
  await page.getByLabel('裁剪宽高比', { exact: true }).selectOption('0'); await expect(main(page)).toHaveAttribute('data-ready', 'true'); const box = (await page.locator('.image-positioner').boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.1, box.y + box.height * 0.1); await page.mouse.down(); await page.mouse.move(box.x + box.width * 0.9, box.y + box.height * 0.85, { steps: 6 }); await page.mouse.up();
  await button(page, '完成裁剪').click(); await saved(page);
}

test('four comparison layouts show exact whole-viewport coordinates without rerendering, catalog writes, histogram changes or exporting Before', async ({ page }) => {
  test.setTimeout(120000); const errors = errorsOf(page); await prepare(page); await exposure(page, 0.8); const expected = await digest(main(page)); const original = await records(page); const graph = await histogram(page);
  await layout(page, 'left-right', 'full'); const initial = [await digest(before(page)), await digest(after(page))]; const handles = [await before(page).elementHandle(), await after(page).elementHandle()];
  await root(page).evaluate(element => {
    const observer = new MutationObserver(mutations => element.setAttribute('data-e2e-renders', String(Number(element.getAttribute('data-e2e-renders') ?? 0) + mutations.length)));
    element.querySelectorAll('.photo-canvas').forEach(canvas => observer.observe(canvas, { attributes: true, attributeFilter: ['width', 'height', 'data-ready'] }));
  });
  for (const direction of ['left-right', 'top-bottom'] as const) for (const mode of ['full', 'split'] as const) {
    await layout(page, direction, mode); await screenshotPixels(page, direction, mode, 1, { x: 0, y: 0 }, `/tmp/lrc-qa/develop-comparison-${direction}-${mode}.png`);
    expect(await before(page).evaluate((element, original) => element === original, handles[0])).toBe(true); expect(await after(page).evaluate((element, original) => element === original, handles[1])).toBe(true);
    expect([await digest(before(page)), await digest(after(page))]).toEqual(initial); await expect.poll(() => histogram(page)).toEqual(graph);
  }
  expect(await root(page).getAttribute('data-e2e-renders')).toBeNull(); expect(await records(page)).toEqual(original); expect(await exportDigest(page)).toEqual(expected);
  await button(page, '单张视图').click(); await button(page, '修改前后对比').click(); await expect(root(page)).toHaveClass(/comparison-top-bottom/); await expect(button(page, '分屏对比')).toHaveAttribute('aria-pressed', 'true');
  await page.reload(); await expect(page.locator('.loading-overlay')).not.toBeVisible(); await photoButton(page, files[0]).click(); await page.getByRole('navigation', { name: '工作模块', exact: true }).getByRole('button', { name: '修改照片', exact: true }).click();
  await expect(button(page, '单张视图')).toHaveAttribute('aria-pressed', 'true'); await button(page, '修改前后对比').click(); await expect(root(page)).toHaveClass(/comparison-left-right/); await expect(root(page)).toHaveClass(/comparison-mode-full/); expect(await records(page)).toEqual(original); expect(errors).toEqual([]);
});

test('split zoom and two-axis pan preserve matching coordinates, transforms and the stationary seam in both directions', async ({ page }) => {
  test.setTimeout(120000); const errors = errorsOf(page); await prepare(page); await exposure(page, -0.5); const original = await records(page);
  for (const direction of ['left-right', 'top-bottom'] as const) {
    await layout(page, direction, 'split'); await zoom2(page); const seam = await fixedSeam(page, direction);
    await screenshotPixels(page, direction, 'split', 2); await pan(page, -37, -29); expect((await state(page)).x).not.toBe(0); expect((await state(page)).y).not.toBe(0); await sameTransform(page, { x: -37, y: -29 });
    expect(await fixedSeam(page, direction)).toEqual(seam); await screenshotPixels(page, direction, 'split', 2, { x: -37, y: -29 }, `/tmp/lrc-qa/develop-comparison-${direction}-zoom-pan.png`);
    await pan(page, 5000, -5000); expect(await state(page)).toMatchObject({ x: 1, y: -1 }); await sameTransform(page); expect(await fixedSeam(page, direction)).toEqual(seam);
    await button(page, '适合窗口').click(); expect(await state(page)).toEqual({ zoom: 1, x: 0, y: 0 }); await sameTransform(page, { x: 0, y: 0 }); await screenshotPixels(page, direction, 'split');
  }
  for (const direction of ['left-right', 'top-bottom'] as const) { await layout(page, direction, 'full'); await zoom2(page); await pan(page, -35, -24); await sameTransform(page); await button(page, '适合窗口').click(); await screenshotPixels(page, direction, 'full'); }
  expect(await records(page)).toEqual(original); expect(errors).toEqual([]);
});

test('independent portrait Before and landscape After retain contain and letterbox in all four layouts', async ({ page }) => {
  test.setTimeout(120000); const errors = errorsOf(page); await prepare(page); await crop(page, true); await exposure(page, -0.4); const baseline = await digest(main(page)); expect(baseline.height).toBeGreaterThan(baseline.width);
  await button(page, '将当前设置用作修改前').click(); await saved(page); await crop(page, false); await exposure(page, 0.7); const edited = await digest(main(page)); expect(edited.width).toBeGreaterThan(edited.height); const original = await records(page);
  for (const direction of ['left-right', 'top-bottom'] as const) for (const mode of ['full', 'split'] as const) {
    await layout(page, direction, mode); expect(await digest(before(page))).toEqual(baseline); expect(await digest(after(page))).toEqual(edited);
    const pixels = await screenshotPixels(page, direction, mode, 1, { x: 0, y: 0 }, `/tmp/lrc-qa/develop-comparison-crops-${direction}-${mode}.png`); expect(pixels.blanks[0] + pixels.blanks[1]).toBeGreaterThan(10);
  }
  expect(await exportDigest(page)).toEqual(edited); expect(await records(page)).toEqual(original); expect(errors).toEqual([]);
});

test('pointer capture ends on cancel, lost capture, resize, layout changes, photo changes, view changes and editing tools', async ({ page }) => {
  test.setTimeout(120000); const errors = errorsOf(page); await prepare(page); await layout(page, 'left-right', 'split');
  const start = async () => {
    await zoom2(page); const box = (await root(page).boundingBox())!; await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.6); await page.mouse.down(); await page.mouse.move(box.x + box.width * 0.3 - 20, box.y + box.height * 0.6 - 18);
    await expect(root(page)).toHaveClass(/is-panning/); expect(await root(page).evaluate(element => element.hasPointerCapture(1))).toBe(true);
  };
  await start(); await root(page).dispatchEvent('pointercancel', { pointerId: 1, pointerType: 'mouse', isPrimary: true }); await expect(root(page)).not.toHaveClass(/is-panning/);
  expect(await root(page).evaluate(element => element.hasPointerCapture(1))).toBe(false); const stopped = await state(page); await page.mouse.move(50, 50); expect(await state(page)).toEqual(stopped); await page.mouse.up();
  await start(); await root(page).evaluate(element => element.releasePointerCapture(1)); await page.mouse.move(60, 60); await expect(root(page)).not.toHaveClass(/is-panning/); await page.mouse.up();
  await start(); await page.setViewportSize({ width: 1460, height: 960 }); await expect(root(page)).not.toHaveClass(/is-panning/); expect(await root(page).evaluate(element => element.hasPointerCapture(1))).toBe(false);
  const resized = await state(page); await page.mouse.move(70, 70); expect(await state(page)).toEqual(resized); await page.mouse.up();
  await start(); await button(page, '上下对比').evaluate(element => (element as HTMLButtonElement).click()); await expect(root(page)).not.toHaveClass(/is-panning/); expect(await root(page).evaluate(element => element.hasPointerCapture(1))).toBe(false);
  const changed = await state(page); await page.mouse.move(60, 60); expect(await state(page)).toEqual(changed); await page.mouse.up();
  await start(); await photoButton(page, files[1]).evaluate(element => (element as HTMLButtonElement).click()); await expect(root(page)).not.toHaveClass(/is-panning/); expect(await state(page)).toEqual({ zoom: 1, x: 0, y: 0 }); await page.mouse.up();
  await start(); await button(page, '单张视图').evaluate(element => (element as HTMLButtonElement).click()); await expect(root(page)).toHaveCount(0); await page.mouse.up(); await button(page, '修改前后对比').click(); expect(await state(page)).toEqual({ zoom: 1, x: 0, y: 0 });
  await start(); await button(page, '裁剪工具').evaluate(element => (element as HTMLButtonElement).click()); await expect(root(page)).toHaveCount(0); await page.mouse.up(); await expect(page.locator('.image-positioner')).toHaveAttribute('data-zoom', '1'); await button(page, '完成裁剪').click(); expect(errors).toEqual([]);
});

for (const width of [375, 320]) test(`touch comparison at ${width}px keeps all layouts and controls usable and releases capture on cancel`, async ({ browser }) => {
  test.setTimeout(120000); const context = await browser.newContext({ viewport: { width, height: width === 375 ? 667 : 568 }, hasTouch: true, isMobile: true }); const page = await context.newPage(); const errors = errorsOf(page);
  try {
    await prepare(page); await button(page, '打开调整面板').tap(); await exposure(page, 0.6); await button(page, '打开调整面板').tap(); const original = await records(page);
    for (const direction of ['top-bottom', 'left-right'] as const) for (const mode of ['full', 'split'] as const) {
      await layout(page, direction, mode); await screenshotPixels(page, direction, mode, 1, { x: 0, y: 0 }, `/tmp/lrc-qa/develop-comparison-mobile-${width}-${direction}-${mode}.png`);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    }
    for (const name of ['分屏对比', '左右对比', '上下对比', '将当前设置用作修改前', '适合窗口', '放大照片', '缩小照片']) {
      const box = (await button(page, name).boundingBox())!; expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(width); expect(box.y + box.height).toBeLessThanOrEqual(page.viewportSize()!.height);
    }
    await layout(page, 'top-bottom', 'split'); await zoom2(page); const seam = await fixedSeam(page, 'top-bottom'); const box = (await root(page).boundingBox())!; const point = { x: box.x + box.width * 0.65, y: box.y + box.height * 0.65 };
    await root(page).evaluate(element => element.addEventListener('pointerdown', event => element.setAttribute('data-e2e-pointer', String((event as PointerEvent).pointerId))));
    const session = await context.newCDPSession(page); await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
    await expect(root(page)).toHaveClass(/is-panning/); expect(await root(page).evaluate(element => element.hasPointerCapture(Number(element.getAttribute('data-e2e-pointer'))))).toBe(true);
    await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: point.x - 26, y: point.y - 20 }] }); await settle(page); expect((await state(page)).x).not.toBe(0); expect((await state(page)).y).not.toBe(0); await sameTransform(page, { x: -26, y: -20 }); expect(await fixedSeam(page, 'top-bottom')).toEqual(seam);
    await screenshotPixels(page, 'top-bottom', 'split', 2, { x: -26, y: -20 }); await session.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] }); await expect(root(page)).not.toHaveClass(/is-panning/);
    expect(await root(page).evaluate(element => element.hasPointerCapture(Number(element.getAttribute('data-e2e-pointer'))))).toBe(false); const stopped = await state(page);
    await root(page).dispatchEvent('pointermove', { pointerId: Number(await root(page).getAttribute('data-e2e-pointer')), pointerType: 'touch', isPrimary: true, clientX: 8, clientY: 8 }); expect(await state(page)).toEqual(stopped);
    await session.detach(); await button(page, '适合窗口').tap(); expect(await state(page)).toEqual({ zoom: 1, x: 0, y: 0 }); expect(await records(page)).toEqual(original); expect(errors).toEqual([]);
  } finally { await context.close(); }
});
