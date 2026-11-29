import { useId, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { CurvePoint, EditSettings } from '../types';
import { addCurvePoint, defaultCurve, editableCurve, isNeutralCurve, MAX_CURVE_POINTS, moveCurvePoint, removeCurvePoint, type CurveChannel } from '../lib/tone-curves';
import { Slider } from './Controls';
import './tone-curves.css';

interface Props {
  points: CurvePoint[];
  channels: EditSettings['channelCurves'];
  onChange: (channel: CurveChannel, points: CurvePoint[], gesture: boolean) => void;
}
interface CurveDraft {
  channel: CurveChannel;
  basePoints: CurvePoint[];
  baseChannels: EditSettings['channelCurves'];
  points: CurvePoint[];
}
const CHANNELS = [
  { id: 'rgb', label: 'RGB', color: '#d2d2da' },
  { id: 'red', label: '红色', color: '#ef8a83' },
  { id: 'green', label: '绿色', color: '#8fcb95' },
  { id: 'blue', label: '蓝色', color: '#88b1f0' },
] as const;

export function ToneCurve({ points, channels, onChange }: Props) {
  const [channel, setChannel] = useState<CurveChannel>('rgb');
  const [selected, setSelected] = useState(2);
  const [draft, setDraft] = useState<CurveDraft | null>(null);
  const drag = useRef<(CurveDraft & { pointer: number; index: number }) | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const gradientId = useId(); const hintId = useId();
  const source = editableCurve(channel === 'rgb' ? points : channels[channel]);
  const isCurrent = (gesture: CurveDraft) => gesture.channel === channel && gesture.basePoints === points && gesture.baseChannels === channels;
  const visible = draft && isCurrent(draft) ? draft.points : source;
  const index = Math.max(0, Math.min(selected, visible.length - 1));
  const point = visible[index];
  const pointGap = index > 0 && index < visible.length - 1 ? Math.min(0.001, (visible[index + 1].x - visible[index - 1].x) / 4) : 0;
  const active = CHANNELS.find(item => item.id === channel)!;
  const updatePoint = (patch: Partial<CurvePoint>) => onChange(channel, moveCurvePoint(source, index, patch), false);
  const position = (event: PointerEvent<SVGSVGElement | SVGCircleElement>): CurvePoint => {
    const rect = svg.current!.getBoundingClientRect();
    return { x: (event.clientX - rect.left) / rect.width, y: 1 - (event.clientY - rect.top) / rect.height };
  };
  const cancel = () => {
    const gesture = drag.current; drag.current = null; setDraft(null);
    if (gesture && svg.current?.hasPointerCapture(gesture.pointer)) svg.current.releasePointerCapture(gesture.pointer);
  };
  const begin = (event: PointerEvent<SVGSVGElement | SVGCircleElement>, selectedIndex?: number) => {
    if (event.button !== 0 || !svg.current) return;
    if (drag.current) { if (isCurrent(drag.current)) return; cancel(); }
    event.preventDefault(); event.stopPropagation();
    if (selectedIndex === undefined && source.length >= MAX_CURVE_POINTS) return;
    const next = selectedIndex === undefined ? addCurvePoint(source, position(event)) : { points: source, index: selectedIndex };
    const gesture = { pointer: event.pointerId, channel, basePoints: points, baseChannels: channels, ...next };
    drag.current = gesture;
    setSelected(next.index); setDraft(gesture);
    svg.current.focus(); svg.current.setPointerCapture(event.pointerId);
  };
  const move = (event: PointerEvent<SVGSVGElement>) => {
    if (drag.current?.pointer !== event.pointerId) return;
    if (!isCurrent(drag.current)) { cancel(); return; }
    const gesture = { ...drag.current, points: moveCurvePoint(drag.current.points, drag.current.index, position(event)) };
    drag.current = gesture; setDraft(gesture);
  };
  const finish = (event: PointerEvent<SVGSVGElement>, commit: boolean) => {
    if (drag.current?.pointer !== event.pointerId) return;
    const gesture = drag.current; cancel();
    const changed = gesture.points.length !== source.length || gesture.points.some((point, index) => point.x !== source[index].x || point.y !== source[index].y);
    if (commit && isCurrent(gesture) && changed) onChange(gesture.channel, gesture.points, true);
  };
  const remove = (selectedIndex = index) => {
    if (selectedIndex <= 0 || selectedIndex >= source.length - 1) return;
    onChange(channel, removeCurvePoint(source, selectedIndex), true);
    setSelected(Math.min(selectedIndex, source.length - 2));
  };
  const keyPoint = (event: KeyboardEvent<SVGElement>, selectedIndex = index) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z' && drag.current) {
      event.preventDefault(); event.stopPropagation(); cancel(); return;
    }
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'Delete', 'Backspace', 'Escape'].includes(event.key)) return;
    event.preventDefault(); event.stopPropagation();
    if (event.key === 'Escape') { cancel(); return; }
    if (drag.current) return;
    if (event.key === 'Delete' || event.key === 'Backspace') { remove(selectedIndex); return; }
    const point = source[selectedIndex]; const step = (event.shiftKey ? 10 : 1) / 255;
    const patch = event.key === 'Home' ? { y: point.x } : event.key === 'ArrowLeft' || event.key === 'ArrowRight' ? { x: point.x + (event.key === 'ArrowRight' ? step : -step) } : { y: point.y + (event.key === 'ArrowUp' ? step : -step) };
    onChange(channel, moveCurvePoint(source, selectedIndex, patch), false);
  };
  return <div className="tone-curve">
    <div className="curve-channel-tabs" role="group" aria-label="曲线通道">
      {CHANNELS.map(item => <button key={item.id} type="button" aria-label={`${item.label}曲线通道`} aria-pressed={channel === item.id} onClick={() => { cancel(); setSelected(2); setChannel(item.id); }}>
        <span className="curve-channel-dot" style={{ background: item.color }} />{item.label}
        {!isNeutralCurve(item.id === 'rgb' ? points : channels[item.id]) && <i className="curve-adjusted-dot" aria-label="已调整" />}
      </button>)}
    </div>
    <svg ref={svg} viewBox="0 0 240 160" role="group" aria-label={`${active.label}曲线编辑器`} aria-describedby={hintId} tabIndex={0}
      onPointerDown={event => begin(event)} onPointerMove={move} onPointerUp={event => finish(event, true)} onPointerCancel={event => finish(event, false)} onLostPointerCapture={cancel} onKeyDown={event => keyPoint(event)}>
      <defs><linearGradient id={gradientId} x1="0" y1="1" x2="1" y2="0"><stop stopColor="#171719" /><stop offset="1" stopColor="#333337" /></linearGradient></defs>
      <rect width="240" height="160" fill={`url(#${gradientId})`} />
      {[0.25, 0.5, 0.75].map(value => <g key={value} stroke="#ffffff10"><line x1={value * 240} x2={value * 240} y1="0" y2="160" /><line y1={value * 160} y2={value * 160} x1="0" x2="240" /></g>)}
      <line x1="0" y1="160" x2="240" y2="0" stroke="#ffffff22" strokeDasharray="3 4" />
      <polyline points={visible.map(point => `${point.x * 240},${(1 - point.y) * 160}`).join(' ')} fill="none" stroke={active.color} strokeWidth="1.7" />
      {visible.map((point, pointIndex) => <circle key={pointIndex} cx={point.x * 240} cy={(1 - point.y) * 160} r={index === pointIndex ? 5 : 4} fill={index === pointIndex ? '#fff' : active.color} stroke="#222" strokeWidth="1.5"
        role="button" tabIndex={0} aria-label={`${active.label}曲线控制点 ${pointIndex + 1}`} aria-pressed={index === pointIndex}
        onFocus={() => setSelected(pointIndex)} onPointerDown={event => begin(event, pointIndex)} onKeyDown={event => keyPoint(event, pointIndex)} />)}
    </svg>
    <div className="curve-controls"><span>{active.label} 点曲线 · {isNeutralCurve(visible) ? '线性' : '自定义'}</span><button type="button" aria-label={`重置${active.label}曲线`} onClick={() => { setSelected(2); onChange(channel, defaultCurve(), true); }}>重置曲线</button></div>
    <div className="curve-point-actions">
      <label>控制点<select aria-label="选择曲线控制点" value={index} onChange={event => setSelected(Number(event.target.value))}>{visible.map((_, index) => <option key={index} value={index}>{index + 1}</option>)}</select></label>
      <button type="button" className="button" disabled={source.length >= MAX_CURVE_POINTS} onClick={() => { const next = addCurvePoint(source); setSelected(next.index); onChange(channel, next.points, true); }}>添加点</button>
      <button type="button" className="button" disabled={index === 0 || index === source.length - 1} onClick={() => remove()}>删除点</button>
    </div>
    {index > 0 && index < visible.length - 1 ? <Slider key={`${channel}-${index}-x`} label="曲线输入" value={point.x * 100} min={(visible[index - 1].x + pointGap) * 100} max={(visible[index + 1].x - pointGap) * 100} step={0.1} reset={point.y * 100} onChange={value => updatePoint({ x: value / 100 })} /> : <p className="curve-endpoint">输入端点：{index === 0 ? 0 : 100}%（固定）</p>}
    <Slider key={`${channel}-${index}-y`} label="曲线输出" value={point.y * 100} min={0} max={100} step={0.1} reset={point.x * 100} onChange={value => updatePoint({ y: value / 100 })} />
    <p id={hintId} className="curve-hint">点击添加 · 拖动控制点 · 方向键微调 · Delete 删除中间点</p>
  </div>;
}
