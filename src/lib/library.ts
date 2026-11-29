import type { Album, ColorLabel, Flag, Photo } from '../types';
import { createSmartCollectionMatcher } from './smart-collections';

export interface LibraryFilter {
  query: string;
  minRating: number;
  flag: Flag | 'all';
  color: ColorLabel | 'all';
  collection: string;
  sort: 'imported' | 'name' | 'rating';
}

export const INITIAL_FILTER: LibraryFilter = { query: '', minRating: 0, flag: 'all', color: 'all', collection: 'all', sort: 'imported' };

export function filterPhotos(photos: Photo[], filter: LibraryFilter, albums: Album[] = []): Photo[] {
  const query = filter.query.trim().toLocaleLowerCase();
  const album = albums.find(item => item.id === filter.collection);
  const smartMatches = album && 'smart' in album ? createSmartCollectionMatcher(album.smart) : null;
  return photos.filter((photo) => {
    if (photo.rating < filter.minRating) return false;
    if (filter.flag !== 'all' && photo.flag !== filter.flag) return false;
    if (filter.color !== 'all' && photo.color !== filter.color) return false;
    if (filter.collection === 'picked' && photo.flag !== 'picked') return false;
    if (filter.collection === 'rated' && photo.rating < 4) return false;
    if (filter.collection === 'rejected' && photo.flag !== 'rejected') return false;
    if (!['all', 'picked', 'rated', 'rejected'].includes(filter.collection)) {
      if (smartMatches ? !smartMatches(photo) : !photo.albumIds.includes(filter.collection)) return false;
    }
    return !query || [photo.name, ...photo.keywords, photo.metadata.camera ?? '', photo.metadata.lens ?? ''].join(' ').toLocaleLowerCase().includes(query);
  }).sort((a, b) => {
    if (filter.sort === 'name') return a.name.localeCompare(b.name, 'zh-CN', { numeric: true });
    if (filter.sort === 'rating') return b.rating - a.rating || a.name.localeCompare(b.name);
    return a.importedAt - b.importedAt;
  });
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function isEdited(photo: Photo): boolean {
  return photo.historyIndex > 0;
}

export function photoDisplayName(photo: Pick<Photo, 'name' | 'copyName'>): string {
  return photo.copyName ? `${photo.name} · ${photo.copyName}` : photo.name;
}
