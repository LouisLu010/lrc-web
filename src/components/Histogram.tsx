import type { HistogramData, Photo } from '../types';
import { ReferenceColorPanel, type ReferenceColorControls } from './ReferenceColorPanel';
import { ClippingIndicator } from './ClippingIndicator';
import type { ClippingControls } from '../hooks/useClippingWarnings';

export function Histogram({ data, photo, colorReadout, clipping }: { data: HistogramData | null; photo: Photo | null; colorReadout?: ReferenceColorControls; clipping?: ClippingControls }) {
  const channels = data ? [data.red, data.green, data.blue] : [];
  const peak = Math.max(1, ...channels.flat().filter((_, index) => index % 256 > 1 && index % 256 < 254));
  const path = (values: number[]) => `M 0 88 ${values.map((count, index) => `L ${index} ${88 - Math.min(84, Math.sqrt(count / peak) * 84)}`).join(' ')} L 255 88 Z`;
  const content = <>
    <div className="histogram-title"><span>直方图</span><span className="muted">RGB</span></div>
    <div className="histogram-chart">
    <svg viewBox="0 0 255 88" role="img" aria-label="当前照片 RGB 直方图" className="histogram">
      {[64, 128, 192].map((x) => <line key={x} x1={x} x2={x} y1="0" y2="88" stroke="#ffffff09" />)}
      {channels.map((channel, index) => <path key={index} d={path(channel)} fill={['#c95c5b', '#67a767', '#5d84c8'][index]} style={{ mixBlendMode: 'screen', opacity: 0.64 }} />)}
      {!data && <text x="128" y="48" textAnchor="middle" fill="#777" fontSize="11">选择照片以查看直方图</text>}
    </svg>
    {clipping && <><ClippingIndicator side="shadows" controls={clipping} /><ClippingIndicator side="highlights" controls={clipping} /></>}
    </div>
    <div className="camera-summary"><span>{photo?.metadata.iso ? `ISO ${photo.metadata.iso}` : 'ISO —'}</span><span>{photo?.metadata.focalLength ? `${photo.metadata.focalLength} mm` : '— mm'}</span><span>{photo?.metadata.aperture ? `ƒ / ${photo.metadata.aperture}` : 'ƒ / —'}</span><span>{photo?.metadata.shutter ?? '— s'}</span></div>
  </>;
  return <div className="histogram-block">{colorReadout ? <ReferenceColorPanel {...colorReadout}>{content}</ReferenceColorPanel> : content}</div>;
}
