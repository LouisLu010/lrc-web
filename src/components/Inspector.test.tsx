// @vitest-environment happy-dom
import { act, createElement, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { EditSettings, Photo } from '../types';
import { createPhotoRecord } from '../lib/catalog';
import { defaultEdits } from '../lib/defaults';
import { resolveEditPatch, type EditIntent } from '../lib/edit-intent';
import { DEFAULT_RETOUCH_BRUSH } from '../lib/retouch';
import { Inspector } from './Inspector';

vi.mock('./Histogram', () => ({ Histogram: () => null }));

type Edit = (patch: Partial<EditSettings>, label: string, intent?: EditIntent) => void;
let root: Root;
let container: HTMLDivElement;
let onEdit: Mock<Edit>;
let photo: Photo;

async function render() {
  const props: ComponentProps<typeof Inspector> = {
    photo, histogram: null, tool: 'adjust', onTool: vi.fn(), onEdit, onMetadata: vi.fn(), onAuto: vi.fn(), onReset: vi.fn(), onCopy: vi.fn(), onPaste: vi.fn(), hasCopied: false,
    maskId: null, onMask: vi.fn(), cropRatio: 0, onCropRatio: vi.fn(), onCropReset: vi.fn(), library: false,
    quickTargetCount: 1, onQuickEdit: vi.fn(), quickPresets: [], onPreset: vi.fn(), canEdit: true,
    retouchBrush: DEFAULT_RETOUCH_BRUSH, onRetouchBrush: vi.fn(), retouchSource: null, retouchSampling: false, onRetouchSampling: vi.fn(), retouchId: null, onRetouchSelect: vi.fn(),
  };
  await act(async () => root.render(createElement(Inspector, props)));
}
function namedButton(label: string) {
  const element = container.querySelector(`button[aria-label="${label}"]`);
  expect(element).not.toBeNull(); return element as HTMLButtonElement;
}
async function click(label: string) { await act(async () => namedButton(label).click()); }
async function openPanel(title: string) {
  const button = [...container.querySelectorAll<HTMLButtonElement>('.panel-toggle')].find(element => element.textContent === title)!;
  expect(button).toBeDefined(); await act(async () => button.click());
}
async function number(label: string, value: number) {
  const input = container.querySelector<HTMLInputElement>(`input[aria-label="${label}数值"]`)!;
  expect(input).not.toBeNull();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, String(value));
    input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
async function resetLabel(label: string) {
  const element = [...container.querySelectorAll('label')].find(element => element.textContent === label)!;
  expect(element).toBeDefined(); await act(async () => element.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
}
function applyLast(target: EditSettings) {
  const [patch, , intent] = onEdit.mock.calls.at(-1)!;
  return { ...target, ...resolveEditPatch(target, patch, intent) };
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div'); document.body.append(container); root = createRoot(container); onEdit = vi.fn<Edit>();
  photo = { ...createPhotoRecord({ id: 'intent-photo', name: 'intent.png', source: '/intent.png', blob: null, thumbnail: '', width: 400, height: 300, bytes: 1, mime: 'image/png' }), url: '/intent.png' };
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('Inspector explicit editing scopes', () => {
  it('keeps top-level sliders as single-field patches', async () => {
    await render(); await number('曝光度', 0.75);
    expect(onEdit).toHaveBeenLastCalledWith({ exposure: 0.75 }, '曝光度');
  });

  it('applies an already-neutral detail reset without copying sibling settings from the active photo', async () => {
    await render(); await openPanel('细节'); await resetLabel('明亮度降噪');
    const target = defaultEdits(); target.detail.luminanceNoise = 60; target.detail.colorNoise = 80; target.detail.sharpeningRadius = 2.3;
    expect(applyLast(target).detail).toEqual({ ...target.detail, luminanceNoise: 0 });
    expect(onEdit.mock.calls.at(-1)![2]).toEqual({ kind: 'paths', paths: ['detail.luminanceNoise'] });
    await number('锐化半径', 1.6);
    expect(applyLast(target).detail).toEqual({ ...target.detail, sharpeningRadius: 1.6 });
  });

  it('projects only the selected HSL channel and leaf even for a same-value reset', async () => {
    await render(); await openPanel('颜色混合器 · HSL'); await resetLabel('分色色相');
    const target = defaultEdits(); target.hsl.orange = { hue: 30, saturation: 40, luminance: -50 }; target.hsl.blue.hue = 80;
    expect(applyLast(target).hsl).toEqual({ ...target.hsl, orange: { ...target.hsl.orange, hue: 0 } });
    await click('蓝色通道'); await number('分色饱和度', 25);
    expect(applyLast(target).hsl).toEqual({ ...target.hsl, blue: { ...target.hsl.blue, saturation: 25 } });
  });

  it('resets only the selected point-curve channel and leaves other curves intact', async () => {
    await render(); await openPanel('色调曲线'); await click('红色曲线通道'); await click('重置红色曲线');
    const target = defaultEdits(); target.channelCurves.red[2].y = 0.8; target.channelCurves.blue[2].y = 0.3; target.parametricCurve.darks = -40; target.curve[2].y = 0.6;
    const result = applyLast(target);
    expect(result.channelCurves.red).toEqual(defaultEdits().channelCurves.red);
    expect(result.channelCurves.blue).toEqual(target.channelCurves.blue);
    expect(result.parametricCurve).toEqual(target.parametricCurve); expect(result.curve).toEqual(target.curve);
  });

  it('forwards parametric leaves, constrained splits and the explicit complete reset', async () => {
    await render(); await openPanel('色调曲线'); await click('参数曲线模式');
    const target = defaultEdits(); target.parametricCurve = { ...target.parametricCurve, shadows: 40, darks: -60, shadowSplit: 10, midtoneSplit: 20 };
    await resetLabel('参数曲线暗调'); expect(applyLast(target).parametricCurve).toEqual({ ...target.parametricCurve, darks: 0 });
    await resetLabel('参数曲线阴影分界'); expect(applyLast(target).parametricCurve).toEqual({ ...target.parametricCurve, shadowSplit: 19 });
    await click('重置参数曲线'); expect(applyLast(target).parametricCurve).toEqual(defaultEdits().parametricCurve);
  });
});

describe('color grading scopes through Inspector', () => {
  it('separates a single slider, a tone reset and a whole-group reset', async () => {
    await render(); await openPanel('色彩分级');
    const target = defaultEdits(); target.colorGrading.midtones = { hue: 180, saturation: 80, luminance: 30 }; target.colorGrading.shadows.hue = 200; target.colorGrading.balance = -40;
    await resetLabel('中间调分级饱和度');
    expect(applyLast(target).colorGrading).toEqual({ ...target.colorGrading, midtones: { ...target.colorGrading.midtones, saturation: 0 } });
    await click('重置中间调分级');
    expect(applyLast(target).colorGrading).toEqual({ ...target.colorGrading, midtones: defaultEdits().colorGrading.midtones });
    await click('重置全部色彩分级'); expect(applyLast(target).colorGrading).toEqual(defaultEdits().colorGrading);
  });

  it('synchronizes color wheel hue and saturation together without replacing luminance', async () => {
    await render(); await openPanel('色彩分级');
    const wheel = container.querySelector<HTMLDivElement>('[aria-label="中间调色轮"]')!;
    Object.defineProperties(wheel, {
      getBoundingClientRect: { value: () => ({ left: 0, top: 0, width: 100, height: 100 }) },
      setPointerCapture: { value: vi.fn() },
    });
    await act(async () => wheel.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, button: 0, clientX: 50, clientY: 73 })));
    const target = defaultEdits(); target.colorGrading.midtones.luminance = -40; target.colorGrading.highlights.hue = 300;
    expect(applyLast(target).colorGrading).toEqual({ ...target.colorGrading, midtones: { hue: 90, saturation: 50, luminance: -40 } });
    expect(onEdit.mock.calls.at(-1)![2]).toEqual({ kind: 'paths', paths: ['colorGrading.midtones.hue', 'colorGrading.midtones.saturation'] });
    target.colorGrading.midtones.hue = 210;
    await act(async () => wheel.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 1, clientX: 50, clientY: 50 })));
    expect(applyLast(target).colorGrading.midtones).toEqual({ hue: 210, saturation: 0, luminance: -40 });
    expect(onEdit.mock.calls.at(-1)![2]).toEqual({ kind: 'paths', paths: ['colorGrading.midtones.saturation'] });
  });

  it('uses single-leaf keyboard actions and independent blending and balance controls', async () => {
    await render(); await openPanel('色彩分级');
    const target = defaultEdits(); target.colorGrading.midtones = { hue: 30, saturation: 70, luminance: -20 }; target.colorGrading.blending = 80; target.colorGrading.balance = 40;
    const wheel = container.querySelector('[aria-label="中间调色轮"]')!;
    await act(async () => wheel.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight' })));
    expect(applyLast(target).colorGrading.midtones).toEqual({ ...target.colorGrading.midtones, hue: 1 });
    await resetLabel('分级混合'); expect(applyLast(target).colorGrading).toEqual({ ...target.colorGrading, blending: 50 });
    await resetLabel('分级平衡'); expect(applyLast(target).colorGrading).toEqual({ ...target.colorGrading, balance: 0 });
  });
});

describe('transform scopes through Inspector', () => {
  it.each([
    ['垂直透视', 'vertical', 20], ['水平透视', 'horizontal', -20], ['宽高比例', 'aspect', 15],
    ['变换缩放', 'scale', 130], ['水平偏移', 'offsetX', 25], ['垂直偏移', 'offsetY', -30],
  ] as const)('synchronizes only %s', async (label, key, value) => {
    await render(); await openPanel('变换'); await number(label, value);
    const target = defaultEdits(); target.perspective = { vertical: 10, horizontal: 15, aspect: -30, scale: 140, offsetX: -20, offsetY: 30 };
    expect(applyLast(target).perspective).toEqual({ ...target.perspective, [key]: value });
  });

  it('allows an already-neutral active photo to reset the complete target transform', async () => {
    await render(); expect(namedButton('重置透视变换').disabled).toBe(false); await click('重置透视变换');
    const target = defaultEdits(); target.perspective.vertical = 45; target.perspective.scale = 170;
    expect(applyLast(target).perspective).toEqual(defaultEdits().perspective);
  });
});
