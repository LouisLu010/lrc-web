import { fitPhotoSize, normalizeViewport, panLimits, type PhotoViewport, type ViewportSize } from './library-views';

export type ComparisonLayout = 'left-right' | 'top-bottom';
export type ComparisonMode = 'full' | 'split';

/** 两张完整输出共用观察框与平移距离，各自保留实际宽高比。 */
export function developComparisonGeometry(beforeAspect: number, afterAspect: number, frame: ViewportSize, viewport: PhotoViewport) {
  const stage = {
    width: Math.max(1, Number.isFinite(frame.width) ? frame.width : 1),
    height: Math.max(1, Number.isFinite(frame.height) ? frame.height : 1),
  };
  const state = normalizeViewport(viewport);
  const before = fitPhotoSize(beforeAspect, stage);
  const after = fitPhotoSize(afterAspect, stage);
  const reference = { width: Math.max(before.width, after.width), height: Math.max(before.height, after.height) };
  const limits = panLimits(reference, stage, state.zoom);
  return {
    stage, reference, limits,
    before: { width: before.width * state.zoom, height: before.height * state.zoom },
    after: { width: after.width * state.zoom, height: after.height * state.zoom },
    offset: { x: limits.x ? state.x * limits.x : 0, y: limits.y ? state.y * limits.y : 0 },
  };
}
