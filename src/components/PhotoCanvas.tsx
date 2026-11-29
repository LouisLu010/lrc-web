import { memo, useDeferredValue, useEffect, useRef, useState } from 'react';
import type { EditSettings, Photo } from '../types';
import { loadImage, renderPhoto } from '../lib/image-engine';
import { getRenderGeometry } from '../lib/render-geometry';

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

interface Props {
  photo: Photo;
  edits?: EditSettings;
  before?: boolean;
  maxDimension?: number;
  maskReferenceEdits?: EditSettings;
  className?: string;
  onRender?: PhotoRenderHandler;
}

export const PhotoCanvas = memo(function PhotoCanvas({ photo, edits = photo.edits, before = false, maxDimension = 1400, maskReferenceEdits, className = '', onRender }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);
  const deferredEdits = useDeferredValue(edits);
  const deferredMaskReference = useDeferredValue(maskReferenceEdits);

  useEffect(() => {
    let cancelled = false;
    let frame = 0;
    setError('');
    setReady(false);
    void loadImage(photo.url).then((image) => {
      if (cancelled) return;
      frame = requestAnimationFrame(() => {
        if (cancelled || !canvasRef.current) return;
        try {
          const rendered = renderPhoto(image, deferredEdits, { maxDimension, before, maskReferenceEdits: deferredMaskReference });
          const canvas = canvasRef.current;
          canvas.width = rendered.width;
          canvas.height = rendered.height;
          canvas.getContext('2d')?.drawImage(rendered, 0, 0);
          setReady(true);
          const { width, height } = getRenderGeometry(image.naturalWidth, image.naturalHeight, deferredEdits, 0);
          onRender?.(canvas, { photoId: photo.id, url: photo.url, baseEdits: photo.edits, requestedEdits: edits, edits: deferredEdits, before, requestedMaskReferenceEdits: maskReferenceEdits, maskReferenceEdits: deferredMaskReference, fullOutputSize: { width, height } });
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : 'Image rendering failed.');
        }
      });
    }).catch((cause: unknown) => {
      if (!cancelled) setError(cause instanceof Error ? cause.message : 'Image loading failed.');
    });
    return () => { cancelled = true; cancelAnimationFrame(frame); };
  }, [photo.id, photo.url, photo.edits, edits, deferredEdits, before, maxDimension, maskReferenceEdits, deferredMaskReference, onRender]);

  if (error) return <div className="image-error" role="alert">无法显示照片<br /><small>{error}</small></div>;
  return <canvas ref={canvasRef} className={`photo-canvas ${className}`} role="img" aria-label={`${photo.name}${before ? ' 原图' : ' 编辑预览'}`} data-ready={ready} />;
});
