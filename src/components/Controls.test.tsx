// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Slider } from './Controls';

let root: Root;
let container: HTMLDivElement;
const onChange = vi.fn();
const number = () => container.querySelector<HTMLInputElement>('input[type="number"]')!;
async function render(value = 0) { await act(async () => root.render(createElement(Slider, { label: 'Amount', value, min: -5, max: 5, onChange }))); }
async function input(value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(number(), value);
    number().dispatchEvent(new Event('input', { bubbles: true }));
  });
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div'); document.body.append(container); root = createRoot(container); onChange.mockReset();
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

describe('Slider deliberate edit commits', () => {
  it('does not broadcast an unchanged value merely by focusing and leaving a number field', async () => {
    await render(); await act(async () => number().focus()); await act(async () => number().blur());
    expect(onChange).not.toHaveBeenCalled();
  });
  it('refreshes an untouched focused field after an external value changes without broadcasting it', async () => {
    await render(1); await act(async () => number().focus());
    await render(2.35); expect(number().value).toBe('1');
    await act(async () => number().blur());
    expect(number().value).toBe('2.35'); expect(onChange).not.toHaveBeenCalled();
    await act(async () => number().focus()); await act(async () => number().blur());
    expect(number().value).toBe('2.35'); expect(onChange).not.toHaveBeenCalled();
  });
  it('retains a deliberate same-value label reset for other selected photos', async () => {
    await render(); await act(async () => container.querySelector('label')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
    expect(onChange).toHaveBeenCalledExactlyOnceWith(0);
  });
  it('commits typed negative values, clamps out-of-range input and stops duplicate focus commits', async () => {
    await render(); await act(async () => number().focus()); await input('-2.5');
    expect(onChange).toHaveBeenLastCalledWith(-2.5);
    await input('12'); await act(async () => number().blur());
    expect(onChange).toHaveBeenLastCalledWith(5); expect(number().value).toBe('5');
    onChange.mockClear(); await act(async () => number().focus()); await act(async () => number().blur());
    expect(onChange).not.toHaveBeenCalled();
  });
  it('restores an empty draft without synchronizing a fallback value', async () => {
    await render(2); await act(async () => number().focus()); await input(''); await act(async () => number().blur());
    expect(number().value).toBe('2'); expect(onChange).not.toHaveBeenCalled();
  });
  it('cancels an invalid draft with Escape and does not reapply it on blur', async () => {
    await render(1); await act(async () => number().focus()); await input('-');
    await act(async () => number().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    await act(async () => number().blur()); expect(number().value).toBe('1'); expect(onChange).not.toHaveBeenCalled();
  });
  it('shows subsequent external values after Escape without reviving a cancelled draft on blur', async () => {
    await render(1); await act(async () => number().focus()); await input('99');
    await render(2);
    await act(async () => number().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect(number().value).toBe('2');
    await render(3.25); await act(async () => number().blur());
    expect(number().value).toBe('3.25'); expect(onChange).not.toHaveBeenCalled();
  });
});
