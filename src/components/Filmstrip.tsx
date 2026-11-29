import { ChevronLeft, ChevronRight, ImagePlus, SlidersHorizontal, Trash2, FolderPlus } from 'lucide-react';
import type { Photo } from '../types';
import { PhotoCanvas } from './PhotoCanvas';
import { Rating } from './Controls';
import { photoDisplayName } from '../lib/library';
import { writePhotoDragData } from '../lib/photo-drag';
import '../styles/reference-selection.css';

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
  autoSync: boolean;
  showAutoSync: boolean;
  canEdit: boolean;
  onAutoSync: (enabled: boolean) => void;
  referenceId?: string | null;
  onSetReference?: (id: string) => void;
}

export function Filmstrip({ photos, activeId, selectedIds, collectionName, onSelect, onPrevious, onNext, onImport, onSync, onDelete, onAddToAlbum, autoSync, showAutoSync, canEdit, onAutoSync, referenceId, onSetReference }: Props) {
  return <footer className="filmstrip">
    <div className="filmstrip-toolbar"><div className="toolbar-group filmstrip-navigation"><button className="icon-button" aria-label="上一张照片" onClick={onPrevious} disabled={!photos.length}><ChevronLeft size={15} /></button><button className="icon-button" aria-label="下一张照片" onClick={onNext} disabled={!photos.length}><ChevronRight size={15} /></button><span className="toolbar-separator" /><strong>{collectionName}</strong><span className="muted filmstrip-count">{photos.length} 张照片</span><span className="filmstrip-selected muted">/ 已选择 {selectedIds.length} 张</span></div><div className="toolbar-group">
      {showAutoSync && <div className={`auto-sync-control ${autoSync ? 'enabled' : ''}`}>
        <button type="button" role="switch" aria-label="自动同步" aria-checked={autoSync} disabled={!canEdit || !activeId} onClick={() => onAutoSync(!autoSync)} title="开启后，后续调整应用到当前选中的照片"><span className="auto-sync-track" aria-hidden="true"><span /></span>自动同步</button>
        <span className="auto-sync-target" aria-label="自动同步目标" aria-live="polite">{autoSync ? `已选 ${selectedIds.length} 张` : '当前照片'}</span>
      </div>}
      <button className="text-button" onClick={onSync} disabled={selectedIds.length < 2 || !canEdit} title="将当前照片的调整应用到已选照片"><SlidersHorizontal size={12} />同步设置</button><button className="icon-button" aria-label="加入收藏夹" title="加入收藏夹" onClick={onAddToAlbum} disabled={!selectedIds.length}><FolderPlus size={14} /></button><button className="icon-button" aria-label="从目录移除所选照片" title="从目录移除" onClick={onDelete} disabled={!selectedIds.length}><Trash2 size={13} /></button></div></div>
    <div className="filmstrip-photos" role="list" aria-label="底部胶片带">
      {photos.map((photo, index) => <div key={photo.id} className="filmstrip-item" role="listitem"><button className={`filmstrip-photo ${photo.id === activeId ? 'current' : ''} ${selectedIds.includes(photo.id) ? 'selected' : ''}`} title={photoDisplayName(photo)} aria-label={`切换到 ${photoDisplayName(photo)}`} aria-current={photo.id === activeId ? 'true' : undefined} draggable={!!onSetReference} onDragStart={event => { if (!onSetReference || !writePhotoDragData(event.dataTransfer, photo.id)) event.preventDefault(); }} onClick={(event) => onSelect(photo.id, event.ctrlKey || event.metaKey, event.shiftKey)}>
        <span className="filmstrip-number">{String(index + 1).padStart(2, '0')}</span><PhotoCanvas photo={photo} maxDimension={230} /><div className="filmstrip-photo-meta"><span>{photoDisplayName(photo)}</span><Rating value={photo.rating} small /></div>
      </button>{onSetReference && <button className={`filmstrip-reference ${referenceId === photo.id ? 'active' : ''}`} aria-label={`设为参考照片：${photoDisplayName(photo)}`} aria-pressed={referenceId === photo.id} title={`设为参考照片：${photoDisplayName(photo)}`} onClick={() => onSetReference(photo.id)}>参</button>}</div>)}
      <button className="filmstrip-import" onClick={onImport} aria-label="添加更多照片"><ImagePlus size={21} strokeWidth={1.4} /><span>添加照片</span></button>
    </div>
  </footer>;
}
