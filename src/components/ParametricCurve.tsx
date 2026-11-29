import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { defaultParametricCurve, isNeutralParametricCurve, moveParametricSplit, normalizeParametricCurve, parametricCurveLookup, type ParametricCurve as Settings } from '../lib/parametric-curve';
import type { EditIntent } from '../lib/edit-intent';
import { Slider } from './Controls';
import './parametric-curve.css';

interface Props {
  settings: Settings;
  onChange: (settings: Settings, label: string, intent?: EditIntent) => void;
}
type Region = 'shadows' | 'darks' | 'lights' | 'highlights';
type Split = 'shadowSplit' | 'midtoneSplit' | 'highlightSplit';
const REGIONS = [
  { id: 'shadows', label: '阴影' }, { id: 'darks', label: '暗调' },
  { id: 'lights', label: '亮调' }, { id: 'highlights', label: '高光' },
] as const;
const SPLITS = [
  { id: 'shadowSplit', label: '阴影分界' }, { id: 'midtoneSplit', label: '中间调分界' }, { id: 'highlightSplit', label: '高光分界' },
] as const;
interface Draft {
  base: Settings;
  value: Settings;
  pointer: number;
  element: SVGSVGElement;
  region?: Region;
  split?: Split;
  startY: number;
  startValue: number;
  requestedValue: number;
}

export function ParametricCurve({ settings, onChange }: Props) {
  const source = useMemo(() => normalizeParametricCurve(settings), [settings]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [region, setRegion] = useState<Region>('lights');
  const drag = useRef<Draft | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const hintId = useId();
  const gradientId = useId();
  const visible = draft?.base === settings ? draft.value : source;
  const lookup = useMemo(() => parametricCurveLookup(visible), [visible]);
  const boundaries = [0, visible.shadowSplit, visible.midtoneSplit, visible.highlightSplit, 100];
  const release = () => {
    const gesture = drag.current; drag.current = null;
    if (gesture?.element.hasPointerCapture?.(gesture.pointer)) gesture.element.releasePointerCapture(gesture.pointer);
  };
  const cancel = () => { release(); setDraft(null); };
  useEffect(() => { release(); setDraft(null); return release; }, [settings]);

  const position = (event: PointerEvent<SVGElement>) => {
    const box = svg.current!.getBoundingClientRect();
    return { x: Math.min(100, Math.max(0, (event.clientX - box.left) / Math.max(1, box.width) * 100)), y: (event.clientY - box.top) / Math.max(1, box.height) * 180 };
  };
  const begin = (event: PointerEvent<SVGElement>, targetRegion?: Region, split?: Split) => {
    if (event.button !== 0 || !svg.current || drag.current) return;
    event.preventDefault(); event.stopPropagation();
    const point = position(event);
    if (!split && point.y > 160) return;
    const index = point.x < source.shadowSplit ? 0 : point.x < source.midtoneSplit ? 1 : point.x < source.highlightSplit ? 2 : 3;
    const nextRegion = targetRegion ?? REGIONS[index].id;
    const startValue = source[split ?? nextRegion];
    const gesture: Draft = { base: settings, value: source, pointer: event.pointerId, element: svg.current, startY: point.y, startValue, requestedValue: startValue, ...(split ? { split } : { region: nextRegion }) };
    if (!split) setRegion(nextRegion);
    drag.current = gesture; setDraft(gesture);
    event.currentTarget.focus(); svg.current.setPointerCapture(event.pointerId);
  };
  const move = (event: PointerEvent<SVGSVGElement>) => {
    const gesture = drag.current;
    if (!gesture || gesture.pointer !== event.pointerId) return;
    if (gesture.base !== settings) { cancel(); return; }
    event.preventDefault();
    const point = position(event);
    const requestedValue = gesture.split ? Math.round(point.x) : Math.round(gesture.startValue + (gesture.startY - point.y) / 160 * 200);
    const value = gesture.split ? moveParametricSplit(gesture.value, gesture.split, requestedValue) : normalizeParametricCurve({ ...gesture.value, [gesture.region!]: requestedValue });
    const next = { ...gesture, value, requestedValue }; drag.current = next; setDraft(next);
  };
  const finish = (event: PointerEvent<SVGSVGElement>, commit: boolean) => {
    const gesture = drag.current;
    if (!gesture || gesture.pointer !== event.pointerId) return;
    cancel();
    if (commit && gesture.base === settings && gesture.requestedValue !== gesture.startValue) onChange(gesture.value, '绘制参数曲线', gesture.split ? { kind: 'parametricSplit', split: gesture.split, value: gesture.requestedValue } : { kind: 'paths', paths: [`parametricCurve.${gesture.region!}`] });
  };
  const changeRegion = (id: Region, value: number) => {
    cancel(); setRegion(id);
    onChange(normalizeParametricCurve({ ...source, [id]: value }), `参数曲线：${REGIONS.find(item => item.id === id)!.label}`, { kind: 'paths', paths: [`parametricCurve.${id}`] });
  };
  const changeSplit = (id: Split, value: number) => {
    cancel(); onChange(moveParametricSplit(source, id, value), `参数曲线：${SPLITS.find(item => item.id === id)!.label}`, { kind: 'parametricSplit', split: id, value });
  };
  const handleKey = (event: KeyboardEvent<SVGElement>, targetRegion = region, split?: Split) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z' && drag.current) {
      event.preventDefault(); event.stopPropagation(); cancel(); return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'Escape'].includes(event.key)) return;
    event.preventDefault(); event.stopPropagation();
    if (event.key === 'Escape') { cancel(); return; }
    if (drag.current) return;
    const direction = event.key === 'ArrowRight' || event.key === 'ArrowUp' ? 1 : -1;
    const step = event.shiftKey ? 10 : 1;
    if (split) changeSplit(split, event.key === 'Home' ? defaultParametricCurve()[split] : event.key === 'End' ? 99 : source[split] + direction * step);
    else changeRegion(targetRegion, event.key === 'Home' ? 0 : event.key === 'End' ? 100 : source[targetRegion] + direction * step);
  };
  const splitRange = (id: Split) => id === 'shadowSplit' ? { min: 1, max: visible.midtoneSplit - 1 } : id === 'midtoneSplit' ? { min: visible.shadowSplit + 1, max: visible.highlightSplit - 1 } : { min: visible.midtoneSplit + 1, max: 99 };

  return <div className="parametric-curve">
    <svg ref={svg} className="parametric-curve-editor" viewBox="0 0 240 180" role="group" aria-label="参数曲线编辑器" aria-describedby={hintId} tabIndex={0} onPointerDown={event => begin(event)} onPointerMove={move} onPointerUp={event => finish(event, true)} onPointerCancel={event => finish(event, false)} onLostPointerCapture={cancel} onKeyDown={event => handleKey(event)}>
      <defs><linearGradient id={gradientId} x1="0" y1="1" x2="1" y2="0"><stop stopColor="#171719" /><stop offset="1" stopColor="#333337" /></linearGradient></defs>
      <rect width="240" height="160" fill={`url(#${gradientId})`} />
      {REGIONS.map((item, index) => <rect key={item.id} className={`parametric-region ${region === item.id ? 'is-selected' : ''}`} x={boundaries[index] * 2.4} y="0" width={(boundaries[index + 1] - boundaries[index]) * 2.4} height="160" role="slider" tabIndex={0} aria-label={`参数曲线${item.label}区域`} aria-valuenow={visible[item.id]} aria-valuemin={-100} aria-valuemax={100} onFocus={() => setRegion(item.id)} onPointerDown={event => begin(event, item.id)} onKeyDown={event => handleKey(event, item.id)} />)}
      <g pointerEvents="none">{[0.25, 0.5, 0.75].map(value => <g key={value} stroke="#ffffff10"><line x1={value * 240} x2={value * 240} y1="0" y2="160" /><line y1={value * 160} y2={value * 160} x1="0" x2="240" /></g>)}<line x1="0" y1="160" x2="240" y2="0" stroke="#ffffff22" strokeDasharray="3 4" /><polyline points={Array.from(lookup, (value, index) => `${index / 255 * 240},${(1 - value) * 160}`).join(' ')} fill="none" stroke="#d2dce5" strokeWidth="1.7" />{SPLITS.map(item => <line key={item.id} x1={visible[item.id] * 2.4} x2={visible[item.id] * 2.4} y1="0" y2="160" stroke="#9cbbd44d" strokeDasharray="2 4" />)}</g>
      <rect y="160" width="240" height="20" fill="#151518" />
      {SPLITS.map(item => <g key={item.id} className="parametric-split-handle" role="slider" tabIndex={0} aria-label={`参数曲线${item.label}手柄`} aria-valuenow={visible[item.id]} aria-valuemin={splitRange(item.id).min} aria-valuemax={splitRange(item.id).max} data-testid={`parametric-split-${item.id}`} transform={`translate(${visible[item.id] * 2.4}, 160)`} onPointerDown={event => begin(event, undefined, item.id)} onKeyDown={event => handleKey(event, region, item.id)}><rect x="-12" y="0" width="24" height="20" fill="transparent" /><path d="M 0 1 L -5 8 L -5 13 L 5 13 L 5 8 Z" /></g>)}
    </svg>
    <div className="parametric-curve-status"><span>{REGIONS.find(item => item.id === region)!.label} {visible[region] > 0 ? '+' : ''}{visible[region]} · {isNeutralParametricCurve(visible) ? '线性' : '自定义'}</span><button type="button" aria-label="重置参数曲线" onClick={() => { cancel(); onChange(defaultParametricCurve(), '绘制参数曲线', { kind: 'paths', paths: ['parametricCurve'] }); }}>重置</button></div>
    <div className="parametric-region-sliders">{[...REGIONS].reverse().map(item => <Slider key={item.id} label={`参数曲线${item.label}`} value={visible[item.id]} min={-100} max={100} onChange={value => changeRegion(item.id, value)} />)}</div>
    <div className="parametric-split-sliders"><p>色调区域分界</p>{SPLITS.map(item => <Slider key={item.id} label={`参数曲线${item.label}`} value={visible[item.id]} {...splitRange(item.id)} reset={defaultParametricCurve()[item.id]} onChange={value => changeSplit(item.id, value)} />)}</div>
    <p id={hintId} className="parametric-curve-hint">上下拖动调整区域 · 拖动底部手柄改变分界 · 方向键微调 · Esc 取消拖动</p>
  </div>;
}
