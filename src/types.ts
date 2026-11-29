import type { ColorGradingSettings } from './lib/color-grading';
import type { PerspectiveSettings } from './lib/perspective';
import type { RetouchStroke } from './lib/retouch';

export type Module = 'library' | 'develop' | 'book' | 'slideshow' | 'print' | 'web';
export type ColorLabel = 'none' | 'red' | 'yellow' | 'green' | 'blue' | 'purple';
export type Flag = 'none' | 'picked' | 'rejected';
export type HslChannel = 'red' | 'orange' | 'yellow' | 'green' | 'aqua' | 'blue' | 'purple' | 'magenta';
export interface HslAdjustment { hue: number; saturation: number; luminance: number }
export interface CurvePoint { x: number; y: number }
export interface Crop { x: number; y: number; width: number; height: number }
export interface LocalMask {
  id: string;
  type: 'radial' | 'linear';
  x: number;
  y: number;
  radius: number;
  exposure: number;
  temperature: number;
  saturation: number;
  inverted: boolean;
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
  vignette: number;
  grain: number;
  monochrome: boolean;
  rotation: number;
  straighten: number;
  flipHorizontal: boolean;
  crop: Crop | null;
  curve: CurvePoint[];
  hsl: Record<HslChannel, HslAdjustment>;
  masks: LocalMask[];
  colorGrading: ColorGradingSettings;
  perspective: PerspectiveSettings;
  retouches: RetouchStroke[];
}
export interface EditHistoryEntry {
  id: string;
  label: string;
  timestamp: number;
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
  name: string;
  blob: Blob | null;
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
}
export interface Photo extends PhotoRecord { url: string }
export interface Album { id: string; name: string; createdAt: number }
export interface Preset { id: string; name: string; group: string; settings: Partial<EditSettings> }
export interface HistogramData { red: number[]; green: number[]; blue: number[]; luminance: number[] }
export interface ExportOptions {
  format: 'jpeg' | 'png' | 'webp';
  quality: number;
  maxDimension: number;
  suffix: string;
  watermark: string;
}
