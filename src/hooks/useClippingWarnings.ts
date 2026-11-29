import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Photo } from '../types';
import type { PhotoClippingHandler } from '../components/PhotoCanvas';
import type { ClippingOptions, ClippingSummary } from '../lib/clipping';

type Side = keyof ClippingOptions;
type Interaction = 'hover' | 'focus';
const OFF: ClippingOptions = { shadows: false, highlights: false };

export interface ClippingControls {
  enabled: boolean;
  summary: ClippingSummary | null;
  pinned: ClippingOptions;
  visible: ClippingOptions;
  onToggle: (side: Side) => void;
  onPreview: (side: Side, interaction: Interaction, value: boolean) => void;
}

/** 警告属于预览会话；只接收当前可见 After 的完整渲染结果。 */
export function useClippingWarnings(photo: Photo | null, enabled: boolean, context: string) {
  const target = useMemo(() => photo && enabled ? { id: photo.id, url: photo.url, edits: photo.edits, context } : null,
    [photo?.id, photo?.url, photo?.edits, enabled, context]);
  const active = useRef(target);
  const [result, setResult] = useState<{ target: typeof target; summary: ClippingSummary | null } | null>(null);
  const [pinned, setPinned] = useState(OFF);
  const [transient, setTransient] = useState<{ target: typeof target; hover: ClippingOptions; focus: ClippingOptions } | null>(null);
  useLayoutEffect(() => { active.current = target; return () => { active.current = null; }; }, [target]);
  const onClippingChange = useCallback<PhotoClippingHandler>((summary, source) => {
    if (!target || active.current !== target || source.photoId !== target.id || source.url !== target.url
      || source.baseEdits !== target.edits || source.edits !== target.edits || source.requestedEdits !== target.edits
      || source.before || source.maskReferenceEdits !== undefined || source.requestedMaskReferenceEdits !== undefined) return;
    setResult({ target, summary });
    if (summary === null) setTransient(null);
  }, [target]);
  const summary = target && result?.target === target ? result.summary : null;
  const available = !!target && summary !== null;
  const onToggle = useCallback((side: Side) => {
    if (available && active.current === target) setPinned(current => ({ ...current, [side]: !current[side] }));
  }, [available, target]);
  const onPreview = useCallback((side: Side, interaction: Interaction, value: boolean) => {
    if (!target || active.current !== target || value && !available) return;
    setTransient(current => {
      const state = current?.target === target ? current : { target, hover: OFF, focus: OFF };
      if (state[interaction][side] === value) return current;
      return { ...state, [interaction]: { ...state[interaction], [side]: value } };
    });
  }, [available, target]);
  const toggleAll = useCallback(() => {
    if (!target || active.current !== target) return;
    setPinned(current => { const show = !(current.shadows && current.highlights); return { shadows: show, highlights: show }; });
  }, [target]);
  const visible = useMemo(() => {
    const temporary = transient?.target === target ? transient : null;
    return {
      shadows: !!target && (pinned.shadows || !!temporary?.hover.shadows || !!temporary?.focus.shadows),
      highlights: !!target && (pinned.highlights || !!temporary?.hover.highlights || !!temporary?.focus.highlights),
    };
  }, [target, pinned, transient]);
  return { onClippingChange, toggleAll, controls: { enabled: available, summary, pinned, visible, onToggle, onPreview } satisfies ClippingControls };
}
