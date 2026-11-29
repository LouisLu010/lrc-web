// @vitest-environment happy-dom
import { act, createElement, StrictMode, useEffect, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPhotoRecord } from '../lib/catalog';
import type { Module, Photo } from '../types';
import { useDevelopReference } from './useDevelopReference';

type Options = Parameters<typeof useDevelopReference>[0];
let root: Root | undefined;
let container: HTMLDivElement;
let current: ReturnType<typeof useDevelopReference>;
let options: Options;
let strict = false;

function photo(id: string): Photo {
  return { ...createPhotoRecord({ id, name: `${id}.jpg`, blob: null, source: `/${id}.jpg`, thumbnail: '', width: 600, height: 400, bytes: 40, mime: 'image/jpeg', importedAt: 1 }), url: `/${id}.jpg` };
}
function Harness({ value, onMounted }: { value: Options; onMounted?: () => void }) {
  current = useDevelopReference(value);
  useEffect(() => { onMounted?.(); }, [onMounted]);
  return createElement('div', { 'data-reference': current.referenceId ?? '', 'data-url': current.referencePhoto?.url ?? '' });
}
async function render(patch: Partial<Options> = {}, onMounted?: ComponentProps<typeof Harness>['onMounted']) {
  options = { ...options, ...patch };
  const content = createElement(Harness, { value: options, onMounted });
  await act(async () => root!.render(strict ? createElement(StrictMode, null, content) : content));
}
async function choose(id: string | null) { await act(async () => { expect(current.setReference(id)).toBe(true); }); }

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  strict = false; options = { photos: [photo('a'), photo('b')], module: 'develop' };
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { if (root) await act(async () => root!.unmount()); root = undefined; container.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('reference identity and view preferences', () => {
  it('starts empty and unlocked with a left-right layout', async () => {
    await render(); expect(current.referenceId).toBeNull(); expect(current.referencePhoto).toBeNull(); expect(current.locked).toBe(false); expect(current.layout).toBe('left-right');
  });

  it('uses the requested initial layout once and keeps lock and layout when cleared', async () => {
    await render({ initialLayout: 'top-bottom' }); expect(current.layout).toBe('top-bottom'); await choose('a');
    await act(async () => { current.setLocked(true); current.setLayout('left-right'); }); await choose(null);
    expect(current.referenceId).toBeNull(); expect(current.referencePhoto).toBeNull(); expect(current.locked).toBe(true); expect(current.layout).toBe('left-right');
    await render({ initialLayout: 'top-bottom' }); expect(current.layout).toBe('left-right');
  });

  it('pins the exact current catalog record without mutating photos or creating a settings snapshot', async () => {
    const original = options.photos; const saved = structuredClone(original); await render(); await choose('b');
    expect(current.referenceId).toBe('b'); expect(current.referencePhoto).toBe(original[1]); expect(options.photos).toEqual(saved);
    const updated = { ...original[1], url: '/b-new.jpg', edits: { ...original[1].edits, exposure: 2 } };
    await render({ photos: [original[0], updated] }); expect(current.referencePhoto).toBe(updated); expect(current.referencePhoto!.edits.exposure).toBe(2);
  });

  it('rejects invalid IDs without replacing the previous reference and accepts repeated valid selections', async () => {
    await render(); await choose('a'); const previous = current.referencePhoto;
    await act(async () => { expect(current.setReference('missing')).toBe(false); expect(current.setReference('')).toBe(false); expect(current.setReference('a')).toBe(true); });
    expect(current.referenceId).toBe('a'); expect(current.referencePhoto).toBe(previous);
  });

  it('resolves against the full catalog across reordering and does not require an active photo', async () => {
    await render(); await choose('b'); const reference = options.photos[1];
    await render({ photos: [reference, options.photos[0]] }); expect(current.referencePhoto).toBe(reference);
    await render({ photos: [reference] }); expect(current.referenceId).toBe('b'); expect(current.referencePhoto).toBe(reference);
  });

  it('allows changing and explicitly clearing a locked reference', async () => {
    await render(); await choose('a'); await act(async () => current.setLocked(true)); await choose('b');
    expect(current.referenceId).toBe('b'); await choose(null); expect(current.referenceId).toBeNull(); expect(current.locked).toBe(true);
  });

  it('keeps a stable callback that reads the latest committed catalog', async () => {
    await render(); const chooseEarlier = current.setReference; await choose('a'); const added = photo('c');
    await render({ photos: [options.photos[1], added] }); expect(current.setReference).toBe(chooseEarlier);
    await act(async () => { expect(chooseEarlier('a')).toBe(false); expect(chooseEarlier('c')).toBe(true); });
    expect(current.referencePhoto).toBe(added);
  });

  it('rejects callbacks after unmount without changing any photo', async () => {
    await render(); await choose('a'); const setReference = current.setReference; const snapshot = structuredClone(options.photos);
    await act(async () => root!.unmount()); root = undefined;
    expect(setReference('b')).toBe(false); expect(setReference(null)).toBe(false); expect(options.photos).toEqual(snapshot);
  });
});

describe('reference module transitions', () => {
  const otherModules: Module[] = ['library', 'book', 'slideshow', 'print', 'web'];
  it.each(otherModules)('clears only the reference when leaving Develop for %s unlocked', async module => {
    await render(); await choose('a'); await act(async () => current.setLayout('top-bottom')); await render({ module });
    expect(current.referenceId).toBeNull(); expect(current.referencePhoto).toBeNull(); expect(current.layout).toBe('top-bottom');
    await render({ module: 'develop' }); expect(current.referenceId).toBeNull();
  });

  it.each(otherModules)('preserves a locked reference while leaving and returning through %s', async module => {
    await render(); await choose('a'); await act(async () => current.setLocked(true)); const reference = current.referencePhoto;
    await render({ module }); expect(current.referencePhoto).toBe(reference);
    await render({ module: 'develop' }); expect(current.referencePhoto).toBe(reference); expect(current.locked).toBe(true);
  });

  it('keeps a reference chosen in Library through other modules and the first entry into Develop', async () => {
    await render({ module: 'library' }); await choose('b'); const reference = current.referencePhoto;
    await render({ module: 'book' }); await render({ module: 'library' }); expect(current.referencePhoto).toBe(reference);
    await render({ module: 'develop' }); expect(current.referencePhoto).toBe(reference);
    await render({ module: 'library' }); expect(current.referenceId).toBeNull();
    await choose('a'); await render({ module: 'develop' }); expect(current.referenceId).toBe('a');
  });

  it('does not clear on same-module rerenders or unlocking outside Develop', async () => {
    await render(); await choose('a'); await act(async () => current.setLocked(true)); await render({ module: 'library' });
    await act(async () => current.setLocked(false)); await render({ photos: [...options.photos] }); expect(current.referenceId).toBe('a');
    await render({ module: 'develop' }); expect(current.referenceId).toBe('a'); await render({ module: 'print' }); expect(current.referenceId).toBeNull();
  });

  it.each([false, true])('uses the committed lock value %s when lock and module change together', async locked => {
    await render(); await choose('a'); await act(async () => current.setLocked(!locked));
    options = { ...options, module: 'library' };
    await act(async () => { current.setLocked(locked); root!.render(createElement(Harness, { value: options })); });
    expect(current.referenceId).toBe(locked ? 'a' : null);
  });
});

describe('reference deletion reconciliation', () => {
  it.each([false, true])('clears a missing photo after stable deletion even when locked=%s', async locked => {
    await render(); await choose('a'); await act(async () => current.setLocked(locked)); const original = options.photos;
    await render({ photos: [original[1]] }); expect(current.referenceId).toBeNull(); expect(current.referencePhoto).toBeNull(); expect(current.locked).toBe(locked);
    await render({ photos: original }); expect(current.referenceId).toBeNull(); expect(current.referencePhoto).toBeNull();
  });

  it('keeps the ID while pending but never renders the removed photo or its old URL', async () => {
    await render(); await choose('a'); await act(async () => current.setLocked(true)); const original = options.photos;
    await render({ reconcile: false, photos: [original[1]] });
    expect(current.referenceId).toBe('a'); expect(current.referencePhoto).toBeNull(); expect(container.firstElementChild!.getAttribute('data-url')).toBe('');
    const restored = { ...original[0], url: 'blob:restored-reference' };
    await render({ photos: [restored, original[1]], reconcile: true });
    expect(current.referenceId).toBe('a'); expect(current.referencePhoto).toBe(restored); expect(current.locked).toBe(true);
  });

  it('clears a pending missing ID only after successful deletion settles', async () => {
    await render(); await choose('a'); await render({ reconcile: false }); await render({ photos: [] });
    expect(current.referenceId).toBe('a'); expect(current.referencePhoto).toBeNull();
    await render({ reconcile: true }); expect(current.referenceId).toBeNull();
    await render({ photos: [photo('a')] }); expect(current.referencePhoto).toBeNull();
  });

  it('retains a restored reference if rollback commits before reconciliation resumes', async () => {
    await render(); await choose('a'); const original = options.photos;
    await render({ reconcile: false, photos: [] }); const restored = { ...original[0], url: 'blob:rollback' };
    await render({ photos: [restored] }); expect(current.referencePhoto).toBe(restored);
    await render({ reconcile: true }); expect(current.referenceId).toBe('a'); expect(current.referencePhoto).toBe(restored);
  });

  it('preserves a newer reference when the pending old reference returns', async () => {
    await render(); await choose('a'); const original = options.photos;
    await render({ reconcile: false, photos: [original[1]] }); await choose('b');
    await render({ reconcile: true, photos: original }); expect(current.referencePhoto).toBe(original[1]);
  });

  it('does not revive an explicitly cleared reference after a deletion rollback', async () => {
    await render(); await choose('a'); const original = options.photos;
    await render({ reconcile: false, photos: [] }); await choose(null);
    await render({ reconcile: true, photos: original }); expect(current.referenceId).toBeNull();
  });

  it('still clears an unlocked reference on leaving Develop while reconciliation is paused', async () => {
    await render(); await choose('a'); const original = options.photos;
    await render({ reconcile: false, photos: [] }); await render({ module: 'library' }); expect(current.referenceId).toBeNull();
    await render({ reconcile: true, photos: original, module: 'develop' }); expect(current.referenceId).toBeNull();
  });

  it('rejects a missing selection during pending deletion instead of saving an invalid ID', async () => {
    await render({ reconcile: false }); await choose('b');
    await act(async () => { expect(current.setReference('missing')).toBe(false); }); expect(current.referenceId).toBe('b');
  });

  it('keeps a reference if removal and rollback never commit a missing catalog state', async () => {
    await render(); await choose('a'); const original = options.photos;
    await act(async () => {
      root!.render(createElement(Harness, { value: { ...options, photos: [] } }));
      root!.render(createElement(Harness, { value: { ...options, photos: original } }));
    });
    expect(current.referencePhoto).toBe(original[0]);
  });
});

describe('reference StrictMode lifecycle', () => {
  it('keeps a Library reference selected during mount effects through StrictMode replay', async () => {
    strict = true; const mounted = vi.fn(() => { expect(current.setReference('a')).toBe(true); });
    await render({ module: 'library' }, mounted); expect(mounted).toHaveBeenCalledTimes(2); expect(current.referenceId).toBe('a');
    await render({ module: 'develop' }, mounted); expect(current.referenceId).toBe('a');
    await render({ module: 'library' }, mounted); expect(current.referenceId).toBeNull();
  });

  it('retains a locked reference through pending removal, rollback and module changes in StrictMode', async () => {
    strict = true; await render(); await choose('a'); await act(async () => current.setLocked(true)); const original = options.photos;
    await render({ reconcile: false, photos: [], module: 'library' }); expect(current.referenceId).toBe('a'); expect(current.referencePhoto).toBeNull();
    await render({ reconcile: true, photos: original, module: 'develop' }); expect(current.referencePhoto).toBe(original[0]); expect(current.locked).toBe(true);
  });
});
