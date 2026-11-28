import { useRef, useState } from 'react';
import type { CurvePoint } from '../types';
import { Slider } from './Controls';

export function ToneCurve({ points, onChange }: { points: CurvePoint[]; onChange: (points: CurvePoint[]) => void }) {
  const [selected, setSelected] = useState(2);
  const dragging = useRef<number | null>(null);
  const setPoint = (index: number, y: number) => onChange(points.map((point, i) => i === index ? { ...point, y: Math.min(1, Math.max(0, y)) } : point));
  return <div className="tone-curve">
    <svg viewBox="0 0 240 160" role="img" aria-label="色调曲线，拖动控制点调整" onPointerMove={(event) => { if (dragging.current === null) return; const rect = event.currentTarget.getBoundingClientRect(); setPoint(dragging.current, 1 - (event.clientY - rect.top) / rect.height); }} onPointerUp={() => { dragging.current = null; }} onPointerCancel={() => { dragging.current = null; }}>
      <defs><linearGradient id="curve-bg" x1="0" y1="1" x2="1" y2="0"><stop stopColor="#171719" /><stop offset="1" stopColor="#333337" /></linearGradient></defs>
      <rect width="240" height="160" fill="url(#curve-bg)" />
      {[0.25, 0.5, 0.75].map((value) => <g key={value} stroke="#ffffff10"><line x1={value * 240} x2={value * 240} y1="0" y2="160" /><line y1={value * 160} y2={value * 160} x1="0" x2="240" /></g>)}
      <line x1="0" y1="160" x2="240" y2="0" stroke="#ffffff22" strokeDasharray="3 4" />
      <polyline points={points.map((point) => `${point.x * 240},${(1 - point.y) * 160}`).join(' ')} fill="none" stroke="#d2d2da" strokeWidth="1.7" />
      {points.map((point, index) => <circle key={index} cx={point.x * 240} cy={(1 - point.y) * 160} r={selected === index ? 4.5 : 3} fill={selected === index ? '#9ccafa' : '#b1b1ba'} stroke="#222" onPointerDown={(event) => { event.currentTarget.parentElement?.setPointerCapture(event.pointerId); setSelected(index); dragging.current = index; event.preventDefault(); }} />)}
    </svg>
    <div className="curve-controls"><span>点曲线 · 自定义</span><button onClick={() => onChange(points.map(p => ({ ...p, y: p.x })))}>重置曲线</button></div>
    <Slider label={`曲线控制点 ${selected + 1}`} value={Math.round(points[selected].y * 100)} min={0} max={100} reset={points[selected].x * 100} onChange={(value) => setPoint(selected, value / 100)} />
  </div>;
}
