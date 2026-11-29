import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { Module, Photo } from '../types';
import type { ComparisonLayout } from '../lib/develop-comparison';

interface Options {
  photos: readonly Photo[];
  module: Module;
  initialLayout?: ComparisonLayout;
  reconcile?: boolean;
}

/** 参考图只固定目录 ID；删除等待期间保留 ID，但始终使用当前目录中的照片。 */
export function useDevelopReference({ photos, module, initialLayout = 'left-right', reconcile = true }: Options) {
  const [referenceId, setReferenceId] = useState<string | null>(null);
  const [locked, setLocked] = useState(false);
  const [layout, setLayout] = useState<ComparisonLayout>(initialLayout);
  const latestPhotos = useRef<readonly Photo[] | null>(null);
  const previousModule = useRef(module);
  const referencePhoto = photos.find(photo => photo.id === referenceId) ?? null;

  useLayoutEffect(() => {
    latestPhotos.current = photos;
    return () => { latestPhotos.current = null; };
  }, [photos]);

  useLayoutEffect(() => {
    const leavingDevelop = previousModule.current === 'develop' && module !== 'develop';
    previousModule.current = module;
    if (leavingDevelop && !locked || reconcile && referenceId !== null && referencePhoto === null) {
      // 旧提交的清理不得覆盖随后由用户选定的另一张参考图。
      setReferenceId(current => current === referenceId ? null : current);
    }
  }, [module, locked, reconcile, referenceId, referencePhoto]);

  const setReference = useCallback((id: string | null): boolean => {
    const current = latestPhotos.current;
    if (!current || id !== null && !current.some(photo => photo.id === id)) return false;
    setReferenceId(id);
    return true;
  }, []);

  return { referenceId, referencePhoto, locked, layout, setReference, setLocked, setLayout };
}
