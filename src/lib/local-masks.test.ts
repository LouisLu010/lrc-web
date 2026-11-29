import { describe, expect, it } from 'vitest';
import { defaultEdits } from './defaults';
import { createLocalMask, createMaskSampler, createOriginalMaskMapping, createOutputMaskMapping, DEFAULT_MASK_BRUSH, MAX_MASK_POINTS, MAX_MASK_STROKES, type MaskBrushStroke } from './local-masks';
import { processPixels } from './image-engine';

const stroke = (patch: Partial<MaskBrushStroke> = {}): MaskBrushStroke => ({ ...DEFAULT_MASK_BRUSH, feather: 0, radius: 0.12, id: 'stroke', points: [{ x: 0.5, y: 0.5 }], ...patch });
const sample = (type: Parameters<typeof createLocalMask>[0], patch: Record<string, unknown> = {}) => createMaskSampler({ ...createLocalMask(type), ...patch }, 100, 100);

describe('local masks', () => {
  it('creates independent original-coordinate defaults for every supported mask', () => {
    for (const type of ['radial', 'linear', 'brush', 'luminance', 'color'] as const) {
      const one = createLocalMask(type); const two = createLocalMask(type);
      expect(one.id).not.toBe(two.id); expect(one.coordinateSpace).toBe('original'); expect(one.enabled).toBe(true);
      expect(createMaskSampler(one, 100, 80)(0.5, 0.5, 100, 100, 100)).toBeGreaterThanOrEqual(0);
    }
  });

  it('preserves the old radial smoothstep and vertical linear weights', () => {
    const radial = sample('radial', { coordinateSpace: undefined, radius: 0.4, radiusY: undefined, feather: undefined });
    expect(radial(0.5, 0.5, 0, 0, 0)).toBe(1);
    expect(radial(0.7, 0.5, 0, 0, 0)).toBeCloseTo(0.5);
    expect(radial(0.9, 0.5, 0, 0, 0)).toBe(0);
    const linear = sample('linear', { coordinateSpace: undefined, radius: 0.25 });
    expect(linear(0.5, 0.25, 0, 0, 0)).toBe(1); expect(linear(0.5, 0.5, 0, 0, 0)).toBe(0.5); expect(linear(0.5, 0.75, 0, 0, 0)).toBe(0);
  });

  it('matches every legacy radial and linear pixel including inversion on a non-square frame', () => {
    const clamp = (value: number) => Math.max(0, Math.min(1, value));
    for (const type of ['radial', 'linear'] as const) for (const inverted of [false, true]) {
      const mask = { id: 'legacy', type, x: 0.37, y: 0.62, radius: 0.29, exposure: 1, temperature: 0, saturation: 0, inverted };
      const compiled = createMaskSampler(mask, 91, 53);
      for (let y = 0; y < 53; y++) for (let x = 0; x < 91; x++) {
        const nx = (x + 0.5) / 91; const ny = (y + 0.5) / 53;
        const t = clamp(1 - Math.hypot(nx - mask.x, ny - mask.y) / mask.radius);
        const before = type === 'radial' ? t * t * (3 - 2 * t) : 1 - clamp((ny - mask.y) / (mask.radius * 2) + 0.5);
        expect(compiled(nx, ny, 80, 80, 80)).toBeCloseTo(inverted ? 1 - before : before, 12);
      }
    }
  });

  it('rotates linear gradients and uses physical image aspect ratio', () => {
    const horizontal = createMaskSampler({ ...createLocalMask('linear'), angle: 90, radius: 0.25 }, 200, 100);
    expect(horizontal(0.375, 0.5, 0, 0, 0)).toBeCloseTo(1);
    expect(horizontal(0.625, 0.5, 0, 0, 0)).toBeCloseTo(0);
    expect(horizontal(0.5, 0.9, 0, 0, 0)).toBeCloseTo(0.5);
  });

  it('supports elliptical radial geometry, feathering and rotation', () => {
    const shape = sample('radial', { radius: 0.4, radiusY: 0.1, feather: 50 });
    expect(shape(0.7, 0.5, 0, 0, 0)).toBe(1); expect(shape(0.8, 0.5, 0, 0, 0)).toBeCloseTo(0.5); expect(shape(0.5, 0.65, 0, 0, 0)).toBe(0);
    const rotated = sample('radial', { radius: 0.4, radiusY: 0.1, angle: 90, feather: 0 });
    expect(rotated(0.5, 0.8, 0, 0, 0)).toBe(1); expect(rotated(0.7, 0.5, 0, 0, 0)).toBe(0);
  });

  it('paints a continuous path without opacity accumulation within a stroke', () => {
    const painted = sample('brush', { strokes: [stroke({ opacity: 50, points: [{ x: 0.2, y: 0.5 }, { x: 0.8, y: 0.5 }] })] });
    for (const x of [0.2, 0.35, 0.5, 0.65, 0.8]) expect(painted(x, 0.5, 0, 0, 0)).toBeCloseTo(0.5, 2);
    expect(painted(0.5, 0.1, 0, 0, 0)).toBe(0);
  });

  it('accumulates separate paint strokes and erases only existing coverage', () => {
    const brush = stroke({ opacity: 50 });
    expect(sample('brush', { strokes: [brush, brush] })(0.5, 0.5, 0, 0, 0)).toBeCloseTo(0.75, 2);
    expect(sample('brush', { strokes: [stroke(), stroke({ mode: 'erase' })] })(0.5, 0.5, 0, 0, 0)).toBe(0);
    expect(sample('brush', { strokes: [stroke({ mode: 'erase' })] })(0.5, 0.5, 0, 0, 0)).toBe(0);
    expect(sample('brush', { strokes: [stroke({ opacity: 0 })] })(0.5, 0.5, 0, 0, 0)).toBe(0);
  });

  it('feathers brush edges, handles zero-length segments and samples image boundaries', () => {
    const brush = sample('brush', { strokes: [stroke({ radius: 0.2, feather: 100, points: [{ x: 0.5, y: 0.5 }, { x: 0.5, y: 0.5 }] })] });
    expect(brush(0.5, 0.5, 0, 0, 0)).toBeGreaterThan(0.99); expect(brush(0.6, 0.5, 0, 0, 0)).toBeCloseTo(0.5, 1); expect(brush(0.8, 0.5, 0, 0, 0)).toBe(0);
    const edge = sample('brush', { strokes: [stroke({ points: [{ x: 0, y: 0 }] })] });
    expect(edge(0, 0, 0, 0, 0)).toBe(1);
  });

  it('selects luminance ranges with smooth or hard boundaries', () => {
    const range = sample('luminance', { luminanceRange: { min: 40, max: 60, smoothness: 20 } });
    expect(range(0, 0, 127.5, 127.5, 127.5)).toBe(1); expect(range(0, 0, 76.5, 76.5, 76.5)).toBeCloseTo(0.5); expect(range(0, 0, 0, 0, 0)).toBe(0); expect(range(0, 0, 255, 255, 255)).toBe(0);
    const hard = sample('luminance', { luminanceRange: { min: 40, max: 60, smoothness: 0 } });
    expect(hard(0, 0, 0, 0, 0)).toBe(0); expect(hard(0, 0, 255, 255, 255)).toBe(0);
  });

  it('selects colors with controlled tolerance and transition', () => {
    const range = sample('color', { colorRange: { color: [255, 0, 0], tolerance: 0, smoothness: 20 } });
    expect(range(0, 0, 255, 0, 0)).toBe(1); expect(range(0, 0, 0, 255, 0)).toBe(0); expect(range(0, 0, 255, 44, 0)).toBeGreaterThan(0.4);
    const hard = sample('color', { colorRange: { color: [255, 0, 0], tolerance: 0, smoothness: 0 } });
    expect(hard(0, 0, 254, 0, 0)).toBe(0);
  });

  it('supports inversion and disabled masks without affecting out-of-frame pixels', () => {
    const inverted = sample('radial', { inverted: true });
    expect(inverted(0.5, 0.5, 0, 0, 0)).toBe(0); expect(inverted(0, 0, 0, 0, 0)).toBe(1); expect(inverted(-1, 0, 0, 0, 0)).toBe(0); expect(inverted(NaN, 0, 0, 0, 0)).toBe(0);
    expect(sample('radial', { enabled: false, inverted: true })(0, 0, 0, 0, 0)).toBe(0);
  });

  it('validates dimensions and brush processing bounds', () => {
    expect(() => createMaskSampler(createLocalMask('brush'), 0, 100)).toThrow('dimensions');
    expect(() => createMaskSampler(createLocalMask('brush'), 20000, 100)).toThrow('32 megapixels');
    expect(() => sample('brush', { strokes: Array(MAX_MASK_STROKES + 1).fill(stroke()) })).toThrow('100');
    expect(() => sample('brush', { strokes: [stroke({ points: Array(MAX_MASK_POINTS + 1).fill({ x: 0.5, y: 0.5 }) })] })).toThrow('2048');
    expect(sample('brush', { strokes: [null, stroke({ points: [] }), stroke({ points: [{ x: NaN, y: 0 }] })] })(0.5, 0.5, 0, 0, 0)).toBe(0);
    expect(() => createMaskSampler({ ...createLocalMask('brush'), strokes: Array(100).fill(stroke({ radius: 0.5, points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] })) }, 1600, 1600)).toThrow('limit exceeded');
  });

  it('applies real pixels and preserves alpha without affecting unselected regions', () => {
    const input = new Uint8ClampedArray(100 * 100 * 4).fill(80); for (let i = 3; i < input.length; i += 4) input[i] = 128;
    const mask = { ...createLocalMask('brush'), exposure: 1, strokes: [stroke()] };
    const edits = { ...defaultEdits(), masks: [mask] };
    const output = processPixels(input, 100, 100, edits);
    expect(output[(50 * 100 + 50) * 4]).toBeGreaterThan(100); expect(output[0]).toBe(80); expect(output[3]).toBe(128); expect(input[0]).toBe(80);
    expect(processPixels(input, 100, 100, { ...edits, masks: [{ ...mask, enabled: false }] })).toEqual(input);
  });
});

describe('original mask coordinates', () => {
  const point = (patch: Partial<ReturnType<typeof defaultEdits>>, x: number, y: number) => { const result = [0, 0]; createOriginalMaskMapping({ sourceWidth: 200, sourceHeight: 100, edits: { ...defaultEdits(), ...patch } })(x, y, result); return result; };
  it('keeps identity and applies crop, rotation and flip inversely', () => {
    expect(point({}, 0.2, 0.7)[0]).toBeCloseTo(0.2); expect(point({}, 0.2, 0.7)[1]).toBeCloseTo(0.7);
    expect(point({ crop: { x: 0.1, y: 0.2, width: 0.6, height: 0.5 } }, 0.5, 0.5)).toEqual([0.4, 0.45]);
    const rotated = point({ rotation: 90 }, 0.3, 0.2); expect(rotated[0]).toBeCloseTo(0.2); expect(rotated[1]).toBeCloseTo(0.7);
    const flipped = point({ flipHorizontal: true }, 0.3, 0.7); expect(flipped[0]).toBeCloseTo(0.7); expect(flipped[1]).toBeCloseTo(0.7);
  });

  it('inverts perspective and straighten, rejects invalid source dimensions', () => {
    const perspective = { ...defaultEdits().perspective, offsetX: 10, offsetY: -10, scale: 200 };
    const transformed = point({ perspective }, 0.6, 0.4); expect(transformed[0]).toBeCloseTo(0.5); expect(transformed[1]).toBeCloseTo(0.5);
    const straight = point({ straighten: 20 }, 0.5, 0.5); expect(straight).toEqual([0.5, 0.5]);
    const outside = point({ perspective: { ...perspective, vertical: 100, horizontal: 100, scale: 25 } }, 1, 1); expect(outside).toEqual([-1, -1]);
    expect(() => createOriginalMaskMapping({ sourceWidth: 0, sourceHeight: 10, edits: defaultEdits() })).toThrow('dimensions');
    expect(() => createOutputMaskMapping({ sourceWidth: Infinity, sourceHeight: 10, edits: defaultEdits() })).toThrow('dimensions');
  });

  it('round-trips crop, rotate, flip, straighten and projective geometry', () => {
    for (const rotation of [0, 90, 180, 270]) for (const flipHorizontal of [false, true]) {
      const edits = { ...defaultEdits(), rotation, flipHorizontal, straighten: 12, crop: { x: 0.12, y: 0.08, width: 0.7, height: 0.8 }, perspective: { vertical: 20, horizontal: -25, aspect: 15, scale: 120, offsetX: 5, offsetY: -4 } };
      const geometry = { sourceWidth: 900, sourceHeight: 600, edits };
      const forward = createOutputMaskMapping(geometry); const inverse = createOriginalMaskMapping(geometry);
      for (const x of [0.2, 0.5, 0.8]) for (const y of [0.2, 0.5, 0.8]) {
        const output = [0, 0]; const original = [0, 0]; forward(x, y, output); inverse(output[0], output[1], original);
        expect(original[0]).toBeCloseTo(x, 12); expect(original[1]).toBeCloseTo(y, 12);
      }
    }
  });

  it('preserves legacy output masks when an original-coordinate mask is edited', () => {
    const legacy = { id: 'old', type: 'radial' as const, x: 0.5, y: 0.25, radius: 0.15, exposure: 1, temperature: 0, saturation: 0, inverted: false };
    const original = { ...createLocalMask('brush'), exposure: 1, strokes: [stroke({ points: [{ x: 0.75, y: 0.5 }] })] };
    const reference = { ...defaultEdits(), rotation: 90, masks: [legacy, original] };
    const edits = { ...reference, rotation: 0 };
    const input = new Uint8ClampedArray(200 * 100 * 4).fill(80); for (let i = 3; i < input.length; i += 4) input[i] = 255;
    const output = processPixels(input, 200, 100, edits, { sourceWidth: 200, sourceHeight: 100, edits, referenceEdits: reference });
    expect(output[(50 * 200 + 50) * 4]).toBeGreaterThan(105);
    expect(output[(50 * 200 + 150) * 4]).toBe(110);
    expect(output[(10 * 200 + 100) * 4]).toBe(80);
  });

  it('keeps a brush on its original region after rotation and crop', () => {
    const original = { ...createLocalMask('brush'), exposure: 2, strokes: [stroke({ points: [{ x: 0.25, y: 0.5 }] })] };
    const edits = { ...defaultEdits(), rotation: 90, crop: { x: 0.1, y: 0.1, width: 0.8, height: 0.8 }, masks: [original] };
    const input = new Uint8ClampedArray(80 * 160 * 4).fill(80); for (let i = 3; i < input.length; i += 4) input[i] = 255;
    const output = processPixels(input, 80, 160, edits, { sourceWidth: 200, sourceHeight: 100, edits });
    expect(output[(30 * 80 + 40) * 4]).toBeGreaterThan(140); expect(output[(130 * 80 + 40) * 4]).toBe(80);
  });
});
