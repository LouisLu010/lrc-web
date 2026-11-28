import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDown, ArrowUp, BookOpen, ChevronLeft, ChevronRight, Download, Expand, Globe, Minimize, Pause, Play, Printer } from 'lucide-react';
import type { Photo } from '../types';
import { blobToDataUrl, buildWebGallery, downloadBlob, safeFilename } from '../lib/export';
import { exportPhoto } from '../lib/image-engine';
import { PhotoCanvas } from './PhotoCanvas';
import './publication.css';

interface Props {
  photos: Photo[];
  module: 'book' | 'slideshow' | 'print' | 'web';
  onNotify: (message: string) => void;
  onError: (message: string) => void;
}

interface PrintImage { id: string; name: string; data: string }
interface PrintJob {
  images: PrintImage[];
  mode: 'book' | 'print';
  title: string;
  perPage: number;
  columns: number;
  margin: number;
  paper: 'A4' | 'Letter';
  captions: boolean;
  pageSizes: number[];
}

const MODULE_LABELS = { book: '画册', slideshow: '幻灯片', print: '打印', web: 'Web 画廊' };
const MODULE_ICONS = { book: BookOpen, slideshow: Play, print: Printer, web: Globe };

function pagesOf<T>(items: T[], perPage: number): T[][] {
  const pages: T[][] = [];
  for (let index = 0; index < items.length; index += perPage) pages.push(items.slice(index, index + perPage));
  return pages;
}

function PrintDocument({ job, onFinish }: { job: PrintJob; onFinish: () => void }) {
  const elementRef = useRef<HTMLDivElement>(null);
  let cursor = 0;
  const pages = job.pageSizes.map((size) => {
    const page = job.images.slice(cursor, cursor + size);
    cursor += size;
    return page;
  });
  useEffect(() => {
    let cancelled = false;
    let frame = 0;
    const originalTitle = document.title;
    document.title = job.title || 'Classic 画册';
    window.addEventListener('afterprint', onFinish);
    const images = elementRef.current?.querySelectorAll('img') ?? [];
    void Promise.all(Array.from(images, (image) => image.decode())).then(() => {
      if (cancelled) return;
      frame = requestAnimationFrame(() => { if (!cancelled) window.print(); });
    }).catch(onFinish);
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      document.title = originalTitle;
      window.removeEventListener('afterprint', onFinish);
    };
  }, [job, onFinish]);

  const landscape = job.mode === 'book';
  const size = job.paper === 'A4' ? (landscape ? [297, 210] : [210, 297]) : (landscape ? [279.4, 215.9] : [215.9, 279.4]);
  return createPortal(
    <div ref={elementRef} className="publication-print-root" aria-hidden="true">
      <style>{`@media print { @page { size: ${job.paper} ${landscape ? 'landscape' : 'portrait'}; margin: 0; } }`}</style>
      {pages.map((page, pageIndex) => (
        <section className="publication-print-page" key={pageIndex} style={{ width: `${size[0]}mm`, height: `${size[1]}mm`, padding: `${job.margin}mm` }}>
          <header><h1>{job.title}</h1><span>{String(pageIndex + 1).padStart(2, '0')}</span></header>
          <div className="publication-print-grid" style={{ gridTemplateColumns: `repeat(${job.columns}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${Math.ceil(job.perPage / job.columns)}, minmax(0, 1fr))` }}>
            {page.map((photo) => <figure key={photo.id}><img src={photo.data} alt={photo.name} />{job.captions ? <figcaption>{photo.name}</figcaption> : null}</figure>)}
          </div>
          <footer>{job.title}<span>{pageIndex + 1} / {pages.length}</span></footer>
        </section>
      ))}
    </div>,
    document.body,
  );
}

function PageControls({ page, count, onChange }: { page: number; count: number; onChange: (page: number) => void }) {
  return <div className="publication-page-controls">
    <button className="icon-button" title="上一页" aria-label="上一页" disabled={page === 0} onClick={() => onChange(page - 1)}><ChevronLeft size={16} /></button>
    <span>第 {page + 1} 页 / 共 {count} 页</span>
    <button className="icon-button" title="下一页" aria-label="下一页" disabled={page >= count - 1} onClick={() => onChange(page + 1)}><ChevronRight size={16} /></button>
  </div>;
}

export function PublicationWorkspace({ photos, module, onNotify, onError }: Props) {
  const [title, setTitle] = useState('光影之间');
  const [perBookPage, setPerBookPage] = useState(1);
  const [columns, setColumns] = useState(3);
  const [margin, setMargin] = useState(14);
  const [paper, setPaper] = useState<'A4' | 'Letter'>('A4');
  const [captions, setCaptions] = useState(false);
  const [dark, setDark] = useState(true);
  const [bookPageOrder, setBookPageOrder] = useState<string[]>([]);
  const [pageIndex, setPageIndex] = useState(0);
  const [slideIndex, setSlideIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [interval, setIntervalSeconds] = useState(4);
  const [fullScreen, setFullScreen] = useState(false);
  const [busy, setBusy] = useState('');
  const [progress, setProgress] = useState(0);
  const [printJob, setPrintJob] = useState<PrintJob | null>(null);
  const [selectedGallery, setSelectedGallery] = useState<string | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const galleryDialogRef = useRef<HTMLDialogElement>(null);
  const jobRef = useRef(0);

  const ordered = photos;
  const perPage = module === 'print' ? columns * (columns + 1) : perBookPage;
  const pages = useMemo(() => {
    const partitioned = pagesOf(ordered, perPage);
    if (module !== 'book' || !bookPageOrder.length) return partitioned;
    const byFirstPhoto = new Map(partitioned.map((page) => [page[0].id, page]));
    const known = bookPageOrder.flatMap((id) => byFirstPhoto.has(id) ? [byFirstPhoto.get(id)!] : []);
    const included = new Set(known.map((page) => page[0].id));
    return [...known, ...partitioned.filter((page) => !included.has(page[0].id))];
  }, [ordered, perPage, module, bookPageOrder]);
  const currentPage = Math.min(pageIndex, Math.max(0, pages.length - 1));
  const currentSlide = Math.min(slideIndex, Math.max(0, ordered.length - 1));
  const slide = ordered[currentSlide];
  const galleryPhoto = ordered.find((photo) => photo.id === selectedGallery);
  const ModuleIcon = MODULE_ICONS[module];

  useEffect(() => () => { jobRef.current += 1; }, []);
  useEffect(() => {
    if (!playing || module !== 'slideshow' || ordered.length < 2) return;
    const timer = window.setInterval(() => setSlideIndex((index) => (index + 1) % ordered.length), interval * 1000);
    return () => window.clearInterval(timer);
  }, [playing, module, ordered.length, interval]);
  useEffect(() => {
    const onFullscreen = () => setFullScreen(document.fullscreenElement === stageRef.current);
    document.addEventListener('fullscreenchange', onFullscreen);
    return () => document.removeEventListener('fullscreenchange', onFullscreen);
  }, []);
  useEffect(() => {
    if (galleryPhoto && galleryDialogRef.current && !galleryDialogRef.current.open) galleryDialogRef.current.showModal();
  }, [galleryPhoto]);
  const finishPrint = useRef(() => setPrintJob(null)).current;

  function movePage(direction: -1 | 1) {
    const nextIndex = currentPage + direction;
    if (nextIndex < 0 || nextIndex >= pages.length) return;
    const reordered = [...pages];
    [reordered[currentPage], reordered[nextIndex]] = [reordered[nextIndex], reordered[currentPage]];
    setBookPageOrder(reordered.map((page) => page[0].id));
    setPageIndex(nextIndex);
  }

  async function print() {
    if (!ordered.length || busy) return;
    const currentJob = ++jobRef.current;
    setBusy('准备打印');
    setProgress(0);
    try {
      const images: PrintImage[] = [];
      for (const [index, photo] of pages.flat().entries()) {
        const data = await blobToDataUrl(await exportPhoto(photo, { format: 'jpeg', quality: 0.96, maxDimension: 3200, suffix: '', watermark: '' }));
        if (currentJob !== jobRef.current) return;
        images.push({ id: photo.id, name: photo.name, data });
        setProgress(index + 1);
      }
      setPrintJob({ images, mode: module === 'book' ? 'book' : 'print', title: title.trim() || '光影之间', perPage, columns: module === 'book' ? Math.min(2, perBookPage) : columns, margin, paper, captions, pageSizes: pages.map((page) => page.length) });
      onNotify('已生成全部页面，请在打印窗口选择打印机或“保存为 PDF”。');
    } catch (error) {
      onError(error instanceof Error ? error.message : 'Unable to prepare print document.');
    } finally {
      setBusy('');
    }
  }

  async function exportGallery() {
    if (!ordered.length || busy) return;
    setBusy('生成画廊');
    setProgress(0);
    try {
      const gallery = await buildWebGallery(ordered, title.trim() || '光影之间', dark, setProgress);
      downloadBlob(gallery, `${safeFilename(title)}.html`);
      onNotify('Web 画廊已导出。HTML 文件内包含全部照片，可独立打开或自行托管。');
    } catch (error) {
      onError(error instanceof Error ? error.message : 'Unable to export web gallery.');
    } finally {
      setBusy('');
    }
  }

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (stageRef.current?.requestFullscreen) await stageRef.current.requestFullscreen();
      else onNotify('当前浏览器不支持全屏，请使用浏览器的全屏菜单。');
    } catch {
      onError('无法进入全屏，请检查浏览器权限后重试。');
    }
  }

  function changeSlide(direction: number) {
    setSlideIndex((index) => (index + direction + ordered.length) % ordered.length);
  }

  if (!photos.length) return <div className="publication-workspace publication-empty"><ModuleIcon size={36} strokeWidth={1.25} /><h2>为{MODULE_LABELS[module]}选择照片</h2><p>导入照片或切换到包含照片的集合，即可开始制作。</p></div>;

  return <div className={`publication-workspace publication-${module}`}>
    <main className="publication-preview">
      <div className="publication-toolbar"><span><ModuleIcon size={15} /> {MODULE_LABELS[module]}</span><span>{ordered.length} 张照片</span></div>

      {module === 'book' || module === 'print' ? <>
        <div className={`publication-paper-stage ${module === 'print' ? 'contact-stage' : ''}`}>
          <article className={`publication-paper ${module === 'print' ? 'contact-paper' : 'book-paper'}`} style={{ padding: `${Math.max(16, margin * 2)}px`, aspectRatio: module === 'book' ? (paper === 'A4' ? '297 / 210' : '279.4 / 215.9') : (paper === 'A4' ? '210 / 297' : '215.9 / 279.4') }}>
            <header><h2>{title || '光影之间'}</h2><span>{String(currentPage + 1).padStart(2, '0')}</span></header>
            <div className="publication-photo-grid" style={{ gridTemplateColumns: `repeat(${module === 'print' ? columns : Math.min(perBookPage, 2)}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${module === 'print' ? columns + 1 : Math.ceil(perBookPage / 2)}, minmax(0, 1fr))` }}>
              {(pages[currentPage] ?? []).map((photo) => <figure key={photo.id}><PhotoCanvas photo={photo} maxDimension={module === 'print' ? 500 : 1400} />{captions ? <figcaption>{photo.name}</figcaption> : null}</figure>)}
            </div>
            <footer>{module === 'book' ? 'PHOTOGRAPHS' : paper}<span>{currentPage + 1} / {pages.length}</span></footer>
          </article>
        </div>
        <PageControls page={currentPage} count={pages.length} onChange={setPageIndex} />
      </> : null}

      {module === 'slideshow' && slide ? <div className="publication-slideshow" ref={stageRef}>
        <div className="publication-slide-stage" tabIndex={0} aria-label="幻灯片放映区域，左右方向键切换照片，空格播放或暂停" onKeyDown={(event) => {
          if (event.key === 'ArrowRight') { event.preventDefault(); event.stopPropagation(); changeSlide(1); }
          if (event.key === 'ArrowLeft') { event.preventDefault(); event.stopPropagation(); changeSlide(-1); }
          if (event.key === ' ') { event.preventDefault(); event.stopPropagation(); setPlaying((value) => !value); }
        }}>
          <PhotoCanvas key={slide.id} photo={slide} maxDimension={2200} />
          {captions ? <div className="publication-slide-caption">{slide.name}</div> : null}
        </div>
        <div className="publication-slide-controls">
          <span>{String(currentSlide + 1).padStart(2, '0')} / {String(ordered.length).padStart(2, '0')}</span>
          <div>
            <button className="icon-button" aria-label="上一张幻灯片" onClick={() => changeSlide(-1)}><ChevronLeft size={20} /></button>
            <button className="publication-play button" aria-label={playing ? '暂停幻灯片' : '播放幻灯片'} onClick={() => setPlaying((value) => !value)}>{playing ? <Pause size={18} /> : <Play size={18} />}</button>
            <button className="icon-button" aria-label="下一张幻灯片" onClick={() => changeSlide(1)}><ChevronRight size={20} /></button>
          </div>
          <button className="icon-button" aria-label={fullScreen ? '退出全屏' : '全屏放映'} onClick={() => void toggleFullscreen()}>{fullScreen ? <Minimize size={18} /> : <Expand size={18} />}</button>
        </div>
        <div className="publication-slide-progress"><span style={{ width: `${((currentSlide + 1) / ordered.length) * 100}%` }} /></div>
      </div> : null}

      {module === 'web' ? <div className={`publication-gallery ${dark ? '' : 'gallery-light'}`}>
        <header><h1>{title || '光影之间'}</h1><p>{ordered.length} 张照片</p></header>
        <div className="publication-gallery-grid">{ordered.map((photo) => <figure key={photo.id}>
          <button aria-label={`在画廊中查看 ${photo.name}`} onClick={() => setSelectedGallery(photo.id)}><PhotoCanvas photo={photo} maxDimension={900} /></button>
          <figcaption>{photo.name}</figcaption>
        </figure>)}</div>
        <footer>Made with Classic · Web 暗房</footer>
      </div> : null}
    </main>

    <aside className="publication-settings">
      <section><h3>{module === 'slideshow' ? '放映选项' : '布局与样式'}</h3>
        {module !== 'slideshow' ? <label className="publication-field">标题<input value={title} maxLength={100} onChange={(event) => setTitle(event.target.value)} aria-label="作品标题" /></label> : null}
        {module === 'book' ? <label className="publication-field">页面布局<select value={perBookPage} onChange={(event) => { setPerBookPage(Number(event.target.value)); setBookPageOrder([]); setPageIndex(0); }} aria-label="每页照片数量"><option value={1}>单张 · 留白</option><option value={2}>双张 · 并列</option><option value={4}>四张 · 网格</option></select></label> : null}
        {module === 'print' ? <label className="publication-field">每行照片<select value={columns} onChange={(event) => { setColumns(Number(event.target.value)); setPageIndex(0); }} aria-label="打印列数"><option value={1}>1 张</option><option value={2}>2 张</option><option value={3}>3 张</option><option value={4}>4 张</option></select></label> : null}
        {module === 'book' || module === 'print' ? <>
          <label className="publication-field">纸张大小<select value={paper} onChange={(event) => setPaper(event.target.value as 'A4' | 'Letter')}><option value="A4">A4 · 210 × 297 mm</option><option value="Letter">Letter · 8.5 × 11 in</option></select></label>
          <label className="publication-field">页边距 <span>{margin} mm</span><input type="range" min={5} max={28} value={margin} aria-label="页边距" onChange={(event) => setMargin(Number(event.target.value))} /></label>
        </> : null}
        {module === 'slideshow' ? <label className="publication-field">照片停留时间<select value={interval} aria-label="幻灯片间隔" onChange={(event) => setIntervalSeconds(Number(event.target.value))}><option value={2}>2 秒</option><option value={4}>4 秒</option><option value={6}>6 秒</option><option value={10}>10 秒</option></select></label> : null}
        {module !== 'web' ? <label className="publication-checkbox"><input type="checkbox" checked={captions} onChange={(event) => setCaptions(event.target.checked)} />显示照片文件名</label> : <label className="publication-field">画廊主题<select value={dark ? 'dark' : 'light'} onChange={(event) => setDark(event.target.value === 'dark')}><option value="dark">深色 · 沉静</option><option value="light">浅色 · 留白</option></select></label>}
      </section>

      {module === 'book' ? <section><h3>页面顺序</h3><p className="publication-hint">在下方选择页面，再调整顺序。</p><div className="publication-page-list">{pages.map((page, index) => <button key={page[0]?.id ?? index} className={index === currentPage ? 'active' : ''} onClick={() => setPageIndex(index)}><span>{String(index + 1).padStart(2, '0')}</span><img src={page[0]?.thumbnail || page[0]?.url} alt="" /><span>{page.length} 张照片</span></button>)}</div><div className="publication-order-actions"><button className="button" disabled={currentPage === 0} onClick={() => movePage(-1)}><ArrowUp size={14} />前移</button><button className="button" disabled={currentPage === pages.length - 1} onClick={() => movePage(1)}><ArrowDown size={14} />后移</button></div></section> : null}

      <section className="publication-output">
        <h3>{module === 'slideshow' ? '开始放映' : '输出'}</h3>
        <p className="publication-hint">{module === 'book' ? `共 ${pages.length} 页，使用当前照片的全部调整。打印时可保存为 PDF。` : module === 'print' ? `共 ${pages.length} 页，含 ${ordered.length} 张照片。打印窗口中可选择打印机或保存为 PDF。` : module === 'web' ? '生成包含照片和大图浏览的独立 HTML 文件。下载后可以离线打开或托管到你的网站。' : '使用修改后的照片循环放映。点击照片区域后，可以用方向键切换、空格暂停。'}</p>
        {module === 'book' || module === 'print' ? <button className="button primary" disabled={Boolean(busy)} onClick={() => void print()}><Printer size={16} />{busy || '打印 / 保存 PDF'}</button> : null}
        {module === 'web' ? <button className="button primary" disabled={Boolean(busy)} onClick={() => void exportGallery()}><Download size={16} />{busy || '导出 Web 画廊'}</button> : null}
        {module === 'slideshow' ? <button className="button primary" onClick={() => { setPlaying((value) => !value); stageRef.current?.querySelector<HTMLElement>('[tabindex]')?.focus(); }}>{playing ? <Pause size={16} /> : <Play size={16} />}{playing ? '暂停放映' : '开始放映'}</button> : null}
        {busy ? <div className="publication-job-progress" role="status"><progress value={progress} max={ordered.length} /><span>{progress} / {ordered.length}</span></div> : null}
      </section>
    </aside>
    {printJob ? <PrintDocument job={printJob} onFinish={finishPrint} /> : null}
    <dialog ref={galleryDialogRef} className="publication-gallery-dialog" onClose={() => setSelectedGallery(null)} onClick={(event) => { if (event.target === event.currentTarget) galleryDialogRef.current?.close(); }}>
      <button className="button" onClick={() => galleryDialogRef.current?.close()}>关闭</button>
      {galleryPhoto ? <PhotoCanvas photo={galleryPhoto} maxDimension={2200} /> : null}
    </dialog>
  </div>;
}

