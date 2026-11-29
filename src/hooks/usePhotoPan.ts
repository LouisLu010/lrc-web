import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { dragViewport, type PhotoViewport, type ViewportSize } from '../lib/library-views';

interface Options {
  enabled: boolean;
  resetKey: string;
  viewport: PhotoViewport;
  imageSize: ViewportSize;
  stageSize: ViewportSize;
  onChange: (viewport: PhotoViewport) => void;
}

export function usePhotoPan({ enabled, resetKey, viewport, imageSize, stageSize, onChange }: Options) {
  const drag = useRef<{ pointerId: number; x: number; y: number; viewport: PhotoViewport; element: HTMLDivElement; key: string } | null>(null);
  const [dragging, setDragging] = useState(false);
  const release = () => {
    const current = drag.current;
    drag.current = null;
    if (current?.element.hasPointerCapture?.(current.pointerId)) current.element.releasePointerCapture(current.pointerId);
  };
  useEffect(() => { release(); setDragging(false); return release; }, [enabled, resetKey, viewport.zoom]);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!enabled || viewport.zoom <= 1 || event.button !== 0 || drag.current) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, viewport, element: event.currentTarget, key: resetKey };
    setDragging(true);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (!enabled || !current || current.pointerId !== event.pointerId || current.key !== resetKey) return;
    event.preventDefault();
    onChange(dragViewport(current.viewport, event.clientX - current.x, event.clientY - current.y, imageSize, stageSize));
  };
  const onPointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.pointerId !== event.pointerId) return;
    release(); setDragging(false);
  };
  return { dragging, onPointerDown, onPointerMove, onPointerUp: onPointerEnd, onPointerCancel: onPointerEnd, onLostPointerCapture: onPointerEnd };
}
