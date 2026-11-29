import { useState } from 'react';
import { DEFAULT_EDIT_GROUPS, EDIT_GROUPS, type EditGroupId } from '../lib/edit-transfer';
import { Modal } from './Controls';
import './edit-transfer.css';

interface Props {
  mode: 'copy' | 'sync';
  sourceName: string;
  targetCount: number;
  onApply: (groups: EditGroupId[]) => void;
  onClose: () => void;
}

export function EditTransferDialog({ mode, sourceName, targetCount, onApply, onClose }: Props) {
  const [selected, setSelected] = useState<EditGroupId[]>([...DEFAULT_EDIT_GROUPS]);
  const toggle = (id: EditGroupId) => setSelected(current => current.includes(id) ? current.filter(item => item !== id) : [...current, id]);
  return <Modal title={mode === 'copy' ? '复制调整设置' : '同步调整设置'} onClose={onClose}>
    <div className="modal-body">
      <p className="transfer-source">来源：<strong>{sourceName}</strong></p>
      <p className="panel-note">选择要{mode === 'copy' ? '复制' : `同步到另外 ${targetCount} 张照片`}的调整。未勾选的项目保留目标照片原有设置。</p>
      <div className="button-row"><button className="button compact" onClick={() => setSelected(EDIT_GROUPS.map(group => group.id))}>全选设置</button><button className="button compact" onClick={() => setSelected([])}>取消全选</button></div>
      <div className="transfer-groups">{EDIT_GROUPS.map(group => <label className="checkbox-field" key={group.id}><input type="checkbox" checked={selected.includes(group.id)} onChange={() => toggle(group.id)} />{group.label}</label>)}</div>
      <p className="panel-note">勾选局部蒙版或修复将替换目标图的全部对应笔触；原图尺寸不同会按相对位置应用。</p>
    </div>
    <footer className="modal-footer"><button className="button" onClick={onClose}>取消</button><button className="button primary" disabled={!selected.length || (mode === 'sync' && !targetCount)} onClick={() => onApply(selected)}>{mode === 'copy' ? '复制所选设置' : `同步到 ${targetCount} 张照片`}</button></footer>
  </Modal>;
}
