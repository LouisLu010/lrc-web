import type { PhotoRecord } from '../types';
import { fingerprintBlob } from './catalog';

export async function readOriginalPhoto(photo: PhotoRecord): Promise<Blob> {
  if (photo.blob) {
    if (!photo.blob.size) throw new Error('Original image is empty.');
    return photo.blob;
  }
  if (!photo.source) throw new Error('Original image is missing. Import the original file again.');

  let source: URL;
  try {
    source = new URL(photo.source, window.location.href);
    if (!['http:', 'https:'].includes(source.protocol) || source.origin !== window.location.origin || source.username || source.password) throw new Error();
  } catch {
    throw new Error('Original image source must be a local HTTP or HTTPS resource. Import the original file again.');
  }

  let blob: Blob;
  const controller = new AbortController();
  let timedOut = false;
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      timedOut = true; controller.abort(); reject(new Error('Original image request timed out.'));
    }, 30_000);
  });
  try {
    // 旧目录的样片可能只保存路径；禁止重定向到其它站点或登录页面。
    blob = await Promise.race([(async () => {
      const response = await fetch(source.href, { redirect: 'error', signal: controller.signal });
      if (!response.ok || (response.url && new URL(response.url).origin !== source.origin)) throw new Error();
      return response.blob();
    })(), timeout]);
  } catch {
    if (timedOut) throw new Error('Original image request timed out after 30 seconds. Try again or import the original file.');
    throw new Error('Original image could not be read. Import the original file again.');
  } finally {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
  }
  if (!blob.size) throw new Error('Original image is empty.');

  const mime = blob.type.split(';')[0].trim().toLowerCase();
  const hasKnownSize = Number.isSafeInteger(photo.bytes) && photo.bytes > 0;
  const contentId = /^photo-[a-f\d]{64}$/i.test(photo.contentId ?? '') ? photo.contentId!.toLowerCase() : undefined;
  // 缺失资源可能返回 SPA 的 HTML 页面，不能把它当成照片下载。
  if ((mime && !mime.startsWith('image/') && mime !== 'application/octet-stream') || (!mime.startsWith('image/') && !hasKnownSize && !contentId)) {
    throw new Error('Original image source did not return image data.');
  }
  if (hasKnownSize && blob.size !== photo.bytes) throw new Error('Original image size does not match the catalog. Import the original file again.');
  if (contentId) {
    let actualId: string;
    try { actualId = await fingerprintBlob(blob); }
    catch { throw new Error('Original image checksum could not be verified.'); }
    if (actualId !== contentId) throw new Error('Original image checksum does not match the catalog. Import the original file again.');
  }
  return blob;
}
