import { describe, expect, it } from 'vitest';
import { defaultEdits } from './defaults';
import { createLocalMask, DEFAULT_MASK_BRUSH, type MaskBrushStroke } from './local-masks';
import { DEFAULT_RETOUCH_BRUSH, type RetouchStroke } from './retouch';
import { applyLocalMaskChange, isLocalEditIntent, localEditIntentKey, resolveLocalEditPatch, type LocalEditIntent } from './local-edit-intent';

const stroke = (id: string): MaskBrushStroke => ({ id, ...DEFAULT_MASK_BRUSH, points: [{ x: 0.2, y: 0.3 }] });
const retouch = (id: string): RetouchStroke => ({ id, ...DEFAULT_RETOUCH_BRUSH, source: { x: 0.1, y: 0.1 }, points: [{ x: 0.8, y: 0.6 }] });

describe('local edit intents', () => {
  it('recognizes only local operations and assigns stable parameter keys', () => {
    const source = createLocalMask('radial');
    const intents: LocalEditIntent[] = [
      { kind: 'mask-add', mask: source }, { kind: 'mask-remove', id: source.id },
      { kind: 'mask-stroke', source, stroke: stroke('s') },
      { kind: 'retouch-add', stroke: retouch('r') }, { kind: 'retouch-remove', id: 'r' },
      { kind: 'mask-update', source, change: { exposure: 2, brush: { radius: 0.2 } } },
    ];
    expect(intents.every(isLocalEditIntent)).toBe(true);
    expect(new Set(intents.map(localEditIntentKey)).size).toBe(intents.length);
    expect(isLocalEditIntent()).toBe(false);
    expect(isLocalEditIntent({ kind: 'paths' })).toBe(false);
    expect(localEditIntentKey(intents.at(-1)!)).toBe(localEditIntentKey({ kind: 'mask-update', source, change: { brush: { radius: 0.1 }, exposure: 0 } }));
    expect(localEditIntentKey(intents.at(-1)!)).not.toBe(localEditIntentKey({ kind: 'mask-update', source, change: { brush: { feather: 0 }, exposure: 0 } }));
  });

  it('adds a corresponding mask without replacing existing layers or aliasing the source', () => {
    const edits = defaultEdits(); const existing = createLocalMask('linear'); const source = createLocalMask('brush');
    edits.masks = [existing]; source.strokes = [stroke('s')];
    const result = resolveLocalEditPatch(edits, { kind: 'mask-add', mask: source });
    expect(result.masks).toEqual([existing, source]);
    result.masks![1].strokes![0].points[0].x = 0.9;
    expect(source.strokes[0].points[0].x).toBe(0.2);
    expect(edits.masks).toEqual([existing]);
    expect(resolveLocalEditPatch({ ...edits, masks: [source] }, { kind: 'mask-add', mask: source })).toEqual({});
  });

  it('changes only the requested mask parameters, even if the source already has that value', () => {
    const source = createLocalMask('radial'); source.exposure = 0;
    const target = { ...source, exposure: 1.5, saturation: 40, feather: 12 };
    const unrelated = createLocalMask('color');
    const edits = { ...defaultEdits(), masks: [unrelated, target] };
    const result = resolveLocalEditPatch(edits, { kind: 'mask-update', source, change: { exposure: 0 } });
    expect(result.masks).toEqual([unrelated, { ...target, exposure: 0 }]);
    expect(edits.masks[1].exposure).toBe(1.5);
    const missing = resolveLocalEditPatch({ ...edits, masks: [unrelated] }, { kind: 'mask-update', source, change: { exposure: 2 } });
    expect(missing.masks).toEqual([unrelated, { ...source, exposure: 2 }]);
  });

  it('merges brush and range leaves against each target and constrains only conflicting range endpoints', () => {
    const mask = createLocalMask('brush'); mask.brush = { radius: 0.23, feather: 12, opacity: 44, mode: 'erase' };
    expect(applyLocalMaskChange(mask, { brush: { feather: 70 } }).brush).toEqual({ ...mask.brush, feather: 70 });
    expect(applyLocalMaskChange({ ...mask, brush: undefined }, { brush: { radius: 0.1 } }).brush).toEqual({ ...DEFAULT_MASK_BRUSH, radius: 0.1 });
    const luminance = createLocalMask('luminance'); luminance.luminanceRange = { min: 20, max: 60, smoothness: 39 };
    expect(applyLocalMaskChange(luminance, { luminanceRange: { min: 70 } }).luminanceRange).toEqual({ min: 70, max: 70, smoothness: 39 });
    expect(applyLocalMaskChange(luminance, { luminanceRange: { max: 10 } }).luminanceRange).toEqual({ min: 10, max: 10, smoothness: 39 });
    expect(applyLocalMaskChange(luminance, { luminanceRange: { smoothness: 5 } }).luminanceRange).toEqual({ min: 20, max: 60, smoothness: 5 });
    const color = createLocalMask('color'); color.colorRange = { color: [30, 60, 90], tolerance: 61, smoothness: 45 };
    const result = applyLocalMaskChange(color, { colorRange: { color: [100, 120, 140] } });
    expect(result.colorRange).toEqual({ color: [100, 120, 140], tolerance: 61, smoothness: 45 });
    result.colorRange!.color[0] = 0;
    expect(color.colorRange.color).toEqual([30, 60, 90]);
    expect(applyLocalMaskChange(mask, { colorRange: { tolerance: 10 }, luminanceRange: { min: 12 } })).toMatchObject({ colorRange: { color: [160, 100, 60], tolerance: 10, smoothness: 30 }, luminanceRange: { min: 12, max: 100, smoothness: 20 } });
  });

  it('appends brush strokes by identity while retaining divergent target strokes', () => {
    const source = createLocalMask('brush'); source.strokes = [stroke('source')];
    const target = { ...source, strokes: [stroke('target')] };
    const edits = { ...defaultEdits(), masks: [target] };
    const intent = { kind: 'mask-stroke', source, stroke: stroke('new') } as const;
    const result = resolveLocalEditPatch(edits, intent);
    expect(result.masks![0].strokes!.map(item => item.id)).toEqual(['target', 'new']);
    const repeated = resolveLocalEditPatch({ ...edits, ...result }, intent);
    expect(repeated).toEqual(result);
    const missing = resolveLocalEditPatch(defaultEdits(), intent);
    expect(missing.masks![0].strokes!.map(item => item.id)).toEqual(['source', 'new']);
    const empty = resolveLocalEditPatch({ ...edits, masks: [{ ...target, strokes: undefined }] }, intent);
    expect(empty.masks![0].strokes!.map(item => item.id)).toEqual(['new']);
  });

  it('removes only the matching identity and preserves unrelated masks or repair strokes', () => {
    const first = createLocalMask('linear'); const second = createLocalMask('radial');
    const edits = { ...defaultEdits(), masks: [first, second], retouches: [retouch('a'), retouch('b')] };
    expect(resolveLocalEditPatch(edits, { kind: 'mask-remove', id: first.id }).masks).toEqual([second]);
    expect(resolveLocalEditPatch(edits, { kind: 'mask-remove', id: 'absent' }).masks).toEqual(edits.masks);
    expect(resolveLocalEditPatch(edits, { kind: 'retouch-remove', id: 'a' }).retouches).toEqual([edits.retouches[1]]);
    expect(resolveLocalEditPatch(edits, { kind: 'retouch-remove', id: 'absent' }).retouches).toEqual(edits.retouches);
    const incoming = retouch('c');
    const result = resolveLocalEditPatch(edits, { kind: 'retouch-add', stroke: incoming });
    expect(result.retouches).toEqual([...edits.retouches, incoming]);
    result.retouches![2].points[0].x = 0.2;
    expect(incoming.points[0].x).toBe(0.8);
    expect(resolveLocalEditPatch(edits, { kind: 'retouch-add', stroke: retouch('a') })).toEqual({});
  });

  it('rejects full targets without changing them and still permits updates or deletions', () => {
    const masks = Array.from({ length: 32 }, () => createLocalMask('brush'));
    const edits = { ...defaultEdits(), masks, retouches: Array.from({ length: 100 }, (_, index) => retouch(String(index))) };
    const before = structuredClone(edits); const source = createLocalMask('brush');
    for (const intent of [
      { kind: 'mask-add', mask: source },
      { kind: 'mask-update', source, change: { exposure: 1 } },
      { kind: 'mask-stroke', source, stroke: stroke('new') },
    ] satisfies LocalEditIntent[]) expect(() => resolveLocalEditPatch(edits, intent)).toThrow('32');
    expect(() => resolveLocalEditPatch(edits, { kind: 'retouch-add', stroke: retouch('new') })).toThrow('100');
    expect(edits).toEqual(before);
    expect(resolveLocalEditPatch(edits, { kind: 'mask-update', source: masks[0], change: { exposure: 2 } }).masks![0].exposure).toBe(2);
    expect(resolveLocalEditPatch(edits, { kind: 'mask-remove', id: masks[0].id }).masks).toHaveLength(31);
    expect(resolveLocalEditPatch(edits, { kind: 'retouch-add', stroke: retouch('0') })).toEqual({});
    const full = { ...source, strokes: Array.from({ length: 100 }, (_, index) => stroke(String(index))) };
    expect(() => resolveLocalEditPatch({ ...defaultEdits(), masks: [full] }, { kind: 'mask-stroke', source: full, stroke: stroke('new') })).toThrow('100');
    expect(resolveLocalEditPatch({ ...defaultEdits(), masks: [full] }, { kind: 'mask-stroke', source: full, stroke: stroke('0') }).masks![0].strokes).toHaveLength(100);
  });
});
