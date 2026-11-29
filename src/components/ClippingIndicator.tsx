import type { ClippingControls } from '../hooks/useClippingWarnings';
import '../styles/clipping-controls.css';

export function ClippingIndicator({ side, controls }: { side: 'shadows' | 'highlights'; controls: ClippingControls }) {
  const channels = controls.summary?.[side] ?? 0;
  const name = side === 'shadows' ? '阴影' : '高光';
  const channelNames = ['红', '绿', '蓝'].filter((_, index) => channels & (1 << index)).join('、');
  const status = controls.summary === null ? '当前视图不可用或预览未就绪' : channelNames ? `${channelNames}通道达到端点` : '未检测到剪切';
  const color = channels ? `rgb(${channels & 1 ? 255 : 0}, ${channels & 2 ? 255 : 0}, ${channels & 4 ? 255 : 0})` : '#555';
  return <button type="button" className={`clipping-indicator clipping-${side}`} aria-label={`${name}剪切警告`}
    aria-pressed={controls.pinned[side]} data-visible={controls.visible[side]} data-channels={channels}
    title={`${name}剪切警告：${status}。悬停临时查看，点击保持；J 同时切换两端。`} disabled={!controls.enabled}
    onClick={() => controls.onToggle(side)}
    onPointerEnter={event => { if (event.pointerType !== 'touch') controls.onPreview(side, 'hover', true); }}
    onPointerLeave={() => controls.onPreview(side, 'hover', false)} onPointerCancel={() => controls.onPreview(side, 'hover', false)}
    onPointerDown={() => controls.onPreview(side, 'focus', false)}
    onFocus={event => { if (event.currentTarget.matches(':focus-visible')) controls.onPreview(side, 'focus', true); }}
    onBlur={() => controls.onPreview(side, 'focus', false)}>
    <svg viewBox="0 0 16 14" aria-hidden="true"><path d="M8 2 L14 12 H2 Z" fill={color} stroke="currentColor" strokeWidth="1.2" /></svg>
  </button>;
}
