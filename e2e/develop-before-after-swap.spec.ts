import { expect, test, type Locator, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import JSZip from 'jszip';
import type { PhotoRecord } from '../src/types';

type Catalog = Record<string, PhotoRecord>;
const names = ['before-swap-a.png', 'before-swap-b.png'];
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const photoButton = (page: Page, name: string) => button(page, `切换到 ${name}`);
const main = (page: Page) => page.locator('.image-positioner > canvas');
const before = (page: Page) => page.locator('.comparison-before canvas');
const after = (page: Page) => page.locator('.comparison-after canvas');
const applyBefore = (page: Page) => button(page, '将修改前设置应用到当前照片');
const copyBefore = (page: Page) => button(page, '将当前设置用作修改前');
const input = (page: Page, name: string) => page.getByRole('spinbutton', { name: `${name}数值`, exact: true });
const editsOf = (catalog: Catalog) => Object.fromEntries(Object.entries(catalog).map(([name, photo]) => [name, photo.edits]));
const editState = (photo: PhotoRecord) => ({ edits: photo.edits, history: photo.history, historyIndex: photo.historyIndex });
const geometryOf = (photo: PhotoRecord) => Object.fromEntries(['rotation', 'straighten', 'flipHorizontal', 'crop', 'perspective'].map(key => [key, photo.edits[key as keyof PhotoRecord['edits']]]));

function watchErrors(page: Page) { const errors: string[] = []; page.on('pageerror', error => errors.push(error.message)); page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); }); return errors; }
async function ready(page: Page, url = '/') { await page.goto(url); await expect(page.locator('.loading-overlay')).not.toBeVisible(); }
async function saved(page: Page) { await expect(page.locator('.save-status')).toHaveText('已保存到本地'); }
async function records(page: Page): Promise<Catalog> {
  return page.evaluate(() => new Promise<Catalog>((resolve, reject) => {
    const opening = indexedDB.open('classic-web-darkroom'); opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      const db = opening.result; const transaction = db.transaction('photos', 'readonly'); const photos = transaction.objectStore('photos').getAll();
      transaction.oncomplete = () => { db.close(); resolve(Object.fromEntries((photos.result as PhotoRecord[]).map(photo => [photo.copyName ? `${photo.name} · ${photo.copyName}` : photo.name, photo]))); };
      transaction.onerror = transaction.onabort = () => { db.close(); reject(transaction.error); };
    };
  }));
}
async function current(page: Page, name = names[0]) { await saved(page); return (await records(page))[name]; }
async function panel(page: Page, name: string) { const toggle = button(page, name); if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click(); }
async function value(page: Page, name: string, amount: number) { await input(page, name).fill(String(amount)); await input(page, name).press('Enter'); await saved(page); }
async function view(page: Page, mode: 'after' | 'before' | 'compare') {
  const control = button(page, { after: '单张视图', before: '仅修改前', compare: '修改前后对比' }[mode]); if (await control.getAttribute('aria-pressed') !== 'true') await control.click();
  await expect(mode === 'after' ? main(page) : mode === 'before' ? page.locator('.before-photo-positioner > canvas') : before(page)).toHaveAttribute('data-ready', 'true');
}
async function select(page: Page, name = names[0]) { await photoButton(page, name).click(); await page.getByRole('navigation', { name: '工作模块', exact: true }).getByRole('button', { name: '修改照片', exact: true }).click(); await view(page, 'after'); }
async function prepare(page: Page) {
  await ready(page); const files = await page.evaluate(names => names.map((name, index) => {
    const canvas = document.createElement('canvas'); canvas.width = 180; canvas.height = 120; const context = canvas.getContext('2d')!;
    context.fillStyle = index ? '#776d4f' : '#526a87'; context.fillRect(0, 0, 180, 120); context.fillStyle = '#c18563'; context.fillRect(15, 10, 60, 90);
    context.fillStyle = '#3b825d'; context.fillRect(100, 15, 65, 35); context.fillStyle = '#151719'; context.beginPath(); context.arc(126, 60, 4, 0, Math.PI * 2); context.fill();
    return { name, data: canvas.toDataURL('image/png').split(',')[1] };
  }), names);
  await button(page, '添加更多照片').click(); await page.getByTestId('import-files').setInputFiles(files.map(file => ({ name: file.name, mimeType: 'image/png', buffer: Buffer.from(file.data, 'base64') })));
  await expect(page.getByRole('dialog', { name: '导入照片', exact: true })).not.toBeVisible(); await saved(page); await select(page);
}
async function digest(canvas: Locator) {
  await expect(canvas).toHaveAttribute('data-ready', 'true'); return canvas.evaluate(async element => {
    const canvas = element as HTMLCanvasElement; const hash = await crypto.subtle.digest('SHA-256', canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data);
    return { width: canvas.width, height: canvas.height, hash: [...new Uint8Array(hash)].map(byte => byte.toString(16).padStart(2, '0')).join('') };
  });
}
async function expectPixels(canvas: Locator, pixels: Awaited<ReturnType<typeof digest>>) { await expect.poll(() => digest(canvas)).toEqual(pixels); }
async function histogram(page: Page) { return page.locator('.histogram path').evaluateAll(paths => paths.map(path => path.getAttribute('d'))); }
async function exported(page: Page) {
  await page.locator('.header-export').click(); const dialog = page.getByRole('dialog', { name: '导出照片', exact: true }); await dialog.getByLabel('导出格式', { exact: true }).selectOption('png');
  const pending = page.waitForEvent('download'); await dialog.getByRole('button', { name: '导出 1 张照片', exact: true }).click(); const bytes = await readFile((await (await pending).path())!); await expect(dialog).not.toBeVisible();
  return page.evaluate(async bytes => {
    const image = new Image(); image.src = `data:image/png;base64,${bytes}`; await image.decode(); const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height; const context = canvas.getContext('2d')!; context.drawImage(image, 0, 0);
    const hash = await crypto.subtle.digest('SHA-256', context.getImageData(0, 0, canvas.width, canvas.height).data); return { width: canvas.width, height: canvas.height, hash: [...new Uint8Array(hash)].map(byte => byte.toString(16).padStart(2, '0')).join('') };
  }, bytes.toString('base64'));
}
async function undo(page: Page) { await button(page, '撤销').click(); await saved(page); }
async function redo(page: Page) { await button(page, '重做').click(); await saved(page); }
async function apply(page: Page) { await applyBefore(page).click(); await saved(page); await expect(button(page, '修改前后对比')).toHaveAttribute('aria-pressed', 'true'); await expect(after(page)).toHaveAttribute('data-ready', 'true'); }
async function chooseLayout(page: Page, direction: 'left-right' | 'top-bottom', split = true) {
  await button(page, direction === 'left-right' ? '左右对比' : '上下对比').click(); const control = button(page, '分屏对比'); if (await control.getAttribute('aria-pressed') !== String(split)) await control.click(); await expect(before(page)).toHaveAttribute('data-ready', 'true');
}
async function crop(page: Page) {
  await button(page, '裁剪工具').click(); await button(page, '顺时针旋转').click(); await button(page, '水平翻转').click(); await value(page, '拉直角度', 6);
  await page.getByLabel('裁剪宽高比', { exact: true }).selectOption('0'); await expect(main(page)).toHaveAttribute('data-ready', 'true'); const box = (await page.locator('.image-positioner').boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.1, box.y + box.height * 0.1); await page.mouse.down(); await page.mouse.move(box.x + box.width * 0.88, box.y + box.height * 0.9, { steps: 6 }); await page.mouse.up(); await button(page, '完成裁剪').click(); await saved(page);
  await panel(page, '变换'); await value(page, '垂直透视', 12); await value(page, '水平透视', -8);
}
async function complexEdits(page: Page) {
  await button(page, '修复工具').click(); await button(page, '仿制').click(); await value(page, '画笔半径', 8); await value(page, '画笔羽化', 0); await button(page, '选择采样点').click();
  const repair = (await page.locator('.retouch-overlay').boundingBox())!; await page.mouse.click(repair.x + repair.width * 0.2, repair.y + repair.height * 0.5);
  await page.mouse.move(repair.x + repair.width * 0.68, repair.y + repair.height * 0.5); await page.mouse.down(); await page.mouse.move(repair.x + repair.width * 0.72, repair.y + repair.height * 0.5, { steps: 5 }); await page.mouse.up(); await button(page, '完成修复').click();
  await button(page, '局部蒙版工具').click(); await button(page, '径向').click(); await value(page, '局部曝光', 0.6); await value(page, '蒙版角度', 20); await button(page, '完成蒙版').click();
  await value(page, '曝光度', -0.6); await value(page, '色温', 14); await panel(page, '色调曲线'); await button(page, '点曲线模式').click();
  for (const [channel, output] of [['RGB', 60], ['红色', 70], ['绿色', 45], ['蓝色', 62]] as const) { await button(page, `${channel}曲线通道`).click(); await value(page, '曲线输出', output); }
  await button(page, '参数曲线模式').click(); await value(page, '参数曲线阴影', 12); await panel(page, '细节'); await value(page, '锐化', 20); await value(page, '明亮度降噪', 12);
  await panel(page, '颜色混合器 · HSL'); await button(page, '红色通道').click(); await value(page, '分色色相', 15); await crop(page); await saved(page);
}
async function backup(page: Page) {
  await button(page, '目录备份与恢复').click(); const pending = page.waitForEvent('download'); await button(page, '下载目录备份').click(); const bytes = await readFile((await (await pending).path())!);
  await expect(page.getByRole('status').filter({ hasText: '目录备份已下载' })).toBeVisible(); await button(page, '完成').click(); return bytes;
}


const swapButton = (page: Page) => button(page, '交换修改前和修改后设置');
const pair = (photo: PhotoRecord) => ({ edits: photo.edits, beforeSettings: photo.beforeSettings });
const pairsOf = (catalog: Catalog) => Object.fromEntries(Object.entries(catalog).map(([name, photo]) => [name, pair(photo)]));
async function swap(page: Page) { await swapButton(page).click(); await saved(page); await expect(button(page, '修改前后对比')).toHaveAttribute('aria-pressed', 'true'); await expect(after(page)).toHaveAttribute('data-ready', 'true'); }
async function expectPair(page: Page, expected: ReturnType<typeof pair>, name = names[0]) { await expect.poll(async () => pair(await current(page, name))).toEqual(expected); }

test('default Swap exchanges exact pixels, restores both sides with undo, and a second Swap restores implicit default Before', async ({ page }) => {
  test.setTimeout(120000); const errors = watchErrors(page); await prepare(page); const untouched = await records(page); await swap(page); expect(await records(page)).toEqual(untouched);
  await view(page, 'after'); await complexEdits(page); const original = await current(page); const originalPixels = await digest(main(page)); await chooseLayout(page, 'top-bottom'); const neutralPixels = await digest(before(page)); expect(originalPixels).not.toEqual(neutralPixels);
  await swap(page); const first = await current(page); expect(first.beforeSettings).toEqual(original.edits); expect(first.history).toHaveLength(original.history.length + 1); expect(first.history.at(-1)?.label).toBe('交换修改前后设置');
  expect(first.beforeHistory?.base).toBeNull(); await expectPixels(before(page), originalPixels); await expectPixels(after(page), neutralPixels); expect(await exported(page)).toEqual(neutralPixels);
  await expect(page.locator('.comparison')).toHaveClass(/comparison-top-bottom/); await expect(page.locator('.comparison')).toHaveClass(/comparison-mode-split/);
  await undo(page); await expectPair(page, pair(original)); await expectPixels(after(page), originalPixels); await expectPixels(before(page), neutralPixels); await redo(page); await expectPair(page, pair(first));
  await swap(page); const second = await current(page); expect(second.edits).toEqual(original.edits); expect(second.beforeSettings).toBeUndefined(); expect(second.history).toHaveLength(original.history.length + 2);
  await expectPixels(after(page), originalPixels); await expectPixels(before(page), neutralPixels); await undo(page); await expectPair(page, pair(first)); await undo(page); await expectPair(page, pair(original));
  await redo(page); await expectPair(page, pair(first)); await redo(page); await expectPair(page, pair(second)); expect(errors).toEqual([]);
});

test('custom Swap restores full independent geometry and edits, tracks the After histogram, and leaves later manual Before assignments intact', async ({ page }) => {
  test.setTimeout(120000); const errors = watchErrors(page); await prepare(page); await complexEdits(page); const baseline = await current(page); const oldPixels = await digest(main(page)); const oldHistogram = await histogram(page);
  await copyBefore(page).click(); await saved(page); await button(page, '复位').click(); await saved(page); await value(page, '曝光度', 0.8); await view(page, 'after'); const original = await current(page); const originalPixels = await digest(main(page));
  await chooseLayout(page, 'left-right', false); await swap(page); const swapped = await current(page); expect(swapped.edits).toEqual(baseline.edits); expect(swapped.beforeSettings).toEqual(original.edits); expect(swapped.beforeHistory?.base).toEqual(baseline.edits);
  await expectPixels(after(page), oldPixels); await expectPixels(before(page), originalPixels); await expect.poll(() => histogram(page)).toEqual(oldHistogram); expect(await exported(page)).toEqual(oldPixels);
  await page.screenshot({ path: '/tmp/lrc-qa/develop-swap-custom.png' }); await undo(page); await expectPair(page, pair(original)); await redo(page); await expectPair(page, pair(swapped));
  await copyBefore(page).click(); await saved(page); const assigned = await current(page); expect(assigned.beforeSettings).toEqual(baseline.edits); expect(assigned.beforeHistory).toBeUndefined();
  await undo(page); expect((await current(page)).edits).toEqual(original.edits); expect((await current(page)).beforeSettings).toEqual(baseline.edits);
  await redo(page); expect((await current(page)).edits).toEqual(baseline.edits); expect((await current(page)).beforeSettings).toEqual(baseline.edits);
  const noChange = await records(page); await swap(page); expect(await records(page)).toEqual(noChange); expect(errors).toEqual([]);
});

test('Swap is a single active-copy command inside Auto Sync and repeated batch undo redo restores both ends', async ({ page }) => {
  test.setTimeout(120000); const errors = watchErrors(page); await prepare(page); await value(page, '曝光度', -0.4); await copyBefore(page).click(); await saved(page); await panel(page, '副本与快照'); await button(page, '创建虚拟副本').click(); const copy = names[0] + ' · 副本 1';
  await select(page, copy); await value(page, '色温', 15); await copyBefore(page).click(); await saved(page); await view(page, 'after');
  await photoButton(page, names[0]).click(); await photoButton(page, names[1]).click({ modifiers: ['ControlOrMeta'] }); await photoButton(page, copy).click({ modifiers: ['ControlOrMeta'] }); await page.getByRole('switch', { name: '自动同步', exact: true }).check();
  const initial = await records(page); await value(page, '曝光度', 0.9); const batch = await records(page); await swap(page); const swapped = await records(page);
  expect(swapped[copy].edits).toEqual(initial[copy].beforeSettings); expect(swapped[copy].beforeSettings).toEqual(batch[copy].edits);
  for (const name of Object.keys(batch).filter(name => name !== copy)) expect(swapped[name]).toEqual(batch[name]); await expect(page.locator('.filmstrip-photo.selected')).toHaveCount(3);
  await value(page, '色调', 12); const next = await records(page); await undo(page); expect(pairsOf(await records(page))).toEqual(pairsOf(swapped)); await undo(page); expect(pairsOf(await records(page))).toEqual(pairsOf(batch)); await undo(page); expect(pairsOf(await records(page))).toEqual(pairsOf(initial));
  const noChange = await records(page); await swap(page); expect(await records(page)).toEqual(noChange); await expect(button(page, '重做')).toBeEnabled();
  await redo(page); expect(pairsOf(await records(page))).toEqual(pairsOf(batch)); await redo(page); expect(pairsOf(await records(page))).toEqual(pairsOf(swapped)); await redo(page); expect(pairsOf(await records(page))).toEqual(pairsOf(next)); expect(errors).toEqual([]);
});

test('both Swap endpoints and default provenance survive refresh, version 2 ZIP restore and persisted history navigation', async ({ page, browser }) => {
  test.setTimeout(120000); const errors = watchErrors(page); await prepare(page); await value(page, '曝光度', 0.8); const original = await current(page); const brightPixels = await digest(main(page)); await view(page, 'compare'); const neutralPixels = await digest(before(page)); await swap(page); const swapped = await current(page);
  await page.reload(); await expect(page.locator('.loading-overlay')).not.toBeVisible(); await select(page); await expectPair(page, pair(swapped)); expect((await current(page)).beforeHistory).toEqual(swapped.beforeHistory);
  await undo(page); await expectPair(page, pair(original)); await redo(page); await expectPair(page, pair(swapped)); const archive = await backup(page);
  const zip = await JSZip.loadAsync(archive); const manifest = JSON.parse(await zip.file('manifest.json')!.async('string')); expect(manifest.version).toBe(2);
  const archived = manifest.photos.find((photo: { name: string }) => photo.name === names[0]); expect(archived.beforeHistory).toEqual(swapped.beforeHistory); expect(archived.history.at(-1).beforeCheckpoint).toBeDefined();
  const context = await browser.newContext({ viewport: { width: 1536, height: 1024 } }); const restored = await context.newPage(); const restoreErrors = watchErrors(restored);
  try {
    await ready(restored, page.url()); await button(restored, '目录备份与恢复').click(); await restored.getByTestId('catalog-restore-file').setInputFiles({ name: 'before-swap-v2.zip', mimeType: 'application/zip', buffer: archive }); await expect(restored.locator('.catalog-success')).toContainText('已恢复 4 张照片'); await button(restored, '完成').click(); await saved(restored); await select(restored);
    await expectPair(restored, pair(swapped)); await expectPixels(main(restored), neutralPixels); await undo(restored); await expectPair(restored, pair(original)); await expectPixels(main(restored), brightPixels); await redo(restored); await expectPair(restored, pair(swapped));
    await swap(restored); await expectPair(restored, pair(original)); expect((await current(restored)).beforeSettings).toBeUndefined(); await expectPixels(after(restored), brightPixels); await expectPixels(before(restored), neutralPixels);
    await panel(restored, '历史记录'); await restored.locator('.history-entry[data-history-id="' + swapped.history.at(-1)!.id + '"] .history-row').click(); await saved(restored); await expectPair(restored, pair(swapped));
    await restored.reload(); await expect(restored.locator('.loading-overlay')).not.toBeVisible(); await select(restored); await redo(restored); await expectPair(restored, pair(original)); expect(await exported(restored)).toEqual(brightPixels); expect(restoreErrors).toEqual([]);
  } finally { await context.close(); }
  expect(errors).toEqual([]);
});

test('real IndexedDB version 1 catalogs migrate to version 2 with original bytes and history preserved and reject stale clients', async ({ page, browser }) => {
  test.setTimeout(90000); const errors = watchErrors(page); await prepare(page); await value(page, '曝光度', 0.7); const source = await current(page); const expected = await digest(main(page));
  const original = await page.evaluate(id => new Promise<string>((resolve, reject) => {
    const opening = indexedDB.open('classic-web-darkroom'); opening.onerror = () => reject(opening.error); opening.onsuccess = () => {
      const db = opening.result; const transaction = db.transaction('originals', 'readonly'); const request = transaction.objectStore('originals').get(id);
      transaction.oncomplete = async () => { db.close(); const bytes = new Uint8Array(await request.result.blob.arrayBuffer()); resolve(btoa(String.fromCharCode(...bytes))); };
      transaction.onerror = () => { db.close(); reject(transaction.error); };
    };
  }), source.id);
  const context = await browser.newContext({ viewport: { width: 1536, height: 1024 } }); const migrated = await context.newPage(); const migrationErrors = watchErrors(migrated);
  try {
    const origin = new URL(page.url()).origin; await migrated.route(origin + '/legacy-fixture', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Legacy catalog fixture</title>' })); await migrated.goto(origin + '/legacy-fixture');
    // 仅此迁移用例预置旧格式目录；其余场景都通过真实 UI 建立照片和编辑。
    await migrated.evaluate(({ source, original }) => new Promise<void>((resolve, reject) => {
      const opening = indexedDB.open('classic-web-darkroom', 1); opening.onerror = () => reject(opening.error);
      opening.onupgradeneeded = () => { const db = opening.result; db.createObjectStore('photos', { keyPath: 'id' }); db.createObjectStore('originals', { keyPath: 'id' }); db.createObjectStore('catalog', { keyPath: 'key' }); };
      opening.onsuccess = () => {
        const db = opening.result; const transaction = db.transaction(['photos', 'originals', 'catalog'], 'readwrite'); const bytes = Uint8Array.from(atob(original), character => character.charCodeAt(0));
        transaction.objectStore('photos').put(source); transaction.objectStore('originals').put({ id: source.id, blob: new Blob([bytes], { type: 'image/png' }) });
        transaction.objectStore('catalog').put({ key: 'initialized', value: true }); transaction.objectStore('catalog').put({ key: 'revision', value: 7 }); transaction.objectStore('catalog').put({ key: 'albums', value: [] });
        transaction.oncomplete = () => { db.close(); resolve(); }; transaction.onerror = transaction.onabort = () => { db.close(); reject(transaction.error); };
      };
    }), { source, original });
    await ready(migrated, page.url()); await expect(migrated.locator('.filmstrip-photo')).toHaveCount(1); await select(migrated); expect(editState(await current(migrated))).toEqual(editState(source)); await expectPixels(main(migrated), expected);
    const storage = await migrated.evaluate(id => new Promise<{ version: number; revision: number; bytes: string }>((resolve, reject) => {
      const opening = indexedDB.open('classic-web-darkroom'); opening.onerror = () => reject(opening.error); opening.onsuccess = () => {
        const db = opening.result; const version = db.version; const transaction = db.transaction(['originals', 'catalog'], 'readonly'); const source = transaction.objectStore('originals').get(id); const revision = transaction.objectStore('catalog').get('revision');
        transaction.oncomplete = async () => { db.close(); resolve({ version, revision: revision.result.value, bytes: btoa(String.fromCharCode(...new Uint8Array(await source.result.blob.arrayBuffer()))) }); }; transaction.onerror = () => reject(transaction.error);
      };
    }), source.id); expect(storage).toEqual({ version: 2, revision: 7, bytes: original });
    const stale = await migrated.evaluate(() => new Promise<string>(resolve => { const request = indexedDB.open('classic-web-darkroom', 1); request.onerror = () => resolve(request.error!.name); request.onsuccess = () => { request.result.close(); resolve('opened'); }; })); expect(stale).toBe('VersionError');
    await swap(migrated); await undo(migrated); await expectPair(migrated, pair(source)); await redo(migrated); expect((await current(migrated)).beforeSettings).toEqual(source.edits); expect(migrationErrors).toEqual([]);
  } finally { await context.close(); } expect(errors).toEqual([]);
});

test('read-only stale tabs cannot swap either endpoint and leave the selected Before view unchanged', async ({ page, context }) => {
  const errors = watchErrors(page); await prepare(page); await value(page, '曝光度', -0.5); await copyBefore(page).click(); await saved(page); await value(page, '曝光度', 0.6); const stale = await context.newPage(); const staleErrors = watchErrors(stale);
  try {
    await ready(stale, page.url()); await select(stale); await value(page, '曝光度', 1); const committed = await records(page); await input(stale, '曝光度').fill('-1'); await input(stale, '曝光度').press('Enter'); await expect(stale.locator('.error-banner')).toContainText('已停止写入'); await expect(swapButton(stale)).toBeDisabled();
    await view(stale, 'before'); await swapButton(stale).evaluate(element => (element as HTMLButtonElement).click()); await expect(button(stale, '仅修改前')).toHaveAttribute('aria-pressed', 'true'); expect(await records(stale)).toEqual(committed); expect(staleErrors).toEqual([]);
  } finally { await stale.close(); } expect(errors).toEqual([]);
});

for (const width of [375, 320]) test('touch Swap at ' + width + 'px exchanges both sides and keeps all three actions visible', async ({ browser }) => {
  test.setTimeout(90000); const context = await browser.newContext({ viewport: { width, height: width === 375 ? 667 : 568 }, hasTouch: true, isMobile: true }); const page = await context.newPage(); const errors = watchErrors(page);
  try {
    await prepare(page); await button(page, '打开调整面板').tap(); await value(page, '曝光度', -0.5); await button(page, '打开调整面板').tap(); const oldPixels = await digest(main(page)); await copyBefore(page).tap(); await saved(page);
    await button(page, '打开调整面板').tap(); await value(page, '曝光度', 0.8); await button(page, '打开调整面板').tap(); const original = await current(page); await chooseLayout(page, 'top-bottom'); const brightPixels = await digest(after(page)); await view(page, 'before'); await swapButton(page).tap(); await saved(page);
    await expectPixels(before(page), brightPixels); await expectPixels(after(page), oldPixels); await expect(page.locator('.comparison')).toHaveClass(/comparison-top-bottom/); await expect(page.locator('.comparison')).toHaveClass(/comparison-mode-split/);
    for (const drawer of ['打开目录面板', '打开调整面板']) await expect(button(page, drawer)).toHaveAttribute('aria-expanded', 'false');
    for (const control of [swapButton(page), applyBefore(page), copyBefore(page), button(page, '左右对比'), button(page, '上下对比'), button(page, '分屏对比')]) { const box = (await control.boundingBox())!; expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(width); expect(box.y + box.height).toBeLessThanOrEqual(page.viewportSize()!.height); }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width); await page.screenshot({ path: '/tmp/lrc-qa/develop-swap-mobile-' + width + '.png' }); expect(await exported(page)).toEqual(oldPixels);
    await undo(page); await expectPair(page, pair(original)); await redo(page); await swapButton(page).tap(); await saved(page); await expectPair(page, pair(original)); expect(errors).toEqual([]);
  } finally { await context.close(); }
});
