import type { EditSettings, Photo } from '../types';
import { applyPhotoEdits, restorePhotoHistory } from './catalog';
import { normalizeEdits } from './defaults';
import { swapPhotoBeforeAfter } from './photo-versions';

export interface EditSessionOptions { coalesceKey?: string | false }
export type EditResolver = (edits: EditSettings, photo: Photo) => Partial<EditSettings>;
interface HistoryMarker { id: string; settings: string; beforeMetadata: string }
interface EditMember { photoId: string; before: HistoryMarker; after: HistoryMarker }
interface EditCommand { targetIds: readonly string[]; label: string; coalesceKey: string | false; timestamp: number; members: EditMember[] }
export interface EditSession { undo: EditCommand[]; redo: EditCommand[]; legacyHistory: boolean }

export function createEditSession(legacyHistory = true): EditSession {
  return { undo: [], redo: [], legacyHistory };
}

function marker(photo: Photo): HistoryMarker {
  const entry = photo.history[photo.historyIndex];
  if (!entry) throw new Error('The photo history is invalid.');
  return { id: entry.id, settings: JSON.stringify(entry.settings), beforeMetadata: JSON.stringify([entry.beforeCheckpoint, entry.afterBeforeOrigin]) };
}

function markerIndex(photo: Photo, expected: HistoryMarker): number {
  return photo.history.findIndex(entry => entry.id === expected.id && JSON.stringify(entry.settings) === expected.settings && JSON.stringify([entry.beforeCheckpoint, entry.afterBeforeOrigin]) === expected.beforeMetadata);
}

function matchesCurrent(photo: Photo, expected: HistoryMarker): boolean {
  return markerIndex(photo, expected) === photo.historyIndex && JSON.stringify(photo.edits) === expected.settings;
}

function changedPaths(before: unknown, after: unknown, path = ''): string[] {
  if (JSON.stringify(before) === JSON.stringify(after)) return [];
  if (before && after && typeof before === 'object' && typeof after === 'object' && !Array.isArray(before) && !Array.isArray(after)) {
    return Object.keys(after).flatMap(key => changedPaths((before as Record<string, unknown>)[key], (after as Record<string, unknown>)[key], path ? `${path}.${key}` : key));
  }
  return [path];
}

function unchangedCommand(photos: Photo[], session: EditSession) {
  const last = session.undo.at(-1);
  const undo = last ? [...session.undo.slice(0, -1), { ...last, coalesceKey: false as const }] : session.undo;
  return { photos, session: { ...session, undo }, status: 'unchanged' as const };
}

function commitCommand(photos: Photo[], session: EditSession, nextById: Map<string, Photo>, command: EditCommand, coalesce = false) {
  const commands = [...(coalesce ? session.undo.slice(0, -1) : session.undo), command];
  const undo = commands.slice(-100);
  const redoIds = new Set(session.redo.flatMap(entry => entry.targetIds));
  const nextPhotos = photos.map(photo => nextById.get(photo.id) ?? (redoIds.has(photo.id) && photo.historyIndex < photo.history.length - 1 ? { ...photo, history: photo.history.slice(0, photo.historyIndex + 1) } : photo));
  return { photos: nextPhotos, session: { undo, redo: [], legacyHistory: session.legacyHistory && commands.length <= 100 }, status: 'applied' as const };
}

/** 先计算全部目标，调用方仅在成功返回后发布；resolver 抛错时原数据保持不变。 */
export function applySessionEdit(photos: Photo[], session: EditSession, ids: readonly string[], resolve: EditResolver, label: string, options: EditSessionOptions = {}, now = Date.now()): { photos: Photo[]; session: EditSession; status: 'applied' | 'unchanged' | 'missing' } {
  const targetIds = Object.freeze([...new Set(ids)].sort());
  if (!targetIds.length) return { photos, session, status: 'unchanged' };
  const byId = new Map(photos.map(photo => [photo.id, photo]));
  if (targetIds.some(id => !byId.has(id))) return { photos, session, status: 'missing' };
  const settings = new Map(targetIds.map(id => {
    const photo = byId.get(id)!;
    return [id, normalizeEdits({ ...photo.edits, ...resolve(structuredClone(photo.edits), photo) })] as const;
  }));
  const paths = [...new Set(targetIds.flatMap(id => changedPaths(byId.get(id)!.edits, settings.get(id))))].sort();
  const completedGesture = label === '绘制蒙版' || label === '移动蒙版' || label === '绘制参数曲线' || label.startsWith('绘制曲线：');
  const coalesceKey = options.coalesceKey ?? (completedGesture ? false : paths.join('|'));
  const last = session.undo.at(-1);
  const coalesce = coalesceKey !== false && !session.redo.length && last?.coalesceKey === coalesceKey && last.label === label &&
    now >= last.timestamp && now - last.timestamp <= 800 && targetIds.join('\0') === last.targetIds.join('\0') &&
    last.members.every(member => matchesCurrent(byId.get(member.photoId)!, member.after));
  const previousMembers = new Map(coalesce ? last.members.map(member => [member.photoId, member]) : []);
  const nextById = new Map<string, Photo>();
  const members = targetIds.map(id => {
    const photo = byId.get(id)!;
    const previous = previousMembers.get(id);
    const next = applyPhotoEdits(photo, settings.get(id)!, label, now, { coalesce: !!previous && previous.before.id !== previous.after.id });
    if (next !== photo) nextById.set(id, next);
    return { photoId: id, before: previous?.before ?? marker(photo), after: marker(next) };
  });
  if (!nextById.size) {
    // 同一手势中的重复采样不拆分历史，也不延长原来的合并窗口。
    if (coalesce) return { photos, session, status: 'unchanged' };
    // 无变化的显式操作仍结束上一次合并窗口，但不产生历史或清除重做。
    return unchangedCommand(photos, session);
  }
  const command = { targetIds, label, coalesceKey, timestamp: now, members };
  return commitCommand(photos, session, nextById, command, coalesce);
}

/** 交换是单张照片的一条原子命令，两端计算全部成功后才返回新的照片和撤销栈。 */
export function applySessionSwap(photos: Photo[], session: EditSession, photoId: string, now = Date.now()): { photos: Photo[]; session: EditSession; status: 'applied' | 'unchanged' | 'missing' } {
  const photo = photos.find(item => item.id === photoId);
  if (!photo) return { photos, session, status: 'missing' };
  const next = swapPhotoBeforeAfter(photo, now);
  if (next === photo) return unchangedCommand(photos, session);
  return commitCommand(photos, session, new Map([[photoId, next]]), {
    targetIds: Object.freeze([photoId]), label: '交换修改前后设置', coalesceKey: false, timestamp: now,
    members: [{ photoId, before: marker(photo), after: marker(next) }],
  });
}

/** 验证整批的当前状态和两个历史端点后再恢复，绝不跳过丢失的成员。 */
export function moveSessionHistory(photos: Photo[], session: EditSession, direction: 'undo' | 'redo'): { photos: Photo[]; session: EditSession; status: 'applied' | 'empty' | 'blocked' } {
  const command = session[direction].at(-1);
  if (!command) return { photos, session, status: 'empty' };
  const byId = new Map(photos.map(photo => [photo.id, photo]));
  const positions = new Map<string, number>();
  for (const member of command.members) {
    const photo = byId.get(member.photoId);
    const from = direction === 'undo' ? member.after : member.before;
    const to = direction === 'undo' ? member.before : member.after;
    if (!photo || !matchesCurrent(photo, from)) return { photos, session: createEditSession(false), status: 'blocked' };
    const index = markerIndex(photo, to);
    if (index < 0) return { photos, session: createEditSession(false), status: 'blocked' };
    positions.set(photo.id, index);
  }
  // 包含 Before 的恢复也可能克隆失败，先生成所有候选，不能提前移动撤销栈。
  const nextPhotos = photos.map(photo => positions.has(photo.id) ? restorePhotoHistory(photo, positions.get(photo.id)!) : photo);
  const completed = { ...command, coalesceKey: false as const };
  const nextSession = direction === 'undo'
    ? { ...session, undo: session.undo.slice(0, -1), redo: [...session.redo, completed] }
    : { ...session, undo: [...session.undo, completed], redo: session.redo.slice(0, -1) };
  return { photos: nextPhotos, session: nextSession, status: 'applied' };
}
