import { useEffect, useState, type CSSProperties } from 'react';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import type { Photo, PhotoRecord } from '../types';
import { FIT_VIEWPORT, removeSurveyPhoto } from '../lib/library-views';
import { LibraryPhotoPanel } from './LibraryPhotoPanel';

interface Props {
  photos: Photo[];
  selectedIds: string[];
  activeId: string | null;
  onActivate: (id: string) => void;
  onSelectionChange: (ids: string[], activeId: string | null) => void;
  onMetadata: (id: string, patch: Partial<PhotoRecord>) => void;
}

export function LoupeWorkspace({ photos, selectedIds, activeId, onActivate, onSelectionChange, onMetadata }: Props) {
  const photo = photos.find(item => item.id === activeId) ?? photos[0];
  const [viewport, setViewport] = useState({ id: photo?.id, value: FIT_VIEWPORT });
  const navigate = (direction: number) => {
    if (!photo || !photos.length) return;
    const pool = selectedIds.length > 1 ? photos.filter(item => selectedIds.includes(item.id)) : photos;
    const index = pool.findIndex(item => item.id === photo.id);
    const next = pool[(index + direction + pool.length) % pool.length];
    if (selectedIds.includes(next.id)) onActivate(next.id);
    else onSelectionChange([next.id], next.id);
  };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || document.querySelector('dialog[open]')) return;
      if ((event.target as HTMLElement).closest?.('input, textarea, select, [contenteditable="true"]')) return;
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault(); event.stopPropagation(); navigate(event.key === 'ArrowLeft' ? -1 : 1);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });
  return <div className="library-loupe-workspace">
    {photo ? <LibraryPhotoPanel photo={photo} title="单张照片" testId="loupe-photo" active viewport={viewport.id === photo.id ? viewport.value : FIT_VIEWPORT} onViewport={value => setViewport({ id: photo.id, value })} onActivate={() => { if (selectedIds.includes(photo.id)) onActivate(photo.id); else onSelectionChange([photo.id], photo.id); }} onMetadata={onMetadata} /> : <div className="library-view-empty">选择照片后可在这里查看细节。</div>}
    <div className="library-loupe-navigation"><button className="button compact" aria-label="上一张照片" disabled={photos.length < 2} onClick={() => navigate(-1)}><ArrowLeft size={14} /></button><span>{photo ? photos.findIndex(item => item.id === photo.id) + 1 : 0} / {photos.length}</span><button className="button compact" aria-label="下一张照片" disabled={photos.length < 2} onClick={() => navigate(1)}><ArrowRight size={14} /></button><span className="library-view-hint">放大后拖动查看细节</span></div>
  </div>;
}

export function SurveyWorkspace({ photos, selectedIds, activeId, onActivate, onSelectionChange, onMetadata }: Props) {
  const selected = photos.filter(photo => selectedIds.includes(photo.id));
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || document.querySelector('dialog[open]')) return;
      if ((event.target as HTMLElement).closest?.('input, textarea, select, [contenteditable="true"]')) return;
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault(); event.stopPropagation();
      if (!selected.length) return;
      const index = selected.findIndex(photo => photo.id === activeId);
      onActivate(selected[(index + (event.key === 'ArrowLeft' ? -1 : 1) + selected.length) % selected.length].id);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });
  const remove = (id: string) => {
    const next = removeSurveyPhoto(selected.map(photo => photo.id), activeId, id);
    onSelectionChange(next.ids, next.activeId);
  };
  return <div className="library-survey-workspace"><div className="library-survey-grid" style={{ '--survey-columns': Math.min(3, Math.ceil(Math.sqrt(selected.length))) || 1 } as CSSProperties}>
    {selected.map(photo => <LibraryPhotoPanel key={photo.id} photo={photo} title="筛选照片" testId="survey-item" active={photo.id === activeId} viewport={FIT_VIEWPORT} onViewport={() => {}} onActivate={() => onActivate(photo.id)} onMetadata={onMetadata} onRemove={() => remove(photo.id)} zoomable={false} maxDimension={600} />)}
    {!selected.length && <div className="library-view-empty">当前没有选中的照片。请在网格或胶片栏中选择照片。</div>}
  </div><p className="library-view-hint">{selected.length} 张参与筛选 · × 仅从本次筛选中移除，原照片保留在目录中</p></div>;
}
