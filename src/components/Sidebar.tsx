import { BookImage, ChevronRight, Folder, FolderOpen, Grid2X2, Flag, Star, Plus, History, Check, Sparkles } from 'lucide-react';
import type { Album, Photo, Preset } from '../types';
import { PRESETS } from '../lib/defaults';
import { Panel } from './Controls';
import { PhotoCanvas } from './PhotoCanvas';
import { PhotoVersionsPanel } from './PhotoVersionsPanel';

interface Props {
  photos: Photo[];
  photo: Photo | null;
  albums: Album[];
  collection: string;
  onCollection: (id: string) => void;
  onAlbum: () => void;
  onPreset: (preset: Preset) => void;
  onHistory: (index: number) => void;
  onImport: () => void;
  onExport: () => void;
  canExport: boolean;
  onCreateCopy: () => void;
  onCreateSnapshot: (name: string) => boolean;
  onRestoreSnapshot: (id: string) => boolean;
  onDeleteSnapshot: (id: string) => void;
}

export function Sidebar({ photos, photo, albums, collection, onCollection, onAlbum, onPreset, onHistory, onImport, onExport, canExport, onCreateCopy, onCreateSnapshot, onRestoreSnapshot, onDeleteSnapshot }: Props) {
  return <aside className="sidebar" aria-label="目录与预设">
    <div className="sidebar-scroll">
      <Panel title="导航器" action={<span className="navigator-fit">适合</span>}>
        <div className="navigator-preview">{photo ? <PhotoCanvas photo={photo} maxDimension={320} /> : <BookImage size={35} strokeWidth={1} />}</div>
        <div className="navigator-caption"><span>{photo?.name ?? '尚未选择照片'}</span>{photo && <span>{photo.width} × {photo.height}</span>}</div>
      </Panel>
      <Panel title="目录">
        <button className={`catalog-row ${collection === 'all' ? 'active' : ''}`} onClick={() => onCollection('all')}><Grid2X2 size={14} /><span>所有照片</span><small>{photos.length}</small></button>
        <button className={`catalog-row ${collection === 'picked' ? 'active' : ''}`} onClick={() => onCollection('picked')}><Flag size={14} /><span>已标记照片</span><small>{photos.filter(p => p.flag === 'picked').length}</small></button>
        <button className={`catalog-row ${collection === 'rated' ? 'active' : ''}`} onClick={() => onCollection('rated')}><Star size={14} /><span>精选照片</span><small>{photos.filter(p => p.rating >= 4).length}</small></button>
      </Panel>
      <Panel title="收藏夹" action={<button className="icon-button" aria-label="新建收藏夹" title="新建收藏夹" onClick={onAlbum}><Plus size={14} /></button>}>
        {albums.map((album) => <button key={album.id} className={`catalog-row ${collection === album.id ? 'active' : ''}`} onClick={() => onCollection(album.id)}><ChevronRight size={11} />{collection === album.id ? <FolderOpen size={14} /> : <Folder size={14} />}<span>{album.name}</span><small>{photos.filter(p => p.albumIds.includes(album.id)).length}</small></button>)}
        {!albums.length && <p className="panel-note">新建收藏夹，整理你的照片。</p>}
      </Panel>
      <Panel title="预设" action={<Sparkles size={13} className="muted" />}>
        <div className="preset-group-label">Classic 精选</div>
        {PRESETS.map((preset, index) => <button className="preset-row" key={preset.id} onClick={() => onPreset(preset)} disabled={!photo}><span className={`preset-swatch swatch-${index}`} /><span>{preset.name}</span><ChevronRight size={12} /></button>)}
      </Panel>
      <PhotoVersionsPanel photo={photo} onCreateCopy={onCreateCopy} onCreateSnapshot={onCreateSnapshot} onRestoreSnapshot={onRestoreSnapshot} onDeleteSnapshot={onDeleteSnapshot} />
      <Panel title="历史记录" defaultOpen={false} action={<History size={13} className="muted" />}>
        {photo ? photo.history.map((entry, index) => <button key={entry.id} className={`history-row ${photo.historyIndex === index ? 'active' : ''} ${index > photo.historyIndex ? 'future' : ''}`} onClick={() => onHistory(index)}><span>{photo.historyIndex === index ? <Check size={12} /> : <span className="history-dot" />}</span><span>{entry.label}</span><small>{new Date(entry.timestamp).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}</small></button>).reverse() : <p className="panel-note">调整历史会显示在这里。</p>}
      </Panel>
    </div>
    <div className="sidebar-footer"><button className="button" onClick={onImport}>导入照片…</button><button className="button" onClick={onExport} disabled={!canExport}>导出…</button></div>
  </aside>;
}
