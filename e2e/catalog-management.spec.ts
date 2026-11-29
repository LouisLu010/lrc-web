import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

async function ready(page: Page) {
  await page.goto('/');
  await expect(page.locator('.loading-overlay')).not.toBeVisible();
  await expect(page.locator('.filmstrip-photo')).toHaveCount(2);
  await expect(page.locator('.image-positioner canvas')).toHaveAttribute('data-ready', 'true');
}
async function saved(page: Page) { await expect(page.locator('.save-status')).toHaveText('已保存到本地'); }
async function exposure(page: Page, value: number) {
  const input = page.getByRole('spinbutton', { name: '曝光度数值', exact: true });
  await input.fill(String(value)); await input.press('Enter');
  await expect(input).toHaveValue(String(value));
}
async function versions(page: Page) {
  const button = page.getByRole('button', { name: '副本与快照', exact: true });
  if (await button.getAttribute('aria-expanded') === 'false') await button.click();
}
async function snapshot(page: Page, name: string) {
  await versions(page);
  await page.getByRole('textbox', { name: '快照名称', exact: true }).fill(name);
  await page.getByRole('button', { name: '保存快照', exact: true }).click();
  await expect(page.getByRole('button', { name: `恢复快照 ${name}`, exact: true })).toBeVisible();
}
async function imageHash(page: Page) {
  const canvas = page.locator('.image-positioner canvas');
  await expect(canvas).toHaveAttribute('data-ready', 'true');
  return canvas.evaluate(element => {
    const canvas = element as HTMLCanvasElement;
    const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
    let hash = 2166136261;
    for (const value of data) hash = Math.imul(hash ^ value, 16777619);
    return { width: canvas.width, height: canvas.height, hash: hash >>> 0 };
  });
}
async function backup(page: Page) {
  await page.getByRole('button', { name: '目录备份与恢复', exact: true }).click();
  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name: '下载目录备份', exact: true }).click();
  const download = await pending;
  expect(download.suggestedFilename()).toMatch(/^Classic-catalog-.*\.zip$/);
  const data = await readFile((await download.path())!);
  await expect(page.getByRole('status').filter({ hasText: '目录备份已下载' })).toBeVisible();
  await page.getByRole('button', { name: '完成', exact: true }).click();
  return data;
}
async function restore(page: Page, buffer: Buffer) {
  await page.getByRole('button', { name: '目录备份与恢复', exact: true }).click();
  await page.getByTestId('catalog-restore-file').setInputFiles({ name: 'Classic-catalog.zip', mimeType: 'application/zip', buffer });
}

test('catalog backup restores original bytes, versions, snapshots, history, and albums in a fresh browser', async ({ page, browser }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await ready(page);
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas'); canvas.width = 160; canvas.height = 120;
    const context = canvas.getContext('2d')!; context.fillStyle = '#526b81'; context.fillRect(0, 0, 160, 120); context.fillStyle = '#e6b470'; context.fillRect(20, 20, 60, 50);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  const imageFile = { name: 'archive-scene.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') };
  await page.getByRole('button', { name: '添加更多照片', exact: true }).click();
  await page.getByTestId('import-files').setInputFiles(imageFile);
  await expect(page.getByRole('dialog', { name: '导入照片', exact: true })).not.toBeVisible();
  await page.getByRole('navigation', { name: '工作模块' }).getByRole('button', { name: '修改照片', exact: true }).click();
  await exposure(page, 0.8);
  await snapshot(page, '暖色起点');
  await page.getByRole('button', { name: '加入收藏夹', exact: true }).click();
  await page.getByRole('textbox', { name: '收藏夹名称', exact: true }).fill('备份测试收藏');
  await page.getByRole('button', { name: '创建收藏夹', exact: true }).click();
  await page.getByRole('button', { name: '创建虚拟副本', exact: true }).click();
  await expect(page.locator('.filmstrip-photo')).toHaveCount(4);
  await expect(page.locator('.filmstrip-photo.current')).toHaveAttribute('aria-label', '切换到 archive-scene.png · 副本 1');
  await exposure(page, -0.6);
  await snapshot(page, '暗调版本');
  const copyImage = await imageHash(page);
  await page.getByRole('button', { name: '切换到 archive-scene.png', exact: true }).click();
  await expect(page.getByRole('spinbutton', { name: '曝光度数值', exact: true })).toHaveValue('0.8');
  const originalImage = await imageHash(page);
  expect(copyImage.hash).not.toBe(originalImage.hash);
  await saved(page);
  const zip = await backup(page);
  const context = await browser.newContext({ baseURL: new URL(page.url()).origin, viewport: { width: 1536, height: 1024 } });
  const restored = await context.newPage(); restored.on('pageerror', error => errors.push(error.message));
  try {
    await ready(restored);
    await restore(restored, zip);
    await expect(restored.locator('.catalog-success')).toHaveText('已恢复 4 张照片和 2 个收藏夹。');
    await restored.getByRole('button', { name: '完成', exact: true }).click();
    await expect(restored.locator('.filmstrip-photo')).toHaveCount(6);
    await restored.getByRole('button', { name: '切换到 archive-scene.png · 副本 1', exact: true }).click();
    await expect.poll(() => imageHash(restored)).toEqual(copyImage);
    await versions(restored);
    await expect(restored.getByRole('button', { name: '恢复快照 暖色起点', exact: true })).toBeVisible();
    await expect(restored.getByRole('button', { name: '恢复快照 暗调版本', exact: true })).toBeVisible();
    await restored.getByRole('button', { name: '恢复快照 暖色起点', exact: true }).click();
    await expect.poll(() => imageHash(restored)).toEqual(originalImage);
    await restored.getByRole('button', { name: '撤销', exact: true }).click();
    await expect.poll(() => imageHash(restored)).toEqual(copyImage);
    await saved(restored);
    await restored.reload();
    await expect(restored.locator('.loading-overlay')).not.toBeVisible();
    await restored.getByRole('button', { name: '切换到 archive-scene.png · 副本 1', exact: true }).click();
    await expect.poll(() => imageHash(restored)).toEqual(copyImage);
    const stored = await restored.evaluate(() => new Promise<{ originals: string[]; copyRootValid: boolean; albumName: string; snapshots: string[]; histories: number }>((resolve, reject) => {
      const opening = indexedDB.open('classic-web-darkroom');
      opening.onerror = () => reject(opening.error);
      opening.onsuccess = () => {
        const db = opening.result; const tx = db.transaction(['photos', 'originals', 'catalog'], 'readonly');
        const photos = tx.objectStore('photos').getAll(); const originals = tx.objectStore('originals').getAll(); const albums = tx.objectStore('catalog').get('albums');
        tx.oncomplete = () => {
          db.close();
          const original = photos.result.find(item => item.name === 'archive-scene.png' && !item.virtualCopyOf);
          const copy = photos.result.find(item => item.copyName === '副本 1');
          const selected = originals.result.filter(item => item.id === original.id || item.id === copy.id);
          void Promise.all(selected.map(item => item.blob.arrayBuffer().then((buffer: ArrayBuffer) => [...new Uint8Array(buffer)].join(',')))).then(originals => resolve({ originals, copyRootValid: copy.virtualCopyOf === original.id, albumName: albums.result.value.find((album: { id: string; name: string }) => original.albumIds.includes(album.id)).name, snapshots: copy.snapshots.map((snapshot: { name: string }) => snapshot.name), histories: copy.history.length }));
        };
        tx.onerror = () => { db.close(); reject(tx.error); };
      };
    }));
    expect(stored.originals).toEqual([imageFile.buffer.join(','), imageFile.buffer.join(',')]);
    expect(stored.copyRootValid).toBe(true);
    expect(stored.albumName).toBe('备份测试收藏');
    expect(stored.snapshots).toEqual(['暖色起点', '暗调版本']);
    expect(stored.histories).toBeGreaterThanOrEqual(3);
    await restored.getByRole('button', { name: '添加更多照片', exact: true }).click();
    await restored.getByTestId('import-files').setInputFiles(imageFile);
    await expect(restored.getByRole('dialog', { name: '导入照片', exact: true })).not.toBeVisible();
    await expect(restored.locator('.filmstrip-photo')).toHaveCount(6);
    await expect(restored.locator('.error-banner')).toContainText('已跳过 1 张');
    await restored.getByRole('button', { name: '关闭提示', exact: true }).click();
    await restored.getByRole('navigation', { name: '工作模块' }).getByRole('button', { name: '修改照片', exact: true }).click();
    await restored.locator('.header-export').click();
    await restored.getByLabel('导出格式', { exact: true }).selectOption('png');
    const downloading = restored.waitForEvent('download');
    await restored.getByRole('button', { name: '导出 1 张照片', exact: true }).click();
    const output = await readFile((await (await downloading).path())!);
    const decoded = await restored.evaluate(async encoded => {
      const image = new Image(); image.src = `data:image/png;base64,${encoded}`; await image.decode();
      const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
      const context = canvas.getContext('2d')!; context.drawImage(image, 0, 0); const bytes = context.getImageData(0, 0, canvas.width, canvas.height).data;
      let hash = 2166136261; for (const value of bytes) hash = Math.imul(hash ^ value, 16777619);
      return { width: canvas.width, height: canvas.height, hash: hash >>> 0 };
    }, output.toString('base64'));
    expect(decoded).toEqual(copyImage);
    await restore(restored, Buffer.from('not a valid zip'));
    await expect(restored.getByRole('alert')).toContainText('现有目录保持不变');
    await restored.getByRole('button', { name: '完成', exact: true }).click();
    await expect(restored.locator('.filmstrip-photo')).toHaveCount(6);
    await expect.poll(() => imageHash(restored)).toEqual(copyImage);
    expect(errors).toEqual([]);
  } finally { await context.close(); }
});

test('a failed IndexedDB restore leaves the existing catalog intact after reload', async ({ page }) => {
  await ready(page);
  await exposure(page, 0.4); await saved(page);
  const image = await imageHash(page);
  const zip = await backup(page);
  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.put;
    let fail = true;
    IDBObjectStore.prototype.put = function(value: unknown, key?: IDBValidKey) {
      const result = key === undefined ? original.call(this, value) : original.call(this, value, key);
      if (fail && this.name === 'photos' && (value as { id?: string }).id?.startsWith('restored-')) { fail = false; this.transaction.abort(); }
      return result;
    };
  });
  await restore(page, zip);
  await expect(page.getByRole('alert')).toContainText('现有目录保持不变');
  await page.getByRole('button', { name: '完成', exact: true }).click();
  await expect(page.locator('.filmstrip-photo')).toHaveCount(2);
  await expect.poll(() => imageHash(page)).toEqual(image);
  await page.reload();
  await expect(page.locator('.loading-overlay')).not.toBeVisible();
  await expect(page.locator('.filmstrip-photo')).toHaveCount(2);
  await expect.poll(() => imageHash(page)).toEqual(image);
  await expect(page.locator('.error-banner')).toHaveCount(0);
});

test('mobile directory drawer exposes snapshots, independent copies, and backup controls', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await ready(page);
  await page.getByRole('button', { name: '打开目录面板', exact: true }).click();
  await snapshot(page, '手机版本');
  await page.getByRole('button', { name: '创建虚拟副本', exact: true }).click();
  await expect(page.locator('.filmstrip-photo')).toHaveCount(3);
  await expect(page.getByRole('button', { name: '恢复快照 手机版本', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '打开目录面板', exact: true }).click();
  await saved(page);
  await backup(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
