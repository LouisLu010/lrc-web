import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, ArrowLeftRight, ArrowUp, LockKeyhole, UnlockKeyhole, RefreshCw } from 'lucide-react';
import type { Photo, PhotoRecord } from '../types';
import { createComparison, FIT_VIEWPORT, nextCandidate, promoteCandidate, reconcileComparison, swapComparison, type ComparisonSelection, type PhotoViewport } from '../lib/library-views';
import { LibraryPhotoPanel } from './LibraryPhotoPanel';

interface Props {
  photos: Photo[];
  selectedIds: string[];
  activeId: string | null;
  onActivate: (id: string) => void;
  onSelectionChange: (ids: string[], activeId: string | null) => void;
  onMetadata: (id: string, patch: Partial<PhotoRecord>) => void;
}

function signature(ids: string[]) { return JSON.stringify(ids); }
function equalSelection(first: ComparisonSelection, second: ComparisonSelection) { return first.selectId === second.selectId && first.candidateId === second.candidateId && signature(first.pool) === signature(second.pool); }

export function CompareWorkspace({ photos, selectedIds, activeId, onActivate, onSelectionChange, onMetadata }: Props) {
  const [comparison, setComparison] = useState(() => createComparison(photos.map(photo => photo.id), selectedIds, activeId));
  const [locked, setLocked] = useState(true);
  const [selectViewport, setSelectViewport] = useState<PhotoViewport>(FIT_VIEWPORT);
  const [candidateViewport, setCandidateViewport] = useState<PhotoViewport>(FIT_VIEWPORT);
  const poolSnapshot = useRef(comparison.pool);
  const published = useRef<string | null>(null);
  const visibleIds = photos.map(photo => photo.id);
  const visibleSignature = signature(visibleIds);
  const previousVisible = useRef(visibleSignature);
  const current = reconcileComparison({ ...comparison, pool: poolSnapshot.current }, visibleIds);
  const selected = photos.find(photo => photo.id === current.selectId);
  const candidate = photos.find(photo => photo.id === current.candidateId);
  const commit = (next: ComparisonSelection) => {
    setComparison(next);
    const ids = [next.selectId, next.candidateId].filter((id): id is string => id !== null);
    published.current = signature(ids);
    onSelectionChange(ids, next.candidateId ?? next.selectId);
  };

  useEffect(() => {
    const external = signature(selectedIds);
    if (published.current === null) { commit(current); return; }
    if (previousVisible.current !== visibleSignature) {
      previousVisible.current = visibleSignature;
      commit(current);
      return;
    }
    if (external !== published.current) {
      if (selectedIds.length > 1) {
        const next = createComparison(visibleIds, selectedIds, selectedIds.includes(current.selectId ?? '') ? current.selectId : activeId);
        if (activeId && next.pool.includes(activeId) && activeId !== next.selectId) next.candidateId = activeId;
        poolSnapshot.current = next.pool;
        commit(next);
      } else if (activeId && visibleIds.includes(activeId) && activeId !== current.selectId) {
        const pool = current.pool.includes(activeId) ? poolSnapshot.current : visibleIds;
        poolSnapshot.current = pool;
        commit({ ...current, candidateId: activeId, pool: pool.filter(id => visibleIds.includes(id)) });
      } else commit(current);
      return;
    }
    if (!equalSelection(current, comparison)) commit(current);
  });

  const advance = (direction: number) => commit(nextCandidate(current, direction));
  const swap = () => { setSelectViewport(candidateViewport); setCandidateViewport(selectViewport); commit(swapComparison(current)); };
  const promote = () => { setSelectViewport(candidateViewport); if (locked) setCandidateViewport(candidateViewport); commit(promoteCandidate(current)); };
  const changeViewport = (side: 'select' | 'candidate', viewport: PhotoViewport) => {
    if (locked || side === 'select') setSelectViewport(viewport);
    if (locked || side === 'candidate') setCandidateViewport(viewport);
  };
  const sync = () => {
    const viewport = activeId === current.selectId ? selectViewport : candidateViewport;
    setSelectViewport(viewport); setCandidateViewport(viewport);
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || document.querySelector('dialog[open]')) return;
      if ((event.target as HTMLElement).closest?.('input, textarea, select, [contenteditable="true"]')) return;
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
      event.preventDefault(); event.stopPropagation();
      if (event.key === 'ArrowLeft') advance(-1);
      else if (event.key === 'ArrowRight') advance(1);
      else if (event.key === 'ArrowUp') promote();
      else swap();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  return <div className="library-comparison-workspace">
    <div className="library-compare-controls" aria-label="照片比较控制"><div className="toolbar-group"><button className="button compact" aria-label="上一张候选" title="上一张候选（←）" disabled={current.pool.length < 3} onClick={() => advance(-1)}><ArrowLeft size={14} /></button><button className="button compact" aria-label="下一张候选" title="下一张候选（→）" disabled={current.pool.length < 3} onClick={() => advance(1)}><ArrowRight size={14} /></button><span className="library-candidate-count">{current.pool.length} 张参与比较</span></div><div className="toolbar-group"><button className="button compact" aria-label="交换选定与候选" disabled={!candidate} onClick={swap}><ArrowLeftRight size={14} /><span>交换</span></button><button className="button compact" aria-label="提升候选为选定" disabled={!candidate} onClick={promote}><ArrowUp size={14} /><span>提升候选</span></button></div><div className="toolbar-group"><button className={`button compact ${locked ? 'active' : ''}`} aria-label="锁定缩放与平移" aria-pressed={locked} onClick={() => { if (!locked) sync(); setLocked(value => !value); }}>{locked ? <LockKeyhole size={13} /> : <UnlockKeyhole size={13} />}<span>{locked ? '已锁定' : '独立缩放'}</span></button><button className="button compact" aria-label="同步缩放与平移" disabled={!candidate} onClick={sync}><RefreshCw size={13} /><span>同步</span></button></div></div>
    <div className="library-comparison-pair">
      {selected ? <LibraryPhotoPanel photo={selected} title="选定照片" testId="compare-select" active={activeId === selected.id} viewport={selectViewport} onViewport={viewport => changeViewport('select', viewport)} onActivate={() => onActivate(selected.id)} onMetadata={onMetadata} /> : <div className="library-view-empty">请选择一张照片作为选定照片。</div>}
      {candidate ? <LibraryPhotoPanel photo={candidate} title="候选照片" testId="compare-candidate" active={activeId === candidate.id} viewport={candidateViewport} onViewport={viewport => changeViewport('candidate', viewport)} onActivate={() => onActivate(candidate.id)} onMetadata={onMetadata} /> : <div className="library-view-empty">至少需要两张照片进行比较。</div>}
    </div>
    <p className="library-view-hint">← / → 切换候选 · ↑ 提升候选 · 放大后拖动查看细节</p>
  </div>;
}
