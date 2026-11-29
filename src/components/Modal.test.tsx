// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Modal } from './Controls';

let root: Root;
let container: HTMLDivElement;
const onClose = vi.fn();
const dialog = () => container.querySelector('dialog')!;
const closeButton = () => container.querySelector<HTMLButtonElement>('button[aria-label="关闭对话框"]')!;

async function render(closeDisabled?: boolean) {
  await act(async () => root.render(createElement(Modal, { title: 'Test dialog', onClose, closeDisabled, children: createElement('p', null, 'Dialog contents') })));
  vi.spyOn(dialog(), 'getBoundingClientRect').mockReturnValue({ left: 10, right: 110, top: 10, bottom: 110, width: 100, height: 100, x: 10, y: 10, toJSON: () => ({}) });
}
async function closeThrough(entry: 'button' | 'escape' | 'backdrop') {
  const event = entry === 'escape' ? new Event('cancel', { cancelable: true }) : null;
  await act(async () => {
    if (entry === 'button') closeButton().click();
    else if (event) dialog().dispatchEvent(event);
    else dialog().dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 5, clientY: 5 }));
  });
  return event;
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.spyOn(HTMLDialogElement.prototype, 'showModal').mockImplementation(function (this: HTMLDialogElement) { this.open = true; });
  vi.spyOn(HTMLDialogElement.prototype, 'close').mockImplementation(function (this: HTMLDialogElement) { this.open = false; });
  container = document.createElement('div'); document.body.append(container); root = createRoot(container); onClose.mockReset();
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('Modal dismissal', () => {
  it.each(['button', 'escape', 'backdrop'] as const)('allows the %s close path by default', async entry => {
    await render(); expect(dialog().open).toBe(true); expect(closeButton().disabled).toBe(false); expect(closeButton().type).toBe('button');
    const event = await closeThrough(entry); expect(onClose).toHaveBeenCalledOnce();
    if (entry === 'escape') expect(event!.defaultPrevented).toBe(true);
  });

  it.each(['button', 'escape', 'backdrop'] as const)('blocks %s while disabled and permits it after unlocking', async entry => {
    await render(true); expect(closeButton().disabled).toBe(true);
    const event = await closeThrough(entry); expect(onClose).not.toHaveBeenCalled(); expect(dialog().open).toBe(true);
    if (entry === 'escape') expect(event!.defaultPrevented).toBe(true);
    await render(false); expect(closeButton().disabled).toBe(false); await closeThrough(entry); expect(onClose).toHaveBeenCalledOnce();
  });

  it('does not dismiss when clicking inside the dialog or on its children', async () => {
    await render();
    await act(async () => {
      dialog().dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 50, clientY: 50 }));
      container.querySelector('p')!.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 5, clientY: 5 }));
    });
    expect(onClose).not.toHaveBeenCalled(); expect(dialog().open).toBe(true);
  });
});
