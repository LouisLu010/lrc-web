import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createCfaDng } from '../src/lib/raw/cfa-dng.fixture';

if (process.env.RAW_E2E_BASE_URL) test.use({ baseURL: process.env.RAW_E2E_BASE_URL });

async function pixel(page: Page) {
  const canvas = page.locator('.image-positioner .photo-canvas');
  await expect(canvas).toHaveAttribute('data-ready', 'true');
  return canvas.evaluate((element) => {
    const image = element as HTMLCanvasElement;
    return [...image.getContext('2d')!.getImageData(32, 96, 1, 1).data];
  });
}

test('real PNG imports normalize empty and generic MIME metadata while preserving source bytes', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/');
  await expect(page.locator('.loading-overlay')).not.toBeVisible();
  await expect(page.locator('.filmstrip-photo')).toHaveCount(2);
  await page.getByRole('button', { name: '导入照片…', exact: true }).click();
  await page.getByTestId('import-files').evaluate(async element => {
    const transfer = new DataTransfer();
    for (const [name, type, color] of [['empty-mime.png', '', '#41739d'], ['generic-mime.png', 'application/octet-stream', '#735941']]) {
      const canvas = document.createElement('canvas'); canvas.width = 24; canvas.height = 16;
      const context = canvas.getContext('2d')!; context.fillStyle = color; context.fillRect(0, 0, 24, 16);
      const png = await new Promise<Blob>(resolve => canvas.toBlob(blob => resolve(blob!), 'image/png'));
      transfer.items.add(new File([png], name, { type }));
    }
    (element as HTMLInputElement).files = transfer.files;
    element.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await expect(page.getByRole('dialog', { name: '导入照片', exact: true })).not.toBeVisible();
  await expect(page.locator('.photo-card')).toHaveCount(4);
  await expect(page.locator('.save-status')).toHaveText('已保存到本地');
  const saved = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => { const request = indexedDB.open('classic-web-darkroom'); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
    const transaction = db.transaction(['photos', 'originals'], 'readonly');
    const read = <T,>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
    const [photos, originals] = await Promise.all([read(transaction.objectStore('photos').getAll()), read(transaction.objectStore('originals').getAll())]);
    db.close();
    return photos.filter(photo => photo.name.includes('-mime.png')).map(photo => ({ name: photo.name, mime: photo.mime, originalMime: originals.find(original => original.id === photo.id).blob.type, width: photo.width, height: photo.height }));
  });
  expect(saved).toEqual(expect.arrayContaining([
    { name: 'empty-mime.png', mime: 'image/png', originalMime: '', width: 24, height: 16 },
    { name: 'generic-mime.png', mime: 'image/png', originalMime: 'application/octet-stream', width: 24, height: 16 },
  ]));
  await page.getByRole('button', { name: '查看 empty-mime.png', exact: true }).dblclick();
  const canvas = page.locator('.image-positioner .photo-canvas');
  await expect(canvas).toHaveAttribute('data-ready', 'true');
  await expect.poll(() => canvas.evaluate(element => [...(element as HTMLCanvasElement).getContext('2d')!.getImageData(12, 8, 1, 1).data])).toEqual([65, 115, 157, 255]);
  await page.getByRole('button', { name: '切换到 generic-mime.png', exact: true }).click();
  await expect.poll(() => canvas.evaluate(element => [...(element as HTMLCanvasElement).getContext('2d')!.getImageData(12, 8, 1, 1).data])).toEqual([115, 89, 65, 255]);
  expect(errors).toEqual([]);
});

test('CFA-only DNG imports through a lazy Worker, keeps its original, persists, edits and exports', async ({ page }) => {
  const errors: string[] = [];
  const wasmRequests: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => { if (request.url().includes('.wasm')) wasmRequests.push(request.url()); });
  await page.goto('/');
  await expect(page.locator('.loading-overlay')).not.toBeVisible();
  await expect(page.locator('.filmstrip-photo')).toHaveCount(2);
  expect(wasmRequests).toHaveLength(0);
  await page.getByRole('button', { name: '导入照片…', exact: true }).click();
  await expect(page.getByTestId('import-files')).toHaveAttribute('accept', /\.dng/);
  const workerPromise = page.waitForEvent('worker');
  await page.getByTestId('import-files').setInputFiles({ name: 'sensor-only.dng', mimeType: 'image/x-adobe-dng', buffer: Buffer.from(createCfaDng()) });
  const worker = await workerPromise;
  expect(worker.url()).toMatch(/raw.worker/);
  await expect(page.getByRole('dialog', { name: '导入照片', exact: true })).not.toBeVisible();
  await expect(page.locator('.photo-card')).toHaveCount(3);
  await expect(page.locator('.save-status')).toHaveText('已保存到本地');
  expect(wasmRequests.length).toBeGreaterThan(0);
  await page.getByRole('button', { name: '查看 sensor-only.dng', exact: true }).dblclick();
  const initial = await pixel(page);
  expect(initial[0]).toBeGreaterThan(initial[1] + 60);
  await page.getByRole('spinbutton', { name: '曝光度数值', exact: true }).fill('-1');
  await expect.poll(async () => (await pixel(page))[0]).toBeLessThan(initial[0]);
  const edited = await pixel(page);
  await expect(page.locator('.save-status')).toHaveText('已保存到本地');
  const saved = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('classic-web-darkroom');
      request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
    });
    const transaction = db.transaction(['photos', 'originals'], 'readonly');
    const photos = await new Promise<any[]>((resolve, reject) => { const request = transaction.objectStore('photos').getAll(); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
    const photo = photos.find(item => item.name === 'sensor-only.dng');
    const original = await new Promise<any>((resolve, reject) => { const request = transaction.objectStore('originals').get(photo.id); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
    db.close();
    const prefix = [...new Uint8Array(await original.blob.slice(0, 4).arrayBuffer())];
    return { prefix, originalSize: original.blob.size, previewType: original.previewBlob?.type, raw: photo.raw };
  });
  expect(saved.prefix).toEqual([73, 73, 42, 0]);
  expect(saved.originalSize).toBe(createCfaDng().byteLength);
  expect(saved.previewType).toBe('image/png');
  expect(saved.raw).toMatchObject({ sensorWidth: 192, sensorHeight: 128, outputBitDepth: 8, colorSpace: 'srgb' });
  await page.reload();
  await expect(page.locator('.loading-overlay')).not.toBeVisible();
  await page.getByRole('button', { name: '切换到 sensor-only.dng', exact: true }).click();
  await expect(page.getByRole('spinbutton', { name: '曝光度数值', exact: true })).toHaveValue('-1');
  await expect.poll(() => pixel(page)).toEqual(edited);
  await page.locator('.header-export').click();
  await page.getByLabel('导出格式', { exact: true }).selectOption('png');
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出 1 张照片', exact: true }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('sensor-only-edited.png');
  const bytes = await readFile((await download.path())!);
  expect(bytes.readUInt32BE(16)).toBe(192);
  expect(bytes.readUInt32BE(20)).toBe(128);
  const outputPixel = await page.evaluate(async data => {
    const image = new Image(); image.src = `data:image/png;base64,${data}`; await image.decode();
    const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
    const context = canvas.getContext('2d')!; context.drawImage(image, 0, 0);
    return [...context.getImageData(32, 96, 1, 1).data];
  }, bytes.toString('base64'));
  expect(outputPixel).toEqual(edited);
  expect(errors).toEqual([]);
  await page.screenshot({ path: '/tmp/lrc-qa/raw-dng-editor.png' });
});
