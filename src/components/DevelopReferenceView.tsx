import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type PointerEvent, type ReactNode, type RefCallback } from 'react';
import { Columns2, ImagePlus, LockKeyhole, Minus, Plus, Rows2, UnlockKeyhole, X } from 'lucide-react';
import type { Photo } from '../types';
import type { ComparisonLayout } from '../lib/develop-comparison';
import { FIT_VIEWPORT, fitPhotoSize, normalizeViewport, panLimits, type PhotoViewport } from '../lib/library-views';
import { photoDisplayName } from '../lib/library';
import { PHOTO_DRAG_TYPE, readDraggedPhotoId } from '../lib/photo-drag';
import { usePhotoPan } from '../hooks/usePhotoPan';
import type { ReferenceSide } from '../hooks/useReferenceColor';
import type { ReferencePoint } from '../lib/reference-color';
import { PhotoCanvas, type PhotoRenderHandler } from './PhotoCanvas';
import '../styles/develop-reference.css';

export interface DevelopReferenceControls {
  photo: Photo | null;
  layout: ComparisonLayout;
  locked: boolean;
  activeBefore: boolean;
  onLayoutChange: (layout: ComparisonLayout) => void;
  onLockedChange: (locked: boolean) => void;
  onActiveBeforeChange: (before: boolean) => void;
  onChoose: () => void;
  onClear: () => void;
  onAssign: (id: string) => void;
  onActivate: (id: string) => void;
}

interface ColorHandlers {
  onReferenceRender?: PhotoRenderHandler;
  onColorPointerMove?: (side: ReferenceSide, pointer: ReferencePoint, frame: HTMLElement) => void;
  onClearColorReadout?: () => void;
}

interface Props extends ColorHandlers {
  reference: DevelopReferenceControls;
  activePhoto: Photo;
  activeFrameRef: RefCallback<HTMLDivElement>;
  activeViewport: PhotoViewport;
  onActiveViewportChange: (viewport: PhotoViewport) => void;
  activeZoomEnabled: boolean;
  activePanning?: boolean;
  children: ReactNode;
}

function samplePointer(event: PointerEvent<HTMLDivElement>, side: ReferenceSide, panning: boolean, onMove: ColorHandlers['onColorPointerMove'], clear: ColorHandlers['onClearColorReadout']) {
  if (!event.isPrimary || event.buttons !== 0 || panning) { clear?.(); return; }
  onMove?.(side, { x: event.clientX, y: event.clientY }, event.currentTarget);
}

function isPhotoDrag(transfer: DataTransfer) {
  return transfer.types.includes(PHOTO_DRAG_TYPE) && !transfer.types.includes('Files');
}

function dragOver(event: DragEvent<HTMLElement>) {
  if (!isPhotoDrag(event.dataTransfer)) return;
  event.preventDefault();
  event.stopPropagation();
  event.dataTransfer.dropEffect = 'copy';
}

function dropPhoto(event: DragEvent<HTMLElement>, onDrop: (id: string) => void) {
  if (!isPhotoDrag(event.dataTransfer)) return;
  event.preventDefault();
  event.stopPropagation();
  const id = readDraggedPhotoId(event.dataTransfer);
  if (id) onDrop(id);
}

function ZoomControls({ label, viewport, onChange, disabled = false }: { label: string; viewport: PhotoViewport; onChange: (viewport: PhotoViewport) => void; disabled?: boolean }) {
  const state = normalizeViewport(viewport);
  const changeZoom = (zoom: number) => onChange(normalizeViewport({ ...state, zoom }));
  return <div className="reference-zoom" role="group" aria-label={`${label}缩放`}>
    <button className="icon-button" aria-label={`缩小${label}`} disabled={disabled || state.zoom <= 1} onClick={() => changeZoom(state.zoom - 0.5)}><Minus size={12} /></button>
    <button className="reference-fit" aria-label={`${label}适合窗口`} title="倍率相对于适合窗口，不代表原始像素 1:1" disabled={disabled} onClick={() => onChange(FIT_VIEWPORT)}>{state.zoom === 1 ? '适合' : `${state.zoom}×`}</button>
    <button className="icon-button" aria-label={`放大${label}`} disabled={disabled || state.zoom >= 4} onClick={() => changeZoom(state.zoom + 0.5)}><Plus size={12} /></button>
  </div>;
}

function ReferencePhotoPane({ photo, layout, onReferenceRender, onColorPointerMove, onClearColorReadout }: { photo: Photo; layout: ComparisonLayout } & ColorHandlers) {
  const frameRef = useRef<HTMLDivElement>(null);
  const [frame, setFrame] = useState({ width: 400, height: 300 });
  const [viewport, setViewport] = useState(FIT_VIEWPORT);
  const source = useMemo(() => ({ photoId: photo.id, url: photo.url, edits: photo.edits }), [photo.id, photo.url, photo.edits]);
  const activeSource = useRef<typeof source | null>(source);
  const [rendered, setRendered] = useState<{ source: typeof source; aspect: number } | null>(null);
  useLayoutEffect(() => { activeSource.current = source; return () => { activeSource.current = null; }; }, [source]);
  useEffect(() => { setViewport(FIT_VIEWPORT); }, [photo.id, photo.url]);
  useEffect(() => {
    if (!frameRef.current) return;
    const observer = new ResizeObserver(([entry]) => {
      const width = Math.max(1, entry.contentRect.width - 20); const height = Math.max(1, entry.contentRect.height - 20);
      onClearColorReadout?.();
      setFrame(current => current.width === width && current.height === height ? current : { width, height });
    });
    observer.observe(frameRef.current);
    return () => observer.disconnect();
  }, [onClearColorReadout]);
  const onRender = useCallback<PhotoRenderHandler>((canvas, actual) => {
    if (activeSource.current !== source || actual.photoId !== source.photoId || actual.url !== source.url
      || actual.baseEdits !== source.edits || actual.edits !== source.edits || actual.requestedEdits !== source.edits
      || actual.before || actual.requestedMaskReferenceEdits !== undefined || actual.maskReferenceEdits !== undefined
      || canvas.width <= 0 || canvas.height <= 0) return;
    const aspect = canvas.width / canvas.height;
    setRendered(current => current?.source === source && current.aspect === aspect ? current : { source, aspect });
    onReferenceRender?.(canvas, actual);
  }, [source, onReferenceRender]);
  const aspect = rendered?.source === source ? rendered.aspect : photo.width / Math.max(1, photo.height);
  const image = fitPhotoSize(aspect, frame);
  const limits = panLimits(image, frame, viewport.zoom);
  const pan = usePhotoPan({ enabled: true, resetKey: `${photo.id}:${photo.url}:${layout}:${frame.width}:${frame.height}:${aspect}`, viewport, imageSize: image, stageSize: frame, onChange: setViewport });
  useLayoutEffect(() => { onClearColorReadout?.(); }, [layout, viewport.zoom, viewport.x, viewport.y, aspect, onClearColorReadout]);
  return <>
    <div className="reference-pane-heading"><div className="reference-pane-name"><strong>参考照片</strong><span title={photoDisplayName(photo)}>{photoDisplayName(photo)}</span></div><ZoomControls label="参考照片" viewport={viewport} onChange={setViewport} /></div>
    <div className={`reference-photo-frame ${viewport.zoom > 1 ? 'can-pan' : ''} ${pan.dragging ? 'is-panning' : ''}`} ref={frameRef}
      aria-label="参考照片预览" data-photo-id={photo.id} data-zoom={viewport.zoom} data-pan-x={viewport.x} data-pan-y={viewport.y}
      onPointerDown={event => { if (event.isPrimary) pan.onPointerDown(event); }} onPointerMove={event => { pan.onPointerMove(event); samplePointer(event, 'reference', pan.dragging, onColorPointerMove, onClearColorReadout); }} onPointerLeave={onClearColorReadout}
      onPointerUp={pan.onPointerUp} onPointerCancel={pan.onPointerCancel} onLostPointerCapture={pan.onLostPointerCapture}>
      <div className="reference-photo-positioner" style={{ width: image.width * viewport.zoom, height: image.height * viewport.zoom, transform: `translate(${viewport.x * limits.x}px, ${viewport.y * limits.y}px)` }}>
        <PhotoCanvas key={`${photo.id}:${photo.url}`} photo={photo} onRender={onRender} />
      </div>
    </div>
  </>;
}

export function DevelopReferenceView({ reference, activePhoto, activeFrameRef, activeViewport, onActiveViewportChange, activeZoomEnabled, activePanning = false, onReferenceRender, onColorPointerMove, onClearColorReadout, children }: Props) {
  return <div className="reference-workspace" onClickCapture={onClearColorReadout}>
    <div className={`reference-pair reference-${reference.layout}`} role="region" tabIndex={0} aria-label={reference.layout === 'left-right' ? '左右参考视图' : '上下参考视图'}
      onPointerDownCapture={onClearColorReadout} onPointerCancelCapture={onClearColorReadout} onLostPointerCaptureCapture={onClearColorReadout}
      onScroll={onClearColorReadout} onDragStartCapture={onClearColorReadout} onDragOverCapture={onClearColorReadout} onDropCapture={onClearColorReadout}>
      <section className="reference-photo-pane" aria-label="固定参考照片" onDragOver={dragOver} onDrop={event => dropPhoto(event, reference.onAssign)}>
        {reference.photo ? <ReferencePhotoPane key={reference.photo.id} photo={reference.photo} layout={reference.layout} onReferenceRender={onReferenceRender} onColorPointerMove={onColorPointerMove} onClearColorReadout={onClearColorReadout} /> : <>
          <div className="reference-pane-heading"><strong>参考照片</strong></div>
          <div className="reference-empty"><ImagePlus size={28} strokeWidth={1.3} /><p>选择一张参考照片，或从胶片带拖到这里。</p><button className="button compact" onClick={reference.onChoose}>添加参考照片</button></div>
        </>}
      </section>
      <section className="reference-active-pane" aria-label={reference.activeBefore ? '当前照片：修改前' : '当前照片：修改后'} onDragOver={dragOver} onDrop={event => dropPhoto(event, reference.onActivate)}>
        <div className="reference-pane-heading"><div className="reference-pane-name"><strong>{reference.activeBefore ? '当前照片 · 修改前' : '当前照片'}</strong><span title={photoDisplayName(activePhoto)}>{photoDisplayName(activePhoto)}</span></div><ZoomControls label="当前照片" viewport={activeViewport} onChange={onActiveViewportChange} disabled={!activeZoomEnabled} /></div>
        <div className="reference-active-frame" ref={activeFrameRef} onPointerMove={event => samplePointer(event, 'active', activePanning, onColorPointerMove, onClearColorReadout)} onPointerLeave={onClearColorReadout}>{children}</div>
      </section>
    </div>
    <div className="reference-options" aria-label="参考视图选项">
      <div className="toolbar-group" role="group" aria-label="参考视图布局">
        <button className={`comparison-layout-button ${reference.layout === 'left-right' ? 'active' : ''}`} aria-label="参考照片左右排列" aria-pressed={reference.layout === 'left-right'} onClick={() => reference.onLayoutChange('left-right')}><Columns2 size={13} /><span>左右</span></button>
        <button className={`comparison-layout-button ${reference.layout === 'top-bottom' ? 'active' : ''}`} aria-label="参考照片上下排列" aria-pressed={reference.layout === 'top-bottom'} onClick={() => reference.onLayoutChange('top-bottom')}><Rows2 size={13} /><span>上下</span></button>
      </div>
      <div className="toolbar-group reference-actions">
        <button className="text-button" aria-label="选择参考照片" onClick={reference.onChoose}><ImagePlus size={13} /><span>{reference.photo ? '更换参考' : '选择参考'}</span></button>
        <button className={`icon-button ${reference.locked ? 'active' : ''}`} aria-label="离开修改照片模块时保留参考照片" aria-pressed={reference.locked} title="锁定后，切换模块仍保留参考照片" onClick={() => reference.onLockedChange(!reference.locked)}>{reference.locked ? <LockKeyhole size={13} /> : <UnlockKeyhole size={13} />}</button>
        <button className="icon-button" aria-label="清除参考照片" title="清除参考照片" disabled={!reference.photo} onClick={reference.onClear}><X size={13} /></button>
      </div>
    </div>
  </div>;
}
