import { describe, expect, it } from 'vitest';
import { addCurvePoint, defaultChannelCurves, defaultCurve, editableCurve, isNeutralCurve, MAX_CURVE_POINTS, moveCurvePoint, removeCurvePoint } from './tone-curves';
import { defaultEdits, normalizeEdits } from './defaults';

describe('tone curve editing', () => {
  it('returns independent neutral curves and fills legacy or partial channels', () => {
    const channels = defaultChannelCurves();
    expect(Object.values(channels).every(isNeutralCurve)).toBe(true);
    channels.red[2].y = 0.8;
    expect(channels.green[2].y).toBe(0.5);
    expect(defaultChannelCurves().red[2].y).toBe(0.5);
    const legacy = { exposure: 1 };
    expect(normalizeEdits(legacy).channelCurves).toEqual(defaultChannelCurves());
    const partial = normalizeEdits({ channelCurves: { red: channels.red } as ReturnType<typeof defaultChannelCurves> });
    expect(partial.channelCurves.red).toEqual(channels.red);
    expect(partial.channelCurves.blue).toEqual(defaultCurve());
    partial.channelCurves.red[2].y = 0.1;
    expect(channels.red[2].y).toBe(0.8);
    expect(defaultEdits().curve).toEqual(defaultCurve());
  });
  it('identifies missing and constant identity curves without misidentifying truncated curves', () => {
    expect(isNeutralCurve(undefined)).toBe(true);
    expect(isNeutralCurve([])).toBe(true);
    expect(isNeutralCurve([{ x: 0.2, y: 0.2 }, { x: 0.8, y: 0.8 }])).toBe(false);
    expect(isNeutralCurve([{ x: 0, y: 0 }, { x: 1, y: 0.8 }])).toBe(false);
  });
  it('repairs unsafe old editor data using extended endpoints without mutating source', () => {
    const values = [{ x: 0.3, y: 0.2 }, { x: NaN, y: 0 }, { x: 0.3, y: 0.4 }, { x: 0.7, y: 0.8 }];
    expect(editableCurve(values)).toEqual([{ x: 0, y: 0.4 }, { x: 0.3, y: 0.4 }, { x: 0.7, y: 0.8 }, { x: 1, y: 0.8 }]);
    expect(values[0]).toEqual({ x: 0.3, y: 0.2 });
    expect(editableCurve([{ x: -2, y: -1 }, { x: 2, y: 3 }])).toEqual([{ x: 0, y: 0 }, { x: 1, y: 1 }]);
    expect(editableCurve(undefined)).toEqual(defaultCurve());
    expect(editableCurve([{ x: Infinity, y: 2 }])).toEqual(defaultCurve());
  });
  it.each([255, 256])('fits a legacy %i-point curve and both missing endpoints within the point limit', count => {
    const values = Array.from({ length: count }, (_, index) => ({ x: (index + 1) / (count + 1), y: ((index * 73) % 251) / 250 }));
    const original = structuredClone(values); const result = editableCurve(values);
    expect(result).toHaveLength(MAX_CURVE_POINTS);
    expect(result[0]).toEqual({ x: 0, y: values[0].y });
    expect(result.at(-1)).toEqual({ x: 1, y: values.at(-1)!.y });
    expect(result.every((point, index) => point.x === index / (MAX_CURVE_POINTS - 1) && point.y >= 0 && point.y <= 1)).toBe(true);
    expect(values).toEqual(original);
    expect(editableCurve(result)).toEqual(result);
  });
  it('moves interior points in both axes and prevents crossing or moving endpoints horizontally', () => {
    const source = defaultCurve();
    const moved = moveCurvePoint(source, 2, { x: 0.6, y: 0.8 });
    expect(moved[2]).toEqual({ x: 0.6, y: 0.8 });
    expect(moveCurvePoint(source, 2, { x: 2, y: -3 })[2]).toEqual({ x: 0.749, y: 0 });
    expect(moveCurvePoint(source, 2, { x: -2, y: 3 })[2]).toEqual({ x: 0.251, y: 1 });
    expect(moveCurvePoint(source, 0, { x: 0.5, y: 0.3 })[0]).toEqual({ x: 0, y: 0.3 });
    expect(moveCurvePoint(source, 4, { x: 0.5, y: 0.8 })[4]).toEqual({ x: 1, y: 0.8 });
    expect(moveCurvePoint(source, 2, { x: NaN, y: Infinity })).toEqual(source);
    expect(moveCurvePoint(source, -1, {})).toEqual(source);
    expect(moveCurvePoint(source, 10, {})).toEqual(source);
    expect(moveCurvePoint(source, 0.5, {})).toEqual(source);
    expect(source).toEqual(defaultCurve());
  });
  it('adds points in order, picks a midpoint for keyboard use, and limits point count', () => {
    const source = defaultCurve();
    const added = addCurvePoint(source, { x: 0.4, y: 0.8 });
    expect(added.index).toBe(2);
    expect(added.points[2]).toEqual({ x: 0.4, y: 0.8 });
    expect(added.points).toHaveLength(6);
    expect(addCurvePoint(source).points[1]).toEqual({ x: 0.125, y: 0.125 });
    expect(addCurvePoint([{ x: 0, y: 0 }, { x: 0.1, y: 0.2 }, { x: 1, y: 1 }]).points[2]).toEqual({ x: 0.55, y: 0.6 });
    expect(addCurvePoint(source, { x: 0.5, y: 0.2 }).points).toHaveLength(5);
    expect(addCurvePoint(source, { x: -5, y: 2 }).points[0]).toEqual({ x: 0, y: 1 });
    expect(addCurvePoint(source, { x: NaN, y: 0 }).points).toEqual(source);
    const full = Array.from({ length: MAX_CURVE_POINTS }, (_, i) => ({ x: i / 255, y: i / 255 }));
    expect(addCurvePoint(full, { x: 0.4, y: 0.8 }).points).toEqual(full);
    expect(addCurvePoint([]).points).toEqual([]);
  });
  it('removes only interior points and returns an independent array', () => {
    const source = defaultCurve();
    expect(removeCurvePoint(source, 2)).toEqual([source[0], source[1], source[3], source[4]]);
    expect(removeCurvePoint(source, 0)).toEqual(source);
    expect(removeCurvePoint(source, 4)).toEqual(source);
    expect(removeCurvePoint(source, -1)).toEqual(source);
    expect(removeCurvePoint(source, 2)[0]).not.toBe(source[0]);
  });
});
