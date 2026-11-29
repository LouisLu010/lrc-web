// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { LocalMask } from '../types';
import { defaultEdits } from '../lib/defaults';
import { createLocalMask } from '../lib/local-masks';
import { resolveLocalEditPatch, type LocalEditIntent } from '../lib/local-edit-intent';
import { MaskOverlay } from './MaskOverlay';

vi.mock('../lib/image-engine', () => ({ loadImage: vi.fn(() => new Promise<HTMLImageElement>(() => {})) }));

let root: Root;
let container: HTMLDivElement;
type Change = (patch: Partial<LocalMask>, label: string, intent?: LocalEditIntent) => void;
let onChange: Mock<Change>;
const captured = new Set<number>();

function overlay() { return container.querySelector('[aria-label="局部蒙版绘制区域"]') as HTMLDivElement; }
function center() { return container.querySelector('[aria-label="拖动蒙版中心"]') as HTMLButtonElement; }
async function render(mask = createLocalMask('radial')) {
  await act(async () => { root.render(createElement(MaskOverlay, { mask, imageWidth: 200, imageHeight: 150, sourceUrl: 'blob:photo', showOverlay: false, onChange })); });
  Object.defineProperties(overlay(), {
    getBoundingClientRect: { configurable: true, value: () => ({ x: 0, y: 0, left: 0, top: 0, width: 200, height: 150, right: 200, bottom: 150 }) },
    setPointerCapture: { configurable: true, value: (pointer: number) => captured.add(pointer) },
    hasPointerCapture: { configurable: true, value: (pointer: number) => captured.has(pointer) },
    releasePointerCapture: { configurable: true, value: (pointer: number) => captured.delete(pointer) },
  });
}
async function pointer(type: string, target: Element = overlay(), clientX = 100, clientY = 75) {
  await act(async () => { target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, isPrimary: true, button: 0, clientX, clientY })); });
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
  onChange = vi.fn<Change>(); captured.clear();
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); captured.clear(); vi.unstubAllGlobals(); });

describe('mask overlay edit scope', () => {
  it.each(['radial', 'linear'] as const)('moves a %s mask without broadcasting its size or angle', async type => {
    const mask = { ...createLocalMask(type), x: 0.5, y: 0.5, radius: 0.3, radiusY: 0.2, angle: 20 };
    await render(mask);
    await pointer('pointerdown', center()); await pointer('pointermove', overlay(), 130, 90);
    expect(onChange).not.toHaveBeenCalled();
    await pointer('pointerup', overlay(), 130, 90);
    expect(onChange).toHaveBeenCalledOnce(); expect(captured.size).toBe(0);
    const [patch, label] = onChange.mock.calls[0];
    expect(Object.keys(patch).sort()).toEqual(['x', 'y']); expect(label).toBe('移动蒙版');
    expect(patch.x).toBeCloseTo(0.65); expect(patch.y).toBeCloseTo(0.6);
    const target = { ...mask, radius: 0.42, radiusY: 0.17, angle: -23, feather: 15 };
    const result = resolveLocalEditPatch({ ...defaultEdits(), masks: [target] }, { kind: 'mask-update', source: mask, change: patch });
    expect(result.masks).toEqual([{ ...target, ...patch }]);
  });

  it.each([
    ['ArrowLeft', { x: 0.49 }], ['ArrowRight', { x: 0.51 }],
    ['ArrowUp', { y: 0.49 }], ['ArrowDown', { y: 0.51 }],
  ] as const)('changes only the requested axis for %s', async (key, patch) => {
    await render({ ...createLocalMask('radial'), x: 0.5, y: 0.5 });
    const global = vi.fn(); window.addEventListener('keydown', global);
    try {
      await act(async () => { center().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); });
      expect(onChange).toHaveBeenCalledExactlyOnceWith(patch, '移动蒙版'); expect(global).not.toHaveBeenCalled();
    } finally { window.removeEventListener('keydown', global); }
  });

  it('retains explicit keyboard intent at the source boundary', async () => {
    await render({ ...createLocalMask('radial'), x: 0 });
    await act(async () => { center().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true })); });
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ x: 0 }, '移动蒙版');
  });

  it('does not broadcast position when clicking the center without movement', async () => {
    await render(); await pointer('pointerdown', center()); await pointer('pointerup');
    expect(captured.size).toBe(0); expect(onChange).not.toHaveBeenCalled();
  });

  it('continues to interpret a background click as an explicit position', async () => {
    await render(); await pointer('pointerdown'); await pointer('pointerup');
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ x: 0.5, y: 0.5 }, '移动蒙版');
  });

  it('broadcasts geometry only when drawing a new shape', async () => {
    await render(); await pointer('pointerdown', overlay(), 40, 30); await pointer('pointermove', overlay(), 140, 120); await pointer('pointerup', overlay(), 140, 120);
    expect(onChange).toHaveBeenCalledOnce();
    expect(onChange.mock.calls[0][0]).toMatchObject({ angle: 0, y: 0.5 });
    expect(Object.keys(onChange.mock.calls[0][0]).sort()).toEqual(['angle', 'radius', 'radiusY', 'x', 'y']);
    expect(onChange.mock.calls[0][1]).toBe('绘制蒙版');
  });

  it('publishes a brush stroke with its append intent and preserves target strokes', async () => {
    const mask = createLocalMask('brush'); await render(mask);
    await pointer('pointerdown', overlay(), 40, 30); await pointer('pointermove', overlay(), 140, 120); await pointer('pointerup', overlay(), 140, 120);
    expect(onChange).toHaveBeenCalledOnce();
    const [patch, , intent] = onChange.mock.calls[0];
    expect(intent).toEqual({ kind: 'mask-stroke', source: mask, stroke: patch.strokes![0] });
    const existing = { ...patch.strokes![0], id: 'target-only', points: [{ x: 0.9, y: 0.1 }] };
    const result = resolveLocalEditPatch({ ...defaultEdits(), masks: [{ ...mask, strokes: [existing] }] }, intent!);
    expect(result.masks![0].strokes).toEqual([existing, patch.strokes![0]]);
  });

  it('discards a cancelled brush gesture without publishing an intent', async () => {
    await render(createLocalMask('brush')); await pointer('pointerdown'); await pointer('pointermove', overlay(), 140, 120); await pointer('pointercancel'); await pointer('pointerup');
    expect(onChange).not.toHaveBeenCalled();
  });
});
