export type LibraryView = 'grid' | 'loupe' | 'compare' | 'survey';

export interface ComparisonSelection {
  selectId: string | null;
  candidateId: string | null;
  pool: string[];
}

export interface PhotoViewport {
  zoom: number;
  x: number;
  y: number;
}

export interface ViewportSize { width: number; height: number }

export const FIT_VIEWPORT: PhotoViewport = { zoom: 1, x: 0, y: 0 };

export function createComparison(visibleIds: string[], selectedIds: string[], activeId: string | null): ComparisonSelection {
  const visible = [...new Set(visibleIds)];
  const selected = visible.filter(id => selectedIds.includes(id));
  const pool = selected.length > 1 ? selected : visible;
  const selectId = activeId && pool.includes(activeId) ? activeId : pool[0] ?? null;
  const index = selectId ? pool.indexOf(selectId) : -1;
  const candidateId = pool.length > 1 ? pool[(index + 1) % pool.length] : null;
  return { selectId, candidateId, pool };
}

export function reconcileComparison(selection: ComparisonSelection, visibleIds: string[]): ComparisonSelection {
  const visible = new Set(visibleIds);
  const pool = selection.pool.filter(id => visible.has(id));
  const selectId = selection.selectId && pool.includes(selection.selectId) ? selection.selectId : pool[0] ?? null;
  const candidateId = selection.candidateId && pool.includes(selection.candidateId) && selection.candidateId !== selectId
    ? selection.candidateId : pool.find(id => id !== selectId) ?? null;
  return { selectId, candidateId, pool };
}

export function nextCandidate(selection: ComparisonSelection, direction: number): ComparisonSelection {
  const candidates = selection.pool.filter(id => id !== selection.selectId);
  if (!candidates.length) return { ...selection, candidateId: null };
  const index = selection.candidateId ? candidates.indexOf(selection.candidateId) : -1;
  const next = index < 0 ? direction < 0 ? candidates.length - 1 : 0 : (index + (direction < 0 ? -1 : 1) + candidates.length) % candidates.length;
  return { ...selection, candidateId: candidates[next] };
}

export function swapComparison(selection: ComparisonSelection): ComparisonSelection {
  return selection.candidateId ? { ...selection, selectId: selection.candidateId, candidateId: selection.selectId } : selection;
}

export function promoteCandidate(selection: ComparisonSelection): ComparisonSelection {
  if (!selection.candidateId) return selection;
  const selectId = selection.candidateId;
  const index = selection.pool.indexOf(selectId);
  const candidateId = selection.pool.length > 1 ? selection.pool[(index + 1) % selection.pool.length] : null;
  return { ...selection, selectId, candidateId };
}

export function removeSurveyPhoto(ids: string[], activeId: string | null, removedId: string) {
  const remaining = ids.filter(id => id !== removedId);
  const index = Math.max(0, ids.indexOf(removedId));
  return { ids: remaining, activeId: activeId && remaining.includes(activeId) ? activeId : remaining[Math.min(index, remaining.length - 1)] ?? null };
}

const finite = (value: number, fallback: number) => Number.isFinite(value) ? value : fallback;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export function normalizeViewport(viewport: PhotoViewport): PhotoViewport {
  const zoom = clamp(finite(viewport.zoom, 1), 1, 4);
  return { zoom, x: zoom === 1 ? 0 : clamp(finite(viewport.x, 0), -1, 1), y: zoom === 1 ? 0 : clamp(finite(viewport.y, 0), -1, 1) };
}

export function fitPhotoSize(aspect: number, viewport: ViewportSize): ViewportSize {
  const ratio = Math.max(0.001, finite(aspect, 1));
  const width = Math.max(1, finite(viewport.width, 1));
  const height = Math.max(1, finite(viewport.height, 1));
  return { width: Math.min(width, height * ratio), height: Math.min(height, width / ratio) };
}

export function panLimits(image: ViewportSize, viewport: ViewportSize, zoom: number) {
  const scale = normalizeViewport({ zoom, x: 0, y: 0 }).zoom;
  return { x: Math.max(0, (image.width * scale - viewport.width) / 2), y: Math.max(0, (image.height * scale - viewport.height) / 2) };
}

export function dragViewport(start: PhotoViewport, deltaX: number, deltaY: number, image: ViewportSize, viewport: ViewportSize): PhotoViewport {
  const normalized = normalizeViewport(start);
  const limits = panLimits(image, viewport, normalized.zoom);
  return normalizeViewport({ zoom: normalized.zoom, x: limits.x ? normalized.x + finite(deltaX, 0) / limits.x : 0, y: limits.y ? normalized.y + finite(deltaY, 0) / limits.y : 0 });
}
