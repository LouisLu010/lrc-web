import { Flag, X } from 'lucide-react';
import type { Photo, PhotoRecord } from '../types';
import { photoDisplayName } from '../lib/library';
import { normalizeViewport, type PhotoViewport as Viewport } from '../lib/library-views';
import { Rating } from './Controls';
import { COLOR_LABELS } from './Inspector';
import { PhotoViewport } from './PhotoViewport';

interface Props {
  photo: Photo;
  title: string;
  testId: string;
  active: boolean;
  viewport: Viewport;
  onViewport: (viewport: Viewport) => void;
  onActivate: () => void;
  onMetadata: (id: string, patch: Partial<PhotoRecord>) => void;
  onRemove?: () => void;
  zoomable?: boolean;
  maxDimension?: number;
}

export function LibraryPhotoPanel({ photo, title, testId, active, viewport, onViewport, onActivate, onMetadata, onRemove, zoomable = true, maxDimension }: Props) {
  const metadata = (patch: Partial<PhotoRecord>) => { onActivate(); onMetadata(photo.id, patch); };
  return <section className={`library-photo-panel ${active ? 'is-active' : ''}`} data-testid={testId} data-photo-id={photo.id}>
    <div className="library-photo-heading"><button className="library-photo-activate" aria-label={`激活${title}`} aria-pressed={active} onClick={onActivate}><strong>{title}</strong><span title={photoDisplayName(photo)}>{photoDisplayName(photo)}</span></button>
      {onRemove && <button className="icon-button" aria-label={`从筛选视图移除 ${photoDisplayName(photo)}`} title="仅从本次筛选中移除" onClick={onRemove}><X size={14} /></button>}
    </div>
    <PhotoViewport photo={photo} viewport={viewport} onChange={onViewport} onActivate={onActivate} maxDimension={maxDimension} />
    <div className="library-photo-metadata"><Rating value={photo.rating} onChange={rating => metadata({ rating })} small /><button className={`icon-button ${photo.flag === 'picked' ? 'active' : ''}`} aria-label={`留用 ${photoDisplayName(photo)}`} aria-pressed={photo.flag === 'picked'} title="留用" onClick={() => metadata({ flag: photo.flag === 'picked' ? 'none' : 'picked' })}><Flag size={13} fill={photo.flag === 'picked' ? 'currentColor' : 'none'} /></button><button className={`icon-button ${photo.flag === 'rejected' ? 'active' : ''}`} aria-label={`排除 ${photoDisplayName(photo)}`} aria-pressed={photo.flag === 'rejected'} title="标记为排除" onClick={() => metadata({ flag: photo.flag === 'rejected' ? 'none' : 'rejected' })}><X size={14} /></button><select aria-label={`${title}颜色标签`} value={photo.color} onChange={event => metadata({ color: event.target.value as PhotoRecord['color'] })}><option value="none">无标签</option>{COLOR_LABELS.map(label => <option key={label.value} value={label.value}>{label.name}</option>)}</select>
      {zoomable && <select className="library-zoom-select" aria-label={`${title}缩放`} value={viewport.zoom} onChange={event => { onActivate(); onViewport(normalizeViewport({ ...viewport, zoom: Number(event.target.value) })); }}><option value={1}>适合</option><option value={1.5}>1.5×</option><option value={2}>2×</option><option value={3}>3×</option><option value={4}>4×</option></select>}
    </div>
  </section>;
}
