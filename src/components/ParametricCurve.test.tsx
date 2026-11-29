// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { defaultParametricCurve, type ParametricCurve as Settings } from '../lib/parametric-curve';
import type { EditIntent } from '../lib/edit-intent';
import { ParametricCurve } from './ParametricCurve';

let root: Root | undefined;
let container: HTMLDivElement;
type Change = (settings: Settings, label: string, intent?: EditIntent) => void;
let onChange: Mock<Change>;
const captured = new Set<number>();

function editor() { return container.querySelector('svg[aria-label="参数曲线编辑器"]') as SVGSVGElement; }
function region(name = '暗调') { return container.querySelector(`[aria-label="参数曲线${name}区域"]`)!; }
function split(name = '阴影分界') { return container.querySelector(`[aria-label="参数曲线${name}手柄"]`)!; }
function curve() { return editor().querySelector('polyline')!.getAttribute('points'); }
async function render(settings = defaultParametricCurve(), key = 'photo-1') {
  await act(async () => root!.render(createElement(ParametricCurve, { key, settings, onChange })));
  Object.defineProperties(editor(), {
    getBoundingClientRect: { configurable: true, value: () => ({ x: 0, y: 0, left: 0, top: 0, width: 240, height: 180, right: 240, bottom: 180 }) },
    setPointerCapture: { configurable: true, value: (pointer: number) => captured.add(pointer) },
    hasPointerCapture: { configurable: true, value: (pointer: number) => captured.has(pointer) },
    releasePointerCapture: { configurable: true, value: (pointer: number) => captured.delete(pointer) },
  });
}
async function pointer(type: string, target: Element = editor(), x = 90, y = 80, pointerId = 1, button = 0) {
  await act(async () => target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId, button, clientX: x, clientY: y })));
}
async function key(key: string, target: Element = editor(), options: KeyboardEventInit = {}) { await act(async () => target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options }))); }
async function startRegion() { await pointer('pointerdown', region()); await pointer('pointermove', editor(), 90, 40); }
async function input(label: string, value: string) {
  const field = container.querySelector(`input[aria-label="${label}"]`) as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
  onChange = vi.fn<Change>(); captured.clear();
});
afterEach(async () => { if (root) await act(async () => root!.unmount()); root = undefined; container.remove(); captured.clear(); vi.unstubAllGlobals(); });

describe('parametric curve region editing', () => {
  it('renders four numeric controls, three ordered split controls, and a neutral curve', async () => {
    await render();
    expect(container.querySelectorAll('input[type="number"]')).toHaveLength(7);
    expect(container.querySelectorAll('.parametric-region')).toHaveLength(4);
    expect(container.querySelectorAll('.parametric-split-handle')).toHaveLength(3);
    expect(container.querySelector<HTMLInputElement>('[aria-label="参数曲线阴影数值"]')!.value).toBe('0');
    expect(split().getAttribute('aria-valuenow')).toBe('25');
    expect(split('中间调分界').getAttribute('aria-valuenow')).toBe('50');
    expect(split('高光分界').getAttribute('aria-valuenow')).toBe('75');
    expect(container.textContent).toContain('线性');
  });
  it('keeps graph movement local and commits one complete bounded gesture', async () => {
    await render(); const neutral = curve();
    await startRegion(); expect(captured.has(1)).toBe(true); expect(curve()).not.toBe(neutral);
    expect(region().getAttribute('aria-valuenow')).toBe('50'); expect(onChange).not.toHaveBeenCalled();
    await pointer('pointermove', editor(), 90, -200); expect(region().getAttribute('aria-valuenow')).toBe('100');
    await pointer('pointerup'); expect(captured.size).toBe(0); expect(onChange).toHaveBeenCalledExactlyOnceWith({ ...defaultParametricCurve(), darks: 100 }, '绘制参数曲线', { kind: 'paths', paths: ['parametricCurve.darks'] });
  });
  it('chooses a region by pointer position when starting on the background', async () => {
    await render(); await pointer('pointerdown', editor(), 225, 80); await pointer('pointermove', editor(), 225, 120); await pointer('pointerup');
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ ...defaultParametricCurve(), highlights: -50 }, '绘制参数曲线', { kind: 'paths', paths: ['parametricCurve.highlights'] });
  });
  it('handles numeric regions independently and labels their history entries', async () => {
    await render(); await input('参数曲线阴影数值', '34');
    expect(onChange).toHaveBeenLastCalledWith({ ...defaultParametricCurve(), shadows: 34 }, '参数曲线：阴影', { kind: 'paths', paths: ['parametricCurve.shadows'] });
    await input('参数曲线高光数值', '-29');
    expect(onChange).toHaveBeenLastCalledWith({ ...defaultParametricCurve(), highlights: -29 }, '参数曲线：高光', { kind: 'paths', paths: ['parametricCurve.highlights'] });
  });
  it('supports keyboard increments, larger steps, and Home reset without leaking arrows', async () => {
    const settings = { ...defaultParametricCurve(), lights: 20 }; await render(settings);
    const global = vi.fn(); window.addEventListener('keydown', global);
    try {
      await key('ArrowUp', region('亮调')); expect(onChange).toHaveBeenLastCalledWith({ ...settings, lights: 21 }, '参数曲线：亮调', { kind: 'paths', paths: ['parametricCurve.lights'] });
      await key('ArrowDown', region('亮调'), { shiftKey: true }); expect(onChange).toHaveBeenLastCalledWith({ ...settings, lights: 10 }, '参数曲线：亮调', { kind: 'paths', paths: ['parametricCurve.lights'] });
      await key('Home', region('亮调')); expect(onChange).toHaveBeenLastCalledWith({ ...settings, lights: 0 }, '参数曲线：亮调', { kind: 'paths', paths: ['parametricCurve.lights'] });
      await key('End', region('亮调')); expect(onChange).toHaveBeenLastCalledWith({ ...settings, lights: 100 }, '参数曲线：亮调', { kind: 'paths', paths: ['parametricCurve.lights'] });
      expect(global).not.toHaveBeenCalled();
      await key('ArrowUp', region('亮调'), { ctrlKey: true }); expect(global).toHaveBeenCalledOnce();
    } finally { window.removeEventListener('keydown', global); }
  });
  it('resets all regions and split positions together', async () => {
    await render({ ...defaultParametricCurve(), shadows: 30, highlights: -70, shadowSplit: 10 });
    await startRegion();
    await act(async () => (container.querySelector('[aria-label="重置参数曲线"]') as HTMLButtonElement).click());
    expect(captured.size).toBe(0); expect(onChange).toHaveBeenCalledExactlyOnceWith(defaultParametricCurve(), '绘制参数曲线', { kind: 'paths', paths: ['parametricCurve'] });
    await pointer('pointerup'); expect(onChange).toHaveBeenCalledOnce();
  });
});

describe('parametric split editing', () => {
  it('moves a split horizontally without crossing neighbors or changing their values', async () => {
    await render(); await pointer('pointerdown', split(), 60, 170); await pointer('pointermove', editor(), 230, 170);
    expect(split().getAttribute('aria-valuenow')).toBe('49'); expect(split('中间调分界').getAttribute('aria-valuenow')).toBe('50');
    expect(onChange).not.toHaveBeenCalled(); await pointer('pointerup');
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ ...defaultParametricCurve(), shadowSplit: 49 }, '绘制参数曲线', { kind: 'parametricSplit', split: 'shadowSplit', value: 96 });
  });
  it('supports split keyboard and numeric changes with separate history labels', async () => {
    await render(); await key('ArrowRight', split('中间调分界'), { shiftKey: true });
    expect(onChange).toHaveBeenLastCalledWith({ ...defaultParametricCurve(), midtoneSplit: 60 }, '参数曲线：中间调分界', { kind: 'parametricSplit', split: 'midtoneSplit', value: 60 });
    await key('End', split('阴影分界')); expect(onChange).toHaveBeenLastCalledWith({ ...defaultParametricCurve(), shadowSplit: 49 }, '参数曲线：阴影分界', { kind: 'parametricSplit', split: 'shadowSplit', value: 99 });
    await key('Home', split('高光分界')); expect(onChange).toHaveBeenLastCalledWith(defaultParametricCurve(), '参数曲线：高光分界', { kind: 'parametricSplit', split: 'highlightSplit', value: 75 });
    await input('参数曲线高光分界数值', '84'); expect(onChange).toHaveBeenLastCalledWith({ ...defaultParametricCurve(), highlightSplit: 84 }, '参数曲线：高光分界', { kind: 'parametricSplit', split: 'highlightSplit', value: 84 });
  });
  it('keeps actual keyboard focus on a dragged split for the next arrow adjustment', async () => {
    await render(); const handle = split('中间调分界');
    await pointer('pointerdown', handle, 120, 170); await pointer('pointermove', editor(), 132, 170); await pointer('pointerup');
    expect(document.activeElement).toBe(handle);
    expect(onChange).toHaveBeenLastCalledWith({ ...defaultParametricCurve(), midtoneSplit: 55 }, '绘制参数曲线', { kind: 'parametricSplit', split: 'midtoneSplit', value: 55 });
    await render({ ...defaultParametricCurve(), midtoneSplit: 55 });
    await key('ArrowRight', document.activeElement!);
    expect(onChange).toHaveBeenLastCalledWith({ ...defaultParametricCurve(), midtoneSplit: 56 }, '参数曲线：中间调分界', { kind: 'parametricSplit', split: 'midtoneSplit', value: 56 });
  });
  it('retains an explicit same-value reset and the requested position before source-local clamping', async () => {
    await render(); await key('Home', region('阴影'));
    expect(onChange).toHaveBeenLastCalledWith(defaultParametricCurve(), '参数曲线：阴影', { kind: 'paths', paths: ['parametricCurve.shadows'] });
    const settings = { ...defaultParametricCurve(), shadowSplit: 9, midtoneSplit: 10 };
    await render(settings); await key('Home', split('阴影分界'));
    expect(onChange).toHaveBeenLastCalledWith(settings, '参数曲线：阴影分界', { kind: 'parametricSplit', split: 'shadowSplit', value: 25 });
  });
  it('publishes a requested movement at the active photo boundary for other selected photos', async () => {
    const settings = { ...defaultParametricCurve(), shadowSplit: 49 };
    await render(settings); await pointer('pointerdown', split(), 117.6, 170);
    await pointer('pointermove', editor(), 216, 170); await pointer('pointerup');
    expect(onChange).toHaveBeenCalledExactlyOnceWith(settings, '绘制参数曲线', { kind: 'parametricSplit', split: 'shadowSplit', value: 90 });
  });
});

describe('parametric gesture cancellation', () => {
  it.each(['Escape', 'pointercancel', 'lostpointercapture'])('cancels %s without publishing an edit', async ending => {
    await render(); const neutral = curve(); await startRegion();
    if (ending === 'Escape') await key('Escape'); else await pointer(ending);
    expect(curve()).toBe(neutral); expect(captured.size).toBe(0);
    await pointer('pointermove', editor(), 90, 0); await pointer('pointerup'); expect(onChange).not.toHaveBeenCalled();
  });
  it.each(['ctrlKey', 'metaKey'] as const)('cancels local draft with %s+Z and leaves global undo available afterward', async modifier => {
    await render(); const global = vi.fn(); window.addEventListener('keydown', global);
    try {
      await startRegion(); await key('z', editor(), { [modifier]: true }); expect(global).not.toHaveBeenCalled(); expect(captured.size).toBe(0);
      await pointer('pointerup'); expect(onChange).not.toHaveBeenCalled();
      await key('z', editor(), { [modifier]: true }); expect(global).toHaveBeenCalledOnce();
    } finally { window.removeEventListener('keydown', global); }
  });
  it('discards an expired draft immediately when external settings replace its base', async () => {
    await render(); await startRegion(); const updated = { ...defaultParametricCurve(), darks: -40, midtoneSplit: 45 };
    await render(updated); expect(captured.size).toBe(0); expect(region().getAttribute('aria-valuenow')).toBe('-40');
    const latest = curve(); await pointer('pointermove', editor(), 90, 0); await pointer('pointerup');
    expect(curve()).toBe(latest); expect(onChange).not.toHaveBeenCalled();
  });
  it('releases a captured pointer on a photo remount and on unmount', async () => {
    const settings = defaultParametricCurve(); await render(settings); await startRegion();
    await render(settings, 'photo-2'); expect(captured.size).toBe(0); await pointer('pointerup'); expect(onChange).not.toHaveBeenCalled();
    await startRegion(); expect(captured.size).toBe(1); await act(async () => root!.unmount()); root = undefined; expect(captured.size).toBe(0);
  });
  it('ignores secondary or unrelated pointers and never commits a motionless gesture', async () => {
    await render(); await pointer('pointerdown', region(), 90, 80, 1, 2); expect(captured.size).toBe(0);
    await pointer('pointerdown', region()); await pointer('pointermove', editor(), 90, 0, 2); await pointer('pointerup', editor(), 90, 0, 2);
    expect(onChange).not.toHaveBeenCalled(); expect(captured.size).toBe(1);
    await pointer('pointerup'); expect(onChange).not.toHaveBeenCalled(); expect(captured.size).toBe(0);
  });
});
