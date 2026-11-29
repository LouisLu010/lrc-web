import { Flag, Search, SlidersHorizontal, ImagePlus, Check, X, Grid2X2, Image as ImageIcon, Columns2, LayoutGrid, Undo2, Redo2 } from 'lucide-react';
import type { Photo, PhotoRecord } from '../types';
import type { LibraryFilter } from '../lib/library';
import { photoDisplayName } from '../lib/library';
import { writePhotoDragData } from '../lib/photo-drag';
import { Rating } from './Controls';
import { PhotoCanvas } from './PhotoCanvas';
import { COLOR_LABELS } from './Inspector';
import type { LibraryView } from '../lib/library-views';
import { CompareWorkspace } from './CompareWorkspace';
import { LoupeWorkspace, SurveyWorkspace } from './LibrarySelectionViews';
import '../styles/library-views.css';
import '../styles/reference-selection.css';

interface Props {
  view: LibraryView;
  onView: (view: LibraryView) => void;
  photos: Photo[];
  selectedIds: string[];
  activeId: string | null;
  onSelect: (id: string, multiple: boolean, range: boolean) => void;
  onActivate: (id: string) => void;
  onSelectionChange: (ids: string[], activeId: string | null) => void;
  onOpen: (id: string) => void;
  filter: LibraryFilter;
  onFilter: (patch: Partial<LibraryFilter>) => void;
  onMetadata: (id: string, patch: Partial<PhotoRecord>) => void;
  onImport: () => void;
  onSelectAll: () => void;
  onClearFilter: () => void;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  referenceId?: string | null;
  onSetReference?: (id: string) => void;
  onOpenReference?: () => void;
}

export function LibraryWorkspace({ view, onView, photos, selectedIds, activeId, onSelect, onActivate, onSelectionChange, onOpen, filter, onFilter, onMetadata, onImport, onSelectAll, onClearFilter, onUndo, onRedo, canUndo, canRedo, referenceId, onSetReference, onOpenReference }: Props) {
  const viewProps = { photos, selectedIds, activeId, onActivate, onSelectionChange, onMetadata };
  return <main className="library-workspace">
    <div className="workspace-heading"><div className="breadcrumb"><span>图库</span><span>/</span><strong>{photos.length} 张照片</strong></div><button className="text-button" onClick={onSelectAll}>全选</button></div>
    <div className="library-filter"><label className="search-input"><Search size={14} /><input aria-label="搜索照片" placeholder="搜索文件名、关键字、相机…" value={filter.query} onChange={(event) => onFilter({ query: event.target.value })} />{filter.query && <button className="icon-button" aria-label="清空搜索" onClick={() => onFilter({ query: '' })}><X size={13} /></button>}</label><select aria-label="照片排序" value={filter.sort} onChange={(event) => onFilter({ sort: event.target.value as LibraryFilter['sort'] })}><option value="imported">导入顺序</option><option value="name">文件名称</option><option value="rating">星级优先</option></select></div>
    <div className="attribute-filter"><SlidersHorizontal size={12} /><span>属性</span><select aria-label="评级筛选" value={filter.minRating} onChange={(event) => onFilter({ minRating: Number(event.target.value) })}><option value={0}>所有评级</option>{[1, 2, 3, 4, 5].map(star => <option key={star} value={star}>{star} 星及以上</option>)}</select><select aria-label="标记筛选" value={filter.flag} onChange={(event) => onFilter({ flag: event.target.value as LibraryFilter['flag'] })}><option value="all">所有标记</option><option value="picked">留用照片</option><option value="rejected">排除照片</option><option value="none">未标记</option></select><select aria-label="颜色筛选" value={filter.color} onChange={(event) => onFilter({ color: event.target.value as LibraryFilter['color'] })}><option value="all">所有颜色</option>{COLOR_LABELS.map(label => <option key={label.value} value={label.value}>{label.name}</option>)}</select></div>
    <div className="library-view-toolbar"><div className="toolbar-group" role="group" aria-label="图库视图">{([{ id: 'grid', name: '网格视图', key: 'G', Icon: Grid2X2 }, { id: 'loupe', name: '单张视图', key: 'E', Icon: ImageIcon }, { id: 'compare', name: '比较视图', key: 'C', Icon: Columns2 }, { id: 'survey', name: '筛选视图', key: 'N', Icon: LayoutGrid }] as const).map(item => <button key={item.id} className={`button compact ${view === item.id ? 'active' : ''}`} aria-label={item.name} aria-pressed={view === item.id} title={`${item.name}（${item.key}）`} onClick={() => onView(item.id)}><item.Icon size={15} /><span>{item.name.slice(0, 2)}</span></button>)}</div><div className="toolbar-group">
      <button className="icon-button" aria-label="撤销" title="撤销（⌘ / Ctrl Z）" disabled={!canUndo} onClick={onUndo}><Undo2 size={15} /></button>
      <button className="icon-button" aria-label="重做" title="重做（⌘ / Ctrl Shift Z）" disabled={!canRedo} onClick={onRedo}><Redo2 size={15} /></button>
      {onOpenReference && <button className="button compact" aria-label="在参考视图中打开" title="在参考视图中打开（Shift+R）" disabled={!activeId} onClick={onOpenReference}>参考视图</button>}
      {view !== 'grid' && <button className="button compact" disabled={!activeId} onClick={() => { if (activeId) onOpen(activeId); }}>修改照片</button>}
    </div></div>
    {view === 'grid' ? <div className="photo-grid" role="list" aria-label="照片图库">
      {photos.map((photo, index) => <article className={`photo-card ${selectedIds.includes(photo.id) ? 'selected' : ''} ${activeId === photo.id ? 'current' : ''}`} key={photo.id} role="listitem" style={photo.color !== 'none' ? { borderBottomColor: COLOR_LABELS.find(label => label.value === photo.color)?.color } : undefined}>
        <div className="photo-card-heading"><span>{String(index + 1).padStart(2, '0')}</span><div className="reference-card-actions">{onSetReference && <button className={`reference-card-action ${referenceId === photo.id ? 'active' : ''}`} aria-label={`设为参考照片：${photoDisplayName(photo)}`} aria-pressed={referenceId === photo.id} onClick={() => onSetReference(photo.id)}>参考</button>}<button className={`selection-check ${selectedIds.includes(photo.id) ? 'checked' : ''}`} aria-label={`选择 ${photoDisplayName(photo)}`} onClick={() => onSelect(photo.id, true, false)}>{selectedIds.includes(photo.id) && <Check size={10} />}</button></div></div>
        <button className="photo-card-image" aria-label={`查看 ${photoDisplayName(photo)}`} draggable={!!onSetReference} onDragStart={event => { if (!onSetReference || !writePhotoDragData(event.dataTransfer, photo.id)) event.preventDefault(); }} onClick={(event) => {
          if (!event.metaKey && !event.ctrlKey && !event.shiftKey && selectedIds.includes(photo.id)) onActivate(photo.id);
          else onSelect(photo.id, event.metaKey || event.ctrlKey, event.shiftKey);
        }} onDoubleClick={() => onOpen(photo.id)} onKeyDown={(event) => { if (event.key === 'Enter') onOpen(photo.id); }}><PhotoCanvas photo={photo} maxDimension={400} /></button>
        <div className="photo-card-details"><span title={photoDisplayName(photo)}>{photoDisplayName(photo)}</span><div><Rating value={photo.rating} onChange={(rating) => onMetadata(photo.id, { rating })} small /><button className={`icon-button ${photo.flag === 'picked' ? 'active' : ''}`} aria-label={`标记 ${photoDisplayName(photo)}`} onClick={() => onMetadata(photo.id, { flag: photo.flag === 'picked' ? 'none' : 'picked' })}><Flag size={11} fill={photo.flag === 'picked' ? 'currentColor' : 'none'} /></button></div></div>
      </article>)}
      {!photos.length && <div className="empty-workspace"><ImagePlus size={38} strokeWidth={1} /><h2>这里还没有照片</h2><p>导入照片，或清除筛选条件。</p><div className="button-row"><button className="button primary" onClick={onImport}>导入照片</button><button className="button" onClick={onClearFilter}>清除筛选</button></div></div>}
    </div> : view === 'compare' ? <CompareWorkspace key={filter.collection} {...viewProps} /> : view === 'survey' ? <SurveyWorkspace {...viewProps} /> : <LoupeWorkspace {...viewProps} />}
    <div className="library-footer"><span>已选择 {selectedIds.filter(id => photos.some(photo => photo.id === id)).length} 张</span><span>{view === 'grid' ? '双击照片进入修改 · ⌘ / Ctrl 多选' : 'G 网格 · E 单张 · C 比较 · N 筛选'}</span></div>
  </main>;
}
