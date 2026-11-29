import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import type { EditSettings, PhotoRecord } from '../src/types';

type StoredPhotos = Record<string, PhotoRecord>;
type PhotoEdits = Record<string, EditSettings>;
const photoButton = (page: Page, name: string) => page.getByRole('button', { name: `切换到 ${name}`, exact: true });
const input = (page: Page, label: string) => page.getByRole('spinbutton', { name: `${label}数值`, exact: true });
const quick = (page: Page, label: string, step = '小幅增加') => page.getByRole('button', { name: `${label}${step}，Shift 点击减半`, exact: true });
const targetCount = (page: Page, count: number) => expect(page.locator('.quick-develop-targets')).toHaveText(`将调整 ${count} 张照片`);
const editsOf = (records: StoredPhotos): PhotoEdits => Object.fromEntries(Object.entries(records).map(([name, photo]) => [name, photo.edits]));
const preview = (page: Page) => page.locator('.image-positioner > .photo-canvas');

function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  return errors;
}

async function ready(page: Page, prefix: string, grays = [60, 130, 225]) {
  await page.goto('/'); await expect(page.locator('.loading-overlay')).not.toBeVisible();
  await expect(page.locator('.filmstrip-photo')).toHaveCount(2);
  const names = grays.map((_, index) => `${prefix}-${index + 1}.png`);
  const images = await page.evaluate(({ names, grays }) => names.map((name, index) => {
    const canvas = document.createElement('canvas'); canvas.width = 120; canvas.height = 80;
    const context = canvas.getContext('2d')!; const pixels = context.createImageData(120, 80);
    for (let y = 0; y < 80; y++) for (let x = 0; x < 120; x++) {
      const offset = (y * 120 + x) * 4; const gray = Math.min(255, Math.max(0, grays[index] + ((x + y) % 11) - 5));
      pixels.data[offset] = gray; pixels.data[offset + 1] = gray; pixels.data[offset + 2] = gray; pixels.data[offset + 3] = 255;
    }
    context.putImageData(pixels, 0, 0);
    return { name, base64: canvas.toDataURL('image/png').split(',')[1] };
  }), { names, grays });
  await page.getByRole('button', { name: '添加更多照片', exact: true }).click();
  await page.getByTestId('import-files').setInputFiles(images.map(image => ({ name: image.name, mimeType: 'image/png', buffer: Buffer.from(image.base64, 'base64') })));
  await expect(page.getByRole('dialog', { name: '导入照片', exact: true })).not.toBeVisible();
  await expect(page.locator('.filmstrip-photo')).toHaveCount(names.length + 2);
  return names;
}

async function module(page: Page, name: '图库' | '修改照片') {
  await page.getByRole('navigation', { name: '工作模块', exact: true }).getByRole('button', { name, exact: true }).click();
}

async function develop(page: Page, name: string) {
  await photoButton(page, name).click(); await module(page, '修改照片');
  await expect(preview(page)).toHaveAttribute('aria-label', `${name} 编辑预览`);
}

async function library(page: Page) {
  await module(page, '图库'); await page.getByRole('button', { name: '网格视图', exact: true }).click();
  await expect(page.locator('.quick-develop')).toBeVisible();
}

async function many(page: Page, names: string[]) {
  await photoButton(page, names[0]).click();
  for (const name of names.slice(1)) await photoButton(page, name).click({ modifiers: ['ControlOrMeta'] });
  await expect(page.locator('.filmstrip-photo.selected')).toHaveCount(names.length);
  await expect(photoButton(page, names.at(-1)!)).toHaveAttribute('aria-current', 'true');
}

async function value(page: Page, label: string, amount: number) { await input(page, label).fill(String(amount)); await input(page, label).press('Enter'); }
async function panel(page: Page, name: string) {
  const button = page.getByRole('button', { name, exact: true });
  if (await button.getAttribute('aria-expanded') === 'false') await button.click();
}
async function saved(page: Page) { await expect(page.locator('.save-status')).toHaveText('已保存到本地'); }
async function records(page: Page, names: string[]): Promise<StoredPhotos> {
  await saved(page);
  // 仅通过只读事务检查所有目标，不切换活动照片或注入目录状态。
  return page.evaluate(names => new Promise<StoredPhotos>((resolve, reject) => {
    const opening = indexedDB.open('classic-web-darkroom'); opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      const db = opening.result; const transaction = db.transaction('photos', 'readonly'); const request = transaction.objectStore('photos').getAll();
      transaction.oncomplete = () => { db.close(); resolve(Object.fromEntries((request.result as PhotoRecord[]).filter(photo => names.includes(photo.name)).map(photo => [photo.name, photo]))); };
      transaction.onerror = transaction.onabort = () => { db.close(); reject(transaction.error); };
    };
  }), names);
}
async function expectEdits(page: Page, expected: PhotoEdits) { await expect.poll(async () => editsOf(await records(page, Object.keys(expected)))).toEqual(expected); }
async function undo(page: Page, expected: PhotoEdits) { await page.getByRole('button', { name: '撤销', exact: true }).click(); await expectEdits(page, expected); }
async function redo(page: Page, expected: PhotoEdits) { await page.getByRole('button', { name: '重做', exact: true }).click(); await expectEdits(page, expected); }
async function frame(page: Page) {
  await expect(preview(page)).toHaveAttribute('data-ready', 'true');
  return preview(page).evaluate(element => {
    const canvas = element as HTMLCanvasElement;
    return { width: canvas.width, height: canvas.height, data: [...canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data] };
  });
}
const fingerprint = (image: Awaited<ReturnType<typeof frame>>) => createHash('sha256').update(Buffer.from(image.data)).digest('hex');

test('relative steps preserve distinct starting values, clamp each target, and keep every click as a complete undo command', async ({ page }) => {
  test.setTimeout(120000); const errors = watchErrors(page); const names = await ready(page, 'quick-relative'); const [a, b, c] = names;
  await develop(page, a); await value(page, '曝光度', 1); await value(page, '对比度', 100);
  await panel(page, '细节'); await value(page, '颜色降噪', 75);
  await develop(page, b); await value(page, '曝光度', -1); await value(page, '对比度', 95);
  await library(page); await many(page, [b, a]); await targetCount(page, 2);
  const initial = editsOf(await records(page, names));
  await page.clock.setFixedTime(new Date('2026-11-29T08:00:00Z'));
  await quick(page, '曝光度').click(); const first = structuredClone(initial);
  first[a].exposure += 1 / 3; first[b].exposure += 1 / 3; await expectEdits(page, first);
  await quick(page, '曝光度').click(); const second = structuredClone(first);
  second[a].exposure += 1 / 3; second[b].exposure += 1 / 3; await expectEdits(page, second);
  await photoButton(page, c).click(); await undo(page, first); await undo(page, initial); await redo(page, first); await redo(page, second);
  await many(page, [b, a]); await quick(page, '曝光度').click({ modifiers: ['Shift'] });
  const fine = structuredClone(second); fine[a].exposure += 1 / 6; fine[b].exposure += 1 / 6; await expectEdits(page, fine);
  await quick(page, '色温').click({ modifiers: ['Shift'] }); const temperature = structuredClone(fine);
  temperature[a].temperature = temperature[b].temperature = 2.5; await expectEdits(page, temperature);
  await quick(page, '对比度', '大幅增加').click(); const clamped = structuredClone(temperature);
  clamped[b].contrast = 100; await expectEdits(page, clamped);
  const beforeNoop = await records(page, names); await quick(page, '对比度', '大幅增加').click();
  expect(await records(page, names)).toEqual(beforeNoop);
  await photoButton(page, c).click(); await undo(page, temperature); await redo(page, clamped);
  await many(page, [b, a]); await page.getByRole('button', { name: '快速重置曝光度', exact: true }).click();
  const reset = structuredClone(clamped); reset[a].exposure = reset[b].exposure = 0; await expectEdits(page, reset);
  await undo(page, clamped); await redo(page, reset); expect(reset[a].detail.colorNoise).toBe(75); expect(reset[c]).toEqual(initial[c]);
  expect(errors).toEqual([]);
});

test('grid activation retains selection while loupe, compare and survey quick changes affect only the active photograph', async ({ page }) => {
  test.setTimeout(120000); const errors = watchErrors(page); const names = await ready(page, 'quick-views'); const [a, b, c] = names;
  await library(page); await many(page, [a, b]);
  await page.getByRole('button', { name: `查看 ${a}`, exact: true }).click();
  await expect(photoButton(page, a)).toHaveAttribute('aria-current', 'true'); await expect(page.locator('.photo-card.selected')).toHaveCount(2);
  await targetCount(page, 2); const expected = editsOf(await records(page, names));
  await quick(page, '对比度').click(); expected[a].contrast = expected[b].contrast = 5; await expectEdits(page, expected);
  for (const view of ['单张视图', '比较视图', '筛选视图']) {
    await page.getByRole('button', { name: view, exact: true }).click(); await targetCount(page, 1);
    const active = (await page.locator('.filmstrip-photo[aria-current="true"]').getAttribute('aria-label'))!.slice(4);
    expect([a, b]).toContain(active); await quick(page, '阴影').click(); expected[active].shadows += 5; await expectEdits(page, expected);
  }
  await page.getByRole('button', { name: '网格视图', exact: true }).click(); await targetCount(page, 2);
  await quick(page, '高光', '小幅减少').click(); expected[a].highlights = expected[b].highlights = -5; await expectEdits(page, expected);
  await photoButton(page, c).click(); await targetCount(page, 1); await expect(page.locator('.filmstrip-photo.selected')).toHaveCount(1);
  await quick(page, '对比度').click(); expected[c].contrast = 5; await expectEdits(page, expected);
  expect(errors).toEqual([]);
});

test('filters remove hidden photos from quick adjustments and an empty result offers no editable quick controls', async ({ page }) => {
  test.setTimeout(120000); const errors = watchErrors(page); const names = await ready(page, 'quick-filter'); const [a, b, c] = names;
  await library(page); await many(page, [b, c, a]); const expected = editsOf(await records(page, names));
  await page.getByRole('textbox', { name: '搜索照片', exact: true }).fill(a);
  await expect(page.locator('.photo-card')).toHaveCount(1); await targetCount(page, 1);
  await quick(page, '色调', '大幅增加').click(); expected[a].tint = 20; await expectEdits(page, expected);
  await page.getByRole('button', { name: '清空搜索', exact: true }).click(); await targetCount(page, 1);
  await quick(page, '色温', '大幅减少').click(); expected[a].temperature = -20; await expectEdits(page, expected);
  await page.getByRole('textbox', { name: '搜索照片', exact: true }).fill('missing-quick-photo');
  await expect(page.locator('.photo-card')).toHaveCount(0);
  await expect(page.locator('.quick-develop')).toHaveCount(0); await expect(page.locator('.panel-empty')).toHaveText('选择一张照片开始编辑');
  await expect(page.getByRole('button', { name: '复位', exact: true })).toBeDisabled();
  await expectEdits(page, expected); expect(errors).toEqual([]);
});

test('quick presets, paste, treatment and resets use the Library scope while snapshots restore only the active photo', async ({ page }) => {
  test.setTimeout(120000); const errors = watchErrors(page); const names = await ready(page, 'quick-absolute'); const [a, b, c] = names;
  const defaults = editsOf(await records(page, names));
  await develop(page, a); await value(page, '曝光度', 1); await value(page, '色温', 20);
  await page.getByRole('button', { name: '复制设置', exact: true }).click();
  const copy = page.getByRole('dialog', { name: '复制调整设置', exact: true });
  await copy.getByRole('button', { name: '取消全选', exact: true }).click(); await copy.getByRole('checkbox', { name: '白平衡', exact: true }).check();
  await copy.getByRole('button', { name: '复制所选设置', exact: true }).click();
  await page.getByRole('button', { name: '保存当前调整为预设', exact: true }).click();
  const preset = page.getByRole('dialog', { name: '新建用户预设', exact: true });
  await preset.getByLabel('预设名称', { exact: true }).fill('图库色调预设');
  await preset.getByRole('button', { name: '取消全选预设设置', exact: true }).click(); await preset.getByRole('checkbox', { name: '基本色调', exact: true }).check();
  await preset.getByRole('button', { name: '保存预设', exact: true }).click();
  await develop(page, b); await value(page, '曝光度', -1); await value(page, '色温', -25);
  await panel(page, '细节'); await value(page, '颜色降噪', 75);
  await develop(page, c); await value(page, '曝光度', 0.5);
  const expected = editsOf(await records(page, names)); await library(page); await many(page, [a, b]);
  await page.getByRole('combobox', { name: '快速修改预设', exact: true }).selectOption({ label: '图库色调预设' });
  expected[b].exposure = 1; await expectEdits(page, expected); await expect(page.locator('.library-workspace')).toBeVisible();
  await page.getByRole('button', { name: '粘贴', exact: true }).click(); expected[b].temperature = 20; await expectEdits(page, expected);
  await page.getByRole('group', { name: '快速修改处理方式', exact: true }).getByRole('button', { name: '黑白', exact: true }).click();
  expected[a].monochrome = expected[b].monochrome = true; await expectEdits(page, expected);
  const beforeReset = structuredClone(expected); await page.getByRole('button', { name: '重置全部调整', exact: true }).click();
  expected[a] = structuredClone(defaults[a]); expected[b] = structuredClone(defaults[b]); await expectEdits(page, expected); await undo(page, beforeReset); await redo(page, expected);
  await page.getByRole('button', { name: '单张视图', exact: true }).click(); await targetCount(page, 1);
  await page.getByRole('combobox', { name: '快速修改预设', exact: true }).selectOption({ label: '图库色调预设' });
  expected[b].exposure = 1; await expectEdits(page, expected);
  await page.getByRole('button', { name: '粘贴', exact: true }).click(); expected[b].temperature = 20; await expectEdits(page, expected);
  await page.getByRole('button', { name: '复位', exact: true }).click(); expected[b] = structuredClone(defaults[b]); await expectEdits(page, expected);
  expect(expected[c].exposure).toBe(0.5);
  await develop(page, b); await value(page, '曝光度', 1.5); await value(page, '色温', -10);
  await panel(page, '副本与快照'); await page.getByRole('textbox', { name: '快照名称', exact: true }).fill('图库当前图快照');
  await page.getByRole('button', { name: '保存快照', exact: true }).click();
  const snapshotEdits = (await records(page, names))[b].edits;
  await value(page, '曝光度', -1); await value(page, '色温', 15);
  await library(page); await many(page, [a, b]); await targetCount(page, 2);
  const beforeSnapshot = editsOf(await records(page, names));
  await page.getByRole('button', { name: '恢复快照 图库当前图快照', exact: true }).click();
  const restored = { ...beforeSnapshot, [b]: snapshotEdits }; await expectEdits(page, restored);
  const beforeRepeatedRestore = await records(page, names);
  await page.getByRole('button', { name: '恢复快照 图库当前图快照', exact: true }).click();
  expect(await records(page, names)).toEqual(beforeRepeatedRestore);
  await undo(page, beforeSnapshot); await redo(page, restored);
  // 修改照片模块仍保留自动同步快照的既有行为，包括源图已经等于快照。
  await module(page, '修改照片'); await page.getByRole('switch', { name: '自动同步', exact: true }).check();
  await page.getByRole('button', { name: '恢复快照 图库当前图快照', exact: true }).click();
  const syncedSnapshot = { ...restored, [a]: snapshotEdits }; await expectEdits(page, syncedSnapshot);
  await undo(page, restored); await redo(page, syncedSnapshot); expect(errors).toEqual([]);
});

test('grid Auto analyzes each photo separately and real adjusted pixels survive refresh and PNG export', async ({ page }) => {
  test.setTimeout(120000); const errors = watchErrors(page); const names = await ready(page, 'quick-auto', [40, 125, 235]); const [dark, middle, bright] = names;
  await library(page); await many(page, [bright, middle, dark]); const initial = editsOf(await records(page, names));
  await page.getByRole('button', { name: '自动', exact: true }).click();
  await expect.poll(async () => (await records(page, names))[dark].edits.exposure).toBeGreaterThan(0);
  const adjusted = editsOf(await records(page, names)); expect(adjusted[bright].exposure).toBeLessThan(0);
  expect(new Set(names.map(name => adjusted[name].exposure)).size).toBe(3);
  await expect(page.locator('.library-workspace')).toBeVisible(); await undo(page, initial); await redo(page, adjusted);
  const frames: Record<string, Awaited<ReturnType<typeof frame>>> = {};
  for (const name of names) { await develop(page, name); frames[name] = await frame(page); }
  expect(frames[dark].data[0]).toBeGreaterThan(35); expect(frames[bright].data[0]).toBeLessThan(230);
  await saved(page); await page.reload(); await expect(page.locator('.loading-overlay')).not.toBeVisible(); await expectEdits(page, adjusted);
  for (const name of names) { await develop(page, name); await expect.poll(async () => fingerprint(await frame(page))).toBe(fingerprint(frames[name])); expect(await frame(page)).toEqual(frames[name]); }
  await develop(page, middle); await page.locator('.header-export').click();
  await page.getByLabel('导出格式', { exact: true }).selectOption('png'); await page.getByLabel('导出尺寸', { exact: true }).selectOption('0');
  const downloading = page.waitForEvent('download'); await page.getByRole('button', { name: '导出 1 张照片', exact: true }).click();
  const exported = await readFile((await (await downloading).path())!);
  const decoded = await page.evaluate(async base64 => {
    const image = new Image(); image.src = `data:image/png;base64,${base64}`; await image.decode();
    const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
    const context = canvas.getContext('2d')!; context.drawImage(image, 0, 0);
    return { width: canvas.width, height: canvas.height, data: [...context.getImageData(0, 0, canvas.width, canvas.height).data] };
  }, exported.toString('base64'));
  expect(decoded).toEqual(frames[middle]); await library(page); await many(page, [bright, middle, dark]);
  await quick(page, '曝光度').scrollIntoViewIfNeeded(); await page.screenshot({ path: '/tmp/lrc-qa/quick-develop-desktop.png' });
  expect(errors).toEqual([]);
});

test.describe('mobile Quick Develop', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
  test('touch selection and relative adjustment fit the drawer and preserve the active-only loupe scope', async ({ page }) => {
    test.setTimeout(120000); const errors = watchErrors(page); const names = await ready(page, 'quick-touch'); const [a, b] = names;
    await page.getByRole('button', { name: `查看 ${a}`, exact: true }).tap();
    await page.getByRole('button', { name: `选择 ${b}`, exact: true }).tap();
    await expect(page.locator('.filmstrip-photo.selected')).toHaveCount(2);
    await page.getByRole('button', { name: '打开调整面板', exact: true }).tap(); await targetCount(page, 2);
    const expected = editsOf(await records(page, names)); await quick(page, '曝光度', '大幅增加').tap();
    expected[a].exposure = expected[b].exposure = 1; await expectEdits(page, expected);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    const bounds = await page.locator('.quick-develop').evaluate(element => ({ width: element.clientWidth, scroll: element.scrollWidth }));
    expect(bounds.scroll).toBeLessThanOrEqual(bounds.width); await page.screenshot({ path: '/tmp/lrc-qa/quick-develop-mobile.png' });
    await page.getByRole('button', { name: '打开调整面板', exact: true }).tap(); await page.getByRole('button', { name: '单张视图', exact: true }).tap();
    await page.getByRole('button', { name: '打开调整面板', exact: true }).tap(); await targetCount(page, 1);
    await quick(page, '对比度').tap(); expected[b].contrast = 5; await expectEdits(page, expected);
    await page.getByRole('button', { name: '打开调整面板', exact: true }).tap(); await undo(page, { ...expected, [b]: { ...expected[b], contrast: 0 } });
    expect(errors).toEqual([]);
  });
});
