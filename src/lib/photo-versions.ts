import type { EditSettings, Photo, PhotoSnapshot } from '../types';
import { applyPhotoEdits, createId, hydratePhoto } from './catalog';
import { normalizeEdits } from './defaults';

export const MAX_PHOTO_SNAPSHOTS = 100;

function snapshotName(photo: Photo, name: string, exceptId?: string): string {
  const trimmed = name.trim();
  if (!trimmed) throw new Error('Enter a snapshot name.');
  if (trimmed.length > 100) throw new Error('Snapshot names must contain at most 100 characters.');
  if (photo.snapshots?.some(snapshot => snapshot.id !== exceptId && snapshot.name.toLocaleLowerCase() === trimmed.toLocaleLowerCase())) throw new Error('A snapshot with this name already exists.');
  return trimmed;
}

export function createVirtualPhoto(photo: Photo, siblings: Photo[], now = Date.now()): Photo {
  const root = photo.virtualCopyOf ?? photo.id;
  const names = new Set(siblings.filter(item => (item.virtualCopyOf ?? item.id) === root).map(item => item.copyName));
  let number = 1;
  while (names.has(`副本 ${number}`)) number++;
  const copyName = `副本 ${number}`;
  const settings = normalizeEdits(photo.edits);
  return hydratePhoto({
    ...photo, id: createId('virtual'), copyName, virtualCopyOf: root, importedAt: now,
    edits: settings, keywords: [...photo.keywords], albumIds: [...photo.albumIds], metadata: { ...photo.metadata },
    snapshots: structuredClone(photo.snapshots ?? []),
    history: [{ id: createId('history'), label: '创建虚拟副本', timestamp: now, settings: normalizeEdits(settings) }], historyIndex: 0,
  });
}

export function addPhotoSnapshot(photo: Photo, name: string, now = Date.now()): Photo {
  const trimmed = snapshotName(photo, name);
  const snapshots = photo.snapshots ?? [];
  if (snapshots.length >= MAX_PHOTO_SNAPSHOTS) throw new Error('Use at most 100 snapshots per photo.');
  const snapshot: PhotoSnapshot = { id: createId('snapshot'), name: trimmed, createdAt: now, settings: normalizeEdits(photo.edits) };
  return { ...photo, snapshots: [...snapshots, snapshot] };
}

export function renamePhotoSnapshot(photo: Photo, id: string, name: string): Photo {
  const snapshot = photo.snapshots?.find(item => item.id === id);
  if (!snapshot) return photo;
  const trimmed = snapshotName(photo, name, id);
  if (snapshot.name === trimmed) return photo;
  return { ...photo, snapshots: photo.snapshots!.map(item => item.id === id ? { ...item, name: trimmed } : item) };
}

export function updatePhotoSnapshot(photo: Photo, id: string): Photo {
  const snapshot = photo.snapshots?.find(item => item.id === id);
  if (!snapshot) return photo;
  const settings = normalizeEdits(photo.edits);
  if (JSON.stringify(normalizeEdits(snapshot.settings)) === JSON.stringify(settings)) return photo;
  return { ...photo, snapshots: photo.snapshots!.map(item => item.id === id ? { ...item, settings } : item) };
}

function copyPhotoSettingsToBefore(photo: Photo, settings: EditSettings): Photo {
  const beforeSettings = normalizeEdits(settings);
  if (photo.beforeSettings !== undefined && JSON.stringify(normalizeEdits(photo.beforeSettings)) === JSON.stringify(beforeSettings)) return photo;
  return { ...photo, beforeSettings };
}

export function copyPhotoSnapshotToBefore(photo: Photo, id: string): Photo {
  const snapshot = photo.snapshots?.find(item => item.id === id);
  return snapshot ? copyPhotoSettingsToBefore(photo, snapshot.settings) : photo;
}

export function copyPhotoEditsToBefore(photo: Photo): Photo {
  return copyPhotoSettingsToBefore(photo, photo.edits);
}

export function copyPhotoHistoryToBefore(photo: Photo, id: string): Photo {
  const entry = photo.history.find(item => item.id === id);
  return entry ? copyPhotoSettingsToBefore(photo, entry.settings) : photo;
}

/** 默认修改前保留当前几何，并清除调色、蒙版和修复；自定义基准保留全部参数。 */
export function resolvePhotoBeforeEdits(photo: Photo): EditSettings {
  if (photo.beforeSettings !== undefined) return normalizeEdits(photo.beforeSettings);
  const { rotation, straighten, flipHorizontal, crop, perspective } = normalizeEdits(photo.edits);
  return normalizeEdits({ rotation, straighten, flipHorizontal, crop, perspective });
}

export function resetPhotoBeforeSettings(photo: Photo): Photo {
  if (photo.beforeSettings === undefined) return photo;
  const updated = { ...photo };
  delete updated.beforeSettings;
  return updated;
}

export function restorePhotoSnapshot(photo: Photo, id: string, now = Date.now()): Photo {
  const snapshot = photo.snapshots?.find(item => item.id === id);
  if (!snapshot) return photo;
  return applyPhotoEdits(photo, normalizeEdits(snapshot.settings), `恢复快照：${snapshot.name}`, now);
}

export function removePhotoSnapshot(photo: Photo, id: string): Photo {
  if (!photo.snapshots?.some(snapshot => snapshot.id === id)) return photo;
  return { ...photo, snapshots: photo.snapshots.filter(snapshot => snapshot.id !== id) };
}
