// @vitest-environment happy-dom
import { act, createElement, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPhotoRecord } from '../lib/catalog';
import type { QuickDevelopField } from '../lib/quick-develop';
import type { Photo, Preset } from '../types';
import { QuickDevelopPanel } from './QuickDevelopPanel';

let root: Root;
let container: HTMLDivElement;
let photo: Photo;
const onAction = vi.fn();
const onAuto = vi.fn();
const onPreset = vi.fn();
const presets: Preset[] = [
  { id: 'soft', name: '柔和', group: '基础', settings: { contrast: -20 } },
  { id: 'warm', name: '暖色', group: '基础', settings: { temperature: 20 } },
  { id: 'mono', name: '黑白风景', group: '风景', settings: { monochrome: true } },
];
const FIELDS: readonly [QuickDevelopField, string][] = [
  ['temperature', '色温'], ['tint', '色调'], ['exposure', '曝光度'], ['contrast', '对比度'],
  ['highlights', '高光'], ['shadows', '阴影'], ['whites', '白色色阶'], ['blacks', '黑色色阶'],
  ['clarity', '清晰度'], ['vibrance', '自然饱和度'], ['saturation', '饱和度'],
];

async function render(overrides: Partial<ComponentProps<typeof QuickDevelopPanel>> = {}) {
  await act(async () => root.render(createElement(QuickDevelopPanel, { photo, targetCount: 2, disabled: false, onAction, onAuto, presets, onPreset, ...overrides })));
}
function namedButton(name: string) {
  const button = [...container.querySelectorAll<HTMLButtonElement>('button')].find(item => item.getAttribute('aria-label') === name || item.textContent === name);
  expect(button).toBeDefined(); return button!;
}
async function click(name: string, shiftKey = false) {
  await act(async () => {
    const button = namedButton(name);
    if (shiftKey) button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey }));
    else button.click();
  });
}
async function selectPreset(name: string) {
  await act(async () => {
    const select = container.querySelector('select')!;
    const option = name ? [...select.options].find(item => item.textContent === name) : select.options[0];
    expect(option).toBeDefined(); select.value = option!.value; select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
  onAction.mockReset(); onAuto.mockReset(); onPreset.mockReset();
  photo = { ...createPhotoRecord({ id: 'quick-photo', name: 'quick.png', source: '/quick.png', blob: null, thumbnail: '', width: 400, height: 300, bytes: 1, mime: 'image/png' }), url: '/quick.png' };
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

describe('Quick Develop relative controls', () => {
  it('describes the complete target selection without displaying an absolute value for a mixed selection', async () => {
    photo.edits.exposure = 1.25; photo.edits.temperature = 34;
    await render({ targetCount: 7 });
    expect(container.textContent).toContain('将调整 7 张照片');
    expect(container.textContent).toContain('相对调整各张照片，Shift 点击减半');
    expect(container.querySelectorAll('.quick-develop-row')).toHaveLength(11);
    expect(container.querySelectorAll('.quick-develop-steps button')).toHaveLength(44);
    expect(container.querySelectorAll('input[type="range"], input[type="number"]')).toHaveLength(0);
    expect(namedButton('彩色').hasAttribute('aria-pressed')).toBe(false);
    expect(namedButton('黑白').hasAttribute('aria-pressed')).toBe(false);
    expect(container.textContent).not.toContain('1.25');
  });

  it.each(FIELDS)('emits the four relative %s operations and supports Shift half steps', async (field, label) => {
    await render();
    const steps = [
      { direction: -1, size: 'large', label: '大幅减少' },
      { direction: -1, size: 'small', label: '小幅减少' },
      { direction: 1, size: 'small', label: '小幅增加' },
      { direction: 1, size: 'large', label: '大幅增加' },
    ] as const;
    for (const step of steps) {
      const name = `${label}${step.label}，Shift 点击减半`;
      await click(name);
      expect(onAction).toHaveBeenLastCalledWith({ kind: 'increment', field, direction: step.direction, size: step.size, fine: false });
      await click(name, true);
      expect(onAction).toHaveBeenLastCalledWith({ kind: 'increment', field, direction: step.direction, size: step.size, fine: true });
      const amount = field === 'exposure' ? step.size === 'small' ? '1/3 档' : '1 档' : step.size === 'small' ? '5' : '20';
      expect(namedButton(name).title).toContain(amount);
      expect(namedButton(name).title).toContain('Shift 点击减半');
    }
    expect(onAction).toHaveBeenCalledTimes(8);
  });

  it.each(FIELDS)('resets %s through a single label click even when the active photo is already neutral', async (field, label) => {
    await render(); await click(`快速重置${label}`);
    expect(onAction).toHaveBeenCalledExactlyOnceWith({ kind: 'reset-field', field });
  });

  it('keeps adjustments available at the active photo boundary for the other selected photos', async () => {
    photo.edits.exposure = 5; await render();
    const name = '曝光度大幅增加，Shift 点击减半'; expect(namedButton(name).disabled).toBe(false);
    await click(name); expect(onAction).toHaveBeenCalledExactlyOnceWith({ kind: 'increment', field: 'exposure', direction: 1, size: 'large', fine: false });
  });

  it('applies treatment, complete reset and automatic adjustment as explicit actions', async () => {
    await render();
    await click('黑白'); expect(onAction).toHaveBeenLastCalledWith({ kind: 'treatment', monochrome: true });
    await click('彩色'); expect(onAction).toHaveBeenLastCalledWith({ kind: 'treatment', monochrome: false });
    await click('重置全部调整'); expect(onAction).toHaveBeenLastCalledWith({ kind: 'reset-all' });
    await click('自动'); expect(onAuto).toHaveBeenCalledOnce();
  });

  it('only presents a current treatment when one photo is targeted', async () => {
    await render({ targetCount: 1 });
    expect(namedButton('彩色').getAttribute('aria-pressed')).toBe('true');
    expect(namedButton('黑白').getAttribute('aria-pressed')).toBe('false');
    photo = { ...photo, edits: { ...photo.edits, monochrome: true } }; await render({ targetCount: 1 });
    expect(namedButton('彩色').getAttribute('aria-pressed')).toBe('false');
    expect(namedButton('黑白').getAttribute('aria-pressed')).toBe('true');
  });

  it('groups presets and clears the chooser after application so the same preset can be applied again', async () => {
    await render();
    expect([...container.querySelectorAll('optgroup')].map(group => [group.label, group.children.length])).toEqual([['基础', 2], ['风景', 1]]);
    await selectPreset('柔和'); expect(onPreset).toHaveBeenLastCalledWith(presets[0]);
    expect(container.querySelector('select')!.value).toBe('');
    await selectPreset('柔和'); expect(onPreset).toHaveBeenCalledTimes(2);
    await selectPreset(''); expect(onPreset).toHaveBeenCalledTimes(2);
  });

  it.each(['基础', '我的预设'])('selects the correct preset instance when IDs collide in group %s', async group => {
    const imported: Preset = { id: 'soft', name: '用户柔和', group, settings: { exposure: 1.5, contrast: 45 } };
    await render({ presets: [presets[0], imported] });
    const options = [...container.querySelectorAll('optgroup option')].map(option => (option as HTMLOptionElement).value);
    expect(new Set(options).size).toBe(2);
    await selectPreset('用户柔和'); expect(onPreset).toHaveBeenCalledExactlyOnceWith(imported);
    expect(onPreset.mock.calls[0][0]).toBe(imported); expect(imported.id).toBe('soft');
    await selectPreset('柔和'); expect(onPreset).toHaveBeenLastCalledWith(presets[0]);
    expect(onPreset.mock.calls[1][0]).toBe(presets[0]);
  });

  it('disables an empty preset chooser while retaining parameter controls', async () => {
    await render({ presets: [] });
    expect(container.querySelector('select')!.disabled).toBe(true);
    expect(container.textContent).toContain('暂无可用预设');
    expect(namedButton('快速重置曝光度').disabled).toBe(false);
  });

  it.each(['locked', 'empty-selection', 'no-photo'] as const)('disables every edit entry for %s', async reason => {
    await render(reason === 'locked' ? { disabled: true } : reason === 'empty-selection' ? { targetCount: 0 } : { photo: null });
    const controls = [...container.querySelectorAll<HTMLButtonElement | HTMLSelectElement>('.quick-develop button, .quick-develop select')];
    expect(controls.every(control => control.disabled)).toBe(true); expect(namedButton('自动').disabled).toBe(true);
    for (const control of controls) if (control instanceof HTMLButtonElement) await act(async () => control.click());
    await click('自动'); await selectPreset('柔和');
    expect(onAction).not.toHaveBeenCalled(); expect(onAuto).not.toHaveBeenCalled(); expect(onPreset).not.toHaveBeenCalled();
  });
});
