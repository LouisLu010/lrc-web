import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { EditSettings, Photo } from '../types';
import { developComparisonGeometry, type ComparisonLayout, type ComparisonMode } from '../lib/develop-comparison';
import { normalizeViewport, type PhotoViewport } from '../lib/library-views';
import { usePhotoPan } from '../hooks/usePhotoPan';
import { PhotoCanvas, type PhotoRenderHandler, type PhotoRenderSource, type PhotoClippingHandler } from './PhotoCanvas';
import type { ClippingOptions } from '../lib/clipping';

interface Props {
  photo: Photo;
  layout: ComparisonLayout;
  mode: ComparisonMode;
  viewport: PhotoViewport;
  onViewportChange: (viewport: PhotoViewport) => void;
  onAfterRender: PhotoRenderHandler;
  clipping?: ClippingOptions;
  onClippingChange?: PhotoClippingHandler;
}

interface RenderIdentity { photoId: string; url: string; edits: EditSettings; baseEdits: EditSettings; before: boolean }
interface RenderedAspect { source: RenderIdentity; aspect: number }

function matchesRender(actual: PhotoRenderSource, expected: RenderIdentity) {
  return actual.photoId === expected.photoId && actual.url === expected.url && actual.baseEdits === expected.baseEdits
    && actual.edits === expected.edits && actual.requestedEdits === expected.edits && actual.before === expected.before
    && actual.maskReferenceEdits === actual.requestedMaskReferenceEdits;
}

function matchesAspect(source: RenderIdentity, expected: RenderIdentity) {
  return source.photoId === expected.photoId && source.url === expected.url && source.edits === expected.edits && source.before === expected.before;
}

export function DevelopComparisonView({ photo, layout, mode, viewport, onViewportChange, onAfterRender, clipping, onClippingChange }: Props) {
  const frameRef = useRef<HTMLDivElement>(null);
  const [frame, setFrame] = useState({ width: 400, height: 300 });
  const beforeSettings = photo.beforeSettings ?? photo.edits;
  const defaultBefore = !photo.beforeSettings;
  const beforeSource = useMemo<RenderIdentity>(() => ({ photoId: photo.id, url: photo.url, edits: beforeSettings, baseEdits: photo.edits, before: defaultBefore }), [photo.id, photo.url, beforeSettings, photo.edits, defaultBefore]);
  const afterSource = useMemo<RenderIdentity>(() => ({ photoId: photo.id, url: photo.url, edits: photo.edits, baseEdits: photo.edits, before: false }), [photo.id, photo.url, photo.edits]);
  const activeSources = useRef<{ before: RenderIdentity; after: RenderIdentity } | null>({ before: beforeSource, after: afterSource });
  const [beforeAspect, setBeforeAspect] = useState<RenderedAspect | null>(null);
  const [afterAspect, setAfterAspect] = useState<RenderedAspect | null>(null);

  useLayoutEffect(() => {
    activeSources.current = { before: beforeSource, after: afterSource };
    return () => { activeSources.current = null; };
  }, [beforeSource, afterSource]);
  useEffect(() => {
    if (!frameRef.current) return;
    const observer = new ResizeObserver(([entry]) => {
      const width = Math.max(1, entry.contentRect.width); const height = Math.max(1, entry.contentRect.height);
      setFrame(current => current.width === width && current.height === height ? current : { width, height });
    });
    observer.observe(frameRef.current);
    return () => observer.disconnect();
  }, []);

  const onBeforeRender = useCallback<PhotoRenderHandler>((canvas, actual) => {
    if (activeSources.current?.before !== beforeSource || !matchesRender(actual, beforeSource) || canvas.width <= 0 || canvas.height <= 0) return;
    const aspect = canvas.width / canvas.height;
    setBeforeAspect(current => current?.source === beforeSource && current.aspect === aspect ? current : { source: beforeSource, aspect });
  }, [beforeSource]);
  const onCurrentRender = useCallback<PhotoRenderHandler>((canvas, actual) => {
    if (activeSources.current?.after !== afterSource || !matchesRender(actual, afterSource) || canvas.width <= 0 || canvas.height <= 0) return;
    const aspect = canvas.width / canvas.height;
    setAfterAspect(current => current?.source === afterSource && current.aspect === aspect ? current : { source: afterSource, aspect });
    onAfterRender(canvas, actual);
  }, [afterSource, onAfterRender]);

  const fallbackAspect = photo.width / Math.max(1, photo.height);
  const beforeRatio = beforeAspect && matchesAspect(beforeAspect.source, beforeSource) ? beforeAspect.aspect : fallbackAspect;
  const afterRatio = afterAspect && matchesAspect(afterAspect.source, afterSource) ? afterAspect.aspect : fallbackAspect;
  const state = normalizeViewport(viewport);
  const geometry = developComparisonGeometry(beforeRatio, afterRatio, frame, state);
  const pan = usePhotoPan({
    enabled: true, resetKey: `${photo.id}:${photo.url}:${layout}:${mode}:${frame.width}:${frame.height}:${beforeRatio}:${afterRatio}`,
    viewport: state, imageSize: geometry.reference, stageSize: geometry.stage, onChange: onViewportChange,
  });
  const transform = `translate(${geometry.offset.x}px, ${geometry.offset.y}px)`;
  const label = `${layout === 'left-right' ? '左右' : '上下'}${mode === 'split' ? '分屏' : '完整'}对比`;

  return <div className={`comparison comparison-${layout} comparison-mode-${mode} ${state.zoom > 1 ? 'can-pan' : ''} ${pan.dragging ? 'is-panning' : ''}`}
    aria-label={label} data-zoom={state.zoom} data-pan-x={state.x} data-pan-y={state.y}
    onPointerDown={event => { if (event.isPrimary) pan.onPointerDown(event); }} onPointerMove={pan.onPointerMove}
    onPointerUp={pan.onPointerUp} onPointerCancel={pan.onPointerCancel} onLostPointerCapture={pan.onLostPointerCapture}>
    <div className="comparison-side comparison-before" aria-label={photo.beforeSettings ? '修改前比较：自定义设置' : '修改前比较：默认'}>
      <span className="comparison-label">修改前{photo.beforeSettings ? ' · 自定义' : ''}</span>
      <div ref={frameRef} className="comparison-pane">
        <div className="comparison-photo-positioner" style={{ ...geometry.before, transform }}>
          <PhotoCanvas key={`${photo.id}:before:${defaultBefore ? 'default' : 'custom'}`} photo={photo} edits={photo.beforeSettings} before={defaultBefore ? true : undefined} maxDimension={1000} onRender={onBeforeRender} />
        </div>
      </div>
    </div>
    <div className="comparison-side comparison-after" aria-label="修改后比较">
      <span className="comparison-label">修改后</span>
      <div className="comparison-pane">
        <div className="comparison-photo-positioner" style={{ ...geometry.after, transform }}>
          <PhotoCanvas key={`${photo.id}:after`} photo={photo} maxDimension={1000} onRender={onCurrentRender} clipping={clipping} onClippingChange={onClippingChange} />
        </div>
      </div>
    </div>
    <i className="comparison-seam" aria-hidden="true" />
  </div>;
}
