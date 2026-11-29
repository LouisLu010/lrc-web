import { useMemo, useState } from 'react';
import { Plus, SlidersHorizontal, Trash2 } from 'lucide-react';
import type { Album, Photo } from '../types';
import { createSmartCollectionMatcher, MAX_SMART_RULES, normalizeSmartCollectionDefinition, type SmartCollectionDefinition, type SmartCollectionMode, type SmartCollectionRule } from '../lib/smart-collections';
import { Modal } from './Controls';
import './smart-collections.css';

interface Props {
  photos: Photo[];
  album?: Album | null;
  onSave: (name: string, definition: SmartCollectionDefinition) => boolean;
  onClose: () => void;
}
type Field = SmartCollectionRule['field'];
interface DraftRule { id: string; field: Field; operator: string; value: string; endValue: string }
const FIELDS: { value: Field; label: string }[] = [
  { value: 'rating', label: '星级' }, { value: 'flag', label: '标记' }, { value: 'color', label: '颜色标签' },
  { value: 'keywords', label: '关键词' }, { value: 'name', label: '文件名' }, { value: 'camera', label: '相机' }, { value: 'lens', label: '镜头' },
  { value: 'format', label: '图像格式' }, { value: 'capturedAt', label: '拍摄日期' }, { value: 'importedAt', label: '导入日期' },
];
const LABELS: Record<string, string> = { eq: '等于', ne: '不等于', gte: '大于或等于', lte: '小于或等于', gt: '大于', lt: '小于', contains: '包含', equals: '等于', between: '介于', onOrAfter: '不早于', onOrBefore: '不晚于' };
const TEXT_FIELDS = ['keywords', 'name', 'camera', 'lens'];
const DATE_FIELDS = ['capturedAt', 'importedAt'];
const VALUES: Partial<Record<Field, { value: string; label: string }[]>> = {
  flag: [{ value: 'none', label: '未标记' }, { value: 'picked', label: '留用' }, { value: 'rejected', label: '排除' }],
  color: [{ value: 'none', label: '无标签' }, { value: 'red', label: '红色' }, { value: 'yellow', label: '黄色' }, { value: 'green', label: '绿色' }, { value: 'blue', label: '蓝色' }, { value: 'purple', label: '紫色' }],
  format: [{ value: 'raw', label: 'RAW' }, { value: 'bitmap', label: '普通图片（JPEG / PNG 等）' }],
};
function operators(field: Field): string[] {
  return field === 'rating' ? ['eq', 'ne', 'gte', 'lte', 'gt', 'lt'] : TEXT_FIELDS.includes(field) ? ['contains', 'equals'] : DATE_FIELDS.includes(field) ? ['between', 'onOrAfter', 'onOrBefore'] : ['eq', 'ne'];
}
function newRule(field: Field = 'rating', id: string = crypto.randomUUID()): DraftRule {
  return { id, field, operator: field === 'rating' ? 'gte' : operators(field)[0], value: field === 'rating' ? '4' : VALUES[field]?.[0].value ?? '', endValue: '' };
}
function initialRules(album?: Album | null): DraftRule[] {
  if (!album) return [newRule()];
  try {
    return normalizeSmartCollectionDefinition(album.smart).rules.map(rule => ({ id: rule.id, field: rule.field, operator: rule.operator, value: String(rule.value), endValue: 'endValue' in rule ? rule.endValue ?? '' : '' }));
  } catch { return []; }
}
function validationMessage(cause: unknown): string {
  const message = cause instanceof Error ? cause.message : '';
  if (/1 to 20/.test(message)) return '请添加 1 至 20 条条件。';
  if (/Rating/.test(message)) return '星级必须是 0 至 5 之间的整数。';
  if (/Text conditions/.test(message)) return '文字条件不能为空，最多 200 个字符。';
  if (/end date/.test(message)) return '请选择结束日期，且不能早于开始日期。';
  if (/valid date/.test(message)) return '请为日期条件选择有效日期。';
  return '请检查条件字段、比较方式和取值。';
}

export function SmartCollectionDialog({ photos, album, onSave, onClose }: Props) {
  const [name, setName] = useState(album?.name ?? '');
  const [mode, setMode] = useState<SmartCollectionMode>(album?.smart?.mode ?? 'all');
  const [rules, setRules] = useState<DraftRule[]>(() => initialRules(album));
  const [saveError, setSaveError] = useState('');
  const validation = useMemo(() => {
    try {
      const definition = normalizeSmartCollectionDefinition({ mode, rules: rules.map(rule => ({ id: rule.id, field: rule.field, operator: rule.operator, value: rule.field === 'rating' ? rule.value.trim() ? Number(rule.value) : NaN : rule.value, ...(rule.operator === 'between' ? { endValue: rule.endValue } : {}) })) });
      return { definition, error: '', count: photos.filter(createSmartCollectionMatcher(definition)).length };
    } catch (cause) { return { definition: null, error: validationMessage(cause), count: null }; }
  }, [mode, rules, photos]);
  const updateRule = (id: string, patch: Partial<DraftRule>) => { setSaveError(''); setRules(current => current.map(rule => rule.id === id ? { ...rule, ...patch } : rule)); };
  const submit = () => {
    if (!name.trim() || name.trim().length > 200 || !validation.definition) return;
    try {
      if (onSave(name.trim(), validation.definition)) onClose();
      else setSaveError('无法保存，请检查收藏夹名称是否重复，或稍后重试。');
    } catch { setSaveError('无法保存智能收藏夹，请稍后重试。'); }
  };
  return <Modal title={album ? '编辑智能收藏夹' : '新建智能收藏夹'} onClose={onClose} className="smart-collection-dialog">
    <form onSubmit={event => { event.preventDefault(); submit(); }}>
      <div className="modal-body">
        <div className="smart-dialog-intro"><SlidersHorizontal size={22} /><p>照片符合条件时自动加入，修改信息后即时更新。</p></div>
        <label className="field">收藏夹名称<input aria-label="智能收藏夹名称" value={name} maxLength={200} autoFocus onChange={event => { setName(event.target.value); setSaveError(''); }} placeholder="例如：四星以上的风景" required /></label>
        <label className="field">匹配方式<select aria-label="智能收藏夹匹配方式" value={mode} onChange={event => setMode(event.target.value as SmartCollectionMode)}><option value="all">符合全部条件</option><option value="any">符合任一条件</option><option value="none">不符合任何条件</option></select></label>
        <div className="smart-rule-list" aria-label="智能收藏夹条件">{rules.map((rule, index) => <div className="smart-rule" key={rule.id} data-testid="smart-collection-rule">
          <div className="smart-rule-heading"><span>条件 {index + 1}</span><button type="button" className="icon-button" aria-label={`删除条件 ${index + 1}`} onClick={() => setRules(current => current.filter(item => item.id !== rule.id))}><Trash2 size={13} /></button></div>
          <div className="smart-rule-selectors">
            <label className="field">字段<select aria-label={`条件 ${index + 1} 字段`} value={rule.field} onChange={event => updateRule(rule.id, newRule(event.target.value as Field, rule.id))}>{FIELDS.map(field => <option key={field.value} value={field.value}>{field.label}</option>)}</select></label>
            <label className="field">比较<select aria-label={`条件 ${index + 1} 比较`} value={rule.operator} onChange={event => updateRule(rule.id, { operator: event.target.value })}>{operators(rule.field).map(operator => <option key={operator} value={operator}>{LABELS[operator]}</option>)}</select></label>
          </div>
          <div className={`smart-rule-values ${rule.operator === 'between' ? 'is-range' : ''}`}>
            <label className="field">{DATE_FIELDS.includes(rule.field) ? rule.operator === 'between' ? '开始日期' : '日期' : '取值'}
              {VALUES[rule.field] ? <select aria-label={`条件 ${index + 1} 取值`} value={rule.value} onChange={event => updateRule(rule.id, { value: event.target.value })}>{VALUES[rule.field]!.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select>
                : <input aria-label={`条件 ${index + 1} ${DATE_FIELDS.includes(rule.field) ? '日期' : '取值'}`} type={rule.field === 'rating' ? 'number' : DATE_FIELDS.includes(rule.field) ? 'date' : 'text'} min={rule.field === 'rating' ? 0 : undefined} max={rule.field === 'rating' ? 5 : undefined} step={rule.field === 'rating' ? 1 : undefined} maxLength={200} value={rule.value} onChange={event => updateRule(rule.id, { value: event.target.value })} />}
            </label>
            {rule.operator === 'between' && <label className="field">结束日期<input type="date" aria-label={`条件 ${index + 1} 结束日期`} value={rule.endValue} onChange={event => updateRule(rule.id, { endValue: event.target.value })} /></label>}
          </div>
        </div>)}</div>
        <button type="button" className="button" disabled={rules.length >= MAX_SMART_RULES} onClick={() => setRules(current => [...current, newRule()])}><Plus size={14} />添加条件</button>
        <p className="smart-match-count" role="status" data-testid="smart-match-count">{validation.count === null ? '请完善条件后预览' : `当前匹配 ${validation.count} 张照片`}</p>
        {validation.error && <p className="inline-error" role="alert">{validation.error}</p>}
        {saveError && <p className="inline-error" role="alert">{saveError}</p>}
        <p className="panel-note">文字忽略大小写，关键词逐个匹配。日期按 UTC 日历日匹配，包含起止日期。缺少信息的照片不满足对应条件。</p>
        <p className="panel-note">支持单层条件组合，最多 20 条；暂不支持嵌套条件组。</p>
      </div>
      <footer className="modal-footer"><button type="button" className="button" onClick={onClose}>取消</button><button className="button primary" type="submit" disabled={!name.trim() || name.trim().length > 200 || !validation.definition}>{album ? '保存智能收藏夹' : '创建智能收藏夹'}</button></footer>
    </form>
  </Modal>;
}
