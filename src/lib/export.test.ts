import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import JSZip from 'jszip';
import { blobToDataUrl, buildWebGallery, downloadBlob, escapeHtml, exportFilename, exportPhotos, safeFilename } from './export';
import type { ExportOptions, Photo } from '../types';
import { exportPhoto } from './image-engine';

vi.mock('./image-engine', () => ({ exportPhoto: vi.fn() }));

const mockExportPhoto = vi.mocked(exportPhoto);
const options: ExportOptions = { format: 'jpeg', quality: 0.92, maxDimension: 2000, suffix: '-edit', watermark: '' };
const photo = (name: string, id = name) => ({ id, name } as Photo);

function installDownloadDom() {
  const downloads: { blob: Blob; filename: string; url: string }[] = [];
  const blobs = new Map<string, Blob>();
  let nextUrl = 0;
  const createUrl = vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
    if (!(blob instanceof Blob)) throw new Error('Expected a downloadable Blob');
    const url = `blob:download-${++nextUrl}`;
    blobs.set(url, blob);
    return url;
  });
  const revokeUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  const appendChild = vi.fn();
  const removed = vi.fn();
  vi.stubGlobal('document', {
    createElement: vi.fn((tag: string) => {
      if (tag !== 'a') throw new Error('Unexpected element');
      const link = {
        href: '', download: '',
        click: () => downloads.push({ blob: blobs.get(link.href)!, filename: link.download, url: link.href }),
        remove: removed,
      };
      return link;
    }),
    body: { appendChild },
  });
  return { downloads, createUrl, revokeUrl, appendChild, removed };
}

function installFileReader(fail = false) {
  class Reader {
    result: string | null = null;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    readAsDataURL(blob: Blob) {
      void blob.arrayBuffer().then((data) => {
        if (fail) { this.onerror?.(); return; }
        this.result = `data:${blob.type};base64,${btoa(String.fromCharCode(...new Uint8Array(data)))}`;
        this.onload?.();
      });
    }
  }
  vi.stubGlobal('FileReader', Reader);
}

beforeEach(() => { mockExportPhoto.mockReset(); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('safe exports', () => {
  it('preserves useful Unicode names and removes path traversal characters', () => {
    expect(safeFilename('山野-001')).toBe('山野-001');
    expect(safeFilename('../../photo:<bad>')).not.toContain('/');
    expect(safeFilename('...')).toBe('photo');
    expect(safeFilename('a'.repeat(300))).toHaveLength(180);
  });
  it('uses selected image format and suffix', () => {
    expect(exportFilename({ name: 'DSC.001.JPG' } as Photo, { format: 'jpeg', quality: 1, maxDimension: 0, suffix: '-edit', watermark: '' })).toBe('DSC.001-edit.jpg');
    expect(exportFilename(photo('a.png'), { ...options, format: 'webp' })).toBe('a-edit.webp');
    expect(exportFilename(photo('no-extension'), { ...options, format: 'png', suffix: '' })).toBe('no-extension.png');
  });
  it('escapes user supplied gallery titles and filenames', () => {
    expect(escapeHtml('<script>"x" & \'y\'</script>')).toBe('&lt;script&gt;&quot;x&quot; &amp; &#39;y&#39;&lt;/script&gt;');
  });
});

describe('download lifecycle', () => {
  it('downloads the original Blob with the requested name and releases its URL after the browser reads it', () => {
    vi.useFakeTimers();
    const dom = installDownloadDom();
    const blob = new Blob(['encoded image'], { type: 'image/jpeg' });
    downloadBlob(blob, '山野.jpg');
    expect(dom.downloads).toEqual([{ blob, filename: '山野.jpg', url: 'blob:download-1' }]);
    expect(dom.appendChild).toHaveBeenCalledOnce();
    expect(dom.removed).toHaveBeenCalledOnce();
    expect(dom.revokeUrl).not.toHaveBeenCalled();
    vi.advanceTimersByTime(29_999);
    expect(dom.revokeUrl).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(dom.revokeUrl).toHaveBeenCalledExactlyOnceWith('blob:download-1');
  });
});

describe('photo exports', () => {
  it('encodes and downloads a single image directly with its selected settings', async () => {
    vi.useFakeTimers();
    const dom = installDownloadDom();
    const source = photo('my-photo.RAW');
    const blob = new Blob(['jpeg bytes'], { type: 'image/jpeg' });
    const progress = vi.fn();
    mockExportPhoto.mockResolvedValue(blob);
    await exportPhotos([source], options, progress);
    expect(mockExportPhoto).toHaveBeenCalledExactlyOnceWith(source, options);
    expect(dom.downloads[0]).toMatchObject({ blob, filename: 'my-photo-edit.jpg' });
    expect(progress).toHaveBeenCalledExactlyOnceWith(1);
    vi.runAllTimers();
  });

  it('rejects an empty selection without decoding, downloading, or reporting progress', async () => {
    const dom = installDownloadDom();
    const progress = vi.fn();
    await expect(exportPhotos([], options, progress)).rejects.toThrow('No photos selected');
    expect(mockExportPhoto).not.toHaveBeenCalled();
    expect(dom.createUrl).not.toHaveBeenCalled();
    expect(progress).not.toHaveBeenCalled();
  });

  it('writes every encoded image into the ZIP and resolves repeated names without overwriting', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const dom = installDownloadDom();
    const progress = vi.fn();
    const sources = [photo('same.png', 'first'), photo('same.jpg', 'second'), photo('same.jpg', 'third'), photo('unique.jpg')];
    mockExportPhoto.mockImplementation(async (source) => new Blob([`bytes:${source.id}`], { type: 'image/jpeg' }));
    const task = exportPhotos(sources, { ...options, suffix: '' }, progress);
    await vi.runAllTimersAsync();
    await task;
    expect(dom.downloads).toHaveLength(1);
    expect(dom.downloads[0].filename).toBe('Classic-photos.zip');
    const zip = await JSZip.loadAsync(await dom.downloads[0].blob.arrayBuffer());
    expect(Object.keys(zip.files).sort()).toEqual(['same-2.jpg', 'same-3.jpg', 'same.jpg', 'unique.jpg']);
    expect(await zip.file('same.jpg')!.async('string')).toBe('bytes:first');
    expect(await zip.file('same-2.jpg')!.async('string')).toBe('bytes:second');
    expect(await zip.file('same-3.jpg')!.async('string')).toBe('bytes:third');
    expect(await zip.file('unique.jpg')!.async('string')).toBe('bytes:unique.jpg');
    expect(progress.mock.calls).toEqual([[1], [2], [3], [4]]);
    await vi.runAllTimersAsync();
  });

  it('does not collide with a photo already using the generated numeric suffix', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const dom = installDownloadDom();
    mockExportPhoto.mockResolvedValue(new Blob(['image bytes']));
    const task = exportPhotos([photo('photo.jpg'), photo('photo-2.jpg'), photo('photo.jpg')], { ...options, suffix: '' }, () => {});
    await vi.runAllTimersAsync();
    await task;
    const zip = await JSZip.loadAsync(await dom.downloads[0].blob.arrayBuffer());
    expect(Object.keys(zip.files).sort()).toEqual(['photo-2.jpg', 'photo-3.jpg', 'photo.jpg']);
    await vi.runAllTimersAsync();
  });

  it('propagates single-image encoding failure without claiming a successful download', async () => {
    const dom = installDownloadDom();
    const progress = vi.fn();
    mockExportPhoto.mockRejectedValue(new Error('Unable to encode source'));
    await expect(exportPhotos([photo('bad.jpg')], options, progress)).rejects.toThrow('Unable to encode source');
    expect(dom.downloads).toHaveLength(0);
    expect(progress).not.toHaveBeenCalled();
  });

  it('does not download a partial ZIP if a later image fails', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const dom = installDownloadDom();
    const progress = vi.fn();
    mockExportPhoto.mockResolvedValueOnce(new Blob(['first'])).mockRejectedValueOnce(new Error('Second image is unreadable'));
    const task = exportPhotos([photo('good.jpg'), photo('bad.jpg')], options, progress);
    const check = expect(task).rejects.toThrow('Second image is unreadable');
    await vi.runAllTimersAsync();
    await check;
    expect(progress.mock.calls).toEqual([[1]]);
    expect(dom.downloads).toHaveLength(0);
  });
});

describe('self-contained Web galleries', () => {
  it('reads the actual Blob bytes into a data URL', async () => {
    installFileReader();
    const result = await blobToDataUrl(new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0, 1, 2])], { type: 'image/jpeg' }));
    expect(result).toBe('data:image/jpeg;base64,/9j/AAEC');
  });

  it('reports FileReader errors', async () => {
    installFileReader(true);
    await expect(blobToDataUrl(new Blob(['unreadable']))).rejects.toThrow('Unable to read image for export');
  });

  it('embeds encoded photos and escapes title, caption, and image attributes against HTML injection', async () => {
    installFileReader();
    const progress = vi.fn();
    const title = '</title><script>alert("title")</script> & \'safe\'';
    const name = 'photo"><img src=x onerror="alert(1)">.jpg';
    mockExportPhoto.mockResolvedValue(new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: 'image/jpeg' }));
    const source = photo(name);
    const blob = await buildWebGallery([source], title, true, progress);
    const html = await blob.text();
    expect(blob.type).toBe('text/html;charset=utf-8');
    expect(html).toContain(`<title>${escapeHtml(title)}</title>`);
    expect(html).toContain(`<h1>${escapeHtml(title)}</h1>`);
    expect(html).toContain(`<figcaption>${escapeHtml(name)}</figcaption>`);
    expect(html).toContain(`alt="${escapeHtml(name)}"`);
    expect(html).toContain(`aria-label="查看 ${escapeHtml(name)}"`);
    expect(html).not.toContain(title);
    expect(html).not.toContain(name);
    expect(html).toContain('src="data:image/jpeg;base64,/9j/"');
    expect(html).toContain('background:#18181a');
    expect(html).toContain('1 张照片');
    expect(mockExportPhoto).toHaveBeenCalledExactlyOnceWith(source, { format: 'jpeg', quality: 0.9, maxDimension: 2000, suffix: '', watermark: '' });
    expect(progress).toHaveBeenCalledExactlyOnceWith(1);
  });

  it('keeps photos in collection order and supports the light theme', async () => {
    installFileReader();
    const progress = vi.fn();
    mockExportPhoto.mockImplementation(async (source) => new Blob([source.id], { type: 'image/jpeg' }));
    const html = await (await buildWebGallery([photo('first.jpg'), photo('second.jpg')], 'Collection', false, progress)).text();
    expect(html.indexOf('<figcaption>first.jpg')).toBeLessThan(html.indexOf('<figcaption>second.jpg'));
    expect(html).toContain(`src="data:image/jpeg;base64,${btoa('first.jpg')}"`);
    expect(html).toContain(`src="data:image/jpeg;base64,${btoa('second.jpg')}"`);
    expect(html).toContain('background:#f8f7f5');
    expect(html).toContain('2 张照片');
    expect(progress.mock.calls).toEqual([[1], [2]]);
  });

  it('can build an empty gallery without encoding unrelated photos', async () => {
    const progress = vi.fn();
    const html = await (await buildWebGallery([], 'Empty collection', false, progress)).text();
    expect(html).toContain('0 张照片');
    expect(html).toContain('<main class="grid"></main>');
    expect(mockExportPhoto).not.toHaveBeenCalled();
    expect(progress).not.toHaveBeenCalled();
  });

  it('propagates image encoding and FileReader failures without advancing progress', async () => {
    installFileReader();
    const progress = vi.fn();
    mockExportPhoto.mockRejectedValueOnce(new Error('Image is corrupt'));
    await expect(buildWebGallery([photo('bad.jpg')], 'Collection', true, progress)).rejects.toThrow('Image is corrupt');
    expect(progress).not.toHaveBeenCalled();
    installFileReader(true);
    mockExportPhoto.mockResolvedValueOnce(new Blob(['image']));
    await expect(buildWebGallery([photo('bad.jpg')], 'Collection', true, progress)).rejects.toThrow('Unable to read image for export');
    expect(progress).not.toHaveBeenCalled();
  });
});
