import { useState } from 'react';
import { Copy, Camera, Trash2 } from 'lucide-react';
import type { Photo } from '../types';
import { Panel } from './Controls';
import './catalog-management.css';

interface Props {
  photo: Photo | null;
  onCreateCopy: () => void;
  onCreateSnapshot: (name: string) => boolean;
  onRestoreSnapshot: (id: string) => boolean;
  onDeleteSnapshot: (id: string) => void;
}

export function PhotoVersionsPanel({ photo, onCreateCopy, onCreateSnapshot, onRestoreSnapshot, onDeleteSnapshot }: Props) {
  const [name, setName] = useState('');
  const [notice, setNotice] = useState('');
  const snapshots = photo?.snapshots ?? [];
  return <Panel title="副本与快照" defaultOpen={false}>
    <div className="photo-versions">
      <button className="button" disabled={!photo} onClick={onCreateCopy}><Copy size={13} />创建虚拟副本</button>
      {photo?.copyName && <p className="panel-note">当前版本：{photo.copyName}</p>}
      <p className="panel-note">副本保留独立调整；快照保存当前照片的一组编辑参数。</p>
      <form onSubmit={event => { event.preventDefault(); if (onCreateSnapshot(name)) { setNotice(`已保存快照「${name.trim()}」`); setName(''); } }}>
        <label className="field">命名快照<input aria-label="快照名称" value={name} maxLength={100} placeholder="例如：暖色版本" disabled={!photo} onChange={event => setName(event.target.value)} /></label>
        <button className="button" type="submit" disabled={!photo || !name.trim() || snapshots.length >= 100}><Camera size={13} />保存快照</button>
      </form>
      <div className="photo-snapshot-list">{snapshots.map(snapshot => <div className="photo-snapshot-row" key={snapshot.id}><button title={`恢复 ${snapshot.name}`} aria-label={`恢复快照 ${snapshot.name}`} onClick={() => { if (onRestoreSnapshot(snapshot.id)) setNotice(`已恢复快照「${snapshot.name}」`); }}><Camera size={12} /><span>{snapshot.name}</span></button><button className="icon-button" aria-label={`删除快照 ${snapshot.name}`} onClick={() => { onDeleteSnapshot(snapshot.id); setNotice(`已删除快照「${snapshot.name}」`); }}><Trash2 size={12} /></button></div>)}</div>
      {!snapshots.length && <p className="panel-note">尚未保存快照。</p>}
      {notice && <p className="panel-note" role="status">{notice}</p>}
    </div>
  </Panel>;
}
