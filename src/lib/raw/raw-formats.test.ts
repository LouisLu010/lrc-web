import { describe, expect, it } from 'vitest';
import { isRawFile, rawMimeType, RAW_INPUT_ACCEPT } from './raw-formats';

describe('RAW file identification', () => {
  it.each(RAW_INPUT_ACCEPT.split(','))('recognizes %s without trusting a misleading MIME type', extension => {
    expect(isRawFile({ name: `camera${extension.toUpperCase()}`, type: 'image/jpeg' })).toBe(true);
  });
  it('recognizes raw MIME values and avoids claiming ordinary image support', () => {
    expect(isRawFile({ name: 'camera', type: 'IMAGE/X-ADOBE-DNG' })).toBe(true);
    expect(isRawFile({ name: 'camera.jpg', type: 'image/jpeg' })).toBe(false);
    expect(isRawFile({ name: 'camera.cr3.exe', type: 'application/octet-stream' })).toBe(false);
  });
  it('normalizes raw MIME values for original-file storage', () => {
    expect(rawMimeType({ name: 'camera.dng', type: '' })).toBe('image/x-adobe-dng');
    expect(rawMimeType({ name: 'camera.ARW', type: 'image/jpeg' })).toBe('image/x-raw');
    expect(rawMimeType({ name: 'camera', type: 'IMAGE/X-NIKON-NEF' })).toBe('image/x-nikon-nef');
  });
});
