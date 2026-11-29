import { ChevronLeft, ChevronRight, ImagePlus, SlidersHorizontal, Trash2, FolderPlus } from 'lucide-react';
import type { Photo } from '../types';
import { PhotoCanvas } from './PhotoCanvas';
import { Rating } from './Controls';
import { photoDisplayName } from '../lib/library';

interface Props {
  photos: Photo[];
  activeId: string | null;
  selectedIds: string[];
  collectionName: string;
  onSelect: (id: string, multiple: boolean, range: boolean) => void;
  onPrevious: () => void;
  onNext: () => void;
  onImport: () => void;
  onSync: () => void;
  onDelete: () => void;
  onAddToAlbum: () => void;
}

export function Filmstrip({ photos, activeId, selectedIds, collectionName, onSelect, onPrevious, onNext, onImport, onSync, onDelete, onAddToAlbum }: Props) {
  return <footer className="filmstrip">
    <div className="filmstrip-toolbar"><div className="toolbar-group"><button className="icon-button" aria-label="上一张照片" onClick={onPrevious} disabled={!photos.length}><ChevronLeft size={15} /></button><button className="icon-button" aria-label="下一张照片" onClick={onNext} disabled={!photos.length}><ChevronRight size={15} /></button><span className="toolbar-separator" /><strong>{collectionName}</strong><span className="muted">{photos.length} 张照片</span><span className="filmstrip-selected muted">/ 已选择 {selectedIds.length} 张</span></div><div className="toolbar-group"><button className="text-button" onClick={onSync} disabled={selectedIds.length < 2} title="将当前照片的调整应用到已选照片"><SlidersHorizontal size={12} />同步设置</button><button className="icon-button" aria-label="加入收藏夹" title="加入收藏夹" onClick={onAddToAlbum} disabled={!selectedIds.length}><FolderPlus size={14} /></button><button className="icon-button" aria-label="从目录移除所选照片" title="从目录移除" onClick={onDelete} disabled={!selectedIds.length}><Trash2 size={13} /></button></div></div>
    <div className="filmstrip-photos" role="list" aria-label="底部胶片带">
      {photos.map((photo, index) => <button key={photo.id} className={`filmstrip-photo ${photo.id === activeId ? 'current' : ''} ${selectedIds.includes(photo.id) ? 'selected' : ''}`} title={photoDisplayName(photo)} aria-label={`切换到 ${photoDisplayName(photo)}`} aria-current={photo.id === activeId ? 'true' : undefined} onClick={(event) => onSelect(photo.id, event.ctrlKey || event.metaKey, event.shiftKey)}>
        <span className="filmstrip-number">{String(index + 1).padStart(2, '0')}</span><PhotoCanvas photo={photo} maxDimension={230} /><div className="filmstrip-photo-meta"><span>{photoDisplayName(photo)}</span><Rating value={photo.rating} small /></div>
      </button>)}
      <button className="filmstrip-import" onClick={onImport} aria-label="添加更多照片"><ImagePlus size={21} strokeWidth={1.4} /><span>添加照片</span></button>
    </div>
  </footer>;
}
