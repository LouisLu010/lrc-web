import { useEffect, useRef, useState, type PointerEvent } from 'react';
import type { LocalMask } from '../types';
import { createMaskSampler, DEFAULT_MASK_BRUSH, MAX_MASK_POINTS, MAX_MASK_STROKES, type MaskBrushStroke, type MaskPoint } from '../lib/local-masks';
import { loadImage } from '../lib/image-engine';
import './local-masks.css';

interface Props { mask: LocalMask; imageWidth: number; imageHeight: number; sourceUrl: string; showOverlay: boolean; onChange: (patch: Partial<LocalMask>, label: string, intent?: import('../lib/local-edit-intent').LocalEditIntent) => void }
interface Gesture { pointerId: number; kind: 'brush' | 'move' | 'shape'; start: MaskPoint; initial: LocalMask; draft: LocalMask }

export function MaskOverlay({ mask, imageWidth, imageHeight, sourceUrl, showOverlay, onChange }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const tint = useRef<HTMLCanvasElement>(null);
  const original = useRef<HTMLCanvasElement | null>(null);
  const sourceImage = useRef<HTMLImageElement | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const [draft, setDraft] = useState<LocalMask | null>(null);
  const [cursor, setCursor] = useState<MaskPoint | null>(null);
  const [alt, setAlt] = useState(false);
  const [error, setError] = useState('');
  const [sourceReady, setSourceReady] = useState(0);
  const current = draft ?? mask;
  const brush = { ...DEFAULT_MASK_BRUSH, ...mask.brush };
  const shortest = Math.min(imageWidth, imageHeight);
  const angle = (current.angle ?? 0) * Math.PI / 180;

  useEffect(() => {
    let cancelled = false;
    void loadImage(sourceUrl).then(image => {
      if (cancelled) return;
      const scale = Math.min(1, 600 / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = document.createElement('canvas'); canvas.width = Math.max(1, Math.round(image.naturalWidth * scale)); canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      canvas.getContext('2d', { willReadFrequently: true })!.drawImage(image, 0, 0, canvas.width, canvas.height);
      original.current = canvas;
      sourceImage.current = image;
      setSourceReady(value => value + 1);
    }).catch(cause => { if (!cancelled) setError(cause instanceof Error ? cause.message : 'Unable to sample the source image.'); });
    return () => { cancelled = true; original.current = null; sourceImage.current = null; };
  }, [sourceUrl]);

  useEffect(() => {
    const cancel = () => { gesture.current = null; setDraft(null); setCursor(null); };
    const key = (event: KeyboardEvent) => { setAlt(event.altKey); if (event.key === 'Escape') cancel(); };
    const blur = () => { setAlt(false); cancel(); };
    window.addEventListener('keydown', key); window.addEventListener('keyup', key); window.addEventListener('blur', blur);
    return () => { window.removeEventListener('keydown', key); window.removeEventListener('keyup', key); window.removeEventListener('blur', blur); };
  }, []);

  useEffect(() => {
    if (!tint.current || !showOverlay) return;
    const canvas = tint.current;
    const width = Math.max(1, Math.round(360 * imageWidth / Math.max(imageWidth, imageHeight)));
    const height = Math.max(1, Math.round(360 * imageHeight / Math.max(imageWidth, imageHeight)));
    canvas.width = width; canvas.height = height;
    const context = canvas.getContext('2d')!;
    const frame = requestAnimationFrame(() => {
      try {
        const sample = createMaskSampler(current, width, height);
        const base = document.createElement('canvas'); base.width = width; base.height = height;
        const baseContext = base.getContext('2d')!;
        if (original.current) baseContext.drawImage(original.current, 0, 0, width, height);
        const pixels = baseContext.getImageData(0, 0, width, height);
        const output = context.createImageData(width, height);
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
          const i = (y * width + x) * 4;
          const weight = sample((x + 0.5) / width, (y + 0.5) / height, pixels.data[i], pixels.data[i + 1], pixels.data[i + 2]);
          output.data[i] = 255; output.data[i + 1] = 50; output.data[i + 2] = 75; output.data[i + 3] = weight * 255;
        }
        context.putImageData(output, 0, 0); setError('');
      } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to preview this mask.'); }
    });
    return () => cancelAnimationFrame(frame);
  }, [current, imageWidth, imageHeight, showOverlay, sourceReady]);

  function pointAt(event: { clientX: number; clientY: number }): MaskPoint {
    const rect = root.current!.getBoundingClientRect();
    return { x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)), y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)) };
  }

  function start(event: PointerEvent<HTMLElement>, move = false) {
    if (!event.isPrimary || event.button !== 0 || gesture.current) return;
    event.preventDefault(); event.stopPropagation();
    const point = pointAt(event); setCursor(point);
    if (mask.type === 'luminance') return;
    if (mask.type === 'color') {
      const source = sourceImage.current;
      if (!source) return;
      const sample = document.createElement('canvas'); sample.width = sample.height = 1;
      const context = sample.getContext('2d')!;
      context.drawImage(source, Math.min(source.naturalWidth - 1, Math.floor(point.x * source.naturalWidth)), Math.min(source.naturalHeight - 1, Math.floor(point.y * source.naturalHeight)), 1, 1, 0, 0, 1, 1);
      const pixel = context.getImageData(0, 0, 1, 1).data;
      const color: [number, number, number] = [pixel[0], pixel[1], pixel[2]];
      onChange({ colorRange: { tolerance: 25, smoothness: 30, ...mask.colorRange, color } }, '蒙版颜色取样', { kind: 'mask-update', source: mask, change: { colorRange: { color } } }); return;
    }
    let next = mask;
    if (mask.type === 'brush') {
      if ((mask.strokes?.length ?? 0) >= MAX_MASK_STROKES) { setError('已达到 100 笔上限，请清空笔触或创建新蒙版。'); return; }
      const stroke: MaskBrushStroke = { ...brush, mode: event.altKey ? 'erase' : brush.mode, id: crypto.randomUUID(), points: [point] };
      next = { ...mask, strokes: [...mask.strokes ?? [], stroke] };
    }
    root.current!.setPointerCapture(event.pointerId);
    gesture.current = { pointerId: event.pointerId, kind: mask.type === 'brush' ? 'brush' : move ? 'move' : 'shape', start: point, initial: mask, draft: next };
    setDraft(next);
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    event.stopPropagation();
    const point = pointAt(event); setCursor(point);
    const state = gesture.current;
    if (!state || state.pointerId !== event.pointerId) return;
    event.preventDefault();
    if (state.kind === 'brush') {
      const strokes = state.draft.strokes!;
      const stroke = strokes[strokes.length - 1];
      const previous = stroke.points[stroke.points.length - 1];
      if (Math.hypot((point.x - previous.x) * imageWidth, (point.y - previous.y) * imageHeight) < Math.max(0.5, stroke.radius * shortest * 0.1)) return;
      const points = stroke.points.length >= MAX_MASK_POINTS ? stroke.points.filter((_, index) => index % 2 === 0) : stroke.points;
      state.draft = { ...state.draft, strokes: [...strokes.slice(0, -1), { ...stroke, points: [...points, point] }] };
    } else if (state.kind === 'move') {
      state.draft = { ...state.initial, x: Math.max(0, Math.min(1, state.initial.x + point.x - state.start.x)), y: Math.max(0, Math.min(1, state.initial.y + point.y - state.start.y)) };
    } else {
      const dx = point.x - state.start.x; const dy = point.y - state.start.y;
      const isOriginal = state.initial.coordinateSpace === 'original';
      const linearAngle = Math.atan2(dx * imageWidth * (isOriginal ? 1 : imageWidth), dy * imageHeight * (isOriginal ? 1 : imageHeight));
      const linearRadius = isOriginal ? Math.hypot(dx * imageWidth, dy * imageHeight) / (shortest * 2) : Math.abs(dx * Math.sin(linearAngle) + dy * Math.cos(linearAngle)) / 2;
      state.draft = state.initial.type === 'radial' ? { ...state.initial, x: (point.x + state.start.x) / 2, y: (point.y + state.start.y) / 2, radius: Math.max(0.005, Math.abs(dx) / 2), radiusY: Math.max(0.005, Math.abs(dy) / 2), angle: 0 } : { ...state.initial, x: (point.x + state.start.x) / 2, y: (point.y + state.start.y) / 2, radius: Math.max(0.005, linearRadius), angle: linearAngle * 180 / Math.PI };
    }
    setDraft(state.draft);
  }

  function finish(event: PointerEvent<HTMLDivElement>) {
    event.stopPropagation();
    const state = gesture.current;
    if (!state || state.pointerId !== event.pointerId) return;
    move(event);
    gesture.current = null; setDraft(null);
    if (root.current?.hasPointerCapture(event.pointerId)) root.current.releasePointerCapture(event.pointerId);
    if (state.kind === 'brush') onChange({ strokes: state.draft.strokes }, `蒙版笔触 ${state.draft.strokes!.length}`, { kind: 'mask-stroke', source: mask, stroke: state.draft.strokes!.at(-1)! });
    else {
      const point = pointAt(event);
      if (state.kind === 'move') {
        if (state.draft.x !== state.initial.x || state.draft.y !== state.initial.y) onChange({ x: state.draft.x, y: state.draft.y }, '移动蒙版');
      }
      else if (Math.hypot((point.x - state.start.x) * imageWidth, (point.y - state.start.y) * imageHeight) < 2) onChange({ x: point.x, y: point.y }, '移动蒙版');
      else onChange({ x: state.draft.x, y: state.draft.y, radius: state.draft.radius, radiusY: state.draft.radiusY, angle: state.draft.angle }, '绘制蒙版');
    }
  }

  function cancel(event: PointerEvent<HTMLDivElement>) { event.stopPropagation(); if (gesture.current?.pointerId === event.pointerId) { gesture.current = null; setDraft(null); } }
  const cx = current.x * imageWidth; const cy = current.y * imageHeight;
  const normalX = Math.sin(angle) / (mask.coordinateSpace === 'original' ? shortest : imageWidth);
  const normalY = Math.cos(angle) / (mask.coordinateSpace === 'original' ? shortest : imageHeight);
  const normalLength = Math.hypot(normalX, normalY);
  const extent = current.radius / normalLength;
  const vectorX = normalX / normalLength; const vectorY = normalY / normalLength;
  return <div ref={root} className={`local-mask-overlay ${mask.type === 'brush' ? 'is-brush' : ''}`} aria-label="局部蒙版绘制区域" onPointerDown={event => start(event)} onPointerMove={move} onPointerUp={finish} onPointerCancel={cancel} onLostPointerCapture={cancel} onPointerLeave={() => { if (!gesture.current) setCursor(null); }}>
    {showOverlay && <canvas ref={tint} className="local-mask-tint" aria-hidden="true" />}
    <svg className="local-mask-guides" viewBox={`0 0 ${imageWidth} ${imageHeight}`} preserveAspectRatio="none" aria-hidden="true">
      {current.type === 'radial' && <g transform={`rotate(${current.angle ?? 0} ${cx} ${cy})`}><ellipse cx={cx} cy={cy} rx={current.radius * imageWidth} ry={(current.radiusY ?? current.radius) * imageHeight} fill="none" stroke="white" vectorEffect="non-scaling-stroke" /><ellipse cx={cx} cy={cy} rx={current.radius * imageWidth * (1 - (current.feather ?? 100) / 100)} ry={(current.radiusY ?? current.radius) * imageHeight * (1 - (current.feather ?? 100) / 100)} fill="none" stroke="#ffffffaa" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" /></g>}
      {current.type === 'linear' && [-1, 0, 1].map(offset => <line key={offset} x1={cx + vectorX * extent * offset - vectorY * imageWidth * 2} y1={cy + vectorY * extent * offset + vectorX * imageWidth * 2} x2={cx + vectorX * extent * offset + vectorY * imageWidth * 2} y2={cy + vectorY * extent * offset - vectorX * imageWidth * 2} stroke="white" strokeDasharray={offset ? '5 5' : undefined} vectorEffect="non-scaling-stroke" />)}
    </svg>
    {(mask.type === 'radial' || mask.type === 'linear') && <button className="local-mask-center" aria-label="拖动蒙版中心" style={{ left: `${current.x * 100}%`, top: `${current.y * 100}%` }} onPointerDown={event => start(event, true)} onKeyDown={event => { const steps: Record<string, MaskPoint> = { ArrowLeft: { x: -0.01, y: 0 }, ArrowRight: { x: 0.01, y: 0 }, ArrowUp: { x: 0, y: -0.01 }, ArrowDown: { x: 0, y: 0.01 } }; const step = steps[event.key]; if (step) { event.preventDefault(); event.stopPropagation(); onChange(step.x ? { x: Math.max(0, Math.min(1, mask.x + step.x)) } : { y: Math.max(0, Math.min(1, mask.y + step.y)) }, '移动蒙版'); } }} />}
    {mask.type === 'brush' && cursor && <span className={`local-mask-cursor ${brush.mode === 'erase' || alt ? 'is-eraser' : ''}`} style={{ left: `${cursor.x * 100}%`, top: `${cursor.y * 100}%`, width: `${brush.radius * shortest / imageWidth * 200}%`, height: `${brush.radius * shortest / imageHeight * 200}%` }}><span style={{ inset: `${brush.feather / 2}%` }} /></span>}
    {error && <div className="local-mask-warning" role="alert">{error}</div>}
  </div>;
}
