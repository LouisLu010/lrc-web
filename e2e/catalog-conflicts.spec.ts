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
}
async function preset(page: Page, name: string) {
  await page.getByRole('button', { name: '保存当前调整为预设', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '新建用户预设', exact: true });
  await dialog.getByLabel('预设名称', { exact: true }).fill(name);
  await dialog.getByRole('button', { name: '取消全选预设设置', exact: true }).click();
  await dialog.getByLabel('基本色调', { exact: true }).check();
  await dialog.getByRole('button', { name: '保存预设', exact: true }).click();
  await expect(dialog).not.toBeVisible();
}
async function smart(page: Page, name: string) {
  await page.getByRole('button', { name: '新建智能收藏夹', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '新建智能收藏夹', exact: true });
  await dialog.getByLabel('智能收藏夹名称', { exact: true }).fill(name);
  await dialog.getByLabel('条件 1 取值', { exact: true }).fill('0');
  await dialog.getByRole('button', { name: '创建智能收藏夹', exact: true }).click();
  await page.getByRole('navigation', { name: '工作模块' }).getByRole('button', { name: '修改照片', exact: true }).click();
}
async function database(page: Page) {
  return page.evaluate(() => new Promise<{ photos: { id: string; exposure: number }[]; albums: { id: string; name: string }[]; presets: { id: string; name: string }[]; revision: number }>((resolve, reject) => {
    const opening = indexedDB.open('classic-web-darkroom');
    opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      const db = opening.result; const transaction = db.transaction(['photos', 'catalog'], 'readonly');
      const photos = transaction.objectStore('photos').getAll();
      const albums = transaction.objectStore('catalog').get('albums');
      const presets = transaction.objectStore('catalog').get('presets');
      const revision = transaction.objectStore('catalog').get('revision');
      transaction.oncomplete = () => { db.close(); resolve({ photos: photos.result.map(photo => ({ id: photo.id, exposure: photo.edits.exposure })), albums: albums.result?.value ?? [], presets: presets.result?.value ?? [], revision: revision.result?.value ?? 0 }); };
      transaction.onerror = transaction.onabort = () => { db.close(); reject(transaction.error); };
    };
  }));
}
async function conflict(page: Page) {
  await expect(page.locator('.error-banner')).toContainText('另一个标签页已更新目录');
  await expect(page.locator('.error-banner')).toContainText('已停止写入');
  await expect(page.getByRole('button', { name: '保存当前调整为预设', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: '目录备份与恢复', exact: true })).toBeDisabled();
}

test('two tabs reject stale edits while preserving local photo and preset exports', async ({ page, context }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await ready(page);
  await preset(page, '共同起点'); await saved(page);
  const stale = await context.newPage(); stale.on('pageerror', error => errors.push(error.message));
  try {
    await ready(stale);
    await smart(page, '另页收藏');
    await exposure(page, 1);
    await preset(page, '另页风格'); await saved(page);
    const committed = await database(page);
    await exposure(stale, -1);
    await conflict(stale);
    await expect(stale.getByRole('spinbutton', { name: '曝光度数值', exact: true })).toHaveValue('-1');
    await stale.locator('.filmstrip-photo.current').click();
    await stale.keyboard.press('5');
    expect(await database(stale)).toEqual(committed);
    await stale.locator('.header-export').click();
    await stale.getByLabel('导出格式', { exact: true }).selectOption('png');
    const exporting = stale.waitForEvent('download');
    await stale.getByRole('button', { name: '导出 1 张照片', exact: true }).click();
    const image = await readFile((await (await exporting).path())!);
    expect([...image.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    const dimensions = await stale.evaluate(async encoded => {
      const image = new Image(); image.src = `data:image/png;base64,${encoded}`; await image.decode();
      return [image.naturalWidth, image.naturalHeight];
    }, image.toString('base64'));
    expect(dimensions[0]).toBeGreaterThan(0); expect(dimensions[1]).toBeGreaterThan(0);
    expect(await database(stale)).toEqual(committed);
    await stale.reload();
    await expect(stale.locator('.loading-overlay')).not.toBeVisible();
    await expect(stale.getByRole('spinbutton', { name: '曝光度数值', exact: true })).toHaveValue('1');
    await expect(stale.getByRole('button', { name: '打开智能收藏夹 另页收藏', exact: true })).toBeVisible();
    await expect(stale.getByRole('button', { name: '应用用户预设 另页风格', exact: true })).toBeVisible();
    await exposure(page, 1.5); await saved(page);
    const newest = await database(page);
    await stale.getByRole('button', { name: '编辑用户预设 共同起点', exact: true }).click();
    const rename = stale.getByRole('dialog', { name: '编辑用户预设', exact: true });
    await rename.getByLabel('预设名称', { exact: true }).fill('未保存的本地风格');
    await rename.getByRole('button', { name: '保存预设', exact: true }).click();
    await conflict(stale);
    const exportingPresets = stale.waitForEvent('download');
    await stale.getByRole('button', { name: '导出预设 JSON', exact: true }).click();
    const data = JSON.parse((await readFile((await (await exportingPresets).path())!)).toString('utf8'));
    expect(data.presets.map((preset: { name: string }) => preset.name)).toEqual(['未保存的本地风格', '另页风格']);
    expect(await database(stale)).toEqual(newest);
    await stale.reload();
    await expect(stale.locator('.loading-overlay')).not.toBeVisible();
    await expect(stale.getByRole('button', { name: '应用用户预设 共同起点', exact: true })).toBeVisible();
    await expect(stale.getByRole('button', { name: '应用用户预设 未保存的本地风格', exact: true })).toHaveCount(0);
    await expect(stale.getByRole('spinbutton', { name: '曝光度数值', exact: true })).toHaveValue('1.5');
    expect(errors).toEqual([]);
  } finally { await stale.close(); }
});

test('a stale tab cannot partially restore a catalog over newer photos, presets, or smart collections', async ({ page, context }) => {
  await ready(page);
  await page.getByRole('button', { name: '目录备份与恢复', exact: true }).click();
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: '下载目录备份', exact: true }).click();
  const archive = await readFile((await (await downloading).path())!);
  await page.getByRole('button', { name: '完成', exact: true }).click();
  const stale = await context.newPage();
  try {
    await ready(stale);
    await smart(page, '保留的智能规则');
    await exposure(page, 0.7);
    await preset(page, '保留的用户预设'); await saved(page);
    const committed = await database(page);
    await stale.getByRole('button', { name: '目录备份与恢复', exact: true }).click();
    const dialog = stale.getByRole('dialog', { name: '目录备份与恢复', exact: true });
    await stale.getByTestId('catalog-restore-file').setInputFiles({ name: 'catalog.zip', mimeType: 'application/zip', buffer: archive });
    await expect(dialog.getByRole('alert')).toContainText('现有目录保持不变');
    await expect(dialog.getByRole('alert')).toContainText('another tab');
    await dialog.getByRole('button', { name: '完成', exact: true }).click();
    await conflict(stale);
    await expect(stale.locator('.filmstrip-photo')).toHaveCount(2);
    expect(await database(stale)).toEqual(committed);
    await stale.reload();
    await expect(stale.locator('.loading-overlay')).not.toBeVisible();
    await expect(stale.locator('.filmstrip-photo')).toHaveCount(2);
    await expect(stale.getByRole('button', { name: '打开智能收藏夹 保留的智能规则', exact: true })).toBeVisible();
    await expect(stale.getByRole('button', { name: '应用用户预设 保留的用户预设', exact: true })).toBeVisible();
    await expect(stale.getByRole('spinbutton', { name: '曝光度数值', exact: true })).toHaveValue('0.7');
    expect(await database(stale)).toEqual(committed);
  } finally { await stale.close(); }
});

test('a stale deletion restores the selected photo and exports its local edited pixels without overwriting the other tab', async ({ page, context }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await ready(page);
  const source = await page.evaluate(() => {
    const canvas = document.createElement('canvas'); canvas.width = 96; canvas.height = 64;
    const drawing = canvas.getContext('2d')!;
    drawing.fillStyle = '#507591'; drawing.fillRect(0, 0, 96, 64);
    drawing.fillStyle = '#be975a'; drawing.fillRect(14, 9, 35, 28);
    drawing.fillStyle = '#365944'; drawing.fillRect(58, 32, 22, 23);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  await page.getByRole('button', { name: '添加更多照片', exact: true }).click();
  await page.getByTestId('import-files').setInputFiles({ name: 'delete-conflict.png', mimeType: 'image/png', buffer: Buffer.from(source, 'base64') });
  await expect(page.getByRole('dialog', { name: '导入照片', exact: true })).not.toBeVisible();
  await page.getByRole('navigation', { name: '工作模块' }).getByRole('button', { name: '修改照片', exact: true }).click();
  await exposure(page, -0.6); await saved(page);

  const stale = await context.newPage(); stale.on('pageerror', error => errors.push(error.message));
  const pixels = async (target: Page) => {
    const canvas = target.locator('.image-positioner canvas');
    await expect(canvas).toHaveAttribute('data-ready', 'true');
    return canvas.evaluate(element => {
      const canvas = element as HTMLCanvasElement;
      return { width: canvas.width, height: canvas.height, rgba: [...canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data] };
    });
  };
  try {
    await stale.goto('/');
    await expect(stale.locator('.loading-overlay')).not.toBeVisible();
    await expect(stale.locator('.filmstrip-photo')).toHaveCount(3);
    await stale.getByRole('button', { name: '切换到 delete-conflict.png', exact: true }).click();
    await expect(stale.getByRole('spinbutton', { name: '曝光度数值', exact: true })).toHaveValue('-0.6');
    const localPixels = await pixels(stale);
    expect([localPixels.width, localPixels.height]).toEqual([96, 64]);
    await exposure(page, 1.2); await saved(page);
    await expect.poll(async () => (await pixels(page)).rgba).not.toEqual(localPixels.rgba);
    const committed = await database(page);
    expect(committed.photos.some(photo => photo.exposure === 1.2)).toBe(true);

    await stale.getByRole('button', { name: '从目录移除所选照片', exact: true }).click();
    const deletion = stale.getByRole('dialog', { name: '从目录中移除照片', exact: true });
    await deletion.getByRole('button', { name: '移除 1 张照片', exact: true }).click();
    await expect(stale.locator('.error-banner')).toContainText('另一个标签页已更新目录');
    await deletion.getByRole('button', { name: '取消', exact: true }).click();
    await conflict(stale);
    await expect(stale.locator('.filmstrip-photo')).toHaveCount(3);
    await expect(stale.locator('.filmstrip-photo.current')).toHaveAttribute('aria-label', '切换到 delete-conflict.png');
    await expect(stale.locator('.filmstrip-photo.selected')).toHaveCount(1);
    await expect(stale.locator('.filmstrip-photo.selected')).toHaveAttribute('aria-label', '切换到 delete-conflict.png');
    await expect(stale.getByRole('spinbutton', { name: '曝光度数值', exact: true })).toHaveValue('-0.6');
    await expect.poll(() => pixels(stale)).toEqual(localPixels);
    expect(await database(stale)).toEqual(committed);

    await stale.locator('.header-export').click();
    await stale.getByLabel('导出格式', { exact: true }).selectOption('png');
    const exporting = stale.waitForEvent('download');
    await stale.getByRole('button', { name: '导出 1 张照片', exact: true }).click();
    const download = await exporting;
    expect(download.suggestedFilename()).toBe('delete-conflict-edited.png');
    const image = await readFile((await download.path())!);
    const exportedPixels = await stale.evaluate(async encoded => {
      const image = new Image(); image.src = `data:image/png;base64,${encoded}`; await image.decode();
      const canvas = document.createElement('canvas'); canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
      const drawing = canvas.getContext('2d')!; drawing.drawImage(image, 0, 0);
      return { width: canvas.width, height: canvas.height, rgba: [...drawing.getImageData(0, 0, canvas.width, canvas.height).data] };
    }, image.toString('base64'));
    expect(exportedPixels).toEqual(localPixels);
    expect(await database(stale)).toEqual(committed);
    await stale.reload();
    await expect(stale.locator('.loading-overlay')).not.toBeVisible();
    await expect(stale.locator('.filmstrip-photo')).toHaveCount(3);
    await stale.getByRole('button', { name: '切换到 delete-conflict.png', exact: true }).click();
    await expect(stale.getByRole('spinbutton', { name: '曝光度数值', exact: true })).toHaveValue('1.2');
    expect(await database(stale)).toEqual(committed);
    expect(errors).toEqual([]);
  } finally { await stale.close(); }
});
