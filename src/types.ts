import type { ColorGradingSettings } from './lib/color-grading';
import type { PerspectiveSettings } from './lib/perspective';
import type { RetouchStroke } from './lib/retouch';
import type { MaskBrushSettings, MaskBrushStroke } from './lib/local-masks';
import type { SmartCollectionDefinition } from './lib/smart-collections';
import type { DetailSettings } from './lib/detail';
import type { ParametricCurve } from './lib/parametric-curve';

export type Module = 'library' | 'develop' | 'book' | 'slideshow' | 'print' | 'web';
export type ColorLabel = 'none' | 'red' | 'yellow' | 'green' | 'blue' | 'purple';
export type Flag = 'none' | 'picked' | 'rejected';
export type HslChannel = 'red' | 'orange' | 'yellow' | 'green' | 'aqua' | 'blue' | 'purple' | 'magenta';
export interface HslAdjustment { hue: number; saturation: number; luminance: number }
export interface CurvePoint { x: number; y: number }
export interface Crop { x: number; y: number; width: number; height: number }
export interface LocalMask {
  id: string;
  type: 'radial' | 'linear' | 'brush' | 'luminance' | 'color';
  x: number;
  y: number;
  radius: number;
  exposure: number;
  temperature: number;
  saturation: number;
  inverted: boolean;
  coordinateSpace?: 'output' | 'original';
  radiusY?: number;
  angle?: number;
  feather?: number;
  enabled?: boolean;
  brush?: MaskBrushSettings;
  strokes?: MaskBrushStroke[];
  luminanceRange?: { min: number; max: number; smoothness: number };
  colorRange?: { color: [number, number, number]; tolerance: number; smoothness: number };
}
export interface EditSettings {
  exposure: number;
  contrast: number;
  highlights: number;
  shadows: number;
  whites: number;
  blacks: number;
  temperature: number;
  tint: number;
  vibrance: number;
  saturation: number;
  clarity: number;
  dehaze: number;
  sharpness: number;
  detail: DetailSettings;
  vignette: number;
  grain: number;
  monochrome: boolean;
  rotation: number;
  straighten: number;
  flipHorizontal: boolean;
  crop: Crop | null;
  curve: CurvePoint[];
  parametricCurve: ParametricCurve;
  channelCurves: Record<'red' | 'green' | 'blue', CurvePoint[]>;
  hsl: Record<HslChannel, HslAdjustment>;
  masks: LocalMask[];
  colorGrading: ColorGradingSettings;
  perspective: PerspectiveSettings;
  retouches: RetouchStroke[];
}
/** null 保留默认模式；不能替换成显式的默认参数对象。 */
export type BeforeHistoryState = EditSettings | null;
export interface EditHistoryEntry {
  id: string;
  label: string;
  timestamp: number;
  settings: EditSettings;
  beforeCheckpoint?: { epoch: string; state: BeforeHistoryState };
  afterBeforeOrigin?: { kind: 'default'; epoch: string };
}
export interface PhotoSnapshot {
  id: string;
  name: string;
  createdAt: number;
  settings: EditSettings;
}
export interface PhotoMetadata {
  camera?: string;
  lens?: string;
  iso?: number;
  aperture?: number;
  shutter?: string;
  focalLength?: number;
  capturedAt?: string;
}
export interface PhotoRecord {
  id: string;
  contentId?: string;
  name: string;
  blob: Blob | null;
  previewBlob?: Blob;
  raw?: { decoder: string; sensorWidth: number; sensorHeight: number; outputBitDepth: 8; colorSpace: 'srgb' };
  source: string;
  thumbnail: string;
  width: number;
  height: number;
  bytes: number;
  mime: string;
  importedAt: number;
  metadata: PhotoMetadata;
  rating: number;
  flag: Flag;
  color: ColorLabel;
  keywords: string[];
  albumIds: string[];
  edits: EditSettings;
  history: EditHistoryEntry[];
  historyIndex: number;
  virtualCopyOf?: string;
  copyName?: string;
  snapshots?: PhotoSnapshot[];
  beforeSettings?: EditSettings;
  beforeHistory?: { epoch: string; base: BeforeHistoryState };
}
export interface Photo extends PhotoRecord { url: string }
export interface Album { id: string; name: string; createdAt: number; smart?: SmartCollectionDefinition }
export interface Preset { id: string; name: string; group: string; settings: Partial<EditSettings> }
export interface HistogramData { red: number[]; green: number[]; blue: number[]; luminance: number[] }
export interface ExportOptions {
  format: 'jpeg' | 'png' | 'webp' | 'original';
  quality: number;
  maxDimension: number;
  suffix: string;
  watermark: string;
}
