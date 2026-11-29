// @vitest-environment happy-dom
import { act, createElement, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPhotoRecord } from '../lib/catalog';
import type { Photo } from '../types';
import type { PhotoRenderSource } from '../components/PhotoCanvas';
import { useClippingWarnings } from './useClippingWarnings';

let root: Root | null;
let container: HTMLDivElement;
let current: ReturnType<typeof useClippingWarnings>;
function photo(id = 'a'): Photo { return { ...createPhotoRecord({ id, name: 'a.png', blob: null, source: 'shared', thumbnail: '', width: 3, height: 1, bytes: 1, mime: 'image/png', importedAt: 1 }), url: 'shared' }; }
function source(value: Photo, patch: Partial<PhotoRenderSource> = {}): PhotoRenderSource {
  return { photoId: value.id, url: value.url, baseEdits: value.edits, edits: value.edits, requestedEdits: value.edits, before: false, ...patch };
}
function Harness({ value, enabled, context }: { value: Photo | null; enabled: boolean; context: string }) { current = useClippingWarnings(value, enabled, context); return null; }
async function render(value: Photo | null, enabled = true, context = 'after') { await act(async () => root!.render(createElement(StrictMode, null, createElement(Harness, { value, enabled, context })))); }
async function publish(value: Photo, summary: { shadows: number; highlights: number } | null = { shadows: 1, highlights: 6 }) {
  await act(async () => current.onClippingChange(summary, source(value)));
}
beforeEach(() => { vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); container = document.createElement('div'); document.body.append(container); root = createRoot(container); });
afterEach(async () => { if (root) await act(async () => root!.unmount()); root = null; container.remove(); vi.unstubAllGlobals(); });

describe('useClippingWarnings', () => {
  it('starts disabled until current After analysis arrives; zero channels are a valid ready result', async () => {
    const value = photo(); await render(value); expect(current.controls.enabled).toBe(false); expect(current.controls.summary).toBeNull();
    await act(async () => current.controls.onToggle('shadows')); expect(current.controls.pinned.shadows).toBe(false);
    await publish(value, { shadows: 0, highlights: 0 }); expect(current.controls.enabled).toBe(true); expect(current.controls.summary).toEqual({ shadows: 0, highlights: 0 });
  });
  it('keeps hover, keyboard focus and pinned warnings independent', async () => {
    const value = photo(); await render(value); await publish(value);
    await act(async () => current.controls.onPreview('shadows', 'hover', true));
    expect(current.controls.visible.shadows).toBe(true); expect(current.controls.pinned.shadows).toBe(false);
    await act(async () => current.controls.onPreview('shadows', 'focus', true));
    await act(async () => current.controls.onPreview('shadows', 'hover', false)); expect(current.controls.visible.shadows).toBe(true);
    await act(async () => current.controls.onToggle('shadows'));
    await act(async () => current.controls.onPreview('shadows', 'focus', false)); expect(current.controls.visible.shadows).toBe(true);
    await act(async () => current.controls.onToggle('shadows')); expect(current.controls.visible.shadows).toBe(false);
    expect(current.controls.visible.highlights).toBe(false);
  });
  it('keeps temporary hover after unpinning and turns it off on leaving', async () => {
    const value = photo(); await render(value); await publish(value);
    await act(async () => current.controls.onPreview('highlights', 'hover', true));
    await act(async () => current.controls.onToggle('highlights')); await act(async () => current.controls.onToggle('highlights'));
    expect(current.controls.pinned.highlights).toBe(false); expect(current.controls.visible.highlights).toBe(true);
    await act(async () => current.controls.onPreview('highlights', 'hover', false)); expect(current.controls.visible.highlights).toBe(false);
  });
  it('toggles both on from a mixed state and both off from pinned on, without changing render callback', async () => {
    const value = photo(); await render(value); const callback = current.onClippingChange;
    await act(async () => current.toggleAll()); expect(current.controls.pinned).toEqual({ shadows: true, highlights: true });
    await act(async () => current.toggleAll()); await publish(value);
    await act(async () => current.controls.onToggle('shadows')); await act(async () => current.toggleAll());
    expect(current.controls.pinned).toEqual({ shadows: true, highlights: true }); expect(current.onClippingChange).toBe(callback);
  });
  it.each(['photo', 'url', 'edits', 'context'] as const)('clears result and temporary state on %s changes and rejects saved callbacks', async field => {
    const value = photo(); await render(value); await publish(value);
    await act(async () => { current.controls.onToggle('shadows'); current.controls.onPreview('highlights', 'hover', true); });
    const previous = current;
    const next = field === 'photo' ? { ...value, id: 'b' } : field === 'url' ? { ...value, url: 'other' } : field === 'edits' ? { ...value, edits: { ...value.edits, exposure: 1 } } : value;
    await render(next, true, field === 'context' ? 'compare' : 'after'); expect(current.controls.summary).toBeNull();
    expect(current.controls.visible).toEqual({ shadows: true, highlights: false }); await publish(next);
    await act(async () => { previous.onClippingChange({ shadows: 7, highlights: 7 }, source(value)); previous.controls.onToggle('shadows'); previous.controls.onPreview('highlights', 'hover', true); previous.toggleAll(); });
    expect(current.controls.summary).toEqual({ shadows: 1, highlights: 6 }); expect(current.controls.pinned.shadows).toBe(true); expect(current.controls.visible.highlights).toBe(false);
  });
  it('rejects wrong photo, URL, base, deferred, Before and mask render sources', async () => {
    const value = photo(); await render(value); const different = photo().edits;
    for (const patch of [{ photoId: 'b' }, { url: 'b' }, { baseEdits: different }, { edits: different }, { requestedEdits: different }, { before: true }, { maskReferenceEdits: different }, { requestedMaskReferenceEdits: different }]) {
      await act(async () => current.onClippingChange({ shadows: 7, highlights: 7 }, source(value, patch))); expect(current.controls.summary).toBeNull();
    }
  });
  it('clears a failed current result, hides in unavailable modes and restores only pinned settings', async () => {
    const value = photo(); await render(value); await publish(value);
    await act(async () => { current.toggleAll(); current.controls.onPreview('shadows', 'hover', true); }); await publish(value, null);
    expect(current.controls.enabled).toBe(false); expect(current.controls.summary).toBeNull();
    await render(value, false); expect(current.controls.visible).toEqual({ shadows: false, highlights: false });
    await act(async () => { current.toggleAll(); current.controls.onPreview('shadows', 'hover', true); });
    expect(current.controls.pinned).toEqual({ shadows: true, highlights: true });
    await render(value); expect(current.controls.summary).toBeNull(); await publish(value); expect(current.controls.visible).toEqual({ shadows: true, highlights: true });
    await render(null); await publish(value); expect(current.controls.enabled).toBe(false); expect(current.controls.summary).toBeNull();
  });
  it('treats saved callbacks after unmount as inert', async () => {
    const value = photo(); await render(value); await publish(value); const saved = current;
    await act(async () => root!.unmount()); root = null;
    expect(() => { saved.onClippingChange(null, source(value)); saved.toggleAll(); saved.controls.onToggle('shadows'); saved.controls.onPreview('shadows', 'focus', true); }).not.toThrow();
  });
  it('drops temporary previews on same-source failure and cannot revive them on recovery', async () => {
    const value = photo(); await render(value); await publish(value);
    await act(async () => { current.controls.onPreview('shadows', 'hover', true); current.controls.onPreview('highlights', 'focus', true); });
    await publish(value, null); expect(current.controls.visible).toEqual({ shadows: false, highlights: false });
    await act(async () => { current.controls.onPreview('shadows', 'hover', false); current.controls.onPreview('highlights', 'focus', false); });
    await publish(value); expect(current.controls.visible).toEqual({ shadows: false, highlights: false });
  });
});
