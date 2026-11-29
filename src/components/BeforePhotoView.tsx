import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Photo } from '../types';
import { PhotoCanvas, type PhotoRenderHandler } from './PhotoCanvas';

interface Props { photo: Photo; width: number; height: number }

export function BeforePhotoView({ photo, width, height }: Props) {
  const settings = photo.beforeSettings ?? photo.edits;
  const before = !photo.beforeSettings;
  const source = useMemo(() => ({ photoId: photo.id, url: photo.url, settings, before }), [photo.id, photo.url, settings, before]);
  const activeSource = useRef(source);
  const [rendered, setRendered] = useState<{ source: typeof source; aspect: number } | null>(null);
  useLayoutEffect(() => { activeSource.current = source; }, [source]);
  const onRender = useCallback<PhotoRenderHandler>((canvas, actual) => {
    if (activeSource.current !== source || actual.photoId !== source.photoId || actual.url !== source.url || actual.edits !== source.settings || actual.before !== source.before || canvas.width <= 0 || canvas.height <= 0) return;
    setRendered({ source, aspect: canvas.width / canvas.height });
  }, [source]);
  const aspect = rendered?.source === source ? rendered.aspect : photo.width / Math.max(1, photo.height);
  const displayWidth = Math.min(Math.max(1, width), Math.max(1, height - 28) * aspect);

  return <div className="before-only-view" aria-label={photo.beforeSettings ? '仅修改前：自定义设置' : '仅修改前：默认'}>
    <span className="comparison-label">修改前{photo.beforeSettings ? ' · 自定义' : ''}</span>
    <div className="before-photo-positioner" style={{ width: displayWidth, aspectRatio: aspect }}>
      <PhotoCanvas key={`${photo.id}:before:${before ? 'default' : 'custom'}`} photo={photo} edits={photo.beforeSettings} before={before} maxDimension={1400} onRender={onRender} />
    </div>
  </div>;
}
