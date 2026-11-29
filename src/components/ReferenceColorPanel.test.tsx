// @vitest-environment happy-dom
import { act, createElement, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Histogram } from './Histogram';
import { ReferenceColorPanel } from './ReferenceColorPanel';

let root: Root;
let container: HTMLDivElement;
let props: ComponentProps<typeof ReferenceColorPanel>;
async function render(patch: Partial<typeof props> = {}) { props = { ...props, ...patch }; await act(async () => root.render(createElement(ReferenceColorPanel, props))); }
async function event(node: Element, name: string, init = {}) { await act(async () => node.dispatchEvent(name.startsWith('key') ? new KeyboardEvent(name, { bubbles: true, ...init }) : new MouseEvent(name, { bubbles: true, cancelable: true, ...init }))); }
const cells = () => [...container.querySelectorAll('td')].map(cell => cell.textContent);
beforeEach(() => { vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); container = document.createElement('div'); document.body.append(container); root = createRoot(container); props = { value: null, activeBefore: false, enabled: true }; });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

describe('reference color readout', () => {
  it('defaults to RGB percentages and shows unavailable values without inventing zeroes', async () => {
    await render({ value: { reference: { r: 255, g: 128, b: 0 }, active: null, hovered: 'reference', matched: false } });
    expect(cells()).toEqual(['100.0%', '--', '50.2%', '--', '0.0%', '--']);
    expect(container.querySelector('select')?.value).toBe('rgb'); expect(container.textContent).toContain('照片输出尺寸相同');
  });
  it('switches to Lab D50 with the visible keyboard and touch selector', async () => {
    await render({ value: { reference: { r: 118, g: 84, b: 205 }, active: { r: 255, g: 255, b: 255 }, hovered: 'active', matched: true }, activeBefore: true });
    const select = container.querySelector('select')!; select.value = 'lab'; await event(select, 'change');
    expect(cells()).toEqual(['44.4', '100.0', '36.0', '0.0', '-59.0', '0.0']);
    expect(container.querySelector('table')?.getAttribute('aria-label')).toContain('Lab D50'); expect(container.textContent).toContain('当前 · 修改前');
  });
  it('opens a keyboard accessible context menu and restores focus after choosing', async () => {
    await render(); await event(container.querySelector('.reference-color-area')!, 'contextmenu');
    const buttons = container.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]'); expect(document.activeElement).toBe(buttons[0]);
    await event(buttons[0], 'keydown', { key: 'ArrowDown' }); expect(document.activeElement).toBe(buttons[1]);
    await event(buttons[1], 'click'); expect(container.querySelector('[role="menu"]')).toBeNull(); expect(container.querySelector('select')?.value).toBe('lab'); expect(document.activeElement).toBe(container.querySelector('select'));
  });
  it('opens the same menu on the histogram and closes it with Escape or an outside pointer', async () => {
    await act(async () => root.render(createElement(Histogram, { data: null, photo: null, colorReadout: props })));
    await event(container.querySelector('svg')!, 'contextmenu'); expect(container.querySelector('[role="menu"]')).not.toBeNull();
    await event(document.activeElement!, 'keydown', { key: 'Escape' }); expect(container.querySelector('[role="menu"]')).toBeNull();
    await event(container.querySelector('svg')!, 'contextmenu'); await act(async () => document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))); expect(container.querySelector('[role="menu"]')).toBeNull();
  });
  it('clears readings while drawing tools are active and when the pointer leaves', async () => {
    await render({ value: { reference: { r: 1, g: 2, b: 3 }, active: null, hovered: 'reference', matched: false }, enabled: false }); expect(cells()).toEqual(Array(6).fill('--')); expect(container.textContent).toContain('使用调整工具');
    await render({ enabled: true, value: null }); expect(cells()).toEqual(Array(6).fill('--'));
  });
  it('does not render sampling controls in ordinary histogram views', async () => {
    await act(async () => root.render(createElement(Histogram, { data: null, photo: null })));
    expect(container.querySelector('select')).toBeNull(); expect(container.querySelector('svg')).not.toBeNull();
  });

  it('contains editing shortcuts while the menu is focused and closes with Tab', async () => {
    await render(); await event(container.querySelector('.reference-color-area')!, 'contextmenu');
    const shortcut = vi.fn(); window.addEventListener('keydown', shortcut);
    try {
      await event(document.activeElement!, 'keydown', { key: 'r' }); await event(document.activeElement!, 'keydown', { key: 'z', ctrlKey: true }); expect(shortcut).not.toHaveBeenCalled();
      await event(document.activeElement!, 'keydown', { key: 'Tab' }); expect(container.querySelector('[role="menu"]')).toBeNull(); expect(document.activeElement).toBe(container.querySelector('select'));
    } finally { window.removeEventListener('keydown', shortcut); }
  });
});
