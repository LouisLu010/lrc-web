import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { ReferenceColorReadout } from '../hooks/useReferenceColor';
import { referencePixelToColor } from '../lib/reference-color';
import '../styles/reference-color.css';

export interface ReferenceColorControls {
  value: ReferenceColorReadout | null;
  activeBefore: boolean;
  enabled: boolean;
}

export function ReferenceColorPanel({ value, activeBefore, enabled, children }: ReferenceColorControls & { children?: ReactNode }) {
  const [mode, setMode] = useState<'rgb' | 'lab'>('rgb');
  const [menu, setMenu] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const selectorRef = useRef<HTMLSelectElement>(null);
  useEffect(() => {
    if (!menu) return;
    panelRef.current?.querySelector<HTMLButtonElement>('[role="menuitemradio"][aria-checked="true"]')?.focus();
    const outside = (event: PointerEvent) => { if (!panelRef.current?.contains(event.target as Node)) setMenu(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.stopPropagation(); setMenu(false); selectorRef.current?.focus(); } };
    document.addEventListener('pointerdown', outside); document.addEventListener('keydown', escape, true);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape, true); };
  }, [menu]);
  const readout = enabled ? value : null;
  const reference = readout?.reference ? referencePixelToColor(readout.reference) : null;
  const active = readout?.active ? referencePixelToColor(readout.active) : null;
  const channels = mode === 'rgb' ? ['R', 'G', 'B'] : ['L*', 'a*', 'b*'];
  const values = (color: ReturnType<typeof referencePixelToColor>) => color ? mode === 'rgb' ? [color.rgb.r, color.rgb.g, color.rgb.b] : [color.lab.l, color.lab.a, color.lab.b] : null;
  const format = (channel: number | undefined) => channel === undefined ? '--' : `${(Math.abs(channel) < 0.05 ? 0 : channel).toFixed(1)}${mode === 'rgb' ? '%' : ''}`;
  const choose = (next: typeof mode) => { setMode(next); setMenu(false); selectorRef.current?.focus(); };
  return <div className="reference-color-area" ref={panelRef} onContextMenu={event => { event.preventDefault(); setMenu(true); }}>
    {children}<div className="reference-color-panel">
    <div className="reference-color-heading"><span>颜色取样</span><select aria-label="颜色读数格式" ref={selectorRef} value={mode} onChange={event => choose(event.target.value as typeof mode)}><option value="rgb">预览 sRGB</option><option value="lab">Lab D50</option></select></div>
    <table aria-label={`参考照片与当前照片的${mode === 'rgb' ? '预览 sRGB' : 'Lab D50'}读数`}><thead><tr><th scope="col">通道</th><th scope="col">参考</th><th scope="col">{activeBefore ? '当前 · 修改前' : '当前'}</th></tr></thead><tbody>
      {channels.map((channel, index) => <tr key={channel}><th scope="row">{channel}</th><td>{format(values(reference)?.[index])}</td><td>{format(values(active)?.[index])}</td></tr>)}
    </tbody></table>
    <p className="reference-color-hint">{!enabled ? '使用调整工具后，将指针移到照片上取样。' : readout && !readout.matched ? '双侧取样需要照片输出尺寸相同，且均已加载。' : '移动指针取样；透明区域显示 --。'}</p>
    <p className="reference-color-note">基于当前 8 位 sRGB 预览，Lab 使用 D50 白点。</p>
    {menu && <div className="reference-color-menu" role="menu" aria-label="取样颜色空间" onKeyDown={event => {
      event.stopPropagation();
      if (event.key === 'Tab') { event.preventDefault(); setMenu(false); selectorRef.current?.focus(); }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button')]; buttons[(buttons.indexOf(document.activeElement as HTMLButtonElement) + 1) % buttons.length]?.focus(); }
    }}><button role="menuitemradio" aria-checked={mode === 'rgb'} onClick={() => choose('rgb')}>预览 sRGB</button><button role="menuitemradio" aria-checked={mode === 'lab'} onClick={() => choose('lab')}>Lab D50</button></div>}
  </div></div>;
}
