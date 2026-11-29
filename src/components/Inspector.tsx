import { useState } from 'react';
import { SlidersHorizontal, Crop, CircleDashed, RotateCcw, RotateCw, FlipHorizontal2, WandSparkles, Flag, X, Bandage } from 'lucide-react';
import type { ColorLabel, EditSettings, HistogramData, HslChannel, Photo, PhotoRecord, Preset } from '../types';
import { defaultEdits, HSL_CHANNELS } from '../lib/defaults';
import { formatBytes } from '../lib/library';
import { Histogram } from './Histogram';
import type { ReferenceColorControls } from './ReferenceColorPanel';
import type { ClippingControls } from '../hooks/useClippingWarnings';
import { Panel, Rating, Slider } from './Controls';
import { ToneCurve } from './ToneCurve';
import { ParametricCurve } from './ParametricCurve';
import { ColorGradingPanel } from './ColorGradingPanel';
import { TransformPanel } from './TransformPanel';
import { RetouchPanel } from './RetouchPanel';
import { MaskPanel } from './MaskPanel';
import type { RetouchBrushSettings, RetouchPoint } from '../lib/retouch';
import { defaultDetailSettings, type DetailSettings } from '../lib/detail';
import type { EditIntent } from '../lib/edit-intent';
import type { QuickDevelopAction } from '../lib/quick-develop';
import { QuickDevelopPanel } from './QuickDevelopPanel';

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
  colorReadout?: ReferenceColorControls;
  clipping?: ClippingControls;
  tool: EditTool;
  onTool: (tool: EditTool) => void;
  onEdit: (patch: Partial<EditSettings>, label: string, intent?: EditIntent) => void;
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
  quickTargetCount: number;
  onQuickEdit: (action: QuickDevelopAction) => void;
  quickPresets: Preset[];
  onPreset: (preset: Preset) => void;
  canEdit: boolean;
  retouchBrush: RetouchBrushSettings;
  onRetouchBrush: (patch: Partial<RetouchBrushSettings>) => void;
  retouchSource: RetouchPoint | null;
  retouchSampling: boolean;
  onRetouchSampling: (value: boolean) => void;
  retouchId: string | null;
  onRetouchSelect: (id: string | null) => void;
}

export function Inspector({ photo, histogram, colorReadout, clipping, tool, onTool, onEdit, onMetadata, onAuto, onReset, onCopy, onPaste, hasCopied, maskId, onMask, cropRatio, onCropRatio, onCropReset, library, quickTargetCount, onQuickEdit, quickPresets, onPreset, canEdit, retouchBrush, onRetouchBrush, retouchSource, retouchSampling, onRetouchSampling, retouchId, onRetouchSelect }: Props) {
  const [hslChannel, setHslChannel] = useState<HslChannel>('orange');
  const [curveMode, setCurveMode] = useState<'point' | 'parametric'>('point');
  const edits = photo?.edits ?? defaultEdits();
  const editNumber = (key: keyof EditSettings, label: string) => (value: number) => onEdit({ [key]: value }, label);
  const detail = { ...defaultDetailSettings(), ...edits.detail };
  const editDetail = (key: keyof DetailSettings, label: string) => (value: number) => onEdit({ detail: { ...detail, [key]: value } }, label, { kind: 'paths', paths: [`detail.${key}`] });

  return <aside className="inspector" aria-label="照片调整面板">
    <Histogram data={histogram} photo={photo} colorReadout={colorReadout} clipping={clipping} />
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
          onDelete={(id) => onEdit({ retouches: edits.retouches.filter(stroke => stroke.id !== id) }, '删除修复笔触', { kind: 'retouch-remove', id })}
          onClear={() => onEdit({ retouches: [] }, '清除所有修复')}
        />}
        {tool === 'crop' && !library && <Panel title="裁剪与拉直">
          <p className="panel-note">在照片上拖动以框选区域，点击“完成裁剪”应用。</p>
          <label className="field">宽高比<select aria-label="裁剪宽高比" value={cropRatio} onChange={(event) => onCropRatio(Number(event.target.value))}><option value={0}>自由</option><option value={1}>1 × 1</option><option value={1.5}>3 × 2</option><option value={4 / 3}>4 × 3</option><option value={16 / 9}>16 × 9</option><option value={2 / 3}>2 × 3</option></select></label>
          <Slider label="拉直角度" value={edits.straighten} min={-45} max={45} step={0.1} onChange={editNumber('straighten', '拉直')} />
          <div className="button-row"><button className="button" onClick={() => onEdit({ rotation: (edits.rotation - 90 + 360) % 360 }, '逆时针旋转')} title="逆时针旋转"><RotateCcw size={15} /></button><button className="button" onClick={() => onEdit({ rotation: (edits.rotation + 90) % 360 }, '顺时针旋转')} title="顺时针旋转"><RotateCw size={15} /></button><button className="button" onClick={() => onEdit({ flipHorizontal: !edits.flipHorizontal }, '水平翻转')} title="水平翻转"><FlipHorizontal2 size={15} /></button><button className="button" onClick={() => { onCropReset(); onEdit({ crop: null, straighten: 0, rotation: 0, flipHorizontal: false }, '重置裁剪'); }}>重置</button></div>
        </Panel>}
        {tool === 'mask' && !library && <MaskPanel masks={edits.masks} selectedId={maskId} onSelect={onMask} onChange={(masks, label, intent) => onEdit({ masks }, label, intent)} />}
        {library ? <QuickDevelopPanel photo={photo} targetCount={quickTargetCount} disabled={!canEdit} onAction={onQuickEdit} onAuto={onAuto} presets={quickPresets} onPreset={onPreset} /> : <Panel title="基本" action={<button className="text-button" onClick={onAuto}><WandSparkles size={12} />自动</button>}>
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
        </Panel>}
        {!library && <>
          <Panel title="色调曲线" defaultOpen={false}>
            <div className="curve-mode-switch segmented" role="group" aria-label="曲线模式">
              <button type="button" aria-label="点曲线模式" aria-pressed={curveMode === 'point'} className={curveMode === 'point' ? 'active' : ''} onClick={() => setCurveMode('point')}>点曲线</button>
              <button type="button" aria-label="参数曲线模式" aria-pressed={curveMode === 'parametric'} className={curveMode === 'parametric' ? 'active' : ''} onClick={() => setCurveMode('parametric')}>参数曲线</button>
            </div>
            {curveMode === 'point' ? <ToneCurve key={photo.id} points={edits.curve} channels={edits.channelCurves} onChange={(channel, points, gesture) => onEdit(channel === 'rgb' ? { curve: points } : { channelCurves: { ...edits.channelCurves, [channel]: points } }, `${gesture ? '绘制曲线' : '色调曲线'}：${channel === 'rgb' ? 'RGB' : channel === 'red' ? '红色' : channel === 'green' ? '绿色' : '蓝色'}`, { kind: 'paths', paths: [channel === 'rgb' ? 'curve' : `channelCurves.${channel}`] })} /> :
              <ParametricCurve key={photo.id} settings={edits.parametricCurve} onChange={(parametricCurve, label, intent) => onEdit({ parametricCurve }, label, intent)} />}
          </Panel>
          <Panel title="颜色混合器 · HSL" defaultOpen={false}>
            <div className="hsl-channels">{HSL_CHANNELS.map((channel, index) => <button key={channel} className={channel === hslChannel ? 'selected' : ''} style={{ background: CHANNEL_COLORS[index] }} aria-label={`${CHANNEL_NAMES[index]}色通道`} title={`${CHANNEL_NAMES[index]}色`} onClick={() => setHslChannel(channel)} />)}</div>
            {(['hue', 'saturation', 'luminance'] as const).map((key, index) => <Slider key={key} label={['分色色相', '分色饱和度', '分色明亮度'][index]} value={edits.hsl[hslChannel][key]} onChange={(value) => onEdit({ hsl: { ...edits.hsl, [hslChannel]: { ...edits.hsl[hslChannel], [key]: value } } }, '颜色混合器', { kind: 'paths', paths: [`hsl.${hslChannel}.${key}`] })} />)}
          </Panel>
          <ColorGradingPanel value={edits.colorGrading} onChange={(colorGrading, label, intent) => onEdit({ colorGrading }, label, intent)} />
          <TransformPanel value={edits.perspective} onChange={(perspective, label, intent) => onEdit({ perspective }, label, intent)} />
          <div className="detail-adjustments"><Panel title="细节" defaultOpen={false}>
            <div className="section-label"><span>锐化</span></div>
            <Slider label="锐化" value={edits.sharpness} min={0} max={150} onChange={editNumber('sharpness', '锐化')} />
            <Slider label="锐化半径" value={detail.sharpeningRadius} min={0.5} max={3} step={0.1} reset={1} onChange={editDetail('sharpeningRadius', '锐化半径')} />
            <Slider label="锐化细节" value={detail.sharpeningDetail} min={0} reset={25} onChange={editDetail('sharpeningDetail', '锐化细节')} />
            <Slider label="锐化蒙版" value={detail.sharpeningMasking} min={0} onChange={editDetail('sharpeningMasking', '锐化蒙版')} />
            <div className="section-label"><span>手动降噪</span></div>
            <Slider label="明亮度降噪" value={detail.luminanceNoise} min={0} onChange={editDetail('luminanceNoise', '明亮度降噪')} />
            <Slider label="明亮度细节" value={detail.luminanceDetail} min={0} reset={50} onChange={editDetail('luminanceDetail', '明亮度细节')} />
            <Slider label="明亮度对比度" value={detail.luminanceContrast} min={0} onChange={editDetail('luminanceContrast', '明亮度对比度')} />
            <Slider label="颜色降噪" value={detail.colorNoise} min={0} onChange={editDetail('colorNoise', '颜色降噪')} />
            <Slider label="颜色细节" value={detail.colorDetail} min={0} reset={50} onChange={editDetail('colorDetail', '颜色细节')} />
            <Slider label="颜色平滑度" value={detail.colorSmoothness} min={0} reset={50} onChange={editDetail('colorSmoothness', '颜色平滑度')} />
            <p className="panel-note">放大预览检查细节，原尺寸导出用于最终检查。手动降噪在添加颗粒前应用。</p>
          </Panel></div>
          <Panel title="效果" defaultOpen={false}><Slider label="裁剪后暗角" value={edits.vignette} onChange={editNumber('vignette', '暗角')} /><Slider label="颗粒" value={edits.grain} min={0} onChange={editNumber('grain', '颗粒')} /></Panel>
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
    <div className="inspector-footer"><button className="button" onClick={onCopy} disabled={!photo}>复制设置</button><button className="button" onClick={onPaste} disabled={!photo || !hasCopied || !canEdit || library && !quickTargetCount}>粘贴</button><button className="button" onClick={onReset} disabled={!photo || !canEdit || library && !quickTargetCount}>复位</button></div>
  </aside>;
}
