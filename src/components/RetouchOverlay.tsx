import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { MAX_RETOUCH_POINTS, MAX_RETOUCH_STROKES, type RetouchBrushSettings, type RetouchPoint, type RetouchStroke } from '../lib/retouch';
import './retouch.css';

export interface RetouchOverlayProps {
  imageWidth: number;
  imageHeight: number;
  settings: RetouchBrushSettings;
  source: RetouchPoint | null;
  sampling: boolean;
  strokes: RetouchStroke[];
  selectedId: string | null;
  onSource: (point: RetouchPoint) => void;
  onSamplingChange: (sampling: boolean) => void;
  onSelect: (id: string | null) => void;
  onAdd: (stroke: RetouchStroke) => void;
}

interface DraftStroke { pointerId: number; stroke: RetouchStroke }

export function RetouchOverlay({ imageWidth, imageHeight, settings, source, sampling, strokes, selectedId, onSource, onSamplingChange, onSelect, onAdd }: RetouchOverlayProps) {
  const [cursor, setCursor] = useState<RetouchPoint | null>(null);
  const [drawing, setDrawing] = useState<RetouchStroke | null>(null);
  const [altPressed, setAltPressed] = useState(false);
  const draft = useRef<DraftStroke | null>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const shortest = Math.min(imageWidth, imageHeight);
  const radius = Math.max(0.005, Math.min(0.25, settings.radius));
  const samplingActive = sampling || altPressed || !source;
  const selected = strokes.find((stroke) => stroke.id === selectedId);
  const aspect = imageWidth / Math.max(1, imageHeight);
  const viewWidth = 1000 * aspect;
  const viewHeight = 1000;

  useEffect(() => {
    const changeAlt = (event: KeyboardEvent) => setAltPressed(event.altKey);
    const reset = () => { setAltPressed(false); draft.current = null; setDrawing(null); setCursor(null); };
    window.addEventListener('keydown', changeAlt);
    window.addEventListener('keyup', changeAlt);
    window.addEventListener('blur', reset);
    return () => {
      window.removeEventListener('keydown', changeAlt);
      window.removeEventListener('keyup', changeAlt);
      window.removeEventListener('blur', reset);
    };
  }, []);

  function pointAt(event: { clientX: number; clientY: number }): RetouchPoint {
    const rect = overlayRef.current!.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (event.clientX - rect.left) / Math.max(1, rect.width))),
      y: Math.max(0, Math.min(1, (event.clientY - rect.top) / Math.max(1, rect.height))),
    };
  }

  function addPoint(point: RetouchPoint) {
    const current = draft.current;
    if (!current) return;
    const previous = current.stroke.points[current.stroke.points.length - 1];
    const distance = Math.hypot((point.x - previous.x) * imageWidth, (point.y - previous.y) * imageHeight);
    if (distance < Math.max(0.5, current.stroke.radius * shortest * 0.12)) return;
    // 长笔触降低历史采样密度，同时保留起点与最后位置。
    if (current.stroke.points.length >= MAX_RETOUCH_POINTS) current.stroke.points = current.stroke.points.filter((_, index) => index % 2 === 0);
    current.stroke.points.push(point);
  }

  function pointerDown(event: PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary || event.button !== 0 || draft.current) return;
    event.preventDefault();
    event.stopPropagation();
    const point = pointAt(event);
    setCursor(point);
    if (event.altKey || sampling || !source) {
      onSource(point);
      onSamplingChange(false);
      return;
    }
    if (strokes.length >= MAX_RETOUCH_STROKES) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const stroke: RetouchStroke = { id: crypto.randomUUID(), ...settings, radius, source: { ...source }, points: [point] };
    draft.current = { pointerId: event.pointerId, stroke };
    setDrawing({ ...stroke, points: [...stroke.points] });
    onSelect(null);
  }

  function pointerMove(event: PointerEvent<HTMLDivElement>) {
    event.stopPropagation();
    const point = pointAt(event);
    setCursor(point);
    if (!draft.current || draft.current.pointerId !== event.pointerId) return;
    event.preventDefault();
    const samples = typeof event.nativeEvent.getCoalescedEvents === 'function' ? event.nativeEvent.getCoalescedEvents() : [];
    for (const sample of samples) addPoint(pointAt(sample));
    addPoint(point);
    setDrawing({ ...draft.current.stroke, points: [...draft.current.stroke.points] });
  }

  function pointerUp(event: PointerEvent<HTMLDivElement>) {
    event.stopPropagation();
    const current = draft.current;
    if (!current || current.pointerId !== event.pointerId) return;
    event.preventDefault();
    addPoint(pointAt(event));
    draft.current = null;
    setDrawing(null);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    onAdd({ ...current.stroke, points: [...current.stroke.points] });
    onSelect(current.stroke.id);
  }

  function cancel(event: PointerEvent<HTMLDivElement>) {
    event.stopPropagation();
    if (draft.current?.pointerId === event.pointerId) {
      draft.current = null;
      setDrawing(null);
    }
  }

  const sourceCursor = drawing && cursor ? {
    x: drawing.source.x + cursor.x - drawing.points[0].x,
    y: drawing.source.y + cursor.y - drawing.points[0].y,
  } : source;
  const brushStyle = (point: RetouchPoint, brushRadius = radius) => ({
    left: `${point.x * 100}%`, top: `${point.y * 100}%`,
    width: `${brushRadius * shortest / imageWidth * 200}%`,
    height: `${brushRadius * shortest / imageHeight * 200}%`,
  });

  return <div ref={overlayRef} className={`retouch-overlay ${samplingActive ? 'is-sampling' : ''}`} aria-label="修复画笔区域，按住 Alt 点击取样，然后拖动绘制" onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={cancel} onLostPointerCapture={cancel} onPointerLeave={() => { if (!draft.current) setCursor(null); }}>
    <svg className="retouch-paths" viewBox={`0 0 ${viewWidth} ${viewHeight}`} preserveAspectRatio="none" aria-hidden="true">
      {drawing ? <polyline points={drawing.points.map((point) => `${point.x * viewWidth},${point.y * viewHeight}`).join(' ')} fill="none" strokeWidth={drawing.radius * Math.min(viewWidth, viewHeight) * 2} stroke="rgba(130,182,231,.18)" strokeLinecap="round" strokeLinejoin="round" /> : null}
      {selected?.points[0] ? <line x1={selected.points[0].x * viewWidth} y1={selected.points[0].y * viewHeight} x2={selected.source.x * viewWidth} y2={selected.source.y * viewHeight} stroke="#ffffffaa" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" /> : null}
    </svg>
    {strokes.map((stroke, index) => stroke.points[0] ? <button key={stroke.id} className={`retouch-pin ${stroke.id === selectedId ? 'is-selected' : ''}`} style={{ left: `${stroke.points[0].x * 100}%`, top: `${stroke.points[0].y * 100}%` }} title={`${stroke.mode === 'heal' ? '修复' : '仿制'}笔触 ${index + 1}`} aria-label={`选择笔触 ${index + 1}`} onPointerDown={(event) => { if (event.altKey || samplingActive) return; event.stopPropagation(); event.preventDefault(); onSelect(stroke.id); }} onClick={(event) => { event.stopPropagation(); if (!event.altKey && !samplingActive) onSelect(stroke.id); }} /> : null)}
    {selected ? <span className="retouch-selected-source" style={brushStyle(selected.source, selected.radius)} aria-hidden="true" /> : null}
    {sourceCursor ? <span className="retouch-source-cross" style={{ left: `${sourceCursor.x * 100}%`, top: `${sourceCursor.y * 100}%` }} aria-hidden="true"><i /><i /></span> : null}
    {cursor ? <span className={`retouch-brush-cursor ${samplingActive ? 'sampling-cursor' : ''}`} style={brushStyle(cursor)} aria-hidden="true"><span style={{ inset: `${settings.feather / 2}%` }} /></span> : null}
  </div>;
}
