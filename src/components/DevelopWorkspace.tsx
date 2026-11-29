import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { ArrowLeftRight, ArrowLeftToLine, ArrowRightToLine, Columns2, Crop as CropIcon, Flag, Grid2X2, Image as ImageIcon, Minus, Plus, RotateCcw, RotateCw, Maximize2, Rows2 } from 'lucide-react';
import type { Crop, EditSettings, Photo, PhotoRecord } from '../types';
import type { EditTool } from './Inspector';
import { PhotoCanvas, type PhotoRenderHandler, type PhotoClippingHandler } from './PhotoCanvas';
import type { ClippingOptions } from '../lib/clipping';
import { BeforePhotoView } from './BeforePhotoView';
import { DevelopComparisonView } from './DevelopComparisonView';
import { DevelopReferenceView, type DevelopReferenceControls } from './DevelopReferenceView';
import { Rating } from './Controls';
import { RetouchOverlay } from './RetouchOverlay';
import { MaskOverlay } from './MaskOverlay';
import type { RetouchBrushSettings, RetouchPoint } from '../lib/retouch';
import { defaultPerspective } from '../lib/perspective';
import { photoDisplayName } from '../lib/library';
import { FIT_VIEWPORT, normalizeViewport, panLimits } from '../lib/library-views';
import { usePhotoPan } from '../hooks/usePhotoPan';
import { useReferenceColor, type ReferenceColorReadout } from '../hooks/useReferenceColor';
import type { EditIntent } from '../lib/edit-intent';
import type { ComparisonLayout, ComparisonMode } from '../lib/develop-comparison';
import '../styles/library-views.css';

export type DevelopView = 'after' | 'before' | 'compare' | 'reference';
export type { ComparisonLayout, ComparisonMode } from '../lib/develop-comparison';
export type { DevelopReferenceControls } from './DevelopReferenceView';

interface Props {
  photo: Photo | null;
  view: DevelopView;
  onViewChange: (view: DevelopView) => void;
  reference?: DevelopReferenceControls;
  comparisonLayout: ComparisonLayout;
  onComparisonLayoutChange: (layout: ComparisonLayout) => void;
  comparisonMode: ComparisonMode;
  onComparisonModeChange: (mode: ComparisonMode) => void;
  canWrite: boolean;
  onCopyAfterToBefore: () => void;
  onCopyBeforeToAfter: () => void;
  onSwapBeforeAfter: () => void;
  tool: EditTool;
  cropRatio: number;
  cropResetVersion: number;
  maskId: string | null;
  onEdit: (patch: Partial<EditSettings>, label: string, intent?: EditIntent) => void;
  onMetadata: (patch: Partial<PhotoRecord>) => void;
  onRender: PhotoRenderHandler;
  onColorReadout?: (readout: ReferenceColorReadout | null) => void;
  clipping?: ClippingOptions;
  onClippingChange?: PhotoClippingHandler;
  onGrid: () => void;
  onImport: () => void;
  onUndo: () => void;
  onRedo: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
  onToolDone: () => void;
  retouchBrush: RetouchBrushSettings;
  retouchSource: RetouchPoint | null;
  retouchSampling: boolean;
  retouchId: string | null;
  onRetouchSource: (point: RetouchPoint) => void;
  onRetouchSampling: (value: boolean) => void;
  onRetouchSelect: (id: string | null) => void;
}

export function DevelopWorkspace({ photo, view, onViewChange, reference, comparisonLayout, onComparisonLayoutChange, comparisonMode, onComparisonModeChange, canWrite, onCopyAfterToBefore, onCopyBeforeToAfter, onSwapBeforeAfter, tool, cropRatio, cropResetVersion, maskId, onEdit, onMetadata, onRender, onColorReadout, clipping, onClippingChange, onGrid, onImport, onUndo, onRedo, canUndo, canRedo, onToolDone, retouchBrush, retouchSource, retouchSampling, retouchId, onRetouchSource, onRetouchSampling, onRetouchSelect }: Props) {
  const [viewport, setViewport] = useState(FIT_VIEWPORT);
  const [comparisonViewport, setComparisonViewport] = useState(FIT_VIEWPORT);
  const zoom = viewport.zoom;
  const [crop, setCrop] = useState<Crop | null>(null);
  const [aspect, setAspect] = useState(1.5);
  const [showMaskOverlay, setShowMaskOverlay] = useState(true);
  const [stageSize, setStageSize] = useState({ width: 800, height: 600 });
  const [activeFrame, setActiveFrame] = useState<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLDivElement>(null);
  const dragStart = useRef<{ x: number; y: number } | null>(null);
  const cropMode = tool === 'crop';
  const retouchMode = tool === 'retouch';
  const maskMode = tool === 'mask';
  const referenceMode = view === 'reference' && !!reference && !cropMode;
  const referenceBefore = referenceMode && reference.activeBefore;
  const activeView = referenceMode ? 'reference' : tool === 'adjust' && view !== 'reference' ? view : 'after';
  const compare = activeView === 'compare';
  const beforeOnly = activeView === 'before';
  const clippingEnabled = tool === 'adjust' && !referenceBefore && !beforeOnly;
  const displayZoom = compare ? comparisonViewport.zoom : zoom;
  const activeMask = photo?.edits.masks.find(mask => mask.id === maskId);
  const originalMaskMode = maskMode && activeMask?.coordinateSpace === 'original';
  const previewEdits = useMemo(() => photo ? (referenceBefore ? photo.beforeSettings ?? photo.edits : retouchMode ? {
    ...photo.edits, crop: null, rotation: 0, straighten: 0, flipHorizontal: false, perspective: defaultPerspective(), masks: [],
  } : originalMaskMode ? { ...photo.edits, crop: null, rotation: 0, straighten: 0, flipHorizontal: false, perspective: defaultPerspective() } : cropMode ? { ...photo.edits, crop: null } : photo.edits) : undefined, [photo?.edits, photo?.beforeSettings, referenceBefore, cropMode, retouchMode, originalMaskMode]);
  const maskReferenceEdits = !referenceBefore && originalMaskMode ? photo?.edits : undefined;
  const referenceSource = useMemo(() => photo && referenceMode ? {
    photoId: photo.id, url: photo.url, baseEdits: photo.edits, edits: previewEdits!,
    before: referenceBefore && !photo.beforeSettings, maskReferenceEdits,
  } : null, [photo?.id, photo?.url, photo?.edits, previewEdits, referenceMode, referenceBefore, photo?.beforeSettings, maskReferenceEdits]);
  const referencePhoto = referenceMode ? reference.photo : null;
  const fixedReferenceSource = useMemo(() => referencePhoto ? {
    photoId: referencePhoto.id, url: referencePhoto.url, baseEdits: referencePhoto.edits, edits: referencePhoto.edits, before: false,
  } : null, [referencePhoto?.id, referencePhoto?.url, referencePhoto?.edits]);
  const { onReferenceRender: onReferenceColorRender, onActiveRender: onActiveColorRender, onPointerMove: onColorPointerMove, clear: clearColorReadout } = useReferenceColor({
    reference: fixedReferenceSource, active: referenceSource, enabled: referenceMode && tool === 'adjust', onReadout: onColorReadout,
  });
  const activeReferenceSource = useRef(referenceSource);
  const [referenceAspect, setReferenceAspect] = useState<{ source: typeof referenceSource; aspect: number } | null>(null);
  useLayoutEffect(() => { activeReferenceSource.current = referenceSource; return () => { activeReferenceSource.current = null; }; }, [referenceSource]);
  const onReferenceActiveRender = useCallback<PhotoRenderHandler>((canvas, actual) => {
    if (!referenceSource || activeReferenceSource.current !== referenceSource || actual.photoId !== referenceSource.photoId
      || actual.url !== referenceSource.url || actual.baseEdits !== referenceSource.baseEdits || actual.edits !== referenceSource.edits
      || actual.requestedEdits !== referenceSource.edits || actual.before !== referenceSource.before
      || actual.maskReferenceEdits !== referenceSource.maskReferenceEdits || actual.requestedMaskReferenceEdits !== referenceSource.maskReferenceEdits
      || canvas.width <= 0 || canvas.height <= 0) return;
    const ratio = canvas.width / canvas.height;
    setReferenceAspect(current => current?.source === referenceSource && current.aspect === ratio ? current : { source: referenceSource, aspect: ratio });
    onActiveColorRender(canvas, actual);
    if (!referenceBefore) onRender(canvas, actual);
  }, [referenceSource, referenceBefore, onRender, onActiveColorRender]);

  useEffect(() => { setCrop(null); setViewport(FIT_VIEWPORT); setComparisonViewport(FIT_VIEWPORT); }, [photo?.id, photo?.url, tool, activeView, referenceBefore]);
  useEffect(() => { setCrop(null); }, [cropResetVersion, photo?.edits.rotation, photo?.edits.straighten, photo?.edits.flipHorizontal, photo?.edits.perspective, photo?.historyIndex]);
  useEffect(() => {
    const frame = referenceMode ? activeFrame : stageRef.current;
    if (!frame) return;
    const observer = new ResizeObserver(([entry]) => {
      const width = Math.max(1, entry.contentRect.width); const height = Math.max(1, entry.contentRect.height);
      if (referenceMode) clearColorReadout();
      setStageSize(current => current.width === width && current.height === height ? current : { width, height });
    });
    observer.observe(frame);
    return () => observer.disconnect();
  }, [referenceMode, activeFrame, clearColorReadout]);
  useEffect(() => { if (photo) setAspect(retouchMode || originalMaskMode ? photo.width / photo.height : (photo.edits.rotation % 180 ? photo.height / photo.width : photo.width / photo.height) * (photo.edits.crop && !cropMode ? photo.edits.crop.width / photo.edits.crop.height : 1)); }, [photo?.id, photo?.width, photo?.height, photo?.edits.rotation, photo?.edits.crop, cropMode, retouchMode, originalMaskMode]);

  const getPoint = (event: PointerEvent<HTMLDivElement>) => { const rect = event.currentTarget.getBoundingClientRect(); return { x: Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)), y: Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height)) }; };
  const moveCrop = (event: PointerEvent<HTMLDivElement>) => {
    if (!dragStart.current) return;
    const point = getPoint(event);
    const start = dragStart.current;
    let width = Math.abs(point.x - start.x);
    let height = Math.abs(point.y - start.y);
    if (cropRatio) {
      height = width * aspect / cropRatio;
      const availableY = point.y >= start.y ? 1 - start.y : start.y;
      if (height > availableY) { height = availableY; width = height * cropRatio / aspect; }
    }
    setCrop({ x: point.x >= start.x ? start.x : start.x - width, y: point.y >= start.y ? start.y : start.y - height, width, height });
  };
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!photo) return;
    if (!cropMode) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragStart.current = getPoint(event);
    setCrop(null);
  };
  const applyCrop = () => { if (crop && crop.width > 0.01 && crop.height > 0.01) onEdit({ crop }, '裁剪'); onToolDone(); };
  const activeAspect = referenceMode && referenceAspect?.source === referenceSource ? referenceAspect.aspect : aspect;
  const availableWidth = Math.max(referenceMode ? 1 : 120, stageSize.width - (referenceMode ? 20 : 40));
  const availableHeight = Math.max(referenceMode ? 1 : 100, stageSize.height - (referenceMode ? 20 : 68));
  const renderedWidth = Math.min(availableWidth, availableHeight * activeAspect);
  const displayCrop = crop ?? (cropMode ? photo?.edits.crop : null);
  const canPan = (tool === 'adjust' && activeView === 'after') || (referenceMode && (tool === 'adjust' || referenceBefore));
  const imageSize = { width: renderedWidth, height: renderedWidth / activeAspect };
  const panSize = { width: availableWidth, height: availableHeight };
  const limits = panLimits(imageSize, panSize, zoom);
  const pan = usePhotoPan({ enabled: canPan, resetKey: `${photo?.id}:${photo?.url}:${tool}:${activeView}:${referenceBefore}:${referenceMode ? reference.layout : ''}:${availableWidth}:${availableHeight}:${activeAspect}`, viewport, imageSize, stageSize: panSize, onChange: setViewport });
  useLayoutEffect(() => {
    if (referenceMode) clearColorReadout();
  }, [referenceMode, reference?.layout, viewport.zoom, viewport.x, viewport.y, activeAspect, clearColorReadout]);
  const changeZoom = (value: number) => {
    const update = (current: typeof viewport) => normalizeViewport({ ...current, zoom: value });
    if (compare) setComparisonViewport(update); else setViewport(update);
  };
  const activeImage = photo ? <div className={`image-positioner ${canPan && zoom > 1 ? 'can-pan' : ''} ${pan.dragging ? 'is-panning' : ''}`} data-zoom={zoom} data-pan-x={viewport.x} data-pan-y={viewport.y} style={{ width: renderedWidth * zoom, aspectRatio: activeAspect, transform: canPan ? `translate(${viewport.x * limits.x}px, ${viewport.y * limits.y}px)` : undefined }} ref={imageRef} onPointerDown={event => { if (!event.isPrimary) return; if (cropMode) onPointerDown(event); else pan.onPointerDown(event); }} onPointerMove={event => { if (cropMode) moveCrop(event); else pan.onPointerMove(event); }} onPointerUp={event => { dragStart.current = null; pan.onPointerUp(event); }} onPointerCancel={event => { dragStart.current = null; pan.onPointerCancel(event); }} onLostPointerCapture={event => { dragStart.current = null; pan.onLostPointerCapture(event); }}>
    <PhotoCanvas key={`canvas:${photo.id}:${referenceBefore ? photo.beforeSettings ? 'custom-before' : 'default-before' : 'after'}`} photo={photo} edits={previewEdits} before={referenceBefore ? !photo.beforeSettings : undefined} maskReferenceEdits={maskReferenceEdits} onRender={referenceMode ? onReferenceActiveRender : onRender} clipping={clippingEnabled ? clipping : undefined} onClippingChange={clippingEnabled ? onClippingChange : undefined} />
    {retouchMode && !referenceBefore && <RetouchOverlay key={`retouch:${photo.id}`} imageWidth={photo.width} imageHeight={photo.height}
      settings={retouchBrush} source={retouchSource} sampling={retouchSampling}
      strokes={photo.edits.retouches} selectedId={retouchId} onSource={onRetouchSource}
      onSamplingChange={onRetouchSampling} onSelect={onRetouchSelect}
      onAdd={(stroke) => { onEdit({ retouches: [...photo.edits.retouches, stroke] }, `修复笔触 ${photo.edits.retouches.length + 1}`, { kind: 'retouch-add', stroke }); onRetouchSelect(stroke.id); }}
    />}
    {cropMode && <div className="crop-outline" style={displayCrop ? { left: `${displayCrop.x * 100}%`, top: `${displayCrop.y * 100}%`, width: `${displayCrop.width * 100}%`, height: `${displayCrop.height * 100}%` } : { inset: 0 }}><i /><i /><i /><i /><span className="crop-corner tl" /><span className="crop-corner tr" /><span className="crop-corner bl" /><span className="crop-corner br" /></div>}
    {maskMode && activeMask && !referenceBefore && <MaskOverlay key={`${photo.id}:${activeMask.id}:${photo.historyIndex}`} mask={activeMask} imageWidth={originalMaskMode ? photo.width : activeAspect * 1000} imageHeight={originalMaskMode ? photo.height : 1000} sourceUrl={photo.url} showOverlay={showMaskOverlay} onChange={(patch, label, intent) => onEdit({ masks: photo.edits.masks.map(mask => mask.id === activeMask.id ? { ...mask, ...patch } : mask) }, label, intent ?? { kind: 'mask-update', source: activeMask, change: patch })} />}
  </div> : null;

  return <main className="develop-workspace">
    <div className="workspace-heading"><div className="breadcrumb"><span>修改照片</span><span>/</span><strong>{photo ? photoDisplayName(photo) : '选择照片'}</strong></div><div className="heading-tools"><span className="save-hint">非破坏性编辑</span><button className="icon-button" aria-label="全屏工作区" title="全屏" onClick={() => { if (document.fullscreenElement) void document.exitFullscreen(); else void stageRef.current?.requestFullscreen(); }}><Maximize2 size={14} /></button></div></div>
    <div className={`photo-stage ${canPan ? 'photo-stage-pan' : ''} ${compare ? 'compare-stage' : ''} ${beforeOnly ? 'before-stage' : ''} ${referenceMode ? 'reference-stage' : ''} ${cropMode ? 'crop-mode' : ''}`} ref={stageRef}>
      {photo ? <>
        {!referenceMode && <div className="image-info"><span>{photoDisplayName(photo)}</span><small>{photo.width} × {photo.height} · {photo.mime.split('/')[1]?.toUpperCase() ?? 'IMAGE'}</small></div>}
        {referenceMode ? <DevelopReferenceView reference={reference} activePhoto={photo} activeFrameRef={setActiveFrame} activeViewport={viewport} onActiveViewportChange={setViewport} activeZoomEnabled={canPan} activePanning={pan.dragging} onReferenceRender={onReferenceColorRender} onColorPointerMove={onColorPointerMove} onClearColorReadout={clearColorReadout}>{activeImage}</DevelopReferenceView> : compare ? <DevelopComparisonView key={photo.id} photo={photo} layout={comparisonLayout} mode={comparisonMode} viewport={comparisonViewport} onViewportChange={setComparisonViewport} onAfterRender={onRender} clipping={clippingEnabled ? clipping : undefined} onClippingChange={clippingEnabled ? onClippingChange : undefined} /> : beforeOnly ? <BeforePhotoView key={photo.id} photo={photo} width={availableWidth} height={availableHeight} /> : activeImage}
        {!referenceMode && <div className="stage-caption">{cropMode ? '拖动照片框选裁剪区域' : retouchMode ? '原图坐标修复 · 完成后恢复裁剪、变换与局部蒙版' : maskMode ? originalMaskMode ? '原图坐标蒙版 · 完成后恢复裁剪与变换' : '局部蒙版' : ''}</div>}
      </> : <div className="empty-workspace"><ImageIcon size={44} strokeWidth={1} /><h2>你的下一张好照片，从这里开始。</h2><p>导入照片，开始整理与调整。</p><button className="button primary" onClick={onImport}>导入照片</button><small>支持 JPEG、PNG、WebP</small></div>}
    </div>
    <div className={`image-toolbar ${reference ? 'reference-image-toolbar' : ''}`}><div className="toolbar-group"><button className="icon-button" title="网格视图（G）" aria-label="网格视图" onClick={onGrid}><Grid2X2 size={16} /></button><button className={`icon-button ${activeView === 'after' ? 'active' : ''}`} title="单张视图 · 修改后" aria-label="单张视图" aria-pressed={activeView === 'after'} onClick={() => onViewChange('after')}><ImageIcon size={16} /></button><button className={`icon-button ${beforeOnly || referenceBefore ? 'active' : ''}`} title="仅修改前（\）" aria-label="仅修改前" aria-pressed={beforeOnly || referenceBefore} onClick={() => { if (referenceMode) reference.onActiveBeforeChange(!referenceBefore); else onViewChange(beforeOnly ? 'after' : 'before'); }} disabled={!photo}><HistoryViewIcon /></button><button className={`icon-button ${compare ? 'active' : ''}`} title="修改前后对比（Y）" aria-label="修改前后对比" aria-pressed={compare} onClick={() => onViewChange(compare ? 'after' : 'compare')} disabled={!photo}><Columns2 size={17} /></button>{reference && <button className={`icon-button ${referenceMode ? 'active' : ''}`} title="参考视图（Shift+R）" aria-label="参考视图" aria-pressed={referenceMode} disabled={!photo} onClick={() => onViewChange(referenceMode ? 'after' : 'reference')}><span aria-hidden="true">R|A</span></button>}<span className="toolbar-separator" /><button className="icon-button" title="撤销" aria-label="撤销" onClick={onUndo} disabled={!(canUndo ?? (photo && photo.historyIndex > 0))}><RotateCcw size={15} /></button><button className="icon-button" title="重做" aria-label="重做" onClick={onRedo} disabled={!(canRedo ?? (photo && photo.historyIndex < photo.history.length - 1))}><RotateCw size={15} /></button></div>
      {photo && <div className="toolbar-group toolbar-rating"><button className={`icon-button ${photo.flag === 'picked' ? 'active' : ''}`} title="标记留用" aria-label="标记留用" onClick={() => onMetadata({ flag: photo.flag === 'picked' ? 'none' : 'picked' })}><Flag size={14} fill={photo.flag === 'picked' ? 'currentColor' : 'none'} /></button><Rating value={photo.rating} onChange={(rating) => onMetadata({ rating })} /></div>}
      {cropMode ? <button className="button primary compact" onClick={applyCrop}><CropIcon size={13} />完成裁剪</button> : retouchMode ? <button className="button primary compact" onClick={onToolDone}>完成修复</button> : maskMode ? <div className="toolbar-group"><label className="local-mask-overlay-options"><input type="checkbox" checked={showMaskOverlay} onChange={event => setShowMaskOverlay(event.target.checked)} />显示叠加</label><button className="button primary compact" onClick={onToolDone}>完成蒙版</button></div> : !referenceMode && <div className="toolbar-group zoom-controls"><button className="icon-button" title="缩小" aria-label="缩小照片" disabled={!photo || beforeOnly || displayZoom <= 1} onClick={() => changeZoom(displayZoom - 0.5)}><Minus size={12} /></button><button aria-label="适合窗口" title="倍率相对于适合窗口，不代表原始像素 1:1" disabled={!photo || beforeOnly} onClick={() => changeZoom(1)}>{displayZoom === 1 ? '适合' : `${displayZoom}×`}</button><button className="icon-button" title="放大" aria-label="放大照片" disabled={!photo || beforeOnly || displayZoom >= 4} onClick={() => changeZoom(displayZoom + 0.5)}><Plus size={12} /></button></div>}
    </div>
    {photo && tool === 'adjust' && !referenceMode && <div className="before-comparison-toolbar" aria-label="修改前比较选项">
      <div className="toolbar-group" role="group" aria-label="对比布局">
        <button className={`comparison-layout-button ${compare && comparisonLayout === 'left-right' ? 'active' : ''}`} aria-label="左右对比" aria-pressed={compare && comparisonLayout === 'left-right'} onClick={() => { onComparisonLayoutChange('left-right'); onViewChange('compare'); }}><Columns2 size={13} /><span>左右</span></button>
        <button className={`comparison-layout-button ${compare && comparisonLayout === 'top-bottom' ? 'active' : ''}`} aria-label="上下对比" aria-pressed={compare && comparisonLayout === 'top-bottom'} onClick={() => { onComparisonLayoutChange('top-bottom'); onViewChange('compare'); }}><Rows2 size={13} /><span>上下</span></button>
        <button className={`comparison-layout-button ${comparisonMode === 'split' ? 'active' : ''}`} aria-label="分屏对比" aria-pressed={comparisonMode === 'split'} title="切换完整对比与分屏对比" onClick={() => { onComparisonModeChange(comparisonMode === 'split' ? 'full' : 'split'); onViewChange('compare'); }}>分屏</button>
      </div>
      <div className="before-copy-actions" role="group" aria-label="复制修改前后设置">
        <button className="before-copy-button" aria-label="将当前设置用作修改前" title="将当前修改后的设置用作修改前基准" disabled={!canWrite} onClick={() => { if (canWrite) onCopyAfterToBefore(); }}><ArrowLeftToLine size={13} /><span>当前设置 → 修改前</span></button>
        <button className="before-copy-button" aria-label="将修改前设置应用到当前照片" title="将修改前基准应用到当前照片的修改后设置，可撤销" disabled={!canWrite} onClick={() => { if (canWrite) onCopyBeforeToAfter(); }}><ArrowRightToLine size={13} /><span>修改前 → 当前设置</span></button>
        <button className="before-copy-button" aria-label="交换修改前和修改后设置" title="交换修改前基准与当前照片的修改后设置，可撤销" disabled={!canWrite} onClick={() => { if (canWrite) onSwapBeforeAfter(); }}><ArrowLeftRight size={13} /><span>交换</span></button>
      </div>
    </div>}
  </main>;
}

function HistoryViewIcon() { return <span className="before-view-icon" aria-hidden="true">前</span>; }
