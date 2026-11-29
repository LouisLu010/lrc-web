import { useId, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { defaultColorGrading, type ColorGradeTone, type ColorGradingSettings } from '../lib/color-grading';
import type { EditIntent, EditPath } from '../lib/edit-intent';
import { Panel, Slider } from './Controls';
import './color-grading.css';

interface Props {
  value: ColorGradingSettings;
  onChange: (value: ColorGradingSettings, label: string, intent?: EditIntent) => void;
}

type ToneName = 'shadows' | 'midtones' | 'highlights' | 'global';
const TONES: { key: ToneName; label: string }[] = [
  { key: 'shadows', label: '阴影' },
  { key: 'midtones', label: '中间调' },
  { key: 'highlights', label: '高光' },
  { key: 'global', label: '全局' },
];

export function ColorGradingPanel({ value, onChange }: Props) {
  const [active, setActive] = useState<ToneName>('midtones');
  const dragPointer = useRef<number | null>(null);
  const instructionsId = useId();
  const tone = value[active];
  const name = TONES.find((item) => item.key === active)!.label;
  const angle = tone.hue * Math.PI / 180;
  const radius = Math.min(100, Math.max(0, tone.saturation)) * 0.46;
  const updateTone = (patch: Partial<ColorGradeTone>) => onChange({ ...value, [active]: { ...tone, ...patch } }, `色彩分级：${name}`, { kind: 'paths', paths: (Object.keys(patch) as (keyof ColorGradeTone)[]).map((key): EditPath => `colorGrading.${active}.${key}`) });
  const setWheelPoint = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - rect.left - rect.width / 2) / (rect.width * 0.46);
    const y = (event.clientY - rect.top - rect.height / 2) / (rect.height * 0.46);
    const distance = Math.hypot(x, y);
    const saturation = Math.round(Math.min(1, distance) * 100);
    if (distance < 0.02) updateTone({ saturation });
    else updateTone({ hue: Math.round((Math.atan2(y, x) * 180 / Math.PI + 360) % 360), saturation });
  };
  const onWheelKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 10 : 1;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      updateTone({ hue: (tone.hue + (event.key === 'ArrowRight' ? step : -step) + 360) % 360 });
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      updateTone({ saturation: Math.min(100, Math.max(0, tone.saturation + (event.key === 'ArrowUp' ? step : -step))) });
    } else if (event.key === 'Home') {
      event.preventDefault();
      updateTone({ saturation: 0 });
    }
  };

  return <Panel title="色彩分级" defaultOpen={false} action={<button className="text-button" aria-label="重置全部色彩分级" onClick={() => onChange(defaultColorGrading(), '重置色彩分级', { kind: 'paths', paths: ['colorGrading'] })}>重置</button>}>
    <div className="color-grading-panel">
      <div className="color-grading-tabs" role="group" aria-label="色彩分级区域">
        {TONES.map((item) => <button key={item.key} type="button" aria-pressed={active === item.key} className={active === item.key ? 'active' : ''} onClick={() => setActive(item.key)}>
          <span className={`grading-tone-icon ${item.key}`} aria-hidden="true" />{item.label}
          {value[item.key].saturation > 0 || value[item.key].luminance !== 0 ? <i className="grading-change-dot" aria-label="已调整" /> : null}
        </button>)}
      </div>
      <div className="grading-wheel-header"><span>{name}</span><button className="text-button" aria-label={`重置${name}分级`} onClick={() => updateTone({ hue: 0, saturation: 0, luminance: 0 })}>重置区域</button></div>
      <div className="grading-wheel-wrap">
        <div
          className="grading-color-wheel"
          role="group"
          aria-label={`${name}色轮`}
          aria-describedby={instructionsId}
          tabIndex={0}
          onKeyDown={onWheelKey}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.preventDefault();
            event.currentTarget.focus();
            event.currentTarget.setPointerCapture(event.pointerId);
            dragPointer.current = event.pointerId;
            setWheelPoint(event);
          }}
          onPointerMove={(event) => { if (dragPointer.current === event.pointerId) setWheelPoint(event); }}
          onPointerUp={(event) => {
            if (dragPointer.current !== event.pointerId) return;
            dragPointer.current = null;
            if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
          }}
          onPointerCancel={() => { dragPointer.current = null; }}
          onLostPointerCapture={() => { dragPointer.current = null; }}
        >
          <span className="grading-wheel-crosshair" aria-hidden="true" />
          <span className="grading-wheel-indicator" aria-hidden="true" style={{ left: `${50 + Math.cos(angle) * radius}%`, top: `${50 + Math.sin(angle) * radius}%`, background: `hsl(${tone.hue} ${tone.saturation}% 50%)` }} />
        </div>
      </div>
      <p id={instructionsId} className="grading-wheel-hint">拖动选色 · ← → 色相 · ↑ ↓ 饱和度</p>
      <Slider label={`${name}分级色相`} value={tone.hue} min={0} max={360} gradient="linear-gradient(90deg,#d97575,#d6c16b,#79b47c,#75babb,#7c91c4,#b37cac,#d97575)" onChange={(hue) => updateTone({ hue })} />
      <Slider label={`${name}分级饱和度`} value={tone.saturation} min={0} max={100} onChange={(saturation) => updateTone({ saturation })} />
      <Slider label={`${name}分级明亮度`} value={tone.luminance} onChange={(luminance) => updateTone({ luminance })} />
      <div className="grading-blend-controls">
        <Slider label="分级混合" value={value.blending} min={0} max={100} reset={50} onChange={(blending) => onChange({ ...value, blending }, '色彩分级：混合', { kind: 'paths', paths: ['colorGrading.blending'] })} />
        <Slider label="分级平衡" value={value.balance} onChange={(balance) => onChange({ ...value, balance }, '色彩分级：平衡', { kind: 'paths', paths: ['colorGrading.balance'] })} />
        <div className="grading-balance-legend" aria-hidden="true"><span>偏向阴影</span><span>偏向高光</span></div>
      </div>
    </div>
  </Panel>;
}
