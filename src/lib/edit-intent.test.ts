import { describe, expect, it } from 'vitest';
import { defaultEdits } from './defaults';
import { editIntentKey, resolveEditPatch, type EditIntent, type EditPath } from './edit-intent';
import { createLocalMask } from './local-masks';

describe('explicit edit intent projection', () => {
  it('replaces only supplied top-level settings when no intent is supplied', () => {
    const target = defaultEdits(); target.exposure = 2; target.colorGrading.shadows.hue = 120;
    const patch = { colorGrading: defaultEdits().colorGrading, curve: [{ x: 0, y: 0.2 }, { x: 1, y: 1 }] };
    const result = resolveEditPatch(target, patch);
    expect(result).toEqual(patch); expect(result.exposure).toBeUndefined();
    result.colorGrading!.shadows.hue = 40; result.curve![0].y = 0.8;
    expect(patch.colorGrading.shadows.hue).toBe(0); expect(patch.curve[0].y).toBe(0.2);
    expect(target.colorGrading.shadows.hue).toBe(120);
  });

  it('applies a same-value detail reset while preserving target sibling parameters', () => {
    const source = defaultEdits(); const target = defaultEdits();
    target.detail.luminanceNoise = 80; target.detail.colorNoise = 55; target.detail.sharpeningRadius = 2;
    const result = resolveEditPatch(target, { detail: source.detail }, { kind: 'paths', paths: ['detail.luminanceNoise'] });
    expect(result).toEqual({ detail: { ...target.detail, luminanceNoise: 0 } });
    expect(target.detail.luminanceNoise).toBe(80);
    result.detail!.colorNoise = 0; expect(target.detail.colorNoise).toBe(55);
  });

  it('updates an HSL leaf without changing other properties or color channels', () => {
    const source = defaultEdits(); const target = defaultEdits();
    source.hsl.orange.hue = 25; source.hsl.orange.saturation = -80;
    target.hsl.orange.saturation = 40; target.hsl.blue.luminance = -30;
    const result = resolveEditPatch(target, { hsl: source.hsl }, { kind: 'paths', paths: ['hsl.orange.hue'] });
    expect(result.hsl).toEqual({ ...target.hsl, orange: { ...target.hsl.orange, hue: 25 } });
    expect(result.hsl!.blue).not.toBe(target.hsl.blue);
  });

  it('copies only the requested point-curve channel and isolates its points', () => {
    const source = defaultEdits(); const target = defaultEdits();
    source.channelCurves.red[2].y = 0.8; target.channelCurves.blue[2].y = 0.65;
    const result = resolveEditPatch(target, { channelCurves: source.channelCurves }, { kind: 'paths', paths: ['channelCurves.red'] });
    expect(result.channelCurves!.red).toEqual(source.channelCurves.red);
    expect(result.channelCurves!.blue).toEqual(target.channelCurves.blue);
    result.channelCurves!.red[2].y = 0; expect(source.channelCurves.red[2].y).toBe(0.8);
  });

  it('updates both color-wheel leaves while retaining luminance and other tone groups', () => {
    const source = defaultEdits(); const target = defaultEdits();
    source.colorGrading.midtones = { hue: 180, saturation: 35, luminance: -70 };
    target.colorGrading.midtones.luminance = 25; target.colorGrading.shadows.hue = 100;
    const result = resolveEditPatch(target, { colorGrading: source.colorGrading }, { kind: 'paths', paths: ['colorGrading.midtones.hue', 'colorGrading.midtones.saturation'] });
    expect(result.colorGrading).toEqual({ ...target.colorGrading, midtones: { hue: 180, saturation: 35, luminance: 25 } });
  });

  it('distinguishes a color tone reset from resetting the entire grading group', () => {
    const source = defaultEdits(); const target = defaultEdits();
    target.colorGrading.shadows = { hue: 30, saturation: 70, luminance: -20 }; target.colorGrading.balance = 45;
    const patch = { colorGrading: source.colorGrading };
    const local = resolveEditPatch(target, patch, { kind: 'paths', paths: ['colorGrading.shadows.hue', 'colorGrading.shadows.saturation', 'colorGrading.shadows.luminance'] });
    expect(local.colorGrading!.shadows).toEqual(source.colorGrading.shadows); expect(local.colorGrading!.balance).toBe(45);
    expect(resolveEditPatch(target, patch).colorGrading!.balance).toBe(0);
  });

  it('keeps transform and parametric siblings independent across photos', () => {
    const source = defaultEdits(); const target = defaultEdits();
    source.perspective.scale = 110; target.perspective.vertical = 30;
    source.parametricCurve.darks = -40; target.parametricCurve.shadows = 55; target.parametricCurve.shadowSplit = 10;
    const result = resolveEditPatch(target, { perspective: source.perspective, parametricCurve: source.parametricCurve, exposure: 3 }, { kind: 'paths', paths: ['perspective.scale', 'parametricCurve.darks'] });
    expect(result.perspective).toEqual({ ...target.perspective, scale: 110 });
    expect(result.parametricCurve).toEqual({ ...target.parametricCurve, darks: -40 });
    expect(result.exposure).toBeUndefined();
  });

  it('honors explicit top-level resets and reduces redundant child paths', () => {
    const target = defaultEdits(); target.detail.colorNoise = 70;
    const patch = { detail: defaultEdits().detail, exposure: 2 };
    expect(resolveEditPatch(target, patch, { kind: 'paths', paths: ['detail.colorNoise', 'detail', 'detail'] })).toEqual({ detail: patch.detail });
  });

  it('does not erase parameters that are missing from a partial patch', () => {
    const target = defaultEdits(); target.detail.colorNoise = 30;
    expect(resolveEditPatch(target, {}, { kind: 'paths', paths: ['detail.colorNoise'] })).toEqual({});
    expect(resolveEditPatch(target, { detail: { colorNoise: 0 } } as typeof target, { kind: 'paths', paths: ['detail.colorNoise', 'detail.luminanceNoise'] })).toEqual({ detail: { ...target.detail, colorNoise: 0 } });
    expect(resolveEditPatch(target, { exposure: 2 }, { kind: 'paths', paths: [] })).toEqual({});
  });

  it('delegates local layer intentions without replacing unrelated target layers from the source patch', () => {
    const target = defaultEdits(); const existing = createLocalMask('radial'); const added = createLocalMask('linear');
    target.masks = [existing];
    const intent: EditIntent = { kind: 'mask-add', mask: added };
    expect(resolveEditPatch(target, { masks: [added] }, intent).masks).toEqual([existing, added]);
    expect(editIntentKey({}, intent)).toBe(`mask-add:${added.id}`);
    expect(resolveEditPatch(target, { masks: [] }, { kind: 'mask-remove', id: 'missing' }).masks).toEqual([existing]);
  });

  it('fills absent legacy nested groups before assigning their requested leaf', () => {
    const legacy = defaultEdits(); delete (legacy as Partial<typeof legacy>).detail;
    const result = resolveEditPatch(legacy, { detail: { ...defaultEdits().detail, colorNoise: 30 } }, { kind: 'paths', paths: ['detail.colorNoise'] });
    expect(result.detail).toEqual({ ...defaultEdits().detail, colorNoise: 30 });
    const target = defaultEdits(); delete (target.hsl as Partial<typeof target.hsl>).blue;
    const patch = { hsl: defaultEdits().hsl }; patch.hsl.blue.hue = 45;
    expect(resolveEditPatch(target, patch, { kind: 'paths', paths: ['hsl.blue.hue'] }).hsl!.blue).toEqual({ hue: 45, saturation: 0, luminance: 0 });
  });

  it.each(['__proto__.polluted', 'detail.__proto__.polluted', 'hsl.orange.constructor', 'detail.unknown', 'parametricCurve.shadowSplit'])('rejects unsupported paths instead of mutating arbitrary properties: %s', path => {
    const intent: EditIntent = { kind: 'paths', paths: [path as EditPath] };
    expect(() => resolveEditPatch(defaultEdits(), {}, intent)).toThrow('Unsupported edit parameter path');
    expect(() => editIntentKey({}, intent)).toThrow('Unsupported edit parameter path');
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe('target-local parametric split intent', () => {
  it('moves only the requested split and clamps against each target’s own neighbors', () => {
    const source = defaultEdits(); const target = defaultEdits();
    source.parametricCurve.shadowSplit = 45;
    target.parametricCurve = { ...target.parametricCurve, shadows: 30, shadowSplit: 10, midtoneSplit: 30, highlightSplit: 80 };
    const result = resolveEditPatch(target, { parametricCurve: source.parametricCurve }, { kind: 'parametricSplit', split: 'shadowSplit', value: 45 });
    expect(result).toEqual({ parametricCurve: { ...target.parametricCurve, shadowSplit: 29 } });
    expect(target.parametricCurve.shadowSplit).toBe(10);
  });

  it('retains explicit requested reset positions even when the source is already at the reset value', () => {
    const source = defaultEdits(); const target = defaultEdits(); target.parametricCurve.midtoneSplit = 70;
    const result = resolveEditPatch(target, { parametricCurve: source.parametricCurve }, { kind: 'parametricSplit', split: 'midtoneSplit', value: 50 });
    expect(result.parametricCurve!.midtoneSplit).toBe(50);
    expect(result.parametricCurve!.shadowSplit).toBe(25); expect(result.parametricCurve!.highlightSplit).toBe(75);
  });

  it('normalizes target-local invalid requests without copying source region values', () => {
    const source = defaultEdits(); source.parametricCurve.shadows = 80;
    expect(resolveEditPatch(defaultEdits(), { parametricCurve: source.parametricCurve }, { kind: 'parametricSplit', split: 'highlightSplit', value: NaN })).toEqual({ parametricCurve: defaultEdits().parametricCurve });
  });
});

describe('edit intent history keys', () => {
  it('ignores values, deduplicates and sorts explicit parameter scopes', () => {
    const first = editIntentKey({}, { kind: 'paths', paths: ['detail.colorNoise', 'detail.luminanceNoise', 'detail.colorNoise'] });
    expect(first).toBe(editIntentKey({ exposure: 2 }, { kind: 'paths', paths: ['detail.luminanceNoise', 'detail.colorNoise'] }));
    expect(editIntentKey({ exposure: 1, contrast: 2 })).toBe(editIntentKey({ contrast: -50, exposure: 3 }));
    expect(editIntentKey({ detail: defaultEdits().detail })).toBe(editIntentKey({}, { kind: 'paths', paths: ['detail', 'detail.colorNoise'] }));
  });

  it('keeps unrelated leaves, split operations and whole-group edits separate', () => {
    expect(editIntentKey({}, { kind: 'paths', paths: ['detail.colorNoise'] })).not.toBe(editIntentKey({}, { kind: 'paths', paths: ['detail.luminanceNoise'] }));
    expect(editIntentKey({}, { kind: 'paths', paths: ['detail.colorNoise'] })).not.toBe(editIntentKey({ detail: defaultEdits().detail }));
    expect(editIntentKey({}, { kind: 'parametricSplit', split: 'shadowSplit', value: 25 })).toBe(editIntentKey({}, { kind: 'parametricSplit', split: 'shadowSplit', value: 40 }));
    expect(editIntentKey({}, { kind: 'parametricSplit', split: 'shadowSplit', value: 25 })).not.toBe(editIntentKey({}, { kind: 'parametricSplit', split: 'midtoneSplit', value: 50 }));
    expect(editIntentKey({}, { kind: 'parametricSplit', split: 'shadowSplit', value: 25 })).not.toBe(editIntentKey({ parametricCurve: defaultEdits().parametricCurve }));
  });
});
