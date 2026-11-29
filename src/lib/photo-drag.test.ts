import { describe, expect, it, vi } from 'vitest';
import { PHOTO_DRAG_TYPE, readDraggedPhotoId, writePhotoDragData } from './photo-drag';

function transfer(types = [PHOTO_DRAG_TYPE], value = 'photo-a') {
  return { types, getData: vi.fn(() => value), setData: vi.fn(), effectAllowed: 'none' } as unknown as DataTransfer;
}

describe('internal photo dragging', () => {
  it('writes only the internal ID and uses copy semantics', () => {
    const data = transfer(); expect(writePhotoDragData(data, 'photo-a')).toBe(true);
    expect(data.setData).toHaveBeenCalledExactlyOnceWith(PHOTO_DRAG_TYPE, 'photo-a'); expect(data.effectAllowed).toBe('copy');
    expect(readDraggedPhotoId(data)).toBe('photo-a'); expect(data.getData).toHaveBeenCalledExactlyOnceWith(PHOTO_DRAG_TYPE);
  });
  it.each(['', ' photo', 'photo ', 'a\n', 'a\u0000b', 'x'.repeat(501)])('rejects invalid IDs without writing: %j', value => {
    const data = transfer(undefined, value); expect(writePhotoDragData(data, value)).toBe(false); expect(data.setData).not.toHaveBeenCalled(); expect(readDraggedPhotoId(data)).toBeNull();
  });
  it.each([{ types: [] }, { types: ['text/plain'] }, { types: [PHOTO_DRAG_TYPE, 'Files'] }])('ignores unrelated and external file transfers: $types', ({ types }) => {
    const data = transfer(types); expect(readDraggedPhotoId(data)).toBeNull(); expect(data.getData).not.toHaveBeenCalled();
  });
  it('accepts the maximum ID length and gracefully handles protected transfer failures', () => {
    expect(readDraggedPhotoId(transfer(undefined, 'x'.repeat(500)))).toBe('x'.repeat(500));
    const data = transfer(); vi.mocked(data.getData).mockImplementation(() => { throw new Error('Protected transfer'); });
    vi.mocked(data.setData).mockImplementation(() => { throw new Error('Read-only transfer'); });
    expect(readDraggedPhotoId(data)).toBeNull(); expect(writePhotoDragData(data, 'photo-a')).toBe(false);
  });
});
