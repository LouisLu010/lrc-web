import JSZip from 'jszip';
import type { ExportOptions, Photo } from '../types';
import { exportPhoto } from './image-engine';
import { readOriginalPhoto } from './original-photo';

const MAX_FILENAME_BYTES = 180;
const filenameEncoder = new TextEncoder();

function cleanFilename(value: string): string {
  return value.replace(/[<>:"/\\|?*\u0000-\u001f\u007f-\u009f]/g, '_').trim().replace(/^\.+/, '').replace(/[.\s]+$/u, '') || 'photo';
}

function splitFilename(value: string): { base: string; extension: string } {
  const index = value.lastIndexOf('.');
  return index > 0 ? { base: value.slice(0, index), extension: value.slice(index) } : { base: value, extension: '' };
}

function truncateFilename(value: string, maxBytes: number): string {
  let result = ''; let bytes = 0;
  for (const character of value) {
    bytes += filenameEncoder.encode(character).length;
    if (bytes > maxBytes) break;
    result += character;
  }
  return result;
}

function isDeviceFilename(value: string): boolean {
  return /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]|conin\$|conout\$)(?:[.\s]|$)/i.test(value);
}

function composeFilename(base: string, extension: string, counter = ''): string {
  const available = MAX_FILENAME_BYTES - filenameEncoder.encode(extension + counter).length;
  if (available < 1) throw new Error('The filename extension is too long to export safely.');
  let stem = cleanFilename(base);
  if (isDeviceFilename(stem)) stem = `_${stem}`;
  stem = truncateFilename(stem, available).replace(/[.\s]+$/u, '') || truncateFilename('photo', available);
  if (isDeviceFilename(stem)) stem = truncateFilename(`_${stem}`, available);
  return `${stem}${counter}${extension}`;
}

function uniqueFilename(filename: string, used: Set<string>): string {
  const key = (value: string) => value.normalize('NFKC').toUpperCase().normalize('NFKC');
  const { base, extension } = splitFilename(filename);
  let candidate = filename; let counter = 2;
  while (used.has(key(candidate))) candidate = composeFilename(base, extension, `-${counter++}`);
  used.add(key(candidate));
  return candidate;
}

export function safeFilename(value: string): string {
  return composeFilename(value, '');
}

export function exportFilename(photo: Photo, options: ExportOptions): string {
  const { base, extension } = splitFilename(cleanFilename(photo.name));
  const outputExtension = options.format === 'original' ? extension : `.${options.format === 'jpeg' ? 'jpg' : options.format}`;
  return composeFilename(base + options.suffix, outputExtension);
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // 浏览器开始读取下载内容后再释放地址。
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export async function exportPhotos(photos: Photo[], options: ExportOptions, onProgress: (count: number) => void): Promise<void> {
  if (photos.length === 0) throw new Error('No photos selected.');
  const readPhoto = (photo: Photo) => options.format === 'original' ? readOriginalPhoto(photo) : exportPhoto(photo, options);
  if (photos.length === 1) {
    const filename = exportFilename(photos[0], options);
    downloadBlob(await readPhoto(photos[0]), filename);
    onProgress(1);
    return;
  }
  const zip = new JSZip();
  const used = new Set<string>();
  for (const [index, photo] of photos.entries()) {
    const name = uniqueFilename(exportFilename(photo, options), used);
    zip.file(name, await (await readPhoto(photo)).arrayBuffer(), { createFolders: false });
    onProgress(index + 1);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
  downloadBlob(await zip.generateAsync({ type: 'blob' }), 'Classic-photos.zip');
}

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!);
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Unable to read image for export.'));
    reader.readAsDataURL(blob);
  });
}

export async function buildWebGallery(photos: Photo[], title: string, dark: boolean, onProgress: (count: number) => void): Promise<Blob> {
  const images: string[] = [];
  for (const [index, photo] of photos.entries()) {
    const data = await blobToDataUrl(await exportPhoto(photo, { format: 'jpeg', quality: 0.9, maxDimension: 2000, suffix: '', watermark: '' }));
    images.push(`<figure><button class="photo" aria-label="查看 ${escapeHtml(photo.name)}"><img src="${data}" alt="${escapeHtml(photo.name)}" loading="lazy"></button><figcaption>${escapeHtml(photo.name)}</figcaption></figure>`);
    onProgress(index + 1);
  }
  const page = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><style>
  *{box-sizing:border-box}body{margin:0;background:${dark ? '#18181a' : '#f8f7f5'};color:${dark ? '#ecebed' : '#242426'};font:15px system-ui,sans-serif}header{max-width:1400px;margin:auto;padding:72px 5% 36px}h1{font-weight:400;font-size:42px;letter-spacing:-1px}header p{opacity:.5}.grid{max-width:1400px;margin:auto;padding:0 5% 80px;columns:3 280px;column-gap:24px}figure{break-inside:avoid;margin:0 0 24px}button.photo{border:0;padding:0;display:block;width:100%;background:none;cursor:zoom-in}img{width:100%;display:block}figcaption{font-size:12px;opacity:.6;padding:12px 0}dialog{background:#111;border:0;max-width:94vw;max-height:94vh;padding:0}dialog::backdrop{background:#000d}dialog img{max-width:90vw;max-height:85vh;object-fit:contain}#close{position:absolute;right:12px;top:12px;background:#111c;color:white;border:1px solid #777;padding:8px 14px;cursor:pointer}footer{text-align:center;opacity:.4;padding:32px;font-size:12px}@media(prefers-reduced-motion:no-preference){img{transition:opacity .2s}.photo:hover img{opacity:.85}}
  </style></head><body><header><h1>${escapeHtml(title)}</h1><p>${photos.length} 张照片</p></header><main class="grid">${images.join('')}</main><footer>Made with Classic · Web 暗房</footer><dialog><button id="close">关闭</button><img alt="照片大图"></dialog><script>const dialog=document.querySelector('dialog');document.querySelectorAll('.photo').forEach(button=>button.addEventListener('click',()=>{const image=button.querySelector('img');dialog.querySelector('img').src=image.src;dialog.querySelector('img').alt=image.alt;dialog.showModal()}));document.querySelector('#close').onclick=()=>dialog.close();dialog.addEventListener('click',event=>{if(event.target===dialog)dialog.close()});</script></body></html>`;
  return new Blob([page], { type: 'text/html;charset=utf-8' });
}
