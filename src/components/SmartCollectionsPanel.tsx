import { useMemo } from 'react';
import { Pencil, Plus, SlidersHorizontal, Trash2 } from 'lucide-react';
import type { Album, Photo } from '../types';
import { createSmartCollectionMatcher, validateSmartCollectionDefinition } from '../lib/smart-collections';
import { Panel } from './Controls';
import './smart-collections.css';

interface Props {
  photos: Photo[];
  albums: Album[];
  collection: string;
  onCollection: (id: string) => void;
  onCreate: () => void;
  onEdit: (album: Album) => void;
  onDelete: (id: string) => void;
}

export function SmartCollectionsPanel({ photos, albums, collection, onCollection, onCreate, onEdit, onDelete }: Props) {
  const rows = useMemo(() => albums.filter(album => 'smart' in album).map(album => ({ album, valid: validateSmartCollectionDefinition(album.smart), count: photos.filter(createSmartCollectionMatcher(album.smart)).length })), [albums, photos]);
  return <Panel title="智能收藏夹" action={<button className="icon-button" aria-label="新建智能收藏夹" title="新建智能收藏夹" onClick={onCreate}><Plus size={14} /></button>}>
    {rows.map(({ album, count, valid }) => <div className={`smart-collection-row ${collection === album.id ? 'active' : ''}`} key={album.id}>
      <button className="catalog-row" aria-label={`打开智能收藏夹 ${album.name}`} title={valid ? album.name : `${album.name} · 条件无效，请编辑修正`} onClick={() => onCollection(album.id)}><SlidersHorizontal size={14} /><span>{album.name}</span><small>{count}</small></button>
      <div className="smart-collection-actions"><button className="icon-button" aria-label={`编辑智能收藏夹 ${album.name}`} onClick={() => onEdit(album)}><Pencil size={12} /></button><button className="icon-button" aria-label={`删除智能收藏夹 ${album.name}`} onClick={() => onDelete(album.id)}><Trash2 size={12} /></button></div>
    </div>)}
    {!rows.length && <p className="panel-note">按星级、关键词、日期等条件自动整理照片。</p>}
  </Panel>;
}
