import { useCallback, useEffect, useRef, useState } from 'react';
import type { Photo } from '../types';
import { fitPhotoSize, normalizeViewport, panLimits, type PhotoViewport as Viewport } from '../lib/library-views';
import { photoDisplayName } from '../lib/library';
import { usePhotoPan } from '../hooks/usePhotoPan';
import { PhotoCanvas } from './PhotoCanvas';

interface Props {
  photo: Photo;
  viewport: Viewport;
  onChange: (viewport: Viewport) => void;
  onActivate?: () => void;
  maxDimension?: number;
}

export function PhotoViewport({ photo, viewport, onChange, onActivate, maxDimension = 2000 }: Props) {
  const frame = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 400, height: 300 });
  const [rendered, setRendered] = useState({ id: photo.id, aspect: photo.width / photo.height });
  const onRender = useCallback((canvas: HTMLCanvasElement) => {
    const aspect = canvas.width / Math.max(1, canvas.height);
    setRendered(current => current.id === photo.id && current.aspect === aspect ? current : { id: photo.id, aspect });
  }, [photo.id]);
  useEffect(() => {
    if (!frame.current) return;
    const observer = new ResizeObserver(([entry]) => setSize({ width: Math.max(1, entry.contentRect.width - 24), height: Math.max(1, entry.contentRect.height - 24) }));
    observer.observe(frame.current);
    return () => observer.disconnect();
  }, []);
  const state = normalizeViewport(viewport);
  const imageSize = fitPhotoSize(rendered.id === photo.id ? rendered.aspect : photo.width / photo.height, size);
  const limits = panLimits(imageSize, size, state.zoom);
  const { dragging, ...pan } = usePhotoPan({ enabled: true, resetKey: photo.id, viewport: state, imageSize, stageSize: size, onChange });
  return <div ref={frame} className={`library-photo-viewport ${state.zoom > 1 ? 'can-pan' : ''} ${dragging ? 'is-panning' : ''}`} data-testid="photo-viewport" data-photo-id={photo.id} data-zoom={state.zoom} data-pan-x={state.x} data-pan-y={state.y} aria-label={`${photoDisplayName(photo)} 预览`} onClick={onActivate} {...pan}>
    <div className="library-photo-positioner" style={{ width: imageSize.width * state.zoom, height: imageSize.height * state.zoom, transform: `translate(${state.x * limits.x}px, ${state.y * limits.y}px)` }}><PhotoCanvas photo={photo} maxDimension={maxDimension} onRender={onRender} /></div>
  </div>;
}
