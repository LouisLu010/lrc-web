import { useRef, useState, type ChangeEvent } from 'react';
import { Download, ImagePlus, LoaderCircle, LockKeyhole, Keyboard, Check } from 'lucide-react';
import type { Album, ExportOptions, Photo } from '../types';
import { exportPhotos } from '../lib/export';
import { RAW_INPUT_ACCEPT } from '../lib/raw/raw-formats';
import { Modal } from './Controls';

export function ImportDialog({ busy, onClose, onFiles }: { busy: boolean; onClose: () => void; onFiles: (files: File[]) => void }) {
  const [dragging, setDragging] = useState(false);
  const filesChanged = (event: ChangeEvent<HTMLInputElement>) => { if (event.target.files) onFiles(Array.from(event.target.files)); event.target.value = ''; };
  return <Modal title="导入照片" onClose={() => { if (!busy) onClose(); }}>
    <div className={`import-dropzone ${dragging ? 'dragging' : ''}`} onDragOver={(event) => { event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={(event) => { event.preventDefault(); setDragging(false); if (!busy) onFiles(Array.from(event.dataTransfer.files)); }}>
      {busy ? <LoaderCircle size={34} className="spin" /> : <ImagePlus size={38} strokeWidth={1.2} />}<h3>{busy ? '正在读取照片…' : '把照片拖到这里'}</h3><p>{busy ? 'RAW 正在本机解码，请稍候' : '或从你的设备中选择文件'}</p><label className={`button primary ${busy ? 'disabled' : ''}`}>选择照片<input aria-label="选择要导入的照片" data-testid="import-files" type="file" multiple accept={`image/jpeg,image/png,image/webp,image/gif,.jpg,.jpeg,.png,.webp,.gif,${RAW_INPUT_ACCEPT}`} onChange={filesChanged} disabled={busy} /></label><small>JPEG · PNG · WebP · GIF · RAW / DNG</small>
    </div>
    <div className="import-notes"><LockKeyhole size={14} /><p>照片与编辑只保存在当前浏览器。RAW 保留原文件，完整解码后以 8-bit sRGB 编辑；支持情况取决于相机与压缩格式，限 150 MB、6400 万像素。首次导入会下载解码器。TIFF、HEIC 请先转换；清除网站数据会清除目录。</p></div>
  </Modal>;
}

export function ExportDialog({ selected, allPhotos, onClose, onDone }: { selected: Photo[]; allPhotos: Photo[]; onClose: () => void; onDone: (message: string) => void }) {
  const [scope, setScope] = useState<'selected' | 'all'>('selected');
  const [options, setOptions] = useState<ExportOptions>({ format: 'jpeg', quality: 0.92, maxDimension: 0, suffix: '-edited', watermark: '' });
  const [originalSuffix, setOriginalSuffix] = useState('');
  const [busy, setBusy] = useState(false);
  const exporting = useRef(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');
  const original = options.format === 'original';
  const photos = scope === 'selected' ? selected : allPhotos;
  const change = (patch: Partial<ExportOptions>) => setOptions(current => ({ ...current, ...patch }));
  const startExport = async () => {
    if (exporting.current || !photos.length) return;
    exporting.current = true; setBusy(true); setProgress(0); setError('');
    try {
      await exportPhotos(photos, original ? { ...options, suffix: originalSuffix } : options, setProgress);
      onDone(`已导出 ${photos.length} ${original ? '个原文件' : '张照片'}${photos.length > 1 ? '（ZIP）' : ''}`); onClose();
    } catch (cause) {
      setError(`${original ? '原文件导出失败' : '导出失败'}：${cause instanceof Error ? cause.message : '请重试。'}`);
    } finally { exporting.current = false; setBusy(false); }
  };
  return <Modal title="导出照片" onClose={onClose} closeDisabled={busy}>
    <div className="modal-body"><label className="field">导出范围<select aria-label="导出范围" value={scope} onChange={(event) => setScope(event.target.value as typeof scope)} disabled={busy}><option value="selected">已选择的 {selected.length} 张照片</option><option value="all">当前集合的全部 {allPhotos.length} 张照片</option></select></label>
      <div className="form-columns"><label className="field">文件格式<select aria-label="导出格式" value={options.format} onChange={(event) => change({ format: event.target.value as ExportOptions['format'] })} disabled={busy}><option value="jpeg">JPEG</option><option value="png">PNG</option><option value="webp">WebP</option><option value="original">原文件（不含调整）</option></select></label>{!original && <label className="field">图像尺寸<select aria-label="导出尺寸" value={options.maxDimension} onChange={(event) => change({ maxDimension: Number(event.target.value) })} disabled={busy}><option value={0}>原始尺寸（保留裁剪）</option><option value={4096}>长边 4096 px</option><option value={2560}>长边 2560 px</option><option value={1920}>长边 1920 px</option><option value={1200}>长边 1200 px</option></select></label>}</div>
      {!original && options.format !== 'png' && <label className="field">图像质量 · {Math.round(options.quality * 100)}%<input aria-label="导出质量" type="range" min={10} max={100} value={options.quality * 100} onChange={(event) => change({ quality: Number(event.target.value) / 100 })} disabled={busy} /></label>}
      <label className="field">文件名后缀<input aria-label="文件名后缀" value={original ? originalSuffix : options.suffix} onChange={(event) => { if (original) setOriginalSuffix(event.target.value); else change({ suffix: event.target.value }); }} disabled={busy} maxLength={40} /></label>{!original && <label className="field">文字水印（可选）<input aria-label="文字水印" placeholder="例如 © Your Name" value={options.watermark} onChange={(event) => change({ watermark: event.target.value })} disabled={busy} maxLength={120} /></label>}
      <p className="panel-note">{original ? '下载保留的原始文件字节及原始 EXIF，不包含应用内调整或新增元数据，不生成 XMP。多张照片打包为 ZIP。' : '导出包含全部调整和裁剪，原图保持不变。多张照片打包为 ZIP。输出为浏览器 sRGB 图像，不保留原始 EXIF；原尺寸最多支持 3200 万像素。'}</p>
      {error && <p role="alert" className="inline-error">{error}</p>}
      {busy && <div className="export-progress"><progress value={progress} max={photos.length} /><span>正在处理 {progress} / {photos.length}</span></div>}
    </div><footer className="modal-footer"><button className="button" onClick={onClose} disabled={busy}>取消</button><button className="button primary" onClick={() => void startExport()} disabled={busy || !photos.length}>{busy ? <LoaderCircle size={14} className="spin" /> : <Download size={14} />}{busy ? '正在导出…' : `导出 ${photos.length} 张照片`}</button></footer>
  </Modal>;
}

export function AlbumDialog({ albums, count, onClose, onCreate, onAdd }: { albums: Album[]; count: number; onClose: () => void; onCreate: (name: string, include: boolean) => void; onAdd: (id: string) => void }) {
  const [name, setName] = useState('');
  const [include, setInclude] = useState(count > 0);
  return <Modal title="收藏夹" onClose={onClose}><form onSubmit={(event) => { event.preventDefault(); if (name.trim()) onCreate(name.trim(), include); }}><div className="modal-body"><label className="field">新建收藏夹<input autoFocus aria-label="收藏夹名称" placeholder="例如：秋日山野" value={name} onChange={(event) => setName(event.target.value)} maxLength={80} required /></label><label className="checkbox-field"><input type="checkbox" checked={include} onChange={(event) => setInclude(event.target.checked)} disabled={!count} />包含已选择的 {count} 张照片</label>{albums.length > 0 && count > 0 && <div className="existing-albums"><p className="muted">或添加到已有收藏夹</p>{albums.map(album => <button className="button" key={album.id} type="button" onClick={() => onAdd(album.id)}>{album.name}<Check size={13} /></button>)}</div>}</div><footer className="modal-footer"><button className="button" type="button" onClick={onClose}>取消</button><button className="button primary" type="submit" disabled={!name.trim()}>创建收藏夹</button></footer></form></Modal>;
}

export function HelpDialog({ onClose }: { onClose: () => void }) {
  const shortcuts = [['G', '图库网格'], ['E', '图库单张视图'], ['C', '照片间比较'], ['N', '多图筛选视图'], ['D', '修改照片单张视图'], ['Shift + R', '修改模块参考视图'], ['R', '裁剪工具'], ['Q', '修复与仿制画笔'], ['Alt + 点击', '修复画笔取样'], ['J', '调整工具：同时切换当前修改后的阴影／高光剪切警告'], ['Y', '修改前后完整对比'], ['\\', '仅修改前 / 修改后；参考视图中切换活动照片'], ['← / →', '上一张 / 下一张；比较时切换候选'], ['0 – 5', '设置星级'], ['P / X / U', '留用 / 排除 / 取消标记'], ['⌘ / Ctrl + Z', '撤销'], ['⌘ / Ctrl + Shift + Z', '重做'], ['⌘ / Ctrl + C / V', '复制 / 粘贴调整'], ['Tab', '在界面控件之间切换']];
  return <Modal title="使用帮助" onClose={onClose}><div className="modal-body"><div className="help-title"><Keyboard size={20} /><h3>让创作更顺手</h3></div><div className="shortcut-list">{shortcuts.map(([key, label]) => <div key={key}><span>{label}</span><kbd>{key}</kbd></div>)}</div><div className="help-about"><h3>Classic · Web 暗房</h3><p>独立开发的浏览器照片工作台，借鉴 Lightroom Classic 的操作流程，与 Adobe 无隶属关系。</p><p>支持常用图片与 LibRaw 可解码的 RAW / DNG。RAW 原件保留在本地，完整传感器解码后使用 8-bit sRGB 派生图编辑与导出。暂不支持 Adobe 配置文件 / 目录兼容、AI 降噪与移除、镜头数据库校正、HDR / 全景合成、印刷 ICC 软打样。画册与打印使用浏览器打印为 PDF。</p></div></div></Modal>;
}
