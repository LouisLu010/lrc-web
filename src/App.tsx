import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { AlertCircle, Check, ChevronDown, Database, Download, HelpCircle, ImagePlus, LoaderCircle, PanelLeftClose, PanelRightClose, X } from 'lucide-react';
import type { Album, EditSettings, Module, PhotoRecord, Preset } from './types';
import { useCatalog } from './hooks/useCatalog';
import { usePhotoHistogram } from './hooks/usePhotoHistogram';
import { useDevelopReference } from './hooks/useDevelopReference';
import { useClippingWarnings } from './hooks/useClippingWarnings';
import type { ReferenceColorReadout } from './hooks/useReferenceColor';
import { defaultEdits, PRESETS } from './lib/defaults';
import { editIntentKey, resolveEditPatch, type EditIntent } from './lib/edit-intent';
import { loadImage, renderPhoto, suggestAutoEdits } from './lib/image-engine';
import { filterPhotos, INITIAL_FILTER, type LibraryFilter } from './lib/library';
import type { LibraryView } from './lib/library-views';
import { QUICK_DEVELOP_LABELS, quickDevelopTargetIds, resolveQuickDevelop, type QuickDevelopAction } from './lib/quick-develop';
import { DEFAULT_RETOUCH_BRUSH, type RetouchBrushSettings, type RetouchPoint } from './lib/retouch';
import { selectEditSettings, type EditGroupId } from './lib/edit-transfer';
import { Sidebar } from './components/Sidebar';
import { Inspector, type EditTool } from './components/Inspector';
import { DevelopWorkspace, type ComparisonLayout, type ComparisonMode, type DevelopView } from './components/DevelopWorkspace';
import { LibraryWorkspace } from './components/LibraryWorkspace';
import { Filmstrip } from './components/Filmstrip';
import { PublicationWorkspace } from './components/PublicationWorkspace';
import { AlbumDialog, ExportDialog, HelpDialog, ImportDialog } from './components/Dialogs';
import { Modal } from './components/Controls';
import { CatalogDialog } from './components/CatalogDialog';
import { EditTransferDialog } from './components/EditTransferDialog';
import { SmartCollectionDialog } from './components/SmartCollectionDialog';
import { ReferencePhotoDialog } from './components/ReferencePhotoDialog';
import './styles.css';

const MODULES: { id: Module; name: string }[] = [
  { id: 'library', name: '图库' }, { id: 'develop', name: '修改照片' }, { id: 'book', name: '画册' },
  { id: 'slideshow', name: '幻灯片' }, { id: 'print', name: '打印' }, { id: 'web', name: 'Web' },
];

export default function App() {
  const catalog = useCatalog();
  const { photos, activePhoto, selectedId, setSelectedId, ready, busy } = catalog;
  const [module, setModule] = useState<Module>('develop');
  const [libraryView, setLibraryView] = useState<LibraryView>('grid');
  const [filter, setFilter] = useState<LibraryFilter>(INITIAL_FILTER);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [tool, setTool] = useState<EditTool>('adjust');
  const [cropRatio, setCropRatio] = useState(0);
  const [cropResetVersion, setCropResetVersion] = useState(0);
  const [maskId, setMaskId] = useState<string | null>(null);
  const [retouchBrush, setRetouchBrush] = useState<RetouchBrushSettings>(DEFAULT_RETOUCH_BRUSH);
  const [retouchSource, setRetouchSource] = useState<RetouchPoint | null>(null);
  const [retouchSampling, setRetouchSampling] = useState(false);
  const [retouchId, setRetouchId] = useState<string | null>(null);
  const [developView, setDevelopView] = useState<DevelopView>('after');
  const [comparisonLayout, setComparisonLayout] = useState<ComparisonLayout>(() => window.matchMedia('(max-width: 760px)').matches ? 'top-bottom' : 'left-right');
  const [comparisonMode, setComparisonMode] = useState<ComparisonMode>('full');
  const [clipboard, setClipboard] = useState<Partial<EditSettings> | null>(null);
  const [dialog, setDialog] = useState<'import' | 'export' | 'album' | 'help' | 'delete' | 'catalog' | 'copy' | 'sync' | 'smart' | 'deleteSmart' | 'reference' | 'referenceCrop' | null>(null);
  const [editingSmartAlbum, setEditingSmartAlbum] = useState<Album | null>(null);
  const [toast, setToast] = useState('');
  const [sidebarHidden, setSidebarHidden] = useState(false);
  const [inspectorHidden, setInspectorHidden] = useState(false);
  const [mobileInspector, setMobileInspector] = useState(false);
  const [mobileSidebar, setMobileSidebar] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [publicationScope, setPublicationScope] = useState<'collection' | 'selected'>('collection');
  const [autoSync, setAutoSync] = useState(false);
  const [referenceBefore, setReferenceBefore] = useState(false);
  const [referenceReadout, setReferenceReadout] = useState<ReferenceColorReadout | null>(null);
  const [deletingPhotos, setDeletingPhotos] = useState(false);
  const deletingRef = useRef(false);
  const reference = useDevelopReference({ photos, module, initialLayout: comparisonLayout, reconcile: !deletingPhotos });
  const autoRequest = useRef(0);
  const editGesture = useRef(0);
  const showingBefore = developView === 'before' && tool === 'adjust' || developView === 'reference' && referenceBefore;
  const clippingEnabled = module === 'develop' && tool === 'adjust' && !showingBefore && !!activePhoto;
  const clipping = useClippingWarnings(activePhoto, clippingEnabled, `${module}:${developView}:${tool}:${referenceBefore}`);
  const { histogram, onRender: handleRender } = usePhotoHistogram(activePhoto, module !== 'develop' ? 300 : showingBefore ? 1400 : null, module === 'develop' ? `${developView}:${tool}:${developView === 'reference' && referenceBefore}` : module);

  const filteredPhotos = useMemo(() => filterPhotos(photos, filter, catalog.albums), [photos, filter, catalog.albums]);
  const effectiveIds = useMemo(() => { const visibleIds = new Set(filteredPhotos.map(photo => photo.id)); const ids = selectedIds.filter(id => visibleIds.has(id)); return ids.length ? ids : selectedId && visibleIds.has(selectedId) ? [selectedId] : []; }, [filteredPhotos, selectedIds, selectedId]);
  const selectedPhotos = useMemo(() => photos.filter(photo => effectiveIds.includes(photo.id)), [photos, effectiveIds]);
  const collectionName = filter.collection === 'all' ? '所有照片' : filter.collection === 'picked' ? '已标记照片' : filter.collection === 'rated' ? '精选照片' : catalog.albums.find(album => album.id === filter.collection)?.name ?? '当前集合';
  const isPublication = module !== 'develop' && module !== 'library';
  const quickTargetIds = quickDevelopTargetIds(libraryView, effectiveIds, selectedId);
  const editTargetIds = module === 'library' ? quickTargetIds : autoSync && module === 'develop' ? effectiveIds : selectedId ? [selectedId] : [];
  const quickPresets = useMemo(() => [...PRESETS, ...catalog.presets], [catalog.presets]);
  const notify = useCallback((message: string) => setToast(message), []);

  useEffect(() => { if (!toast) return; const timeout = setTimeout(() => setToast(''), 3800); return () => clearTimeout(timeout); }, [toast]);
  useEffect(() => { setMaskId(null); setRetouchSource(null); setRetouchId(null); setRetouchSampling(false); }, [selectedId]);
  useEffect(() => { if (retouchId && !activePhoto?.edits.retouches.some(stroke => stroke.id === retouchId)) setRetouchId(null); }, [activePhoto?.edits.retouches, retouchId]);
  useEffect(() => { if (maskId && !activePhoto?.edits.masks.some(mask => mask.id === maskId)) setMaskId(null); }, [activePhoto?.edits.masks, maskId]);
  useEffect(() => {
    if (ready && selectedId && !filteredPhotos.some(photo => photo.id === selectedId)) {
      setSelectedId(filteredPhotos[0]?.id ?? null);
      setSelectedIds(filteredPhotos[0] ? [filteredPhotos[0].id] : []);
    }
  }, [filteredPhotos, ready, selectedId, setSelectedId]);

  const handleSelect = (id: string, multiple = false, range = false) => {
    if (range && selectedId) {
      const first = filteredPhotos.findIndex(photo => photo.id === selectedId);
      const last = filteredPhotos.findIndex(photo => photo.id === id);
      if (first !== -1 && last !== -1) setSelectedIds(filteredPhotos.slice(Math.min(first, last), Math.max(first, last) + 1).map(photo => photo.id));
    } else if (multiple) {
      const next = effectiveIds.includes(id) ? effectiveIds.filter(item => item !== id) : [...effectiveIds, id];
      setSelectedIds(next);
      setSelectedId(next.includes(id) ? id : next[0] ?? null);
      return;
    } else setSelectedIds([id]);
    setSelectedId(id);
  };
  const navigatePhoto = (direction: number) => { if (!filteredPhotos.length) return; const index = filteredPhotos.findIndex(photo => photo.id === selectedId); handleSelect(filteredPhotos[(index + direction + filteredPhotos.length) % filteredPhotos.length].id); };
  const changeDevelopView = (view: DevelopView) => { setTool('adjust'); setDevelopView(view); setReferenceBefore(false); };
  const enterReference = () => { if (activePhoto) { setModule('develop'); changeDevelopView('reference'); } };
  const assignReference = (id: string) => {
    if (!reference.setReference(id)) return false;
    if (module === 'develop' && developView !== 'reference') enterReference();
    return true;
  };
  const activateReferenceDrop = (id: string) => {
    if (!filteredPhotos.some(photo => photo.id === id)) return;
    if (effectiveIds.includes(id)) setSelectedId(id); else handleSelect(id);
  };
  const requestTool = (next: EditTool) => {
    if (next === 'crop' && module === 'develop' && developView === 'reference') { setDialog('referenceCrop'); return; }
    setTool(next); setModule('develop'); setReferenceBefore(false);
    if (developView !== 'reference' || module !== 'develop') setDevelopView('after');
  };
  const removeSelectedPhotos = async () => {
    if (deletingRef.current || !catalog.canWrite) return;
    const targetIds = [...effectiveIds];
    deletingRef.current = true; setDeletingPhotos(true);
    try {
      if (!await catalog.removePhotos(targetIds)) { setSelectedIds(targetIds); return; }
      setSelectedIds([]); setDialog(null); notify('已从目录中移除照片');
    } catch { setSelectedIds(targetIds); catalog.setError('移除照片失败，请重试。'); }
    finally { deletingRef.current = false; setDeletingPhotos(false); }
  };
  const updateFilter = (patch: Partial<LibraryFilter>) => { const next = { ...filter, ...patch }; setFilter(next); const filtered = filterPhotos(photos, next, catalog.albums); const visibleIds = new Set(filtered.map(photo => photo.id)); setSelectedIds(ids => ids.filter(id => visibleIds.has(id))); if (!filtered.some(photo => photo.id === selectedId)) { setSelectedId(filtered[0]?.id ?? null); setSelectedIds(filtered[0] ? [filtered[0].id] : []); } };
  const updateMetadata = (patch: Partial<PhotoRecord>) => { if (activePhoto) catalog.updatePhoto(activePhoto.id, patch); };
  const applyEdit = (patch: Partial<EditSettings>, label: string, intent?: EditIntent, discrete = false) => {
    const completed = discrete || /^(绘制|移动蒙版|蒙版笔触 |修复笔触 |重置|清空|清除|创建|删除|粘贴|预设|彩色|黑白|裁剪|顺时针|逆时针|水平翻转|原照)/.test(label);
    return catalog.editPhotos(editTargetIds, edits => resolveEditPatch(edits, patch, intent), label, {
      coalesceKey: completed ? false : `${selectedId}:${autoSync && module === 'develop'}:${editGesture.current}:${editIntentKey(patch, intent)}`,
    });
  };
  const quickEdit = (action: QuickDevelopAction) => {
    const label = action.kind === 'increment' ? `快速调整：${QUICK_DEVELOP_LABELS[action.field]}`
      : action.kind === 'reset-field' ? `快速重置：${QUICK_DEVELOP_LABELS[action.field]}`
        : action.kind === 'reset-all' ? '重置调整' : action.monochrome ? '黑白' : '彩色';
    catalog.editPhotos(quickTargetIds, edits => resolveQuickDevelop(edits, action), label, { coalesceKey: false });
  };
  const applyPreset = (preset: Preset) => {
    if (applyEdit(preset.settings, `预设：${preset.name}`, undefined, true)) notify(`已将「${preset.name}」应用到 ${editTargetIds.length} 张照片`);
    if (module !== 'library') { setModule('develop'); setTool('adjust'); }
  };
  const restoreSnapshot = (id: string) => {
    const snapshot = activePhoto?.snapshots?.find(item => item.id === id);
    if (!activePhoto || !snapshot) return false;
    const targets = module === 'library' ? [activePhoto.id] : editTargetIds;
    return catalog.editPhotos(targets, () => snapshot.settings, `恢复快照：${snapshot.name}`, { coalesceKey: false });
  };
  const showBeforeComparison = () => {
    setModule('develop'); setTool('adjust'); setDevelopView('compare');
    setMobileSidebar(false); setMobileInspector(false);
  };
  const copySettings = () => { if (activePhoto) setDialog('copy'); };
  const pasteSettings = () => { if (clipboard && activePhoto && applyEdit(clipboard, '粘贴调整设置', undefined, true)) notify(`已将复制的调整应用到 ${editTargetIds.length} 张照片`); };
  const syncSettings = () => { if (activePhoto && effectiveIds.length > 1) setDialog('sync'); };
  const transferSettings = (groups: EditGroupId[]) => {
    if (!activePhoto) return;
    const patch = selectEditSettings(activePhoto.edits, groups);
    if (dialog === 'copy') { setClipboard(patch); notify(`已复制 ${groups.length} 组调整设置`); }
    else if (catalog.editPhotos(effectiveIds.filter(id => id !== activePhoto.id), () => patch, '同步调整设置', { coalesceKey: false })) notify(`已将所选调整同步到 ${effectiveIds.length - 1} 张照片`);
    setDialog(null);
  };
  const createVirtualCopy = () => {
    const id = catalog.createVirtualCopy();
    if (!id) return;
    setSelectedIds([id]);
    setFilter(INITIAL_FILTER);
    notify('已创建独立编辑的虚拟副本');
  };
  const importFiles = async (files: File[]) => { if (!catalog.canWrite || busy || !files.length) return; await catalog.importFiles(files); setDialog(null); setFilter(INITIAL_FILTER); setSelectedIds([]); setLibraryView('grid'); setModule('library'); };
  const autoEdit = async () => {
    if (!activePhoto) return;
    const request = ++autoRequest.current;
    const ids = [...editTargetIds];
    const result = await catalog.runAsyncEdits(ids, async photo => {
      const image = await loadImage(photo.url);
      const canvas = renderPhoto(image, photo.edits, { maxDimension: 400, before: true });
      const context = canvas.getContext('2d');
      if (!context) throw new Error('无法读取照片像素。');
      return suggestAutoEdits(context.getImageData(0, 0, canvas.width, canvas.height).data);
    }, '自动调整');
    if (request !== autoRequest.current) return;
    if (result === 'applied') notify(ids.length === 1 ? `已自动调整「${activePhoto.name}」` : `已分别自动调整 ${ids.length} 张照片`);
    else if (result === 'unchanged') notify('照片已经处于建议的自动调整状态');
    else if (result === 'stale') notify('照片在计算期间发生变化，此次自动调整已取消');
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.altKey) return;
      const target = event.target as HTMLElement;
      if (target.closest('input, textarea, select, [contenteditable="true"]') || dialog || document.querySelector('dialog[open]') || !ready) return;
      const command = event.metaKey || event.ctrlKey;
      const key = event.key.toLowerCase();
      if (command && key === 'z') { event.preventDefault(); if (event.shiftKey) catalog.redo(); else catalog.undo(); }
      else if (command && key === 'c') { event.preventDefault(); copySettings(); }
      else if (command && key === 'v') { event.preventDefault(); pasteSettings(); }
      else if (command && key === 'a') { event.preventDefault(); setSelectedIds(filteredPhotos.map(photo => photo.id)); }
      else if (!command && ['g', 'e', 'c', 'n'].includes(key)) {
        event.preventDefault();
        setLibraryView(({ g: 'grid', e: 'loupe', c: 'compare', n: 'survey' } as const)[key as 'g' | 'e' | 'c' | 'n']);
        setModule('library');
      }
      else if (!command && event.shiftKey && key === 'r') { event.preventDefault(); if (!event.repeat) enterReference(); }
      else if (!command && key === 'd') { setModule('develop'); changeDevelopView('after'); }
      else if (!command && key === 'r') { event.preventDefault(); if (!event.repeat) requestTool('crop'); }
      else if (!command && key === 'q') { requestTool('retouch'); }
      else if (!command && !event.shiftKey && key === 'j' && clippingEnabled) { event.preventDefault(); if (!event.repeat) clipping.toggleAll(); }
      else if (!command && (key === 'y' || key === '\\')) {
        event.preventDefault();
        if (!event.repeat && activePhoto) {
          if (key === '\\' && module === 'develop' && developView === 'reference') setReferenceBefore(value => !value);
          else { setModule('develop'); changeDevelopView(key === 'y' ? developView === 'compare' ? 'after' : 'compare' : developView === 'before' ? 'after' : 'before'); }
        }
      }
      else if (!command && (module === 'library' || module === 'develop')) {
        if (key === 'arrowright') { event.preventDefault(); navigatePhoto(1); }
        else if (key === 'arrowleft') { event.preventDefault(); navigatePhoto(-1); }
        else if (/^[0-5]$/.test(key)) updateMetadata({ rating: Number(key) });
        else if (key === 'p') updateMetadata({ flag: 'picked' });
        else if (key === 'x') updateMetadata({ flag: 'rejected' });
        else if (key === 'u') updateMetadata({ flag: 'none' });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const dragOver = (event: DragEvent<HTMLDivElement>) => { if (event.dataTransfer.types.includes('Files') && catalog.canWrite && !dialog) { event.preventDefault(); setDragging(true); } };

  return <div className={`app-shell ${mobileInspector ? 'mobile-inspector-open' : ''} ${mobileSidebar ? 'mobile-sidebar-open' : ''}`}
    onFocusCapture={() => { editGesture.current++; }}
    onPointerDownCapture={event => {
      if (event.isPrimary && event.button === 0 && document.activeElement !== document.body && document.activeElement?.contains(event.target as Node)) editGesture.current++;
    }}
    onPointerUpCapture={event => { if (event.isPrimary && event.button === 0) editGesture.current++; }}
    onPointerCancelCapture={() => { editGesture.current++; }}
    onDragOver={dragOver} onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false); }} onDrop={(event) => { if (!dialog) { event.preventDefault(); setDragging(false); void importFiles(Array.from(event.dataTransfer.files)); } }}>
    <header className="app-header"><div className="brand"><div className="brand-mark">Cr</div><div><strong>CLASSIC</strong><span>WEB DARKROOM</span></div></div><nav className="module-navigation" aria-label="工作模块">{MODULES.map(item => <button key={item.id} className={module === item.id ? 'active' : ''} aria-current={module === item.id ? 'page' : undefined} onClick={() => setModule(item.id)}>{item.name}</button>)}</nav><div className="header-actions"><button className="icon-button" aria-label="目录备份与恢复" title="目录备份与恢复" disabled={!catalog.canWrite || busy} onClick={() => setDialog('catalog')}><Database size={17} /></button><button className="icon-button" aria-label="使用帮助" title="帮助与快捷键" onClick={() => setDialog('help')}><HelpCircle size={17} /></button><button className="button header-export" onClick={() => setDialog('export')} disabled={!selectedPhotos.length}><Download size={14} /><span>导出</span><ChevronDown size={11} /></button></div></header>
    <div className="catalog-bar">
      <div className="toolbar-group">
        <button className={`icon-button desktop-panel-toggle ${sidebarHidden ? '' : 'active'}`} title="显示或隐藏左侧面板" aria-label="切换左侧面板" onClick={() => setSidebarHidden(value => !value)}><PanelLeftClose size={14} /></button>
        <button className="icon-button mobile-panel-toggle" aria-label="打开目录面板" aria-expanded={mobileSidebar} onClick={() => { setMobileSidebar(value => !value); setMobileInspector(false); }}><PanelLeftClose size={17} /></button>
        <span className="catalog-dot" /><span>我的照片目录</span><span className="muted catalog-bar-path">/ {collectionName}</span>
      </div>
      <div className="toolbar-group">
        {isPublication && <select className="publication-source" aria-label="出版照片来源" value={publicationScope} onChange={(event) => setPublicationScope(event.target.value as typeof publicationScope)}><option value="collection">当前集合 · {filteredPhotos.length} 张</option><option value="selected">已选照片 · {selectedPhotos.length} 张</option></select>}
        <span className={`save-status ${catalog.saveState}`} role="status">{busy || catalog.saveState === 'saving' ? <LoaderCircle size={11} className="spin" /> : catalog.saveState === 'error' ? <AlertCircle size={11} /> : <Check size={11} />}{!ready ? '正在打开目录' : busy ? '正在导入' : catalog.saveState === 'saving' ? '正在保存' : catalog.saveState === 'error' ? '保存失败' : '已保存到本地'}</span>
        <button className="icon-button desktop-panel-toggle" aria-label="切换右侧面板" title="显示或隐藏调整面板" onClick={() => setInspectorHidden(value => !value)}><PanelRightClose size={14} /></button>
        <button className="icon-button mobile-panel-toggle" aria-label="打开调整面板" aria-expanded={mobileInspector} onClick={() => { setMobileInspector(value => !value); setMobileSidebar(false); }}><PanelRightClose size={17} /></button>
      </div>
    </div>
    {catalog.error && <div className="error-banner" role="alert"><AlertCircle size={15} /><span>{catalog.error}</span><button className="icon-button" aria-label="关闭提示" onClick={() => catalog.setError(null)}><X size={14} /></button></div>}
    <div className={`workspace ${sidebarHidden ? 'sidebar-hidden' : ''} ${inspectorHidden && !isPublication ? 'inspector-hidden' : ''}`}>
      <Sidebar photos={photos} photo={activePhoto} albums={catalog.albums} collection={filter.collection} onCollection={(collection) => updateFilter({ ...INITIAL_FILTER, collection })} onAlbum={() => { if (catalog.canWrite) setDialog('album'); }} onPreset={applyPreset} onHistory={catalog.restoreHistory} onImport={() => { if (catalog.canWrite) setDialog('import'); }} onExport={() => setDialog('export')} canExport={selectedPhotos.length > 0}
        onCreateCopy={createVirtualCopy} onCreateSnapshot={catalog.createSnapshot} onRestoreSnapshot={restoreSnapshot} onDeleteSnapshot={catalog.deleteSnapshot}
        onRenameSnapshot={catalog.renameSnapshot} onUpdateSnapshot={catalog.updateSnapshot}
        onSetSnapshotAsBefore={(photoId, snapshotId) => { if (!catalog.canWrite || busy) return false; const saved = catalog.setSnapshotAsBefore(photoId, snapshotId); if (saved) showBeforeComparison(); return saved; }}
        onSetHistoryAsBefore={(photoId, historyId) => { if (!catalog.canWrite || busy) return false; const saved = catalog.setHistoryAsBefore(photoId, historyId); if (saved) showBeforeComparison(); return saved; }}
        onResetBeforeSettings={catalog.resetBeforeSettings} previewEnabled={!dialog}
        presets={catalog.presets} canWrite={catalog.canWrite && !busy} onSavePreset={catalog.savePreset} onDeletePreset={catalog.removePreset} onImportPresets={catalog.importPresets}
        onCreateSmartCollection={() => { if (catalog.canWrite && !busy) { setEditingSmartAlbum(null); setDialog('smart'); } }}
        onEditSmartCollection={album => { if (catalog.canWrite && !busy) { setEditingSmartAlbum(album); setDialog('smart'); } }}
        onDeleteSmartCollection={id => { if (catalog.canWrite && !busy) { setEditingSmartAlbum(catalog.albums.find(album => album.id === id) ?? null); setDialog('deleteSmart'); } }}
      />
      {module === 'library' ? <LibraryWorkspace
        photos={filteredPhotos} selectedIds={effectiveIds} activeId={selectedId}
        view={libraryView} onView={setLibraryView} onActivate={setSelectedId}
        onSelectionChange={(ids, activeId) => { setSelectedIds(ids); setSelectedId(activeId); }}
        onSelect={handleSelect} onOpen={(id) => { handleSelect(id); setModule('develop'); }}
        filter={filter} onFilter={updateFilter} onMetadata={catalog.updatePhoto}
        onImport={() => { if (catalog.canWrite) setDialog('import'); }}
        onSelectAll={() => setSelectedIds(filteredPhotos.map(photo => photo.id))}
        onClearFilter={() => updateFilter(INITIAL_FILTER)}
        onUndo={catalog.undo} onRedo={catalog.redo} canUndo={catalog.canUndo} canRedo={catalog.canRedo}
        referenceId={reference.referenceId} onSetReference={assignReference} onOpenReference={enterReference}
      /> : module === 'develop' ? <DevelopWorkspace
        photo={activePhoto} view={developView} onViewChange={changeDevelopView}
        onColorReadout={setReferenceReadout}
        clipping={clippingEnabled ? clipping.controls.visible : undefined} onClippingChange={clippingEnabled ? clipping.onClippingChange : undefined}
        reference={{ photo: reference.referencePhoto, layout: reference.layout, locked: reference.locked, activeBefore: referenceBefore,
          onLayoutChange: reference.setLayout, onLockedChange: reference.setLocked, onActiveBeforeChange: setReferenceBefore,
          onChoose: () => setDialog('reference'), onClear: () => { reference.setReference(null); }, onAssign: assignReference, onActivate: activateReferenceDrop }}
        comparisonLayout={comparisonLayout} onComparisonLayoutChange={setComparisonLayout} canWrite={catalog.canWrite && !busy}
        comparisonMode={comparisonMode} onComparisonModeChange={setComparisonMode}
        onCopyAfterToBefore={() => { if (activePhoto && catalog.canWrite && !busy && catalog.copyAfterToBefore(activePhoto.id)) showBeforeComparison(); }}
        onCopyBeforeToAfter={() => { if (activePhoto && catalog.canWrite && !busy && catalog.copyBeforeToAfter(activePhoto.id)) showBeforeComparison(); }}
        onSwapBeforeAfter={() => { if (activePhoto && catalog.canWrite && !busy && catalog.swapBeforeAfter(activePhoto.id)) showBeforeComparison(); }}
        tool={tool} cropRatio={cropRatio} cropResetVersion={cropResetVersion} maskId={maskId}
        retouchBrush={retouchBrush} retouchSource={retouchSource} retouchSampling={retouchSampling} retouchId={retouchId}
        onRetouchSource={setRetouchSource} onRetouchSampling={setRetouchSampling} onRetouchSelect={setRetouchId}
        onEdit={applyEdit} onMetadata={updateMetadata} onRender={handleRender}
        onGrid={() => { setLibraryView('grid'); setModule('library'); }} onImport={() => { if (catalog.canWrite) setDialog('import'); }}
        onUndo={catalog.undo} onRedo={catalog.redo} canUndo={catalog.canUndo} canRedo={catalog.canRedo} onToolDone={() => setTool('adjust')}
      /> : <PublicationWorkspace
        key={module} photos={publicationScope === 'selected' ? selectedPhotos : filteredPhotos}
        module={module} onNotify={notify} onError={catalog.setError}
      />}
      {!isPublication && <Inspector
        photo={activePhoto} histogram={histogram} tool={tool}
        clipping={module === 'develop' ? clipping.controls : undefined}
        colorReadout={module === 'develop' && developView === 'reference' && activePhoto ? { value: referenceReadout, activeBefore: referenceBefore, enabled: tool === 'adjust' } : undefined}
        onTool={requestTool}
        retouchBrush={retouchBrush} onRetouchBrush={(patch) => setRetouchBrush(value => ({ ...value, ...patch }))}
        retouchSource={retouchSource} retouchSampling={retouchSampling} onRetouchSampling={setRetouchSampling}
        retouchId={retouchId} onRetouchSelect={setRetouchId}
        onEdit={applyEdit} onMetadata={updateMetadata} onAuto={() => void autoEdit()}
        onReset={() => { setCropResetVersion(value => value + 1); applyEdit(defaultEdits(), '重置调整', undefined, true); }}
        onCopy={copySettings} onPaste={pasteSettings} hasCopied={!!clipboard}
        maskId={maskId} onMask={setMaskId} cropRatio={cropRatio} onCropRatio={setCropRatio}
        onCropReset={() => setCropResetVersion(value => value + 1)} library={module === 'library'}
        quickTargetCount={quickTargetIds.length} onQuickEdit={quickEdit} quickPresets={quickPresets} onPreset={applyPreset} canEdit={catalog.canWrite && !busy}
      />}
    </div>
    <Filmstrip photos={filteredPhotos} activeId={selectedId} selectedIds={effectiveIds} collectionName={collectionName} onSelect={handleSelect} onPrevious={() => navigatePhoto(-1)} onNext={() => navigatePhoto(1)} onImport={() => { if (catalog.canWrite) setDialog('import'); }} onSync={syncSettings} onDelete={() => { if (catalog.canWrite) setDialog('delete'); }} onAddToAlbum={() => { if (catalog.canWrite) setDialog('album'); }}
      autoSync={autoSync} showAutoSync={module === 'develop'} canEdit={catalog.canWrite && !busy} onAutoSync={setAutoSync}
      referenceId={reference.referenceId} onSetReference={isPublication ? undefined : assignReference} />
    <div className="app-statusbar"><span>CLASSIC <span className="muted">/ WEB 暗房</span></span><span className="status-privacy">照片在本地 · 创作由你掌控</span><span>{photos.length} 张照片<span className="muted"> · sRGB</span></span></div>
    {dialog === 'import' && <ImportDialog busy={busy} onClose={() => setDialog(null)} onFiles={(files) => void importFiles(files)} />}
    {dialog === 'export' && <ExportDialog selected={selectedPhotos} allPhotos={filteredPhotos} onClose={() => setDialog(null)} onDone={notify} />}
    {dialog === 'album' && <AlbumDialog albums={catalog.albums.filter(album => !('smart' in album))} count={effectiveIds.length} onClose={() => setDialog(null)} onCreate={(name, include) => { const album = catalog.createAlbum(name); if (!album) return; if (include) catalog.addToAlbum(effectiveIds, album.id); setDialog(null); notify(`已创建收藏夹「${album.name}」`); }} onAdd={(id) => { catalog.addToAlbum(effectiveIds, id); setDialog(null); notify('已添加到收藏夹'); }} />}
    {dialog === 'smart' && <SmartCollectionDialog photos={photos} album={editingSmartAlbum} onClose={() => setDialog(null)} onSave={(name, definition) => {
      const album = catalog.saveSmartCollection(name, definition, editingSmartAlbum?.id);
      if (!album) return false;
      const nextFilter = { ...INITIAL_FILTER, collection: album.id };
      const matching = filterPhotos(photos, nextFilter, [...catalog.albums.filter(item => item.id !== album.id), album]);
      setFilter(nextFilter); setSelectedId(matching[0]?.id ?? null); setSelectedIds(matching[0] ? [matching[0].id] : []); setModule('library');
      notify(`已保存智能收藏夹「${album.name}」`); return true;
    }} />}
    {dialog === 'deleteSmart' && editingSmartAlbum && <Modal title="删除智能收藏夹" onClose={() => setDialog(null)}><div className="modal-body"><p>删除智能收藏夹「{editingSmartAlbum.name}」及其规则？目录中的照片和调整会保留。</p></div><footer className="modal-footer"><button className="button" onClick={() => setDialog(null)}>取消</button><button className="button danger" onClick={() => { if (catalog.removeSmartCollection(editingSmartAlbum.id)) { if (filter.collection === editingSmartAlbum.id) updateFilter(INITIAL_FILTER); setDialog(null); notify('已删除智能收藏夹'); } }}>确认删除智能收藏夹</button></footer></Modal>}
    {dialog === 'help' && <HelpDialog onClose={() => setDialog(null)} />}
    {dialog === 'reference' && <ReferencePhotoDialog photos={photos} referenceId={reference.referenceId} onSelect={assignReference} onClose={() => setDialog(null)} />}
    {dialog === 'referenceCrop' && <Modal title="裁剪将退出参考视图" onClose={() => setDialog(null)}><div className="modal-body"><p>继续后将切换为单张照片，使用裁剪工具。</p></div><footer className="modal-footer"><button className="button" onClick={() => setDialog(null)}>取消</button><button className="button primary" onClick={() => { setReferenceBefore(false); setDevelopView('after'); setTool('crop'); setDialog(null); }}>继续裁剪</button></footer></Modal>}
    {dialog === 'catalog' && <CatalogDialog photoCount={photos.length} albumCount={catalog.albums.length} presetCount={catalog.presets.length} onBackup={catalog.backupCatalog} onRestore={async file => { const result = await catalog.restoreCatalog(file); setFilter(INITIAL_FILTER); setSelectedIds([]); notify(`已恢复 ${result.photos} 张照片和 ${result.albums} 个收藏夹${result.presets ? `、${result.presets} 个预设` : ''}`); return result; }} onClose={() => setDialog(null)} />}
    {(dialog === 'copy' || dialog === 'sync') && activePhoto && <EditTransferDialog mode={dialog} sourceName={activePhoto.copyName ? `${activePhoto.name} · ${activePhoto.copyName}` : activePhoto.name} targetCount={effectiveIds.length - 1} onApply={transferSettings} onClose={() => setDialog(null)} />}
    {dialog === 'delete' && <Modal title="从目录中移除照片" onClose={() => setDialog(null)} closeDisabled={deletingPhotos}><div className="modal-body"><p>将从浏览器目录中移除所选的 {effectiveIds.length} 张照片及其编辑记录。</p><p className="muted">你设备上的源文件不会被删除。尚未导出的调整将在移除后丢失。</p></div><footer className="modal-footer"><button className="button" disabled={deletingPhotos} onClick={() => setDialog(null)}>取消</button><button className="button danger" disabled={deletingPhotos} onClick={() => void removeSelectedPhotos()}>{deletingPhotos ? '正在移除…' : `移除 ${effectiveIds.length} 张照片`}</button></footer></Modal>}
    {toast && <div className="toast" role="status"><Check size={15} />{toast}</div>}
    {dragging && <div className="drop-overlay"><ImagePlus size={44} /><h2>松开以导入照片</h2><p>原图将安全保存在当前浏览器</p></div>}
    {!ready && <div className="loading-overlay"><LoaderCircle size={26} className="spin" /><span>正在打开你的暗房…</span></div>}
  </div>;
}
