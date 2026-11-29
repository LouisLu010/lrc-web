// @vitest-environment happy-dom
import { act, createElement, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { usePhotoPan } from './usePhotoPan';
import type { PhotoViewport } from '../lib/library-views';

let root: Root | undefined;
let container: HTMLDivElement;
let changed: Mock<(viewport: PhotoViewport) => void>;
const captured = new Set<number>();
const imageSize = { width: 400, height: 300 };
const stageSize = { width: 400, height: 300 };

function Harness({ enabled, identity, zoom }: { enabled: boolean; identity: string; zoom: number }) {
  const [position, setPosition] = useState({ x: 0, y: 0 });
  const viewport = { zoom, ...position };
  const pan = usePhotoPan({ enabled, resetKey: identity, viewport, imageSize, stageSize, onChange: (value: PhotoViewport) => { changed(value); setPosition({ x: value.x, y: value.y }); } });
  const { dragging, ...handlers } = pan;
  return createElement('div', { ...handlers, 'data-dragging': dragging, 'data-x': position.x, 'data-y': position.y });
}
async function render(enabled = true, identity = 'photo-1:adjust', zoom = 2) { await act(async () => root!.render(createElement(Harness, { enabled, identity, zoom }))); }
function target() { return container.firstElementChild as HTMLDivElement; }
async function pointer(type: string, clientX = 100, clientY = 100, pointerId = 1, button = 0) { await act(async () => target().dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId, button, clientX, clientY }))); }

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.spyOn(HTMLElement.prototype, 'setPointerCapture').mockImplementation(id => { captured.add(id); });
  vi.spyOn(HTMLElement.prototype, 'hasPointerCapture').mockImplementation(id => captured.has(id));
  vi.spyOn(HTMLElement.prototype, 'releasePointerCapture').mockImplementation(id => { captured.delete(id); });
  changed = vi.fn<(viewport: PhotoViewport) => void>(); container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { if (root) await act(async () => root!.unmount()); root = undefined; container.remove(); captured.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('photo pan pointer lifecycle', () => {
  it('captures a primary pointer and publishes a bounded drag until release', async () => {
    await render(); await pointer('pointerdown'); expect(captured.has(1)).toBe(true); expect(target().dataset.dragging).toBe('true');
    await pointer('pointermove', 200, 175); expect(changed).toHaveBeenLastCalledWith({ zoom: 2, x: 0.5, y: 0.5 });
    await pointer('pointermove', 10000, -10000); expect(changed).toHaveBeenLastCalledWith({ zoom: 2, x: 1, y: -1 });
    await pointer('pointerup'); expect(captured.size).toBe(0); expect(target().dataset.dragging).toBe('false');
    changed.mockClear(); await pointer('pointermove', 50, 50); expect(changed).not.toHaveBeenCalled();
  });
  it.each(['pointercancel', 'lostpointercapture'])('ends a gesture on %s and ignores later movements', async ending => {
    await render(); await pointer('pointerdown'); await pointer('pointermove', 200, 100); await pointer(ending);
    expect(captured.size).toBe(0); expect(target().dataset.dragging).toBe('false'); changed.mockClear();
    await pointer('pointermove', 300, 100); expect(changed).not.toHaveBeenCalled();
  });
  it('ignores fit zoom, editing tools, secondary buttons and unrelated pointers', async () => {
    await render(true, 'photo-1:adjust', 1); await pointer('pointerdown'); expect(captured.size).toBe(0);
    await render(false, 'photo-1:crop', 2); await pointer('pointerdown'); expect(captured.size).toBe(0);
    await render(); await pointer('pointerdown', 100, 100, 1, 2); expect(captured.size).toBe(0);
    await pointer('pointerdown'); await pointer('pointermove', 300, 100, 2); await pointer('pointerup', 300, 100, 2);
    expect(changed).not.toHaveBeenCalled(); expect(captured.has(1)).toBe(true);
    await pointer('pointerup'); expect(captured.size).toBe(0);
  });
  it.each(['photo', 'tool', 'zoom'] as const)('cancels capture when the %s changes and cannot publish a stale drag', async change => {
    await render(); await pointer('pointerdown');
    if (change === 'photo') await render(true, 'photo-2:adjust');
    else if (change === 'tool') await render(false, 'photo-1:crop');
    else await render(true, 'photo-1:adjust', 3);
    expect(captured.size).toBe(0); expect(target().dataset.dragging).toBe('false');
    await pointer('pointermove', 200, 200); expect(changed).not.toHaveBeenCalled();
  });
  it('releases capture on unmount', async () => {
    await render(); await pointer('pointerdown'); expect(captured.has(1)).toBe(true);
    await act(async () => root!.unmount()); root = undefined; expect(captured.size).toBe(0);
  });
});
