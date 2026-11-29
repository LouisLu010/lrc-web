import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { Album, EditSettings, Photo, PhotoRecord, Preset } from '../types';
import { createId, hydratePhoto, importPhotoFile, normalizePhotoPatch, releasePhoto, restorePhotoHistory } from '../lib/catalog';
import { defaultEdits } from '../lib/defaults';
import { loadCatalog, saveCatalogChanges } from '../lib/storage';
import { addPhotoSnapshot, copyPhotoEditsToBefore, copyPhotoHistoryToBefore, copyPhotoSnapshotToBefore, createVirtualPhoto, removePhotoSnapshot, renamePhotoSnapshot, resetPhotoBeforeSettings, resolvePhotoBeforeEdits, updatePhotoSnapshot } from '../lib/photo-versions';
import { applySessionEdit, applySessionSwap, createEditSession, moveSessionHistory, type EditResolver, type EditSession, type EditSessionOptions } from '../lib/edit-session';
import type { CatalogRestoreResult } from '../lib/catalog-archive';
import { normalizeSmartCollectionDefinition, type SmartCollectionDefinition } from '../lib/smart-collections';
import { MAX_USER_PRESETS, PresetLibrarySizeError, validateUserPresetLibrary, validateUserPresets } from '../lib/user-presets';

type SaveState = 'saved' | 'saving' | 'error';
const SAVE_ERROR_MESSAGE = '本地保存失败，可能是浏览器存储空间不足。当前会话中的修改仍保留，请及时导出照片。';
const CONFLICT_ERROR_MESSAGE = '另一个标签页已更新目录，当前标签页已停止写入。请先导出需要保留的照片或预设，再刷新以载入最新目录。';
const PRESET_SIZE_ERROR_MESSAGE = '用户预设库总容量不能超过 2 MB。此次操作未添加或更新任何预设，请先导出并删除不再需要的预设，或减少保存的蒙版和修复笔触。';

function friendlyImportError(name: string, error: unknown): string {
  const message = error instanceof Error ? error.message : '';
  if (/TIFF and HEIC/.test(message)) return `${name}：暂不支持 TIFF 或 HEIC，请先转换格式。`;
  if (/64 megapixel|16384 pixel/.test(message)) return `${name}：RAW 超过 6400 万像素或单边 16384 像素限制。`;
  if (/timed out/.test(message)) return `${name}：RAW 解码超时，请尝试较小文件。`;
  if (/RAW decoding|RAW decoder|RAW preview|RAW image/.test(message)) return `${name}：RAW 解码失败，相机或压缩方式可能不受支持，或浏览器内存不足，请尝试转换为 DNG 或 JPEG。`;
  if (/150 MB/.test(message)) return `${name}：文件超过 150 MB。`;
  if (/empty/.test(message)) return `${name}：文件为空。`;
  if (/secure browser/.test(message)) return `${name}：请使用 localhost 或 HTTPS 访问后导入。`;
  return `${name}：无法读取该照片，请使用有效的 JPEG、PNG、WebP 或 GIF 文件。`;
}

export function useCatalog() {
  const [photos, setPhotosState] = useState<Photo[]>([]);
  const [albums, setAlbumsState] = useState<Album[]>([]);
  const [presets, setPresetsState] = useState<Preset[]>([]);
  const [selectedId, setSelectedIdState] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [canWrite, setCanWrite] = useState(false);
  const [busy, setBusyState] = useState(false);
  const busyRef = useRef(false);
  const setBusy = useCallback((value: boolean) => { busyRef.current = value; setBusyState(value); }, []);
  const [error, setError] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<SaveState>('saved');
  const [, refreshHistory] = useState(0);
  const photosRef = useRef<Photo[]>([]);
  const albumsRef = useRef<Album[]>([]);
  const presetsRef = useRef<Preset[]>([]);
  const selectedRef = useRef<string | null>(null);
  const mounted = useRef(false);
  const catalogLoaded = useRef(false);
  const lifecycle = useRef(0);
  const dirtyPhotos = useRef(new Map<string, Photo>());
  const deletedPhotos = useRef(new Set<string>());
  const dirtyAlbums = useRef<Album[] | null>(null);
  const dirtyPresets = useRef<Preset[] | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeWrite = useRef<Promise<boolean> | null>(null);
  const importQueue = useRef<Promise<void>>(Promise.resolve());
  const flushRef = useRef<() => Promise<boolean>>(async () => true);
  const archiveWriting = useRef(false);
  const revisionRef = useRef(0);
  const writeConflict = useRef(false);
  const editSession = useRef(createEditSession());
  const editRevision = useRef(0);
  const asyncGeneration = useRef(0);

  const setEditSession = useCallback((value: EditSession) => {
    if (value === editSession.current) return;
    editSession.current = value;
    refreshHistory(revision => revision + 1);
  }, []);

  const ensureWritable = useCallback(() => {
    if (!mounted.current) return false;
    if (writeConflict.current) { setError(CONFLICT_ERROR_MESSAGE); return false; }
    if (archiveWriting.current) { setError('正在恢复目录，请等待完成后继续编辑。'); return false; }
    if (catalogLoaded.current) return true;
    setError('本地照片目录尚未成功载入，暂时无法修改。请等待载入完成或刷新后重试。');
    return false;
  }, []);

  const scheduleSave = useCallback(() => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    if (mounted.current) setSaveState('saving');
    saveTimer.current = setTimeout(() => { void flushRef.current(); }, 350);
  }, []);

  const flushPending = useCallback(async () => {
    if (saveTimer.current) { clearTimeout(saveTimer.current); saveTimer.current = null; }
    // 显式等待现有事务，调用方的 await 必须涵盖自己的导入或删除。
    if (activeWrite.current) {
      const succeeded = await activeWrite.current;
      return succeeded ? flushRef.current() : false;
    }
    if (!catalogLoaded.current || writeConflict.current) return false;
    if (!dirtyPhotos.current.size && !deletedPhotos.current.size && dirtyAlbums.current === null && dirtyPresets.current === null) return true;
    const upserts = [...dirtyPhotos.current.values()];
    const deleteIds = [...deletedPhotos.current];
    const albumsToSave = dirtyAlbums.current;
    const presetsToSave = dirtyPresets.current;
    dirtyPhotos.current.clear();
    deletedPhotos.current.clear();
    dirtyAlbums.current = null;
    dirtyPresets.current = null;
    const operation = (async () => {
      try {
        await saveCatalogChanges({ upserts, deleteIds, expectedRevision: revisionRef.current, ...(albumsToSave !== null ? { albums: albumsToSave } : {}), ...(presetsToSave !== null ? { presets: presetsToSave } : {}) });
        revisionRef.current++;
        return true;
      } catch (cause) {
        const conflict = cause instanceof Error && cause.name === 'CatalogConflictError';
        if (conflict) writeConflict.current = true;
        const current = new Map(photosRef.current.map((photo) => [photo.id, photo]));
        for (const photo of upserts) {
          const latest = current.get(photo.id);
          if (latest && !deletedPhotos.current.has(photo.id)) dirtyPhotos.current.set(photo.id, latest);
        }
        for (const id of deleteIds) if (!current.has(id)) deletedPhotos.current.add(id);
        if (albumsToSave !== null && dirtyAlbums.current === null) dirtyAlbums.current = albumsRef.current;
        if (presetsToSave !== null && dirtyPresets.current === null) dirtyPresets.current = presetsRef.current;
        if (mounted.current) {
          setSaveState('error');
          if (conflict) setCanWrite(false);
          setError(conflict ? CONFLICT_ERROR_MESSAGE : SAVE_ERROR_MESSAGE);
        }
        return false;
      }
    })();
    activeWrite.current = operation;
    const succeeded = await operation;
    if (activeWrite.current === operation) activeWrite.current = null;
    if (!succeeded) return false;
    if (dirtyPhotos.current.size || deletedPhotos.current.size || dirtyAlbums.current !== null || dirtyPresets.current !== null) return flushRef.current();
    if (mounted.current) {
      setSaveState('saved');
      setError((message) => message === SAVE_ERROR_MESSAGE ? null : message);
    }
    return true;
  }, []);
  flushRef.current = flushPending;

  const setSelectedId: Dispatch<SetStateAction<string | null>> = useCallback((value) => {
    const next = typeof value === 'function' ? value(selectedRef.current) : value;
    selectedRef.current = next;
    setSelectedIdState(next);
  }, []);

  const publishPhotos = useCallback((value: SetStateAction<Photo[]>, trackedEdit = false) => {
    if (!ensureWritable()) return;
    const previous = photosRef.current;
    const next = typeof value === 'function' ? value(previous) : value;
    if (next === previous || (next.length === previous.length && next.every((photo, index) => photo === previous[index]))) return;
    const previousById = new Map(previous.map((photo) => [photo.id, photo]));
    const nextById = new Map(next.map(photo => [photo.id, photo]));
    const nextIds = new Set(next.map((photo) => photo.id));
    const editsChanged = previous.some(photo => {
      const updated = nextById.get(photo.id);
      return !updated || updated.edits !== photo.edits || updated.history !== photo.history || updated.historyIndex !== photo.historyIndex || updated.url !== photo.url || updated.blob !== photo.blob || updated.previewBlob !== photo.previewBlob;
    });
    if (editsChanged) {
      editRevision.current++;
      if (!trackedEdit) setEditSession(createEditSession(false));
    }
    for (const photo of next) {
      if (previousById.get(photo.id) !== photo) dirtyPhotos.current.set(photo.id, photo);
      deletedPhotos.current.delete(photo.id);
    }
    for (const photo of previous) {
      if (!nextIds.has(photo.id)) {
        dirtyPhotos.current.delete(photo.id);
        deletedPhotos.current.add(photo.id);
        releasePhoto(photo);
      }
    }
    photosRef.current = next;
    setPhotosState(next);
    if (!next.some((photo) => photo.id === selectedRef.current)) setSelectedId(next[0]?.id ?? null);
    if (dirtyPhotos.current.size || deletedPhotos.current.size) scheduleSave();
  }, [ensureWritable, scheduleSave, setSelectedId, setEditSession]);

  const setPhotos: Dispatch<SetStateAction<Photo[]>> = useCallback(value => { publishPhotos(value); }, [publishPhotos]);

  const setAlbums: Dispatch<SetStateAction<Album[]>> = useCallback((value) => {
    if (!ensureWritable()) return;
    const next = typeof value === 'function' ? value(albumsRef.current) : value;
    if (next === albumsRef.current) return;
    albumsRef.current = next;
    setAlbumsState(next);
    dirtyAlbums.current = next;
    scheduleSave();
  }, [ensureWritable, scheduleSave]);

  const setPresets: Dispatch<SetStateAction<Preset[]>> = useCallback((value) => {
    if (!ensureWritable()) return;
    const candidate = typeof value === 'function' ? value(presetsRef.current) : value;
    if (candidate === presetsRef.current) return;
    const next = validateUserPresetLibrary(candidate);
    presetsRef.current = next;
    setPresetsState(next);
    dirtyPresets.current = next;
    scheduleSave();
  }, [ensureWritable, scheduleSave]);

  useEffect(() => {
    mounted.current = true;
    catalogLoaded.current = false;
    writeConflict.current = false;
    lifecycle.current++;
    setEditSession(createEditSession());
    asyncGeneration.current++;
    setCanWrite(false);
    let cancelled = false;
    void loadCatalog().then((catalog) => {
      if (cancelled) { catalog.photos.forEach(releasePhoto); return; }
      let validatedPresets: Preset[];
      try { validatedPresets = validateUserPresetLibrary(catalog.presets ?? []); }
      catch (cause) { catalog.photos.forEach(releasePhoto); throw cause; }
      photosRef.current = catalog.photos;
      albumsRef.current = catalog.albums;
      presetsRef.current = validatedPresets;
      revisionRef.current = catalog.revision ?? 0;
      catalogLoaded.current = true;
      setPhotosState(catalog.photos);
      setAlbumsState(catalog.albums);
      setPresetsState(presetsRef.current);
      setSelectedId(catalog.photos[0]?.id ?? null);
      setCanWrite(true);
      setReady(true);
    }).catch(() => {
      if (cancelled) return;
      setError('无法打开本地照片目录。请检查浏览器是否允许本站使用本地存储。');
      setSaveState('error');
      setReady(true);
    });
    const flushOnHide = () => { if (document.visibilityState === 'hidden') void flushPending(); };
    const flushOnExit = () => { void flushPending(); };
    document.addEventListener('visibilitychange', flushOnHide);
    window.addEventListener('pagehide', flushOnExit);
    return () => {
      cancelled = true;
      mounted.current = false;
      lifecycle.current++;
      document.removeEventListener('visibilitychange', flushOnHide);
      window.removeEventListener('pagehide', flushOnExit);
      if (saveTimer.current) clearTimeout(saveTimer.current);
      void flushPending();
      photosRef.current.forEach(releasePhoto);
    };
  }, [flushPending, setSelectedId, setEditSession]);

  const updatePhoto = useCallback((id: string, patch: Partial<PhotoRecord>) => {
    const normalized = normalizePhotoPatch(patch);
    setPhotos((current) => current.map((photo) => photo.id === id ? { ...photo, ...normalized, id: photo.id, url: photo.url } : photo));
  }, [setPhotos]);

  const commitEdits = useCallback((ids: readonly string[], resolve: EditResolver, label: string, options: EditSessionOptions = {}): 'applied' | 'unchanged' | 'failed' => {
    if (!ensureWritable()) return 'failed';
    asyncGeneration.current++;
    try {
      const result = applySessionEdit(photosRef.current, editSession.current, ids, resolve, label, options);
      if (result.status === 'missing') { setError('部分目标照片已不存在，此次批量调整未应用。'); return 'failed'; }
      setEditSession(result.session);
      if (result.status === 'unchanged') return 'unchanged';
      publishPhotos(result.photos, true);
      return 'applied';
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '无法完成此次调整，所有目标照片均保持原状。');
      return 'failed';
    }
  }, [ensureWritable, publishPhotos, setEditSession]);

  const editPhotos = useCallback((ids: readonly string[], resolve: EditResolver, label: string, options: EditSessionOptions = {}): boolean => commitEdits(ids, resolve, label, options) === 'applied', [commitEdits]);

  const updateEdits = useCallback((patch: Partial<EditSettings>, label: string) => {
    const id = selectedRef.current;
    if (id) editPhotos([id], () => patch, label);
  }, [editPhotos]);

  const runAsyncEdits = useCallback(async (ids: readonly string[], producer: (photo: Photo) => Promise<Partial<EditSettings>>, label: string): Promise<'applied' | 'unchanged' | 'stale' | 'failed'> => {
    if (!ensureWritable()) return 'failed';
    const targetIds = Object.freeze([...new Set(ids)]);
    if (!targetIds.length) return 'unchanged';
    const byId = new Map(photosRef.current.map(photo => [photo.id, photo]));
    if (targetIds.some(id => !byId.has(id))) { setError('部分目标照片已不存在，此次批量调整未应用。'); return 'failed'; }
    const generation = ++asyncGeneration.current;
    const startedInLifecycle = lifecycle.current;
    const revision = editRevision.current;
    const stale = () => !mounted.current || lifecycle.current !== startedInLifecycle || asyncGeneration.current !== generation || editRevision.current !== revision || writeConflict.current || archiveWriting.current;
    const patches = new Map<string, Partial<EditSettings>>();
    try {
      for (const id of targetIds) {
        if (stale()) return 'stale';
        const photo = byId.get(id)!;
        patches.set(id, structuredClone(await producer({ ...photo, edits: structuredClone(photo.edits) })));
      }
      if (stale()) return 'stale';
      return commitEdits(targetIds, (_edits, photo) => patches.get(photo.id)!, label, { coalesceKey: false });
    } catch (cause) {
      if (stale()) return 'stale';
      setError(cause instanceof Error ? cause.message : '自动调整失败，所有目标照片均保持原状。');
      return 'failed';
    }
  }, [commitEdits, ensureWritable]);

  const restoreHistory = useCallback((index: number) => {
    if (!ensureWritable()) return;
    asyncGeneration.current++;
    const id = selectedRef.current;
    const photo = photosRef.current.find(item => item.id === id);
    if (!photo || !Number.isInteger(index) || index < 0 || index >= photo.history.length) return;
    try {
      const restored = restorePhotoHistory(photo, index);
      const next = photosRef.current.map(item => item.id === id ? restored : item);
      setEditSession(createEditSession());
      publishPhotos(next, true);
    } catch { setError('无法恢复历史设置，当前照片和撤销记录均保持原状。'); }
  }, [ensureWritable, publishPhotos, setEditSession]);

  const moveHistory = useCallback((direction: 'undo' | 'redo') => {
    if (!ensureWritable()) return;
    asyncGeneration.current++;
    try {
      const result = moveSessionHistory(photosRef.current, editSession.current, direction);
      if (result.status === 'blocked') {
        setEditSession(result.session);
        setError('原批次中的照片或历史已变化，无法完整撤销或重做。请在历史面板中选择需要恢复的步骤。');
        return;
      }
      if (result.status === 'applied') { setEditSession(result.session); publishPhotos(result.photos, true); return; }
      if (!editSession.current.legacyHistory) return;
      const photo = photosRef.current.find(item => item.id === selectedRef.current);
      if (!photo) return;
      const index = photo.historyIndex + (direction === 'undo' ? -1 : 1);
      if (index < 0 || index >= photo.history.length) return;
      // 退回载入前的逐图历史时，移除未应用批次的重做分支，避免日后只重放半批。
      const redoIds = new Set(editSession.current.redo.flatMap(command => command.targetIds));
      const next = photosRef.current.map(item => {
        const retained = redoIds.has(item.id) && item.historyIndex < item.history.length - 1 ? { ...item, history: item.history.slice(0, item.historyIndex + 1) } : item;
        return item.id === photo.id ? restorePhotoHistory(retained, index) : retained;
      });
      setEditSession(createEditSession());
      publishPhotos(next, true);
    } catch { setError('无法恢复历史设置，当前照片和撤销记录均保持原状。'); }
  }, [ensureWritable, publishPhotos, setEditSession]);

  const undo = useCallback(() => { moveHistory('undo'); }, [moveHistory]);
  const redo = useCallback(() => { moveHistory('redo'); }, [moveHistory]);

  const resetEdits = useCallback(() => { const id = selectedRef.current; if (id) editPhotos([id], () => defaultEdits(), '重置调整', { coalesceKey: false }); }, [editPhotos]);

  const importFiles = useCallback((files: File[]): Promise<void> => {
    const startedInLifecycle = lifecycle.current;
    const cancelled = () => !mounted.current || lifecycle.current !== startedInLifecycle;
    const importBatch = async () => {
      if (!files.length || cancelled() || !ensureWritable()) return;
      if (mounted.current) { setBusy(true); setError(null); }
      const failures: string[] = [];
      const imported: Photo[] = [];
      const existing = new Set(photosRef.current.map((photo) => photo.contentId ?? photo.id));
      let duplicateCount = 0;
      let gifCount = 0;
      try {
        for (const file of files) {
          if (cancelled() || writeConflict.current) { imported.forEach(releasePhoto); return; }
          try {
            const photo = await importPhotoFile(file);
            if (cancelled() || writeConflict.current) { releasePhoto(photo); imported.forEach(releasePhoto); return; }
            const contentId = photo.contentId ?? photo.id;
            if (existing.has(contentId)) { releasePhoto(photo); duplicateCount++; continue; }
            existing.add(contentId);
            imported.push(photo);
            if (photo.mime === 'image/gif') gifCount++;
          } catch (cause) { failures.push(friendlyImportError(file.name, cause)); }
        }
        if (cancelled() || !ensureWritable()) { imported.forEach(releasePhoto); return; }
        if (imported.length) {
          setPhotos((current) => [...current, ...imported]);
          setSelectedId(imported[0].id);
          await flushPending();
        }
        const notes = [...failures];
        if (duplicateCount) notes.push(`已跳过 ${duplicateCount} 张内容相同的重复照片。`);
        if (gifCount) notes.push(`${gifCount} 张 GIF 将按静态画面处理，导出不保留动画。`);
        if (notes.length && mounted.current && !writeConflict.current) setError(notes.join('\n'));
      } finally { if (mounted.current) setBusy(false); }
    };
    importQueue.current = importQueue.current.then(importBatch, importBatch);
    return importQueue.current;
  }, [ensureWritable, flushPending, setPhotos, setSelectedId, setBusy]);

  const removePhotos = useCallback(async (ids: string[]) => {
    if (!ensureWritable()) return false;
    const removed = new Set(ids);
    const beforeRemoval = photosRef.current;
    const previousSelection = selectedRef.current;
    setPhotos((current) => current.filter((photo) => !removed.has(photo.id)));
    const saved = await flushPending();
    if (!saved && mounted.current) {
      // 删除未落盘时恢复会话中的照片，避免用户只能刷新才能找回它们。
      const currentById = new Map(photosRef.current.map((photo) => [photo.id, photo]));
      const restored = beforeRemoval.flatMap((photo) => {
        const current = currentById.get(photo.id);
        if (current) { currentById.delete(photo.id); return [current]; }
        return removed.has(photo.id) ? [hydratePhoto(photo)] : [];
      });
      const next = [...restored, ...currentById.values()];
      if (writeConflict.current) {
        // 冲突后仅恢复可供导出的会话状态，不能再次进入写入队列。
        for (const photo of restored) if (removed.has(photo.id)) deletedPhotos.current.delete(photo.id);
        photosRef.current = next;
        setPhotosState(next);
      } else setPhotos(next);
      if (previousSelection && restored.some((photo) => photo.id === previousSelection)) setSelectedId(previousSelection);
    }
    return saved;
  }, [ensureWritable, flushPending, setPhotos, setSelectedId]);

  const createAlbum = useCallback((name: string): Album | null => {
    if (!ensureWritable()) return null;
    const trimmed = name.trim() || '未命名收藏夹';
    const existing = albumsRef.current.find((album) => !('smart' in album) && album.name.toLocaleLowerCase() === trimmed.toLocaleLowerCase());
    if (existing) return existing;
    const album: Album = { id: createId('album'), name: trimmed, createdAt: Date.now() };
    setAlbums((current) => [...current, album]);
    return album;
  }, [ensureWritable, setAlbums]);

  const addToAlbum = useCallback((ids: string[], albumId: string) => {
    if (!albumsRef.current.some((album) => album.id === albumId && !('smart' in album))) return;
    const included = new Set(ids);
    setPhotos((current) => current.map((photo) => included.has(photo.id) && !photo.albumIds.includes(albumId) ? { ...photo, albumIds: [...photo.albumIds, albumId] } : photo));
  }, [setPhotos]);

  const saveSmartCollection = useCallback((name: string, definition: SmartCollectionDefinition, id?: string): Album | null => {
    if (!ensureWritable()) return null;
    try {
      const trimmed = name.trim();
      if (!trimmed || trimmed.length > 200) throw new Error('Invalid collection name.');
      if (id && !albumsRef.current.some(album => album.id === id && 'smart' in album)) return null;
      if (albumsRef.current.some(album => 'smart' in album && album.id !== id && album.name.toLocaleLowerCase() === trimmed.toLocaleLowerCase())) {
        setError('已有同名智能收藏夹，请使用其他名称。'); return null;
      }
      const previous = albumsRef.current.find(album => album.id === id);
      const album: Album = { id: previous?.id ?? createId('smart'), name: trimmed, createdAt: previous?.createdAt ?? Date.now(), smart: normalizeSmartCollectionDefinition(definition) };
      setAlbums(current => previous ? current.map(item => item.id === album.id ? album : item) : [...current, album]);
      return album;
    } catch { setError('智能收藏夹的名称或规则无效，请检查输入。'); return null; }
  }, [ensureWritable, setAlbums]);

  const removeSmartCollection = useCallback((id: string): boolean => {
    if (!ensureWritable() || !albumsRef.current.some(album => album.id === id && 'smart' in album)) return false;
    setAlbums(current => current.filter(album => album.id !== id));
    return true;
  }, [ensureWritable, setAlbums]);

  const savePreset = useCallback((preset: Preset): boolean => {
    if (!ensureWritable()) return false;
    try {
      const [validated] = validateUserPresets([preset]);
      const existing = presetsRef.current.some(item => item.id === validated.id);
      if (!existing && presetsRef.current.length >= MAX_USER_PRESETS) throw new Error('Preset limit exceeded.');
      setPresets(current => existing ? current.map(item => item.id === validated.id ? validated : item) : [...current, validated]);
      return true;
    } catch (cause) { setError(cause instanceof PresetLibrarySizeError ? PRESET_SIZE_ERROR_MESSAGE : '预设数据无效，或已达到 200 个预设上限。'); return false; }
  }, [ensureWritable, setPresets]);

  const removePreset = useCallback((id: string): boolean => {
    if (!ensureWritable() || !presetsRef.current.some(preset => preset.id === id)) return false;
    setPresets(current => current.filter(preset => preset.id !== id));
    return true;
  }, [ensureWritable, setPresets]);

  const importPresets = useCallback((incoming: Preset[]): boolean => {
    if (!ensureWritable()) return false;
    try {
      const validated = validateUserPresets(incoming);
      if (presetsRef.current.length + validated.length > MAX_USER_PRESETS) throw new Error('Preset limit exceeded.');
      setPresets(current => [...current, ...validated.map(preset => ({ ...preset, id: createId('preset') }))]);
      return true;
    } catch (cause) { setError(cause instanceof PresetLibrarySizeError ? PRESET_SIZE_ERROR_MESSAGE : '预设导入失败：文件数据无效，或合并后超过 200 个预设。'); return false; }
  }, [ensureWritable, setPresets]);

  const createVirtualCopy = useCallback((id = selectedRef.current): string | null => {
    if (!ensureWritable()) return null;
    const original = photosRef.current.find(photo => photo.id === id);
    if (!original) return null;
    const copy = createVirtualPhoto(original, photosRef.current);
    setPhotos(current => {
      const index = current.findIndex(photo => photo.id === original.id);
      return [...current.slice(0, index + 1), copy, ...current.slice(index + 1)];
    });
    setSelectedId(copy.id);
    return copy.id;
  }, [ensureWritable, setPhotos, setSelectedId]);

  const createSnapshot = useCallback((name: string): boolean => {
    if (!ensureWritable()) return false;
    const photo = photosRef.current.find(item => item.id === selectedRef.current);
    if (!photo) return false;
    try {
      const updated = addPhotoSnapshot(photo, name);
      setPhotos(current => current.map(item => item.id === photo.id ? updated : item));
      return true;
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : '';
      setError(/already exists/.test(message) ? '已有同名快照，请使用其他名称。' : /100 snapshots/.test(message) ? '每张照片最多保存 100 个快照。' : '请输入 1 至 100 个字符的快照名称。');
      return false;
    }
  }, [ensureWritable, setPhotos]);

  const restoreSnapshot = useCallback((id: string): boolean => {
    if (!ensureWritable()) return false;
    const photo = photosRef.current.find(item => item.id === selectedRef.current);
    const snapshot = photo?.snapshots?.find(snapshot => snapshot.id === id);
    if (!photo || !snapshot) return false;
    editPhotos([photo.id], () => snapshot.settings, `恢复快照：${snapshot.name}`, { coalesceKey: false });
    return true;
  }, [ensureWritable, editPhotos]);

  const changePhotoVersion = useCallback((photoId: string, update: (photo: Photo) => Photo | null): boolean => {
    if (!ensureWritable()) return false;
    if (busyRef.current) { setError('正在导入照片或恢复目录，请等待完成后再修改照片版本。'); return false; }
    const photo = photosRef.current.find(item => item.id === photoId);
    if (!photo) { setError('目标照片已不存在，请重新选择。'); return false; }
    try {
      const updated = update(photo);
      if (!updated) { setError('目标快照或历史步骤已不存在，请重新选择。'); return false; }
      if (updated !== photo) setPhotos(current => current.map(item => item.id === photoId ? updated : item));
      return true;
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : '';
      setError(/already exists/.test(message) ? '已有同名快照，请使用其他名称。' : /snapshot name|100 characters/.test(message) ? '请输入 1 至 100 个字符的快照名称。' : '无法修改照片版本，请检查当前照片的调整后重试。');
      return false;
    }
  }, [ensureWritable, setPhotos]);

  const changeSnapshot = useCallback((photoId: string, snapshotId: string, update: (photo: Photo) => Photo): boolean => changePhotoVersion(photoId, photo => photo.snapshots?.some(snapshot => snapshot.id === snapshotId) ? update(photo) : null), [changePhotoVersion]);
  const renameSnapshot = useCallback((photoId: string, snapshotId: string, name: string): boolean => changeSnapshot(photoId, snapshotId, photo => renamePhotoSnapshot(photo, snapshotId, name)), [changeSnapshot]);
  const updateSnapshot = useCallback((photoId: string, snapshotId: string): boolean => changeSnapshot(photoId, snapshotId, photo => updatePhotoSnapshot(photo, snapshotId)), [changeSnapshot]);
  const setSnapshotAsBefore = useCallback((photoId: string, snapshotId: string): boolean => changeSnapshot(photoId, snapshotId, photo => copyPhotoSnapshotToBefore(photo, snapshotId)), [changeSnapshot]);
  const resetBeforeSettings = useCallback((photoId: string): boolean => changePhotoVersion(photoId, resetPhotoBeforeSettings), [changePhotoVersion]);
  const copyAfterToBefore = useCallback((photoId: string): boolean => changePhotoVersion(photoId, copyPhotoEditsToBefore), [changePhotoVersion]);
  const setHistoryAsBefore = useCallback((photoId: string, historyId: string): boolean => changePhotoVersion(photoId, photo => photo.history.some(entry => entry.id === historyId) ? copyPhotoHistoryToBefore(photo, historyId) : null), [changePhotoVersion]);

  const copyBeforeToAfter = useCallback((photoId: string): boolean => {
    if (!ensureWritable()) return false;
    if (busyRef.current) { setError('正在导入照片或恢复目录，请等待完成后再修改照片版本。'); return false; }
    if (!photosRef.current.some(photo => photo.id === photoId)) { setError('目标照片已不存在，请重新选择。'); return false; }
    const result = commitEdits([photoId], (_edits, photo) => resolvePhotoBeforeEdits(photo), '应用修改前设置', { coalesceKey: false });
    if (result === 'failed') setError('无法应用修改前设置，请检查当前照片的调整后重试。');
    return result !== 'failed';
  }, [ensureWritable, commitEdits]);

  const swapBeforeAfter = useCallback((photoId: string): boolean => {
    if (!ensureWritable()) return false;
    if (busyRef.current) { setError('正在导入照片或恢复目录，请等待完成后再修改照片版本。'); return false; }
    if (!photosRef.current.some(photo => photo.id === photoId)) { setError('目标照片已不存在，请重新选择。'); return false; }
    asyncGeneration.current++;
    try {
      const result = applySessionSwap(photosRef.current, editSession.current, photoId);
      if (result.status === 'missing') return false;
      setEditSession(result.session);
      if (result.status === 'applied') publishPhotos(result.photos, true);
      return true;
    } catch {
      setError('无法交换修改前后设置，请检查当前照片的调整后重试。');
      return false;
    }
  }, [ensureWritable, publishPhotos, setEditSession]);

  const deleteSnapshot = useCallback((id: string) => {
    const selected = selectedRef.current;
    setPhotos(current => current.map(photo => photo.id === selected ? removePhotoSnapshot(photo, id) : photo));
  }, [setPhotos]);

  const backupCatalog = useCallback(async (): Promise<Blob> => {
    await importQueue.current;
    if (!ensureWritable()) throw new Error('The catalog is not ready for backup.');
    if (!await flushPending()) throw new Error('Save the pending catalog changes before backing up.');
    const { createCatalogArchive } = await import('../lib/catalog-archive');
    return createCatalogArchive(photosRef.current, albumsRef.current, presetsRef.current);
  }, [ensureWritable, flushPending]);

  const restoreCatalog = useCallback((file: Blob): Promise<CatalogRestoreResult> => {
    const startedInLifecycle = lifecycle.current;
    const cancelled = () => !mounted.current || lifecycle.current !== startedInLifecycle;
    const restore = async (): Promise<CatalogRestoreResult> => {
      if (cancelled() || !ensureWritable()) throw new Error('The catalog is not ready for restore.');
      asyncGeneration.current++;
      setBusy(true);
      const hydrated: Photo[] = [];
      try {
        const { readCatalogArchive, prepareArchiveMerge } = await import('../lib/catalog-archive');
        const imported = prepareArchiveMerge(await readCatalogArchive(file));
        if (cancelled()) throw new Error('Catalog restore was cancelled.');
        archiveWriting.current = true;
        setCanWrite(false);
        if (!await flushPending()) throw new Error('Existing catalog changes could not be saved. Restore was cancelled.');
        if (cancelled()) throw new Error('Catalog restore was cancelled.');
        const combinedPresets = [...presetsRef.current, ...(imported.presets ?? [])];
        if (combinedPresets.length > MAX_USER_PRESETS) throw new Error('Restoring this catalog would exceed the 200 preset limit.');
        let nextPresets: Preset[];
        try { nextPresets = validateUserPresetLibrary(combinedPresets); }
        catch (cause) { if (cause instanceof PresetLibrarySizeError) throw new Error(`恢复失败：${PRESET_SIZE_ERROR_MESSAGE}`); throw cause; }
        for (const record of imported.photos) hydrated.push(hydratePhoto(record));
        // 校验和解码完成后才开始单个写事务；失败时从不发布半成品到会话。
        setSaveState('saving');
        const nextAlbums = [...albumsRef.current, ...imported.albums];
        const result = { photos: imported.photos.length, albums: imported.albums.length, ...(imported.presets?.length ? { presets: imported.presets.length } : {}) };
        await saveCatalogChanges({ upserts: imported.photos, albums: nextAlbums, presets: nextPresets, expectedRevision: revisionRef.current });
        revisionRef.current++;
        if (cancelled()) { hydrated.forEach(releasePhoto); return result; }
        photosRef.current = [...photosRef.current, ...hydrated];
        setEditSession(createEditSession());
        albumsRef.current = nextAlbums;
        presetsRef.current = nextPresets;
        setPhotosState(photosRef.current);
        setAlbumsState(nextAlbums);
        setPresetsState(nextPresets);
        if (hydrated.length) setSelectedId(hydrated[0].id);
        setSaveState('saved');
        setError(null);
        return result;
      } catch (cause) {
        hydrated.forEach(releasePhoto);
        if (cause instanceof Error && cause.name === 'CatalogConflictError') writeConflict.current = true;
        if (mounted.current) {
          if (writeConflict.current) { setSaveState('error'); setError(CONFLICT_ERROR_MESSAGE); }
          else if (archiveWriting.current) setSaveState(current => current === 'saving' ? 'saved' : current);
        }
        throw cause;
      } finally {
        archiveWriting.current = false;
        if (mounted.current) { setCanWrite(catalogLoaded.current && !writeConflict.current); setBusy(false); }
      }
    };
    const operation = importQueue.current.then(restore, restore);
    importQueue.current = operation.then(() => undefined, () => undefined);
    return operation;
  }, [ensureWritable, flushPending, setSelectedId, setEditSession, setBusy]);

  const activePhoto = photos.find(photo => photo.id === selectedId) ?? null;
  const canUndo = canWrite && (editSession.current.undo.length > 0 || editSession.current.legacyHistory && !!activePhoto && activePhoto.historyIndex > 0);
  const canRedo = canWrite && (editSession.current.redo.length > 0 || editSession.current.legacyHistory && !!activePhoto && activePhoto.historyIndex < activePhoto.history.length - 1);

  return {
    photos, setPhotos, albums, setAlbums, presets, setPresets, selectedId, setSelectedId,
    activePhoto,
    ready, canWrite, busy, error, setError, saveState,
    importFiles, updatePhoto, updateEdits, editPhotos, runAsyncEdits, undo, redo, canUndo, canRedo, restoreHistory, resetEdits,
    removePhotos, createAlbum, addToAlbum, createVirtualCopy, createSnapshot, restoreSnapshot, renameSnapshot, updateSnapshot, setSnapshotAsBefore, resetBeforeSettings, copyAfterToBefore, setHistoryAsBefore, copyBeforeToAfter, swapBeforeAfter, deleteSnapshot,
    backupCatalog, restoreCatalog,
    saveSmartCollection, removeSmartCollection, savePreset, removePreset, importPresets,
  };
}
