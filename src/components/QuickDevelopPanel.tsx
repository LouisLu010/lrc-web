import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, RotateCcw, WandSparkles } from 'lucide-react';
import type { Photo, Preset } from '../types';
import { QUICK_DEVELOP_LABELS, type QuickDevelopAction, type QuickDevelopField } from '../lib/quick-develop';
import { Panel } from './Controls';
import './quick-develop.css';

interface Props {
  photo: Photo | null;
  targetCount: number;
  disabled: boolean;
  onAction: (action: QuickDevelopAction) => void;
  onAuto: () => void;
  presets: Preset[];
  onPreset: (preset: Preset) => void;
}

const GROUPS: { name: string; fields: readonly QuickDevelopField[] }[] = [
  { name: '白平衡', fields: ['temperature', 'tint'] },
  { name: '色调', fields: ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks'] },
  { name: '偏好', fields: ['clarity', 'vibrance', 'saturation'] },
];
const STEPS = [
  { direction: -1, size: 'large', label: '大幅减少', Icon: ChevronsLeft },
  { direction: -1, size: 'small', label: '小幅减少', Icon: ChevronLeft },
  { direction: 1, size: 'small', label: '小幅增加', Icon: ChevronRight },
  { direction: 1, size: 'large', label: '大幅增加', Icon: ChevronsRight },
] as const;

export function QuickDevelopPanel({ photo, targetCount, disabled, onAction, onAuto, presets, onPreset }: Props) {
  const unavailable = disabled || !photo || targetCount < 1;
  const options = presets.map((preset, index) => ({ preset, value: `preset-${index}` }));
  const groups = new Map<string, typeof options>();
  for (const option of options) {
    const group = groups.get(option.preset.group) ?? [];
    group.push(option); groups.set(option.preset.group, group);
  }

  return <Panel title="快速修改照片" action={
    <button type="button" className="text-button" disabled={unavailable} onClick={onAuto} title="分别自动调整每张所选照片"><WandSparkles size={12} />自动</button>
  }>
    <div className="quick-develop">
      <p className="quick-develop-targets" role="status">将调整 {targetCount} 张照片</p>
      <p className="panel-note quick-develop-hint">相对调整各张照片，Shift 点击减半</p>
      <label className="quick-develop-preset">预设
        <select aria-label="快速修改预设" value="" disabled={unavailable || !presets.length} onChange={event => {
          const preset = options.find(item => item.value === event.currentTarget.value)?.preset;
          event.currentTarget.value = '';
          if (!unavailable && preset) onPreset(preset);
        }}>
          <option value="">{presets.length ? '选择并应用预设…' : '暂无可用预设'}</option>
          {[...groups].map(([name, items]) => <optgroup key={name} label={name}>{items.map(({ preset, value }) => <option key={value} value={value}>{preset.name}</option>)}</optgroup>)}
        </select>
      </label>
      <div className="treatment-row"><span className="muted">处理方式</span><div className="segmented" role="group" aria-label="快速修改处理方式">
        <button type="button" disabled={unavailable} aria-pressed={targetCount === 1 && photo ? !photo.edits.monochrome : undefined} className={targetCount === 1 && photo && !photo.edits.monochrome ? 'active' : ''} onClick={() => onAction({ kind: 'treatment', monochrome: false })}>彩色</button>
        <button type="button" disabled={unavailable} aria-pressed={targetCount === 1 && photo ? photo.edits.monochrome : undefined} className={targetCount === 1 && photo?.edits.monochrome ? 'active' : ''} onClick={() => onAction({ kind: 'treatment', monochrome: true })}>黑白</button>
      </div></div>
      {GROUPS.map(group => <div className="quick-develop-section" key={group.name}>
        <div className="section-label"><span>{group.name}</span></div>
        {group.fields.map(field => <div className="quick-develop-row" key={field}>
          <button type="button" className="quick-develop-label" disabled={unavailable} aria-label={`快速重置${QUICK_DEVELOP_LABELS[field]}`} title={`将所选照片的${QUICK_DEVELOP_LABELS[field]}重置为默认值`} onClick={() => onAction({ kind: 'reset-field', field })}>{QUICK_DEVELOP_LABELS[field]}</button>
          <div className="quick-develop-steps" role="group" aria-label={`${QUICK_DEVELOP_LABELS[field]}相对调整`}>
            {STEPS.map(({ direction, size, label, Icon }) => {
              const step = field === 'exposure' ? size === 'small' ? '1/3 档' : '1 档' : size === 'small' ? '5' : '20';
              return <button key={`${direction}:${size}`} type="button" className="button compact" disabled={unavailable}
                aria-label={`${QUICK_DEVELOP_LABELS[field]}${label}，Shift 点击减半`} title={`${QUICK_DEVELOP_LABELS[field]}${label} ${step}；Shift 点击减半`}
                onClick={event => onAction({ kind: 'increment', field, direction, size, fine: event.shiftKey })}>
                <Icon size={14} aria-hidden="true" />
              </button>;
            })}
          </div>
        </div>)}
      </div>)}
      <p className="panel-note quick-develop-reset-hint">单击参数名称可将该参数归零。</p>
      <button type="button" className="button quick-develop-reset" disabled={unavailable} onClick={() => onAction({ kind: 'reset-all' })}><RotateCcw size={12} />重置全部调整</button>
    </div>
  </Panel>;
}
