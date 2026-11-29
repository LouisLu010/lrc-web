import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { HistogramData, Photo } from '../types';
import type { PhotoRenderHandler } from '../components/PhotoCanvas';
import { computeHistogram, loadImage, renderPhoto } from '../lib/image-engine';

function sampleHistogram(canvas: HTMLCanvasElement): HistogramData | null {
  if (canvas.width <= 0 || canvas.height <= 0) return null;
  const sample = document.createElement('canvas');
  sample.width = 256;
  sample.height = Math.max(1, Math.round(canvas.height / canvas.width * 256));
  const context = sample.getContext('2d', { willReadFrequently: true });
  if (!context) return null;
  context.drawImage(canvas, 0, 0, sample.width, sample.height);
  return computeHistogram(context.getImageData(0, 0, sample.width, sample.height).data);
}

/** 独立渲染用于没有完整 After 画布的视图；其余视图复用实际 After 像素。 */
export function usePhotoHistogram(photo: Photo | null, independentMaxDimension: number | null, canvasContext = 'after') {
  const source = useMemo(() => photo ? {
    photoId: photo.id, url: photo.url, edits: photo.edits, independentMaxDimension, canvasContext,
  } : null, [photo?.id, photo?.url, photo?.edits, independentMaxDimension, canvasContext]);
  const activeSource = useRef(source);
  const [result, setResult] = useState<{ source: typeof source; histogram: HistogramData | null } | null>(null);

  useLayoutEffect(() => {
    activeSource.current = source;
    return () => { activeSource.current = null; };
  }, [source]);

  const publish = useCallback((canvas: HTMLCanvasElement) => {
    if (!source || activeSource.current !== source) return;
    try { setResult({ source, histogram: sampleHistogram(canvas) }); }
    catch { setResult({ source, histogram: null }); }
  }, [source]);

  const onRender = useCallback<PhotoRenderHandler>((canvas, rendered) => {
    if (!source || source.independentMaxDimension !== null || activeSource.current !== source) return;
    if (rendered.photoId !== source.photoId || rendered.url !== source.url || rendered.baseEdits !== source.edits || rendered.edits !== rendered.requestedEdits || rendered.before || rendered.maskReferenceEdits !== rendered.requestedMaskReferenceEdits) return;
    publish(canvas);
  }, [source, publish]);

  useEffect(() => {
    if (!source || source.independentMaxDimension === null) return;
    let cancelled = false;
    void loadImage(source.url).then(image => {
      if (cancelled || activeSource.current !== source) return;
      publish(renderPhoto(image, source.edits, { maxDimension: source.independentMaxDimension! }));
    }).catch(() => {
      if (!cancelled && activeSource.current === source) setResult({ source, histogram: null });
    });
    return () => { cancelled = true; };
  }, [source, publish]);

  return { histogram: result?.source === source ? result.histogram : null, onRender };
}
