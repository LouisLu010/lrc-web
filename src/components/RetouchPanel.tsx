import { Crosshair, Trash2 } from 'lucide-react';
import { MAX_RETOUCH_STROKES, type RetouchBrushSettings, type RetouchPoint, type RetouchStroke } from '../lib/retouch';
import { Panel, Slider } from './Controls';
import './retouch.css';

export interface RetouchPanelProps {
  settings: RetouchBrushSettings;
  source: RetouchPoint | null;
  sampling: boolean;
  strokes: RetouchStroke[];
  selectedId: string | null;
  onSettings: (patch: Partial<RetouchBrushSettings>) => void;
  onSamplingChange: (sampling: boolean) => void;
  onSelect: (id: string | null) => void;
  onDelete: (id: string) => void;
  onClear: () => void;
}

export function RetouchPanel({ settings, source, sampling, strokes, selectedId, onSettings, onSamplingChange, onSelect, onDelete, onClear }: RetouchPanelProps) {
  const selected = strokes.find((stroke) => stroke.id === selectedId);
  return <Panel title="修复与仿制">
    <div className="retouch-mode segmented" role="group" aria-label="修复画笔模式">
      <button className={settings.mode === 'heal' ? 'active' : ''} aria-pressed={settings.mode === 'heal'} onClick={() => onSettings({ mode: 'heal' })}>修复</button>
      <button className={settings.mode === 'clone' ? 'active' : ''} aria-pressed={settings.mode === 'clone'} onClick={() => onSettings({ mode: 'clone' })}>仿制</button>
    </div>
    <p className="panel-note">{settings.mode === 'heal' ? '采样纹理并匹配目标周围的颜色与亮度。' : '从采样区域复制纹理与颜色。'}操作时显示原始画幅，完成后恢复裁剪与变换。</p>
    <Slider label="画笔半径" value={settings.radius * 100} min={0.5} max={25} step={0.1} reset={3.5} onChange={(value) => onSettings({ radius: value / 100 })} />
    <Slider label="画笔羽化" value={settings.feather} min={0} max={100} reset={65} onChange={(feather) => onSettings({ feather })} />
    <Slider label="画笔不透明度" value={settings.opacity} min={0} max={100} reset={100} onChange={(opacity) => onSettings({ opacity })} />
    <button className={`button retouch-sample-button ${sampling ? 'primary' : ''}`} aria-pressed={sampling} onClick={() => onSamplingChange(!sampling)}><Crosshair size={14} />{sampling ? '点击照片选择采样点' : source ? '重新选择采样点' : '选择采样点'}</button>
    <p className="panel-note">{sampling || !source ? '先在干净区域点击取样，再拖动覆盖要修复的位置。也可按住 Alt 点击取样。' : '拖动照片绘制笔触，松开后应用。按住 Alt 点击可重新取样。'}</p>
    <div className="retouch-stroke-heading"><span>笔触</span><span>{strokes.length} / {MAX_RETOUCH_STROKES}</span></div>
    <div className="retouch-stroke-list">
      {strokes.map((stroke, index) => <button key={stroke.id} className={`retouch-stroke-row ${selectedId === stroke.id ? 'selected' : ''}`} onClick={() => onSelect(stroke.id)} aria-pressed={selectedId === stroke.id}><span className="retouch-stroke-dot" />{stroke.mode === 'heal' ? '修复' : '仿制'}笔触 {index + 1}<small>{stroke.opacity}%</small></button>)}
      {!strokes.length ? <p className="panel-note">尚未添加笔触。</p> : null}
    </div>
    <div className="button-row retouch-delete-actions"><button className="button" disabled={!selected} onClick={() => { if (selected) onDelete(selected.id); }}><Trash2 size={13} />删除笔触</button><button className="button" disabled={!strokes.length} onClick={onClear}>清空笔触</button></div>
    {strokes.length >= MAX_RETOUCH_STROKES ? <p className="panel-note" role="status">已达到笔触上限，请删除不需要的笔触后继续。</p> : null}
  </Panel>;
}
