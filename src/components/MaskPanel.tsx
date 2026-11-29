import { Brush, CircleDashed, Minus, Plus, Trash2 } from 'lucide-react';
import type { LocalMask } from '../types';
import { createLocalMask, DEFAULT_MASK_BRUSH, MAX_LOCAL_MASKS, MAX_MASK_STROKES } from '../lib/local-masks';
import { applyLocalMaskChange, type LocalEditIntent, type LocalMaskChange } from '../lib/local-edit-intent';
import { Panel, Slider } from './Controls';
import './local-masks.css';

interface Props { masks: LocalMask[]; selectedId: string | null; onSelect: (id: string | null) => void; onChange: (masks: LocalMask[], label: string, intent?: LocalEditIntent) => void }
const names: Record<LocalMask['type'], string> = { radial: '径向', linear: '线性', brush: '画笔', luminance: '亮度范围', color: '颜色范围' };
const hex = (color: number[]) => `#${color.map(channel => Math.round(channel).toString(16).padStart(2, '0')).join('')}`;

export function MaskPanel({ masks, selectedId, onSelect, onChange }: Props) {
  const selected = masks.find(mask => mask.id === selectedId);
  const update = (change: LocalMaskChange, label = '局部蒙版') => {
    if (selected) onChange(masks.map(mask => mask.id === selectedId ? applyLocalMaskChange(mask, change) : mask), label, { kind: 'mask-update', source: selected, change });
  };
  const add = (type: LocalMask['type']) => { const mask = createLocalMask(type); onChange([...masks, mask], `创建${names[type]}蒙版`, { kind: 'mask-add', mask }); onSelect(mask.id); };
  const brush = { ...DEFAULT_MASK_BRUSH, ...selected?.brush };
  const luminance = selected?.luminanceRange ?? { min: 40, max: 100, smoothness: 20 };
  const color = selected?.colorRange ?? { color: [160, 100, 60] as [number, number, number], tolerance: 25, smoothness: 30 };
  return <Panel title="局部蒙版">
    <div className="local-mask-create" role="group" aria-label="创建蒙版">
      {(Object.keys(names) as LocalMask['type'][]).map(type => <button className="button" key={type} onClick={() => add(type)} disabled={masks.length >= MAX_LOCAL_MASKS}><Plus size={12} />{names[type]}</button>)}
    </div>
    <div className="local-mask-list">
      {masks.map((mask, index) => <div className={`mask-row ${mask.id === selectedId ? 'selected' : ''}`} key={mask.id}>
        <button aria-pressed={mask.id === selectedId} onClick={() => onSelect(mask.id)}>{mask.type === 'brush' ? <Brush size={14} /> : <CircleDashed size={14} />}{names[mask.type]}蒙版 {index + 1}</button>
        <button className="icon-button" aria-label={`删除蒙版 ${index + 1}`} onClick={() => { onChange(masks.filter(item => item.id !== mask.id), '删除蒙版', { kind: 'mask-remove', id: mask.id }); if (selectedId === mask.id) onSelect(null); }}><Trash2 size={13} /></button>
      </div>)}
    </div>
    {!selected ? <p className="panel-note">创建或选择蒙版，只调整照片的指定区域。</p> : <>
      <label className="checkbox-field"><input type="checkbox" checked={selected.enabled !== false} onChange={event => update({ enabled: event.target.checked }, '启用蒙版')} />启用蒙版</label>
      {selected.coordinateSpace !== 'original' && <p className="panel-note">此旧蒙版沿用裁剪后的画面坐标。新建蒙版会固定在原图上。</p>}
      {selected.type === 'brush' ? <>
        <p className="panel-note">在照片上拖动画笔。按住 Alt 临时擦除，松开后保存一笔；Esc 取消当前笔触。</p>
        <div className="local-mask-modes" role="group" aria-label="蒙版画笔模式"><button className={brush.mode === 'paint' ? 'active' : ''} aria-pressed={brush.mode === 'paint'} onClick={() => update({ brush: { mode: 'paint' } }, '蒙版画笔模式')}><Brush size={13} />涂抹</button><button className={brush.mode === 'erase' ? 'active' : ''} aria-pressed={brush.mode === 'erase'} onClick={() => update({ brush: { mode: 'erase' } }, '蒙版画笔模式')}><Minus size={13} />擦除</button></div>
        <Slider label="蒙版画笔半径" value={brush.radius * 100} min={0.5} max={50} step={0.5} reset={5} onChange={radius => update({ brush: { radius: radius / 100 } }, '蒙版画笔设置')} />
        <Slider label="蒙版画笔羽化" value={brush.feather} min={0} max={100} reset={70} onChange={feather => update({ brush: { feather } }, '蒙版画笔设置')} />
        <Slider label="蒙版画笔不透明度" value={brush.opacity} min={0} max={100} reset={100} onChange={opacity => update({ brush: { opacity } }, '蒙版画笔设置')} />
        <div className="local-mask-stroke-summary"><span>笔触 {selected.strokes?.length ?? 0} / {MAX_MASK_STROKES}</span><button className="text-button" onClick={() => update({ strokes: [] }, '清空蒙版笔触')}>清空笔触</button></div>
      </> : selected.type === 'radial' || selected.type === 'linear' ? <>
        <p className="panel-note">{selected.type === 'radial' ? '拖动照片绘制椭圆，拖动中心移动位置；可用滑块调整宽高、角度与羽化。' : '从选中一侧向未选中一侧拖动，设置渐变的方向和过渡宽度；拖动中心移动位置。'}</p>
        <Slider label={selected.type === 'radial' ? '蒙版横向半径' : '渐变半宽'} value={selected.radius * 100} min={0.5} max={100} step={0.5} reset={30} onChange={radius => update({ radius: radius / 100 }, '蒙版范围')} />
        {selected.type === 'radial' && <><Slider label="蒙版纵向半径" value={(selected.radiusY ?? selected.radius) * 100} min={0.5} max={100} step={0.5} reset={30} onChange={radiusY => update({ radiusY: radiusY / 100 }, '蒙版范围')} /><Slider label="蒙版羽化" value={selected.feather ?? 100} min={0} max={100} reset={70} onChange={feather => update({ feather }, '蒙版羽化')} /></>}
        <Slider label="蒙版角度" value={selected.angle ?? 0} min={-180} max={180} step={1} onChange={angle => update({ angle }, '旋转蒙版')} />
      </> : selected.type === 'luminance' ? <>
        <p className="panel-note">根据调整前的像素亮度选取范围。0 为黑色，100 为白色。</p>
        <Slider label="亮度下限" value={luminance.min} min={0} max={100} onChange={min => update({ luminanceRange: { min } }, '亮度范围')} />
        <Slider label="亮度上限" value={luminance.max} min={0} max={100} reset={100} onChange={max => update({ luminanceRange: { max } }, '亮度范围')} />
        <Slider label="亮度过渡" value={luminance.smoothness} min={0} max={100} reset={20} onChange={smoothness => update({ luminanceRange: { smoothness } }, '亮度范围')} />
      </> : <>
        <p className="panel-note">点击照片按原图颜色取样，或使用颜色选择器。容差和过渡决定选中哪些相近颜色。</p>
        <label className="local-mask-color">采样颜色<input type="color" aria-label="蒙版采样颜色" value={hex(color.color)} onChange={event => { const value = event.target.value; update({ colorRange: { color: [parseInt(value.slice(1, 3), 16), parseInt(value.slice(3, 5), 16), parseInt(value.slice(5, 7), 16)] } }, '颜色取样'); }} /></label>
        <Slider label="颜色容差" value={color.tolerance} min={0} max={100} reset={25} onChange={tolerance => update({ colorRange: { tolerance } }, '颜色范围')} />
        <Slider label="颜色过渡" value={color.smoothness} min={0} max={100} reset={30} onChange={smoothness => update({ colorRange: { smoothness } }, '颜色范围')} />
      </>}
      <div className="slider-divider" />
      <Slider label="局部曝光" value={selected.exposure} min={-5} max={5} step={0.05} onChange={exposure => update({ exposure }, '局部曝光')} />
      <Slider label="局部色温" value={selected.temperature} onChange={temperature => update({ temperature }, '局部色温')} />
      <Slider label="局部饱和度" value={selected.saturation} onChange={saturation => update({ saturation }, '局部饱和度')} />
      <label className="checkbox-field"><input type="checkbox" checked={selected.inverted} onChange={event => update({ inverted: event.target.checked }, '反转蒙版')} />反转蒙版</label>
    </>}
  </Panel>;
}
