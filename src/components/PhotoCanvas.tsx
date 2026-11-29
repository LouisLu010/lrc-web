import { memo, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { EditSettings, Photo } from '../types';
import { loadImage, renderPhoto } from '../lib/image-engine';
import { getRenderGeometry } from '../lib/render-geometry';
import { analyzeClipping, createClippingOverlay, type ClippingAnalysis, type ClippingOptions, type ClippingSummary } from '../lib/clipping';
import '../styles/clipping-overlay.css';

export interface PhotoRenderSource {
  photoId: string;
  url: string;
  baseEdits: EditSettings;
  requestedEdits: EditSettings;
  edits: EditSettings;
  before: boolean;
  requestedMaskReferenceEdits?: EditSettings;
  maskReferenceEdits?: EditSettings;
  fullOutputSize?: { width: number; height: number };
}

export type PhotoRenderHandler = (canvas: HTMLCanvasElement, source: PhotoRenderSource) => void;
export type PhotoClippingHandler = (summary: ClippingSummary | null, source: PhotoRenderSource) => void;

interface RenderTarget {
  source: PhotoRenderSource;
  maxDimension: number;
}

interface RenderedFrame {
  target: RenderTarget;
  source: PhotoRenderSource;
  canvas: HTMLCanvasElement;
}

interface ClippingFrame {
  rendered: RenderedFrame;
  analysis: ClippingAnalysis | null;
}

interface Props {
  photo: Photo;
  edits?: EditSettings;
  before?: boolean;
  maxDimension?: number;
  maskReferenceEdits?: EditSettings;
  className?: string;
  onRender?: PhotoRenderHandler;
  clipping?: ClippingOptions;
  onClippingChange?: PhotoClippingHandler;
}

export const PhotoCanvas = memo(function PhotoCanvas({ photo, edits = photo.edits, before = false, maxDimension = 1400, maskReferenceEdits, className = '', onRender, clipping, onClippingChange }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);
  const [renderedFrame, setRenderedFrame] = useState<RenderedFrame | null>(null);
  const [clippingFrame, setClippingFrame] = useState<ClippingFrame | null>(null);
  const clippingCache = useRef<ClippingFrame | null>(null);
  const deferredEdits = useDeferredValue(edits);
  const deferredMaskReference = useDeferredValue(maskReferenceEdits);
  const target = useMemo<RenderTarget>(() => ({
    source: { photoId: photo.id, url: photo.url, baseEdits: photo.edits, requestedEdits: edits, edits: deferredEdits, before, requestedMaskReferenceEdits: maskReferenceEdits, maskReferenceEdits: deferredMaskReference },
    maxDimension,
  }), [photo.id, photo.url, photo.edits, edits, deferredEdits, before, maskReferenceEdits, deferredMaskReference, maxDimension]);
  const activeTarget = useRef<RenderTarget | null>(target);
  const clippingEnabled = clipping !== undefined || onClippingChange !== undefined;
  const shadows = clipping?.shadows ?? false;
  const highlights = clipping?.highlights ?? false;
  const currentClipping = clippingEnabled && clippingFrame?.rendered === renderedFrame && renderedFrame?.target === target ? clippingFrame : null;
  const visibleOverlay = !!currentClipping?.analysis && (shadows || highlights);

  useLayoutEffect(() => {
    activeTarget.current = target;
    return () => { activeTarget.current = null; };
  }, [target]);

  useEffect(() => {
    let cancelled = false;
    let frame = 0;
    setError('');
    setReady(false);
    setRenderedFrame(null);
    setClippingFrame(null);
    clippingCache.current = null;
    void loadImage(photo.url).then((image) => {
      if (cancelled || activeTarget.current !== target) return;
      frame = requestAnimationFrame(() => {
        if (cancelled || activeTarget.current !== target || !canvasRef.current) return;
        try {
          const rendered = renderPhoto(image, deferredEdits, { maxDimension, before, maskReferenceEdits: deferredMaskReference });
          const canvas = canvasRef.current;
          canvas.width = rendered.width;
          canvas.height = rendered.height;
          canvas.getContext('2d')?.drawImage(rendered, 0, 0);
          setReady(true);
          const { width, height } = getRenderGeometry(image.naturalWidth, image.naturalHeight, deferredEdits, 0);
          const source = { ...target.source, fullOutputSize: { width, height } };
          setRenderedFrame({ target, source, canvas });
          onRender?.(canvas, source);
        } catch (cause) {
          setRenderedFrame(null);
          setReady(false);
          setError(cause instanceof Error ? cause.message : 'Image rendering failed.');
        }
      });
    }).catch((cause: unknown) => {
      if (!cancelled && activeTarget.current === target) setError(cause instanceof Error ? cause.message : 'Image loading failed.');
    });
    return () => { cancelled = true; cancelAnimationFrame(frame); };
  }, [target, photo.url, deferredEdits, before, maxDimension, deferredMaskReference, onRender]);

  useLayoutEffect(() => {
    if (!clippingEnabled || !renderedFrame || renderedFrame.target !== target
      || target.source.edits !== target.source.requestedEdits
      || target.source.maskReferenceEdits !== target.source.requestedMaskReferenceEdits) {
      setClippingFrame(null);
      return;
    }
    if (clippingCache.current?.rendered === renderedFrame) {
      setClippingFrame(clippingCache.current);
      return;
    }
    let analysis: ClippingAnalysis | null = null;
    try {
      const { canvas } = renderedFrame;
      const pixels = canvas.getContext('2d')?.getImageData(0, 0, canvas.width, canvas.height);
      if (pixels && pixels.width === canvas.width && pixels.height === canvas.height) analysis = analyzeClipping(pixels);
    } catch { /* 读不到当前像素时关闭提示，不影响照片预览。 */ }
    clippingCache.current = { rendered: renderedFrame, analysis };
    setClippingFrame(clippingCache.current);
  }, [clippingEnabled, renderedFrame, target]);

  useLayoutEffect(() => {
    if (!visibleOverlay || !currentClipping?.analysis || !overlayRef.current) return;
    try {
      const { analysis } = currentClipping;
      const overlay = overlayRef.current;
      overlay.width = analysis.width;
      overlay.height = analysis.height;
      const context = overlay.getContext('2d');
      if (!context) throw new Error('Clipping overlay is unavailable.');
      const pixels = context.createImageData(analysis.width, analysis.height);
      pixels.data.set(createClippingOverlay(analysis, { shadows, highlights }));
      context.putImageData(pixels, 0, 0);
    } catch {
      clippingCache.current = { rendered: currentClipping.rendered, analysis: null };
      setClippingFrame(clippingCache.current);
    }
  }, [currentClipping, visibleOverlay, shadows, highlights]);

  useEffect(() => {
    // 等父级提交当前来源后再通知，切换消费者时仍可复用已分析的像素。
    if (activeTarget.current !== target) return;
    onClippingChange?.(currentClipping?.analysis?.summary ?? null, currentClipping?.rendered.source ?? target.source);
  }, [currentClipping, target, onClippingChange]);

  if (error) return <div className="image-error" role="alert">无法显示照片<br /><small>{error}</small></div>;
  return <>
    <canvas ref={canvasRef} className={`photo-canvas ${className}`} role="img" aria-label={`${photo.name}${before ? ' 原图' : ' 编辑预览'}`} data-ready={ready} />
    {clippingEnabled && <canvas ref={overlayRef} className="clipping-overlay" aria-hidden="true" hidden={!visibleOverlay} />}
  </>;
});
