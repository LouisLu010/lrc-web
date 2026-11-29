import { useMemo, useState } from 'react';
import type { Photo } from '../types';
import { photoDisplayName } from '../lib/library';
import { Modal } from './Controls';
import { PhotoCanvas } from './PhotoCanvas';
import '../styles/reference-selection.css';

interface Props { photos: Photo[]; referenceId: string | null; onSelect: (id: string) => boolean; onClose: () => void }

export function ReferencePhotoDialog({ photos, referenceId, onSelect, onClose }: Props) {
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const matches = useMemo(() => {
    const search = query.trim().toLocaleLowerCase();
    return photos.filter(photo => photoDisplayName(photo).toLocaleLowerCase().includes(search));
  }, [photos, query]);
  return <Modal title="选择参考照片" onClose={onClose} className="reference-photo-dialog">
    <div className="modal-body"><label className="field">搜索目录中的照片<input autoFocus aria-label="搜索参考照片" value={query} onChange={event => setQuery(event.target.value)} placeholder="文件名或副本名称" /></label>
      <p className="muted">选择用于对照的照片，当前编辑照片与选区保持不变。</p>
      {error && <p role="alert">{error}</p>}
      <div className="reference-photo-options" role="list" aria-label="参考照片候选">
        {matches.map(photo => <button type="button" key={photo.id} className={referenceId === photo.id ? 'selected' : ''} aria-label={`用作参考：${photoDisplayName(photo)}`} aria-pressed={referenceId === photo.id} onClick={() => { if (onSelect(photo.id)) onClose(); else setError('这张照片已不在目录中，请重新选择。'); }}>
          <PhotoCanvas photo={photo} maxDimension={240} /><span>{photoDisplayName(photo)}</span>
        </button>)}
      </div>
      {!matches.length && <p className="muted">{photos.length ? '没有匹配的照片。' : '目录中还没有照片，请先导入。'}</p>}
    </div><footer className="modal-footer"><button type="button" className="button" onClick={onClose}>取消</button></footer>
  </Modal>;
}
