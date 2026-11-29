// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClippingControls } from '../hooks/useClippingWarnings';
import { Histogram } from './Histogram';

let root: Root;
let container: HTMLDivElement;
let controls: ClippingControls;
async function render() { await act(async () => root.render(createElement(Histogram, { data: null, photo: null, clipping: controls }))); }
function button(side: 'shadows' | 'highlights' = 'shadows') { return container.querySelector<HTMLButtonElement>(`.clipping-${side}`)!; }
async function event(type: string, pointerType = 'mouse') { await act(async () => button().dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType }))); }
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); container = document.createElement('div'); document.body.append(container); root = createRoot(container);
  controls = { enabled: true, summary: { shadows: 1, highlights: 6 }, pinned: { shadows: false, highlights: true }, visible: { shadows: true, highlights: true }, onToggle: vi.fn(), onPreview: vi.fn() };
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('Histogram clipping controls', () => {
  it('puts labeled accessible controls at both ends and distinguishes pinned from temporary display', async () => {
    await render(); expect(button().getAttribute('aria-label')).toBe('阴影剪切警告'); expect(button('highlights').getAttribute('aria-label')).toBe('高光剪切警告');
    expect(button().getAttribute('aria-pressed')).toBe('false'); expect(button().dataset.visible).toBe('true'); expect(button('highlights').getAttribute('aria-pressed')).toBe('true');
    await act(async () => button().click()); expect(controls.onToggle).toHaveBeenCalledWith('shadows');
  });
  it.each([0, 1, 2, 3, 4, 5, 6, 7])('shows the exact RGB triangle for channel mask %s', async channels => {
    controls.summary = { shadows: channels, highlights: 0 }; await render();
    expect(button().querySelector('path')?.getAttribute('fill')).toBe(channels ? `rgb(${channels & 1 ? 255 : 0}, ${channels & 2 ? 255 : 0}, ${channels & 4 ? 255 : 0})` : '#555');
    expect(button().title).toContain(channels ? '通道达到端点' : '未检测到剪切');
  });
  it('uses pointer enter/leave/cancel and ignores emulated touch hover', async () => {
    await render(); await event('pointerover'); expect(controls.onPreview).toHaveBeenLastCalledWith('shadows', 'hover', true);
    await event('pointerout'); expect(controls.onPreview).toHaveBeenLastCalledWith('shadows', 'hover', false);
    await event('pointercancel'); expect(controls.onPreview).toHaveBeenLastCalledWith('shadows', 'hover', false);
    vi.mocked(controls.onPreview).mockClear(); await event('pointerover', 'touch'); expect(controls.onPreview).not.toHaveBeenCalled();
  });
  it('previews keyboard focus, releases it on blur and on pointer interaction', async () => {
    await render(); vi.spyOn(button(), 'matches').mockReturnValue(true);
    await act(async () => button().focus()); expect(controls.onPreview).toHaveBeenLastCalledWith('shadows', 'focus', true);
    await event('pointerdown'); expect(controls.onPreview).toHaveBeenLastCalledWith('shadows', 'focus', false);
    await act(async () => button().blur()); expect(controls.onPreview).toHaveBeenLastCalledWith('shadows', 'focus', false);
  });
  it('does not create a focus preview after a pointer focus and disables unavailable controls', async () => {
    await render(); vi.spyOn(button(), 'matches').mockReturnValue(false);
    await act(async () => button().focus()); expect(controls.onPreview).not.toHaveBeenCalled();
    controls.enabled = false; controls.summary = null; await render(); expect(button().disabled).toBe(true); expect(button().title).toContain('不可用或预览未就绪');
    await act(async () => button().click()); expect(controls.onToggle).not.toHaveBeenCalled();
  });
});
