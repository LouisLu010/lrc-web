import { useRef, useState } from 'react';
import { Download, Pencil, Plus, RefreshCw, Sparkles, Trash2, Upload } from 'lucide-react';
import type { Photo, Preset } from '../types';
import { downloadBlob } from '../lib/export';
import { MAX_USER_PRESETS, parseUserPresets, serializeUserPresets } from '../lib/user-presets';
import { Modal, Panel } from './Controls';
import { PresetEditorDialog } from './PresetEditorDialog';
import './user-presets.css';

interface Props {
  presets: Preset[];
  photo: Photo | null;
  onApply: (preset: Preset) => void;
  onSave: (preset: Preset) => boolean;
  onDelete: (id: string) => boolean;
  onImport: (presets: Preset[]) => boolean;
  canWrite?: boolean;
}
type Editor = { mode: 'create' } | { mode: 'update' | 'rename'; preset: Preset };

export function UserPresetsPanel({ presets, photo, onApply, onSave, onDelete, onImport, canWrite = true }: Props) {
  const [editor, setEditor] = useState<Editor | null>(null);
  const [removing, setRemoving] = useState<Preset | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const groups = [...new Set(presets.map(preset => preset.group))];
  const search = query.trim().toLocaleLowerCase();
  const visible = search ? presets.filter(preset => `${preset.name} ${preset.group}`.toLocaleLowerCase().includes(search)) : presets;
  const importFile = async (file: File) => {
    setBusy(true); setError(''); setMessage('');
    try {
      const imported = await parseUserPresets(file);
      if (!onImport(imported)) throw new Error('无法导入预设：合并后总库不得超过 200 个或 2 MB，且当前目录须可写。');
      setMessage(`已导入 ${imported.length} 个预设。`);
    } catch (cause) { setError(`导入失败，现有预设保持不变。${cause instanceof Error ? cause.message : 'Preset import failed.'}`); }
    finally { setBusy(false); }
  };
  const exportFile = () => {
    setError(''); setMessage('');
    try {
      downloadBlob(serializeUserPresets(presets), `Classic-presets-${new Date().toISOString().slice(0, 10)}.json`);
      setMessage(`已导出 ${presets.length} 个预设。`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Preset export failed.'); }
  };
  return <>
    <Panel title="用户预设" action={<button className="icon-button" aria-label="新建用户预设" title="新建用户预设" disabled={!canWrite || !photo || presets.length >= MAX_USER_PRESETS} onClick={() => setEditor({ mode: 'create' })}><Plus size={14} /></button>}>
      <div className="user-presets">
        <button className="button user-preset-create" disabled={!canWrite || !photo || presets.length >= MAX_USER_PRESETS} onClick={() => setEditor({ mode: 'create' })}><Plus size={13} />保存当前调整为预设</button>
        <div className="user-preset-file-actions"><button className="button compact" disabled={!canWrite || busy} onClick={() => input.current?.click()}><Upload size={12} />{busy ? '导入中…' : '导入预设 JSON'}</button><button className="button compact" disabled={!presets.length || busy} onClick={exportFile}><Download size={12} />导出预设 JSON</button></div>
        <input ref={input} type="file" className="user-preset-file" accept=".json,application/json" aria-label="选择预设 JSON" data-testid="user-preset-import" disabled={!canWrite || busy} onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void importFile(file); }} />
        <p className="panel-note">{presets.length} / {MAX_USER_PRESETS} 个预设 · 整库容量上限 2 MB</p>
        {!!presets.length && <input className="user-preset-search" aria-label="搜索用户预设" placeholder="搜索名称或分组" value={query} onChange={event => setQuery(event.target.value)} />}
        {groups.map(group => {
          const items = visible.filter(preset => preset.group === group);
          if (!items.length) return null;
          return <section key={group} className="user-preset-group" aria-label={`预设分组 ${group}`}><h4>{group}</h4>{items.map(preset => <div className="user-preset-row" key={preset.id}>
            <button className="user-preset-apply" aria-label={`应用用户预设 ${preset.name}`} title={preset.name} disabled={!canWrite || !photo} onClick={() => { onApply(structuredClone(preset)); setError(''); setMessage(`已应用预设「${preset.name}」。`); }}><Sparkles size={12} /><span>{preset.name}</span></button>
            <div className="user-preset-row-actions"><button className="icon-button" aria-label={`更新预设设置 ${preset.name}`} title="使用当前照片设置更新" disabled={!canWrite || !photo} onClick={() => setEditor({ mode: 'update', preset })}><RefreshCw size={12} /></button><button className="icon-button" aria-label={`编辑用户预设 ${preset.name}`} title="编辑名称与分组" disabled={!canWrite} onClick={() => setEditor({ mode: 'rename', preset })}><Pencil size={12} /></button><button className="icon-button" aria-label={`删除用户预设 ${preset.name}`} title="删除预设" disabled={!canWrite} onClick={() => { setError(''); setRemoving(preset); }}><Trash2 size={12} /></button></div>
          </div>)}</section>;
        })}
        {!presets.length && <p className="panel-note">尚无用户预设。选一张照片调整后，保存你常用的风格。</p>}
        {!!presets.length && !visible.length && <p className="panel-note">没有匹配的预设。</p>}
        {message && <p className="panel-note" role="status">{message}</p>}
        {error && <p className="inline-error" role="alert">{error}</p>}
      </div>
    </Panel>
    {editor && <PresetEditorDialog key={editor.mode === 'create' ? 'create' : `${editor.mode}-${editor.preset.id}`} mode={editor.mode} preset={editor.mode === 'create' ? undefined : editor.preset} currentSettings={photo?.edits ?? null} existingGroups={groups} canWrite={canWrite} onSave={preset => { const saved = onSave(preset); if (saved) { setError(''); setMessage(`已保存预设「${preset.name}」。`); } return saved; }} onClose={() => setEditor(null)} />}
    {removing && <Modal title="删除用户预设" onClose={() => setRemoving(null)}><div className="modal-body"><p className="user-preset-confirm">删除预设「{removing.name}」？已应用到照片的调整会保留。</p>{error && <p className="inline-error" role="alert">{error}</p>}</div><footer className="modal-footer"><button className="button" onClick={() => setRemoving(null)}>取消</button><button className="button danger" disabled={!canWrite} onClick={() => { if (onDelete(removing.id)) { setMessage(`已删除预设「${removing.name}」。`); setRemoving(null); setError(''); } else setError('预设未删除，请确认当前目录可写。'); }}>确认删除预设</button></footer></Modal>}
  </>;
}
