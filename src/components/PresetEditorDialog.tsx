import { useId, useState } from 'react';
import type { EditSettings, Preset } from '../types';
import { DEFAULT_EDIT_GROUPS, EDIT_GROUPS, type EditGroupId } from '../lib/edit-transfer';
import { createUserPreset, DEFAULT_PRESET_GROUP, MAX_PRESET_GROUP_LENGTH, MAX_PRESET_NAME_LENGTH, presetSettingGroups, updateUserPreset } from '../lib/user-presets';
import { Modal } from './Controls';
import './user-presets.css';

interface Props {
  mode: 'create' | 'update' | 'rename';
  preset?: Preset;
  currentSettings: EditSettings | null;
  existingGroups: string[];
  onSave: (preset: Preset) => boolean;
  onClose: () => void;
  canWrite?: boolean;
}

export function PresetEditorDialog({ mode, preset, currentSettings, existingGroups, onSave, onClose, canWrite = true }: Props) {
  const [name, setName] = useState(preset?.name ?? '');
  const [group, setGroup] = useState(preset?.group ?? DEFAULT_PRESET_GROUP);
  const [selected, setSelected] = useState<EditGroupId[]>(preset ? presetSettingGroups(preset) : [...DEFAULT_EDIT_GROUPS]);
  const [error, setError] = useState('');
  const groupListId = useId();
  const includesSettings = mode !== 'rename';
  const title = mode === 'create' ? '新建用户预设' : mode === 'update' ? '更新预设设置' : '编辑用户预设';
  const toggle = (id: EditGroupId) => setSelected(current => current.includes(id) ? current.filter(item => item !== id) : [...current, id]);
  const submit = () => {
    if (!canWrite) return;
    setError('');
    try {
      let updated: Preset;
      if (mode === 'create') {
        if (!currentSettings) throw new Error('Select a photo before creating a preset.');
        updated = createUserPreset(name, group, currentSettings, selected);
      } else {
        if (!preset) throw new Error('The preset is no longer available.');
        if (mode === 'update' && !currentSettings) throw new Error('Select a photo before updating preset settings.');
        updated = updateUserPreset(preset, name, group, includesSettings ? currentSettings! : undefined, includesSettings ? selected : undefined);
      }
      if (onSave(updated)) onClose();
      else setError('预设未保存。请确认当前目录可写，且用户预设库总量不超过 200 个或 2 MB。');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The preset could not be saved.'); }
  };
  return <Modal title={title} onClose={onClose}>
    <form className="preset-editor" onSubmit={event => { event.preventDefault(); submit(); }}>
      <div className="modal-body">
        <label className="field">预设名称<input aria-label="预设名称" autoFocus value={name} maxLength={MAX_PRESET_NAME_LENGTH} placeholder="例如：柔和暖调" onChange={event => setName(event.target.value)} /></label>
        <label className="field">预设分组<input aria-label="预设分组" value={group} maxLength={MAX_PRESET_GROUP_LENGTH} list={groupListId} onChange={event => setGroup(event.target.value)} /><datalist id={groupListId}>{existingGroups.map(group => <option key={group} value={group} />)}</datalist></label>
        {includesSettings && <>
          <p className="panel-note">{mode === 'update' ? '使用当前照片的调整更新此预设。' : '把当前照片的调整保存为可重复使用的预设。'}仅保存勾选的参数组，应用时保留照片的其他调整。</p>
          <div className="button-row"><button className="button compact" type="button" onClick={() => setSelected(EDIT_GROUPS.map(group => group.id))}>全选预设设置</button><button className="button compact" type="button" onClick={() => setSelected([])}>取消全选预设设置</button></div>
          <div className="preset-editor-groups">{EDIT_GROUPS.map(group => <label className="checkbox-field" key={group.id}><input type="checkbox" checked={selected.includes(group.id)} onChange={() => toggle(group.id)} />{group.label}</label>)}</div>
          <p className="panel-note">勾选局部蒙版或修复会保存对应笔触；应用时替换目标图的对应内容。</p>
        </>}
        {error && <p className="inline-error" role="alert">{error}</p>}
      </div>
      <footer className="modal-footer"><button className="button" type="button" onClick={onClose}>取消</button><button className="button primary" type="submit" disabled={!canWrite || !name.trim() || !group.trim() || (includesSettings && (!currentSettings || !selected.length))}>{mode === 'update' ? '更新所选设置' : '保存预设'}</button></footer>
    </form>
  </Modal>;
}
