import { useState } from 'react';
import { SlidersHorizontal, Crop, CircleDashed, RotateCcw, RotateCw, FlipHorizontal2, Plus, Trash2, WandSparkles, Flag, X, Bandage } from 'lucide-react';
import type { ColorLabel, EditSettings, HistogramData, HslChannel, LocalMask, Photo, PhotoRecord } from '../types';
import { defaultEdits, HSL_CHANNELS } from '../lib/defaults';
import { formatBytes } from '../lib/library';
import { Histogram } from './Histogram';
import { Panel, Rating, Slider } from './Controls';
import { ToneCurve } from './ToneCurve';
import { ColorGradingPanel } from './ColorGradingPanel';
import { TransformPanel } from './TransformPanel';
import { RetouchPanel } from './RetouchPanel';
import type { RetouchBrushSettings, RetouchPoint } from '../lib/retouch';

export type EditTool = 'adjust' | 'crop' | 'mask' | 'retouch';
export const COLOR_LABELS: { value: ColorLabel; name: string; color: string }[] = [
  { value: 'red', name: '红色', color: '#d87370' }, { value: 'yellow', name: '黄色', color: '#d9bb68' },
  { value: 'green', name: '绿色', color: '#83ab82' }, { value: 'blue', name: '蓝色', color: '#6c9fd0' },
  { value: 'purple', name: '紫色', color: '#ad8acc' },
];
const CHANNEL_NAMES = ['红', '橙', '黄', '绿', '青', '蓝', '紫', '洋红'];
const CHANNEL_COLORS = ['#dc6c62', '#dda46d', '#dcc96b', '#7db079', '#77b9b7', '#6f9ad0', '#a18acb', '#c682b7'];

interface Props {
  photo: Photo | null;
  histogram: HistogramData | null;
  tool: EditTool;
  onTool: (tool: EditTool) => void;
  onEdit: (patch: Partial<EditSettings>, label: string) => void;
  onMetadata: (patch: Partial<PhotoRecord>) => void;
  onAuto: () => void;
  onReset: () => void;
  onCopy: () => void;
  onPaste: () => void;
  hasCopied: boolean;
  maskId: string | null;
  onMask: (id: string | null) => void;
  cropRatio: number;
  onCropRatio: (ratio: number) => void;
  onCropReset: () => void;
  library: boolean;
  retouchBrush: RetouchBrushSettings;
  onRetouchBrush: (patch: Partial<RetouchBrushSettings>) => void;
  retouchSource: RetouchPoint | null;
  retouchSampling: boolean;
  onRetouchSampling: (value: boolean) => void;
  retouchId: string | null;
  onRetouchSelect: (id: string | null) => void;
}

export function Inspector({ photo, histogram, tool, onTool, onEdit, onMetadata, onAuto, onReset, onCopy, onPaste, hasCopied, maskId, onMask, cropRatio, onCropRatio, onCropReset, library, retouchBrush, onRetouchBrush, retouchSource, retouchSampling, onRetouchSampling, retouchId, onRetouchSelect }: Props) {
  const [hslChannel, setHslChannel] = useState<HslChannel>('orange');
  const edits = photo?.edits ?? defaultEdits();
  const editNumber = (key: keyof EditSettings, label: string) => (value: number) => onEdit({ [key]: value }, label);
  const activeMask = edits.masks.find((mask) => mask.id === maskId);
  const updateMask = (patch: Partial<LocalMask>) => onEdit({ masks: edits.masks.map((mask) => mask.id === maskId ? { ...mask, ...patch } : mask) }, '局部蒙版');
  const addMask = (type: LocalMask['type']) => { const id = crypto.randomUUID(); onEdit({ masks: [...edits.masks, { id, type, x: 0.5, y: 0.5, radius: 0.4, exposure: 0.3, temperature: 0, saturation: 0, inverted: false }] }, type === 'radial' ? '径向蒙版' : '线性渐变'); onMask(id); };

  return <aside className="inspector" aria-label="照片调整面板">
    <Histogram data={histogram} photo={photo} />
    {!library && <div className="edit-tools" role="toolbar" aria-label="编辑工具">
      <button className={tool === 'adjust' ? 'active' : ''} onClick={() => onTool('adjust')} title="调整参数" aria-label="调整参数"><SlidersHorizontal size={18} /><span>调整</span></button>
      <button className={tool === 'crop' ? 'active' : ''} onClick={() => onTool('crop')} title="裁剪（R）" aria-label="裁剪工具"><Crop size={18} /><span>裁剪</span></button>
      <button className={tool === 'retouch' ? 'active' : ''} onClick={() => onTool('retouch')} title="修复（Q）" aria-label="修复工具"><Bandage size={18} /><span>修复</span></button>
      <button className={tool === 'mask' ? 'active' : ''} onClick={() => onTool('mask')} title="局部蒙版" aria-label="局部蒙版工具"><CircleDashed size={19} /><span>蒙版</span></button>
    </div>}
    <div className="inspector-scroll">
      {!photo ? <div className="panel-empty">选择一张照片开始编辑</div> : <>
        {tool === 'retouch' && !library && <RetouchPanel
          settings={retouchBrush} onSettings={onRetouchBrush} source={retouchSource}
          sampling={retouchSampling} onSamplingChange={onRetouchSampling}
          strokes={edits.retouches} selectedId={retouchId} onSelect={onRetouchSelect}
          onDelete={(id) => onEdit({ retouches: edits.retouches.filter(stroke => stroke.id !== id) }, '删除修复笔触')}
          onClear={() => onEdit({ retouches: [] }, '清除所有修复')}
        />}
        {tool === 'crop' && !library && <Panel title="裁剪与拉直">
          <p className="panel-note">在照片上拖动以框选区域，点击“完成裁剪”应用。</p>
          <label className="field">宽高比<select aria-label="裁剪宽高比" value={cropRatio} onChange={(event) => onCropRatio(Number(event.target.value))}><option value={0}>自由</option><option value={1}>1 × 1</option><option value={1.5}>3 × 2</option><option value={4 / 3}>4 × 3</option><option value={16 / 9}>16 × 9</option><option value={2 / 3}>2 × 3</option></select></label>
          <Slider label="拉直角度" value={edits.straighten} min={-45} max={45} step={0.1} onChange={editNumber('straighten', '拉直')} />
          <div className="button-row"><button className="button" onClick={() => onEdit({ rotation: (edits.rotation - 90 + 360) % 360 }, '逆时针旋转')} title="逆时针旋转"><RotateCcw size={15} /></button><button className="button" onClick={() => onEdit({ rotation: (edits.rotation + 90) % 360 }, '顺时针旋转')} title="顺时针旋转"><RotateCw size={15} /></button><button className="button" onClick={() => onEdit({ flipHorizontal: !edits.flipHorizontal }, '水平翻转')} title="水平翻转"><FlipHorizontal2 size={15} /></button><button className="button" onClick={() => { onCropReset(); onEdit({ crop: null, straighten: 0, rotation: 0, flipHorizontal: false }, '重置裁剪'); }}>重置</button></div>
        </Panel>}
        {tool === 'mask' && !library && <Panel title="局部蒙版">
          <div className="button-row"><button className="button" onClick={() => addMask('radial')}><Plus size={13} />径向</button><button className="button" onClick={() => addMask('linear')}><Plus size={13} />线性</button></div>
          <p className="panel-note">创建蒙版后，点击照片移动中心位置。</p>
          {edits.masks.map((mask, index) => <div className={`mask-row ${mask.id === maskId ? 'selected' : ''}`} key={mask.id}><button onClick={() => onMask(mask.id)}><CircleDashed size={15} />{mask.type === 'radial' ? '径向' : '线性'}蒙版 {index + 1}</button><button className="icon-button" aria-label={`删除蒙版 ${index + 1}`} onClick={() => { onEdit({ masks: edits.masks.filter(m => m.id !== mask.id) }, '删除蒙版'); onMask(null); }}><Trash2 size={13} /></button></div>)}
          {activeMask && <><Slider label="蒙版范围" value={activeMask.radius} min={0.05} max={1} step={0.01} reset={0.4} onChange={(radius) => updateMask({ radius })} /><Slider label="局部曝光" value={activeMask.exposure} min={-5} max={5} step={0.05} onChange={(exposure) => updateMask({ exposure })} /><Slider label="局部色温" value={activeMask.temperature} onChange={(temperature) => updateMask({ temperature })} /><Slider label="局部饱和度" value={activeMask.saturation} onChange={(saturation) => updateMask({ saturation })} /><label className="checkbox-field"><input type="checkbox" checked={activeMask.inverted} onChange={(event) => updateMask({ inverted: event.target.checked })} />反转蒙版</label></>}
        </Panel>}
        <Panel title={library ? '快速修改照片' : '基本'} action={<button className="text-button" onClick={onAuto}><WandSparkles size={12} />自动</button>}>
          <div className="treatment-row"><span className="muted">处理方式</span><div className="segmented"><button className={!edits.monochrome ? 'active' : ''} onClick={() => onEdit({ monochrome: false }, '彩色')}>彩色</button><button className={edits.monochrome ? 'active' : ''} onClick={() => onEdit({ monochrome: true }, '黑白')}>黑白</button></div></div>
          <div className="profile-row"><span className="muted">配置文件</span><span>标准 sRGB</span><span className="tiny-dot" /></div>
          <div className="section-label"><span>白平衡</span><button onClick={() => onEdit({ temperature: 0, tint: 0 }, '原照白平衡')}>原照设置</button></div>
          <Slider label="色温" value={edits.temperature} gradient="linear-gradient(90deg, #678dbc, #ceba7a)" onChange={editNumber('temperature', '色温')} />
          <Slider label="色调" value={edits.tint} gradient="linear-gradient(90deg, #7b9d72, #b27ca4)" onChange={editNumber('tint', '色调')} />
          <div className="section-label"><span>色调</span><span className="muted">双击标签可归零</span></div>
          <Slider label="曝光度" value={edits.exposure} min={-5} max={5} step={0.01} onChange={editNumber('exposure', '曝光度')} />
          <Slider label="对比度" value={edits.contrast} onChange={editNumber('contrast', '对比度')} />
          <div className="slider-divider" />
          <Slider label="高光" value={edits.highlights} onChange={editNumber('highlights', '高光')} />
          <Slider label="阴影" value={edits.shadows} onChange={editNumber('shadows', '阴影')} />
          <Slider label="白色色阶" value={edits.whites} onChange={editNumber('whites', '白色色阶')} />
          <Slider label="黑色色阶" value={edits.blacks} onChange={editNumber('blacks', '黑色色阶')} />
          <div className="section-label"><span>偏好</span></div>
          <Slider label="清晰度" value={edits.clarity} onChange={editNumber('clarity', '清晰度')} />
          <Slider label="去朦胧" value={edits.dehaze} onChange={editNumber('dehaze', '去朦胧')} />
          <Slider label="自然饱和度" value={edits.vibrance} onChange={editNumber('vibrance', '自然饱和度')} />
          <Slider label="饱和度" value={edits.saturation} onChange={editNumber('saturation', '饱和度')} />
        </Panel>
        {!library && <>
          <Panel title="色调曲线" defaultOpen={false}><ToneCurve points={edits.curve} onChange={(curve) => onEdit({ curve }, '色调曲线')} /></Panel>
          <Panel title="颜色混合器 · HSL" defaultOpen={false}>
            <div className="hsl-channels">{HSL_CHANNELS.map((channel, index) => <button key={channel} className={channel === hslChannel ? 'selected' : ''} style={{ background: CHANNEL_COLORS[index] }} aria-label={`${CHANNEL_NAMES[index]}色通道`} title={`${CHANNEL_NAMES[index]}色`} onClick={() => setHslChannel(channel)} />)}</div>
            {(['hue', 'saturation', 'luminance'] as const).map((key, index) => <Slider key={key} label={['分色色相', '分色饱和度', '分色明亮度'][index]} value={edits.hsl[hslChannel][key]} onChange={(value) => onEdit({ hsl: { ...edits.hsl, [hslChannel]: { ...edits.hsl[hslChannel], [key]: value } } }, '颜色混合器')} />)}
          </Panel>
          <ColorGradingPanel value={edits.colorGrading} onChange={(colorGrading, label) => onEdit({ colorGrading }, label)} />
          <TransformPanel value={edits.perspective} onChange={(perspective, label) => onEdit({ perspective }, label)} />
          <Panel title="细节与效果" defaultOpen={false}><Slider label="锐化" value={edits.sharpness} min={0} onChange={editNumber('sharpness', '锐化')} /><Slider label="裁剪后暗角" value={edits.vignette} onChange={editNumber('vignette', '暗角')} /><Slider label="颗粒" value={edits.grain} min={0} onChange={editNumber('grain', '颗粒')} /></Panel>
        </>}
        <Panel title="评级与标记" defaultOpen={library}>
          <div className="rating-panel"><Rating value={photo.rating} onChange={(rating) => onMetadata({ rating })} /><div className="flag-actions"><button className={`icon-button ${photo.flag === 'picked' ? 'active' : ''}`} title="标记为留用（P）" onClick={() => onMetadata({ flag: photo.flag === 'picked' ? 'none' : 'picked' })}><Flag size={15} fill={photo.flag === 'picked' ? 'currentColor' : 'none'} /></button><button className={`icon-button ${photo.flag === 'rejected' ? 'active' : ''}`} title="标记为排除（X）" onClick={() => onMetadata({ flag: photo.flag === 'rejected' ? 'none' : 'rejected' })}><X size={16} /></button></div></div>
          <div className="color-labels">{COLOR_LABELS.map((label) => <button className={photo.color === label.value ? 'selected' : ''} key={label.value} aria-label={`${label.name}标签`} title={`${label.name}标签`} style={{ backgroundColor: label.color }} onClick={() => onMetadata({ color: photo.color === label.value ? 'none' : label.value })} />)}</div>
        </Panel>
        <Panel title="关键字与元数据" defaultOpen={library}>
          <label className="field">关键字<input key={photo.id + photo.keywords.join(',')} aria-label="照片关键字" defaultValue={photo.keywords.join(', ')} placeholder="用逗号分隔关键字" onBlur={(event) => { const keywords = [...new Set(event.target.value.split(/[,，]/).map(s => s.trim()).filter(Boolean))]; if (keywords.join() !== photo.keywords.join()) onMetadata({ keywords }); }} onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }} /></label>
          <dl className="metadata-list"><dt>文件名</dt><dd>{photo.name}</dd><dt>尺寸</dt><dd>{photo.width} × {photo.height}</dd><dt>文件大小</dt><dd>{formatBytes(photo.bytes)}</dd><dt>相机</dt><dd>{photo.metadata.camera ?? '未提供'}</dd><dt>镜头</dt><dd>{photo.metadata.lens ?? '未提供'}</dd><dt>拍摄时间</dt><dd>{photo.metadata.capturedAt ? new Date(photo.metadata.capturedAt).toLocaleString('zh-CN') : '未提供'}</dd></dl>
        </Panel>
      </>}
    </div>
    <div className="inspector-footer"><button className="button" onClick={onCopy} disabled={!photo}>复制设置</button><button className="button" onClick={onPaste} disabled={!photo || !hasCopied}>粘贴</button><button className="button" onClick={onReset} disabled={!photo}>复位</button></div>
  </aside>;
}
