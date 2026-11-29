export const PHOTO_DRAG_TYPE = 'application/x-classic-photo-id';

function validPhotoId(id: string): boolean {
  return id.length > 0 && id.length <= 500 && id.trim() === id && !/[\u0000-\u001f\u007f]/.test(id);
}

export function writePhotoDragData(transfer: DataTransfer, id: string): boolean {
  if (!validPhotoId(id)) return false;
  try { transfer.setData(PHOTO_DRAG_TYPE, id); transfer.effectAllowed = 'copy'; return true; }
  catch { return false; }
}

export function readDraggedPhotoId(transfer: DataTransfer): string | null {
  if (!transfer.types.includes(PHOTO_DRAG_TYPE) || transfer.types.includes('Files')) return null;
  try { const id = transfer.getData(PHOTO_DRAG_TYPE); return validPhotoId(id) ? id : null; }
  catch { return null; }
}
