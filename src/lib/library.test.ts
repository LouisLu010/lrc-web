import { describe, expect, it } from 'vitest';
import { filterPhotos, formatBytes, INITIAL_FILTER, isEdited, photoDisplayName } from './library';
import type { Album, Photo } from '../types';

const photos = [
  { id: 'a', name: '山野10.jpg', rating: 5, flag: 'picked', color: 'blue', keywords: ['Alpine'], albumIds: ['trip'], metadata: { camera: 'Sony' }, importedAt: 1, historyIndex: 1 },
  { id: 'b', name: '山野2.jpg', rating: 2, flag: 'none', color: 'none', keywords: ['Coast'], albumIds: [], metadata: {}, importedAt: 2, historyIndex: 0 },
  { id: 'c', name: '山野1.jpg', rating: 0, flag: 'rejected', color: 'red', keywords: [], albumIds: ['trip'], metadata: {}, importedAt: 3, historyIndex: 0 },
] as Photo[];

describe('library filtering', () => {
  it('combines search, ratings, flags and color', () => {
    expect(filterPhotos(photos, { ...INITIAL_FILTER, query: 'alPine', minRating: 4, flag: 'picked', color: 'blue' }).map(p => p.id)).toEqual(['a']);
    expect(filterPhotos(photos, { ...INITIAL_FILTER, query: ' SONY ' }).map(p => p.id)).toEqual(['a']);
    expect(filterPhotos(photos, { ...INITIAL_FILTER, minRating: 5, flag: 'rejected' })).toEqual([]);
  });
  it('filters real album membership and smart collections', () => {
    expect(filterPhotos(photos, { ...INITIAL_FILTER, collection: 'trip' })).toHaveLength(2);
    expect(filterPhotos(photos, { ...INITIAL_FILTER, collection: 'rated' }).map(p => p.id)).toEqual(['a']);
    expect(filterPhotos(photos, { ...INITIAL_FILTER, collection: 'rejected' }).map(p => p.id)).toEqual(['c']);
    expect(filterPhotos(photos, { ...INITIAL_FILTER, collection: 'picked' }).map(p => p.id)).toEqual(['a']);
  });
  it('sorts naturally without mutating original catalog order', () => {
    expect(filterPhotos(photos, { ...INITIAL_FILTER, sort: 'name' }).map(p => p.id)).toEqual(['c', 'b', 'a']);
    expect(filterPhotos(photos, { ...INITIAL_FILTER, sort: 'rating' }).map(p => p.id)).toEqual(['a', 'b', 'c']);
    expect(photos.map(p => p.id)).toEqual(['a', 'b', 'c']);
  });
  it('evaluates smart membership dynamically and combines it with search and sorting', () => {
    const smart: Album = { id: 'dynamic', name: 'Four stars', createdAt: 1, smart: { mode: 'all', rules: [{ id: 'stars', field: 'rating', operator: 'gte', value: 4 }] } };
    const filter = { ...INITIAL_FILTER, collection: smart.id };
    expect(filterPhotos(photos, filter, [smart]).map(photo => photo.id)).toEqual(['a']);
    const changed = photos.map(photo => photo.id === 'b' ? { ...photo, rating: 5 } : photo);
    expect(filterPhotos(changed, { ...filter, sort: 'name' }, [smart]).map(photo => photo.id)).toEqual(['b', 'a']);
    expect(filterPhotos(changed, { ...filter, query: 'coast' }, [smart]).map(photo => photo.id)).toEqual(['b']);
    expect(filterPhotos(changed, { ...filter, flag: 'picked', color: 'blue' }, [smart]).map(photo => photo.id)).toEqual(['a']);
    expect(filterPhotos(changed.map(photo => ({ ...photo, rating: 0 })), filter, [smart])).toEqual([]);
    expect(photos[1].albumIds).toEqual([]);
  });
  it('preserves regular membership and never falls back to membership for invalid smart rules', () => {
    const album: Album = { id: 'trip', name: 'Trip', createdAt: 1 };
    const filter = { ...INITIAL_FILTER, collection: album.id };
    expect(filterPhotos(photos, filter, [album]).map(photo => photo.id)).toEqual(['a', 'c']);
    expect(filterPhotos(photos, filter).map(photo => photo.id)).toEqual(['a', 'c']);
    expect(filterPhotos(photos, filter, [{ ...album, smart: { mode: 'none', rules: [] } }])).toEqual([]);
    expect(filterPhotos(photos, filter, [{ ...album, smart: undefined }])).toEqual([]);
  });
  it('formats storage sizes and edit indicators', () => {
    expect(formatBytes(100)).toBe('100 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(1048576)).toBe('1.0 MB');
    expect(isEdited(photos[0])).toBe(true);
    expect(isEdited(photos[1])).toBe(false);
    expect(photoDisplayName(photos[0])).toBe('山野10.jpg');
    expect(photoDisplayName({ name: 'studio.dng', copyName: '副本 1' })).toBe('studio.dng · 副本 1');
  });
});
