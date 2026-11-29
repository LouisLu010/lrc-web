// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { CurvePoint, EditSettings } from '../types';
import { defaultChannelCurves, defaultCurve, MAX_CURVE_POINTS, type CurveChannel } from '../lib/tone-curves';
import { ToneCurve } from './ToneCurve';

let root: Root;
let container: HTMLDivElement;
type CurveChange = (channel: CurveChannel, points: CurvePoint[], gesture: boolean) => void;
let onChange: Mock<CurveChange>;
const captured = new Set<number>();

function editor() { return container.querySelector('svg[aria-label="RGB曲线编辑器"]') as SVGSVGElement; }
function outline() { return editor().querySelector('polyline')!.getAttribute('points'); }
async function render(points: CurvePoint[], channels: EditSettings['channelCurves'], key = 'photo-1') {
  await act(async () => { root.render(createElement(ToneCurve, { key, points, channels, onChange })); });
  Object.defineProperties(editor(), {
    getBoundingClientRect: { configurable: true, value: () => ({ x: 0, y: 0, left: 0, top: 0, width: 240, height: 160, right: 240, bottom: 160 }) },
    setPointerCapture: { configurable: true, value: (pointer: number) => captured.add(pointer) },
    hasPointerCapture: { configurable: true, value: (pointer: number) => captured.has(pointer) },
    releasePointerCapture: { configurable: true, value: (pointer: number) => captured.delete(pointer) },
  });
}
async function pointer(type: string, target: Element = editor(), clientX = 120, clientY = 20) {
  await act(async () => { target.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, button: 0, clientX, clientY })); });
}
async function startDrag() {
  await pointer('pointerdown', editor().querySelectorAll('circle')[2], 120, 80);
  await pointer('pointermove');
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
  onChange = vi.fn<CurveChange>(); captured.clear();
});
afterEach(async () => {
  await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals();
});

describe('curve gesture boundaries', () => {
  it('selects an existing point without broadcasting a curve to other photos', async () => {
    await render(defaultCurve(), defaultChannelCurves());
    const selected = editor().querySelectorAll('circle')[1];
    await pointer('pointerdown', selected, 60, 120); await pointer('pointerup', editor(), 60, 120);
    expect(selected.getAttribute('aria-pressed')).toBe('true');
    expect(captured.size).toBe(0); expect(onChange).not.toHaveBeenCalled();
  });

  it('commits a newly added point without requiring a drag', async () => {
    await render(defaultCurve(), defaultChannelCurves());
    await pointer('pointerdown', editor(), 90, 110); await pointer('pointerup', editor(), 90, 110);
    expect(onChange).toHaveBeenCalledOnce();
    expect(onChange.mock.calls[0][1]).toHaveLength(defaultCurve().length + 1);
    expect(onChange.mock.calls[0][1]).toContainEqual({ x: 0.375, y: 0.3125 });
  });

  it('does not broadcast an existing point dragged back to its starting value', async () => {
    await render(defaultCurve(), defaultChannelCurves());
    await startDrag(); await pointer('pointermove', editor(), 120, 80); await pointer('pointerup', editor(), 120, 80);
    expect(captured.size).toBe(0); expect(onChange).not.toHaveBeenCalled();
  });

  it('continues to publish explicit neutral resets for other selected photos', async () => {
    const points = defaultCurve(); await render(points, defaultChannelCurves());
    await act(async () => { (container.querySelector('[aria-label="重置RGB曲线"]') as HTMLButtonElement).click(); });
    expect(onChange).toHaveBeenCalledExactlyOnceWith('rgb', points, true);
    onChange.mockClear();
    await act(async () => { editor().dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Home' })); });
    expect(onChange).toHaveBeenCalledExactlyOnceWith('rgb', points, false);
  });

  it.each(['ctrlKey', 'metaKey'] as const)('cancels a draft with %s+Z and leaves ordinary undo available', async modifier => {
    await render(defaultCurve(), defaultChannelCurves());
    const original = outline(); const globalUndo = vi.fn();
    window.addEventListener('keydown', globalUndo);
    try {
      await startDrag(); expect(outline()).not.toBe(original); expect(captured.has(1)).toBe(true);
      await act(async () => { editor().dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'z', [modifier]: true })); });
      expect(outline()).toBe(original); expect(captured.has(1)).toBe(false);
      expect(globalUndo).not.toHaveBeenCalled();
      await pointer('pointerup'); expect(onChange).not.toHaveBeenCalled();
      await act(async () => { editor().dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'z', [modifier]: true })); });
      expect(globalUndo).toHaveBeenCalledOnce();
    } finally { window.removeEventListener('keydown', globalUndo); }
  });

  it.each(['pointerup', 'pointermove'])('immediately displays external curve updates and rejects stale %s', async event => {
    const channels = defaultChannelCurves(); await render(defaultCurve(), channels);
    await startDrag(); const previousDraft = outline();
    const replacement = [{ x: 0, y: 0.2 }, { x: 1, y: 0.8 }];
    await render(replacement, channels);
    expect(outline()).not.toBe(previousDraft);
    expect(editor().querySelectorAll('circle')).toHaveLength(2);
    expect(Number(editor().querySelectorAll('circle')[1].getAttribute('cy'))).toBeCloseTo(32);
    const updated = outline();
    await pointer(event); await pointer('pointerup');
    expect(outline()).toBe(updated); expect(onChange).not.toHaveBeenCalled(); expect(captured.has(1)).toBe(false);
  });

  it('rejects a draft when another channel is externally replaced', async () => {
    const points = defaultCurve(); await render(points, defaultChannelCurves());
    const original = outline(); await startDrag();
    const channels = defaultChannelCurves(); channels.blue[2].y = 0.7;
    await render(points, channels);
    expect(outline()).toBe(original);
    await pointer('pointerup'); expect(onChange).not.toHaveBeenCalled();
  });

  it('does not apply a pending gesture to a newly selected photo', async () => {
    const points = defaultCurve(); const channels = defaultChannelCurves();
    await render(points, channels); const original = outline(); await startDrag();
    await render(points, channels, 'photo-2');
    expect(outline()).toBe(original);
    await pointer('pointerup'); expect(onChange).not.toHaveBeenCalled();
    await startDrag(); await pointer('pointerup'); expect(onChange).toHaveBeenCalledOnce();
  });

  it('ignores blank-space drags at the point limit while existing points stay editable', async () => {
    const full = Array.from({ length: MAX_CURVE_POINTS }, (_, index) => ({ x: index / (MAX_CURVE_POINTS - 1), y: index / (MAX_CURVE_POINTS - 1) }));
    await render(full, defaultChannelCurves()); const original = outline();
    await pointer('pointerdown'); await pointer('pointermove'); await pointer('pointerup');
    expect(outline()).toBe(original); expect(onChange).not.toHaveBeenCalled();
    await pointer('pointerdown', editor().querySelector('circle')!, 0, 160);
    await pointer('pointermove', editor(), 50, 80); await pointer('pointerup');
    expect(onChange).toHaveBeenCalledOnce();
    expect(onChange.mock.calls[0][1]).toHaveLength(MAX_CURVE_POINTS);
    expect(onChange.mock.calls[0][1][0]).toEqual({ x: 0, y: 0.5 });
  });
});
