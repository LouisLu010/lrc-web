import { useCallback, useLayoutEffect, useRef } from 'react';
import type { EditSettings } from '../types';
import type { PhotoRenderHandler, PhotoRenderSource } from '../components/PhotoCanvas';
import { matchingOutputSizes, outputPixelToBitmapPixel, pointerToOutputPixel, rgbaToReferencePixel, type ReferencePixel, type ReferencePoint, type ReferenceSize } from '../lib/reference-color';

export interface ReferenceRenderTarget {
  photoId: string;
  url: string;
  baseEdits: EditSettings;
  edits: EditSettings;
  before: boolean;
  maskReferenceEdits?: EditSettings;
}

export type ReferenceSide = 'reference' | 'active';
export interface ReferenceColorReadout {
  reference: ReferencePixel | null;
  active: ReferencePixel | null;
  hovered: ReferenceSide;
  matched: boolean;
}

interface SampleFrame {
  target: ReferenceRenderTarget;
  canvas: HTMLCanvasElement;
  size: ReferenceSize;
  pixels: ImageData;
}

function matches(source: PhotoRenderSource, target: ReferenceRenderTarget) {
  return source.photoId === target.photoId && source.url === target.url
    && source.baseEdits === target.baseEdits && source.edits === target.edits && source.requestedEdits === target.edits
    && source.before === target.before && source.maskReferenceEdits === target.maskReferenceEdits
    && source.requestedMaskReferenceEdits === target.maskReferenceEdits;
}

function sample(frame: SampleFrame, point: ReferencePoint) {
  const pixel = outputPixelToBitmapPixel(point, frame.size, frame.pixels);
  if (!pixel) return null;
  const offset = (pixel.y * frame.pixels.width + pixel.x) * 4;
  return rgbaToReferencePixel(frame.pixels.data.subarray(offset, offset + 4));
}

interface Options {
  reference: ReferenceRenderTarget | null;
  active: ReferenceRenderTarget | null;
  enabled: boolean;
  onReadout?: (readout: ReferenceColorReadout | null) => void;
}

export function useReferenceColor({ reference, active, enabled, onReadout }: Options) {
  const mounted = useRef(true);
  const current = useRef({ reference, active, enabled, onReadout });
  const samples = useRef<{ reference: SampleFrame | null; active: SampleFrame | null }>({ reference: null, active: null });
  const pending = useRef<number | null>(null);
  const clear = useCallback(() => {
    if (!mounted.current) return;
    if (pending.current !== null) cancelAnimationFrame(pending.current);
    pending.current = null;
    current.current.onReadout?.(null);
  }, []);

  useLayoutEffect(() => { current.current.onReadout = onReadout; }, [onReadout]);
  useLayoutEffect(() => {
    current.current = { ...current.current, reference, active, enabled };
    for (const side of ['reference', 'active'] as const) {
      if (samples.current[side]?.target !== current.current[side]) samples.current[side] = null;
    }
    clear();
  }, [reference, active, enabled, clear]);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      clear();
      mounted.current = false;
      current.current.enabled = false;
      current.current.reference = null;
      current.current.active = null;
      samples.current = { reference: null, active: null };
    };
  }, [clear]);

  const capture = useCallback((side: ReferenceSide, target: ReferenceRenderTarget | null, canvas: HTMLCanvasElement, source: PhotoRenderSource) => {
    if (!mounted.current || !target || current.current[side] !== target || !matches(source, target)) return;
    samples.current[side] = null;
    clear();
    if (!matchingOutputSizes(source.fullOutputSize, source.fullOutputSize) || canvas.width <= 0 || canvas.height <= 0) return;
    try {
      const pixels = canvas.getContext('2d')?.getImageData(0, 0, canvas.width, canvas.height);
      if (!pixels || pixels.data.length !== pixels.width * pixels.height * 4 || pixels.width !== canvas.width || pixels.height !== canvas.height) return;
      samples.current[side] = { target, canvas, size: source.fullOutputSize!, pixels };
    } catch { /* 无法读取像素时保持空读数。 */ }
  }, [clear]);
  const onReferenceRender = useCallback<PhotoRenderHandler>((canvas, source) => capture('reference', reference, canvas, source), [capture, reference]);
  const onActiveRender = useCallback<PhotoRenderHandler>((canvas, source) => capture('active', active, canvas, source), [capture, active]);

  const onPointerMove = useCallback((side: ReferenceSide, pointer: ReferencePoint, frame: HTMLElement) => {
    if (!mounted.current || !current.current.enabled) { clear(); return; }
    if (pending.current !== null) cancelAnimationFrame(pending.current);
    pending.current = requestAnimationFrame(() => {
      pending.current = null;
      const state = current.current;
      const source = samples.current[side];
      if (!state.enabled || !source || source.target !== state[side] || !source.canvas.isConnected || source.canvas.dataset.ready !== 'true') { clear(); return; }
      const point = pointerToOutputPixel(pointer, source.canvas.getBoundingClientRect(), frame.getBoundingClientRect(), source.size);
      if (!point) { clear(); return; }
      const otherSide = side === 'reference' ? 'active' : 'reference';
      const other = samples.current[otherSide];
      const matched = !!other && other.target === state[otherSide] && other.canvas.isConnected && other.canvas.dataset.ready === 'true' && matchingOutputSizes(source.size, other.size);
      state.onReadout?.({ reference: null, active: null, hovered: side, matched, [side]: sample(source, point), [otherSide]: matched ? sample(other!, point) : null });
    });
  }, [clear]);

  return { onReferenceRender, onActiveRender, onPointerMove, clear };
}
