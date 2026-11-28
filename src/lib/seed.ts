import { createPhotoRecord, makeThumbnail } from './catalog';
import type { Album, PhotoRecord } from '../types';

export const DEMO_ALBUM_ID = 'album-demo-land-and-sea';

export async function createSeedCatalog(): Promise<{ photos: PhotoRecord[]; albums: Album[] }> {
  const samples = [
    { id: 'demo-alpine', name: '阿尔卑斯 · 湖光.jpg', source: `${import.meta.env.BASE_URL}samples/alpine.jpg` },
    { id: 'demo-coast', name: '海岸 · 午后.jpg', source: `${import.meta.env.BASE_URL}samples/coast.jpg` },
  ];
  const now = Date.now();
  const results = await Promise.allSettled(samples.map(async (sample) => {
    const response = await fetch(sample.source);
    if (!response.ok) throw new Error(`Sample image is unavailable: ${sample.source}`);
    const blob = await response.blob();
    if (!blob.type.startsWith('image/')) throw new Error(`Sample response is not an image: ${sample.source}`);
    const preview = await makeThumbnail(blob);
    return createPhotoRecord({ ...sample, ...preview, blob, bytes: blob.size, mime: blob.type, importedAt: now, albumIds: [DEMO_ALBUM_ID] });
  }));
  const photos = results.flatMap((result) => result.status === 'fulfilled' ? [result.value] : []);
  return { photos, albums: photos.length ? [{ id: DEMO_ALBUM_ID, name: '山野与海', createdAt: now }] : [] };
}
