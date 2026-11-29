import { useEffect, useState } from 'react';
import { Copy, Camera, Pencil, RefreshCw, Trash2 } from 'lucide-react';
import type { Photo, PhotoSnapshot } from '../types';
import { Modal, Panel } from './Controls';
import './catalog-management.css';

interface Props {
  photo: Photo | null;
  onCreateCopy: () => void;
  onCreateSnapshot: (name: string) => boolean;
  onRestoreSnapshot: (id: string) => boolean;
  onDeleteSnapshot: (id: string) => void;
  onRenameSnapshot: (photoId: string, snapshotId: string, name: string) => boolean;
  onUpdateSnapshot: (photoId: string, snapshotId: string) => boolean;
  canWrite: boolean;
}
interface SnapshotEditor { mode: 'rename' | 'update'; photoId: string; snapshotId: string }

function SnapshotEditorDialog({ photo, snapshot, editor, canWrite, onRenameSnapshot, onUpdateSnapshot, onClose, onSaved }: Pick<Props, 'onRenameSnapshot' | 'onUpdateSnapshot' | 'canWrite'> & { photo: Photo; snapshot: PhotoSnapshot; editor: SnapshotEditor; onClose: () => void; onSaved: (message: string) => void }) {
  const [name, setName] = useState(snapshot.name);
  const [error, setError] = useState('');
  const rename = editor.mode === 'rename';
  const save = () => {
    if (!canWrite || photo.id !== editor.photoId || !photo.snapshots?.some(item => item.id === editor.snapshotId)) return;
    setError('');
    try {
      const trimmed = name.trim();
      if (rename) {
        if (!trimmed) throw new Error('请输入快照名称。');
        if (trimmed.length > 100) throw new Error('快照名称最多 100 个字符。');
        if (photo.snapshots.some(item => item.id !== editor.snapshotId && item.name.toLocaleLowerCase() === trimmed.toLocaleLowerCase())) throw new Error('当前照片已有同名快照，请使用其他名称。');
      }
      const saved = rename ? onRenameSnapshot(editor.photoId, editor.snapshotId, trimmed) : onUpdateSnapshot(editor.photoId, editor.snapshotId);
      if (!saved) { setError('快照未保存，请确认当前照片与快照仍存在，且目录可写。'); return; }
      onSaved(rename ? `已重命名快照为「${trimmed}」` : `已用当前设置更新快照「${snapshot.name}」`); onClose();
    } catch (cause) { setError(cause instanceof Error ? cause.message : '快照未保存，请重试。'); }
  };
  return <Modal title={rename ? '重命名快照' : '更新快照'} onClose={onClose}>
    <form onSubmit={event => { event.preventDefault(); save(); }}>
      <div className="modal-body">
        {rename ? <label className="field">快照新名称<input aria-label="快照新名称" autoFocus value={name} maxLength={100} disabled={!canWrite} onChange={event => { setName(event.target.value); setError(''); }} /></label>
          : <p className="snapshot-update-confirm">使用当前照片「{photo.copyName ? `${photo.name} · ${photo.copyName}` : photo.name}」的编辑设置覆盖快照「{snapshot.name}」。当前照片的调整保持不变。</p>}
        {error && <p className="inline-error" role="alert">{error}</p>}
      </div>
      <footer className="modal-footer"><button className="button" type="button" onClick={onClose}>取消</button><button className="button primary" type="submit" disabled={!canWrite || (rename && !name.trim())}>{rename ? '保存快照名称' : '确认更新快照'}</button></footer>
    </form>
  </Modal>;
}

export function PhotoVersionsPanel({ photo, onCreateCopy, onCreateSnapshot, onRestoreSnapshot, onDeleteSnapshot, onRenameSnapshot, onUpdateSnapshot, canWrite }: Props) {
  const [name, setName] = useState('');
  const [notice, setNotice] = useState('');
  const [editor, setEditor] = useState<SnapshotEditor | null>(null);
  const snapshots = photo?.snapshots ?? [];
  const displayedSnapshots = [...snapshots].sort((left, right) => left.name.localeCompare(right.name));
  const target = editor?.photoId === photo?.id ? snapshots.find(snapshot => snapshot.id === editor?.snapshotId) : undefined;
  const unavailable = !photo || !canWrite;
  useEffect(() => { if (editor && !target) setEditor(null); }, [editor, target]);
  useEffect(() => { setName(''); setNotice(''); }, [photo?.id]);
  const openEditor = (mode: SnapshotEditor['mode'], snapshotId: string) => {
    if (unavailable || !snapshots.some(snapshot => snapshot.id === snapshotId)) return;
    setEditor({ mode, photoId: photo.id, snapshotId });
  };
  return <><Panel title="副本与快照" defaultOpen={false}>
    <div className="photo-versions">
      <button className="button" disabled={unavailable} onClick={() => { if (!unavailable) onCreateCopy(); }}><Copy size={13} />创建虚拟副本</button>
      {photo?.copyName && <p className="panel-note">当前版本：{photo.copyName}</p>}
      <p className="panel-note">副本保留独立调整；快照保存当前照片的一组编辑参数。</p>
      <form onSubmit={event => { event.preventDefault(); if (unavailable || !name.trim() || snapshots.length >= 100) return; if (onCreateSnapshot(name)) { setNotice(`已保存快照「${name.trim()}」`); setName(''); } }}>
        <label className="field">命名快照<input aria-label="快照名称" value={name} maxLength={100} placeholder="例如：暖色版本" disabled={unavailable} onChange={event => setName(event.target.value)} /></label>
        <button className="button" type="submit" disabled={unavailable || !name.trim() || snapshots.length >= 100}><Camera size={13} />保存快照</button>
      </form>
      <div className="photo-snapshot-list">{displayedSnapshots.map(snapshot => <div className="photo-snapshot-row" key={snapshot.id}>
        <button title={`恢复 ${snapshot.name}`} aria-label={`恢复快照 ${snapshot.name}`} disabled={unavailable} onClick={() => { if (!unavailable && onRestoreSnapshot(snapshot.id)) setNotice(`已恢复快照「${snapshot.name}」`); }}><Camera size={12} /><span>{snapshot.name}</span></button>
        <div className="photo-snapshot-actions"><button className="icon-button" aria-label={`更新快照 ${snapshot.name}`} title="用当前照片设置更新" disabled={unavailable} onClick={() => openEditor('update', snapshot.id)}><RefreshCw size={12} /></button><button className="icon-button" aria-label={`重命名快照 ${snapshot.name}`} title="重命名快照" disabled={unavailable} onClick={() => openEditor('rename', snapshot.id)}><Pencil size={12} /></button><button className="icon-button" aria-label={`删除快照 ${snapshot.name}`} title="删除快照" disabled={unavailable} onClick={() => { if (unavailable) return; onDeleteSnapshot(snapshot.id); setNotice(`已删除快照「${snapshot.name}」`); }}><Trash2 size={12} /></button></div>
      </div>)}</div>
      {!snapshots.length && <p className="panel-note">尚未保存快照。</p>}
      {notice && <p className="panel-note" role="status">{notice}</p>}
    </div>
  </Panel>
    {editor && target && photo && <SnapshotEditorDialog key={`${editor.mode}:${editor.photoId}:${editor.snapshotId}`} photo={photo} snapshot={target} editor={editor} canWrite={canWrite} onRenameSnapshot={onRenameSnapshot} onUpdateSnapshot={onUpdateSnapshot} onClose={() => setEditor(null)} onSaved={setNotice} />}
  </>;
}
