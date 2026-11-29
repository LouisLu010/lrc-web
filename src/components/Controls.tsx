import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, X, Star } from 'lucide-react';

export function Panel({ title, children, defaultOpen = true, action }: { title: string; children: ReactNode; defaultOpen?: boolean; action?: ReactNode }) {
  const [open, setOpen] = useState(defaultOpen);
  return <section className={`panel ${open ? 'is-open' : ''}`}>
    <div className="panel-heading"><button className="panel-toggle" onClick={() => setOpen(!open)} aria-expanded={open}><ChevronDown size={13} /><span>{title}</span></button>{action}</div>
    {open && <div className="panel-content">{children}</div>}
  </section>;
}

export function Slider({ label, value, onChange, min = -100, max = 100, step = 1, gradient, reset = 0 }: { label: string; value: number; onChange: (value: number) => void; min?: number; max?: number; step?: number; gradient?: string; reset?: number }) {
  const [draft, setDraft] = useState(String(Number(value.toFixed(2))));
  const focused = useRef(false);
  const changed = useRef(false);
  useEffect(() => { if (!focused.current) setDraft(String(Number(value.toFixed(2)))); }, [value]);
  const commit = () => {
    if (!changed.current) { setDraft(String(Number(value.toFixed(2)))); return; }
    changed.current = false;
    const number = Number(draft);
    if (!draft.trim() || !Number.isFinite(number)) { setDraft(String(Number(value.toFixed(2)))); return; }
    const next = Math.min(max, Math.max(min, number));
    setDraft(String(Number(next.toFixed(2))));
    onChange(next);
  };
  return <div className={`adjustment ${gradient ? 'color-adjustment' : ''}`}>
    <div className="adjustment-label"><label onDoubleClick={() => onChange(reset)} htmlFor={`slider-${label}`}>{label}</label><input aria-label={`${label}数值`} className="number-input" type="number" min={min} max={max} step={step} value={draft} onFocus={() => { focused.current = true; }} onBlur={() => { focused.current = false; commit(); }} onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); if (event.key === 'Escape') { setDraft(String(value)); changed.current = false; focused.current = false; } }} onChange={(event) => { changed.current = true; setDraft(event.target.value); const number = Number(event.target.value); if (event.target.value !== '' && Number.isFinite(number) && number >= min && number <= max) onChange(number); }} /></div>
    <input id={`slider-${label}`} aria-label={label} type="range" min={min} max={max} step={step} value={value} onChange={(event) => onChange(Number(event.target.value))} style={gradient ? { background: gradient } : undefined} />
  </div>;
}

export function Rating({ value, onChange, small = false }: { value: number; onChange?: (value: number) => void; small?: boolean }) {
  return <div className={`rating ${small ? 'small' : ''}`} aria-label={`${value} 星评级`}>{[1, 2, 3, 4, 5].map((star) => onChange ?
    <button key={star} className={star <= value ? 'rated' : ''} onClick={(event) => { event.stopPropagation(); onChange(value === star ? 0 : star); }} aria-label={`评为 ${star} 星`} title={`${star} 星`}><Star size={small ? 10 : 13} fill={star <= value ? 'currentColor' : 'none'} /></button> :
    <Star key={star} size={small ? 9 : 12} className={star <= value ? 'rated' : ''} fill={star <= value ? 'currentColor' : 'none'} />)}</div>;
}

export function Modal({ title, children, onClose, className = '', closeDisabled = false }: { title: string; children: ReactNode; onClose: () => void; className?: string; closeDisabled?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const close = () => { if (!closeDisabled) onClose(); };
  useEffect(() => { const dialog = ref.current; dialog?.showModal(); return () => { dialog?.close(); }; }, []);
  return <dialog ref={ref} className={`modal ${className}`} aria-label={title} onCancel={(event) => { event.preventDefault(); close(); }} onClick={(event) => { if (event.target === event.currentTarget) { const box = event.currentTarget.getBoundingClientRect(); if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) close(); } }}>
    <header className="modal-heading"><h2>{title}</h2><button type="button" className="icon-button" aria-label="关闭对话框" onClick={close} disabled={closeDisabled}><X size={18} /></button></header>
    {children}
  </dialog>;
}
