import { RotateCcw } from 'lucide-react';
import { defaultPerspective, type PerspectiveSettings } from '../lib/perspective';
import type { EditIntent } from '../lib/edit-intent';
import { Panel, Slider } from './Controls';

interface Props {
  value: PerspectiveSettings;
  onChange: (value: PerspectiveSettings, label: string, intent?: EditIntent) => void;
}

export function TransformPanel({ value, onChange }: Props) {
  const change = (key: keyof PerspectiveSettings, label: string) => (number: number) => {
    onChange({ ...value, [key]: number }, label, { kind: 'paths', paths: [`perspective.${key}`] });
  };

  return <Panel title="变换" defaultOpen={false} action={
    <button className="text-button" title="重置透视变换" aria-label="重置透视变换" onClick={() => onChange(defaultPerspective(), '重置透视变换', { kind: 'paths', paths: ['perspective'] })}><RotateCcw size={12} />重置</button>
  }>
    <div className="section-label"><span>手动透视</span></div>
    <Slider label="垂直透视" value={value.vertical} onChange={change('vertical', '垂直透视')} />
    <Slider label="水平透视" value={value.horizontal} onChange={change('horizontal', '水平透视')} />
    <Slider label="宽高比例" value={value.aspect} onChange={change('aspect', '宽高比例')} />
    <Slider label="变换缩放" value={value.scale} min={25} max={400} reset={100} onChange={change('scale', '变换缩放')} />
    <Slider label="水平偏移" value={value.offsetX} onChange={change('offsetX', '水平偏移')} />
    <Slider label="垂直偏移" value={value.offsetY} onChange={change('offsetY', '垂直偏移')} />
    <p className="panel-note">变换可能产生透明边缘，可增加缩放或使用裁剪工具去除。</p>
  </Panel>;
}
