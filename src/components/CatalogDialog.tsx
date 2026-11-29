import { useState } from 'react';
import { Archive, Download, LoaderCircle, Upload } from 'lucide-react';
import { Modal } from './Controls';
import { downloadBlob } from '../lib/export';
import type { CatalogRestoreResult } from '../lib/catalog-archive';
import './catalog-management.css';

interface Props {
  photoCount: number;
  albumCount: number;
  presetCount?: number;
  onBackup: () => Promise<Blob>;
  onRestore: (file: File) => Promise<CatalogRestoreResult>;
  onClose: () => void;
}

export function CatalogDialog({ photoCount, albumCount, presetCount = 0, onBackup, onRestore, onClose }: Props) {
  const [busy, setBusy] = useState<'backup' | 'restore' | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const backup = async () => {
    setBusy('backup'); setError(''); setMessage('');
    try {
      const blob = await onBackup();
      downloadBlob(blob, `Classic-catalog-${new Date().toISOString().slice(0, 10)}.zip`);
      setMessage('目录备份已下载，可在其他浏览器中恢复。');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Catalog backup failed.'); }
    finally { setBusy(null); }
  };
  const restore = async (file: File) => {
    setBusy('restore'); setError(''); setMessage('');
    try {
      const result = await onRestore(file);
      setMessage(`已恢复 ${result.photos} 张照片和 ${result.albums} 个收藏夹${result.presets ? `，以及 ${result.presets} 个用户预设` : ''}。`);
    } catch (cause) { setError(`恢复失败，现有目录保持不变。${cause instanceof Error ? cause.message : 'Catalog restore failed.'}`); }
    finally { setBusy(null); }
  };
  return <Modal title="目录备份与恢复" onClose={() => { if (!busy) onClose(); }}>
    <div className="modal-body catalog-management">
      <div className="catalog-management-intro"><Archive size={26} /><div><h3>把整个暗房带走</h3><p>{photoCount} 张照片 · {albumCount} 个收藏夹 · {presetCount} 个用户预设</p></div></div>
      <p>备份包含原始文件、RAW 预览、全部调整、历史记录、虚拟副本、命名快照、普通与智能收藏夹，以及用户预设。</p>
      <div className="catalog-management-card"><h4>保存完整目录</h4><p>下载为 ZIP 文件，每份最多 1000 张照片、512 MB。</p><button className="button primary" disabled={!!busy} onClick={() => void backup()}>{busy === 'backup' ? <LoaderCircle size={14} className="spin" /> : <Download size={14} />}{busy === 'backup' ? '正在打包目录…' : '下载目录备份'}</button></div>
      <div className="catalog-management-card"><h4>合并恢复目录</h4><p>先校验完整备份，再作为新照片和收藏夹加入；不会覆盖已有内容。重复恢复会添加一份独立副本。</p><label className={`button ${busy ? 'disabled' : ''}`}>{busy === 'restore' ? <LoaderCircle size={14} className="spin" /> : <Upload size={14} />}{busy === 'restore' ? '正在校验并恢复…' : '选择目录备份'}<input type="file" accept=".zip,application/zip" aria-label="选择目录备份" data-testid="catalog-restore-file" disabled={!!busy} onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void restore(file); }} /></label></div>
      <p className="panel-note">仅支持本应用生成的目录 ZIP，不支持 Adobe Lightroom 的 .lrcat 目录。</p>
      {message && <p className="catalog-success" role="status">{message}</p>}
      {error && <p className="inline-error" role="alert">{error}</p>}
    </div>
    <footer className="modal-footer"><button className="button" disabled={!!busy} onClick={onClose}>完成</button></footer>
  </Modal>;
}
