/** 没有 JPEG 预览的未压缩 Bayer DNG，用于验证真正的传感器解码。 */
export function createCfaDng(width = 192, height = 128): ArrayBuffer {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 32 || height < 32 || width % 2 || height % 2) throw new Error('DNG fixture dimensions must be even integers of at least 32.');
  type Tag = { tag: number; type: number; count: number; bytes: Uint8Array };
  const tags: Tag[] = [];
  const add = (tag: number, type: number, values: number[] | string) => {
    if (typeof values === 'string') {
      const bytes = new TextEncoder().encode(`${values}\0`);
      tags.push({ tag, type: 2, count: bytes.length, bytes });
      return;
    }
    const size = type === 1 ? 1 : type === 3 ? 2 : 4;
    const bytes = new Uint8Array(values.length * size);
    const view = new DataView(bytes.buffer);
    values.forEach((value, index) => {
      if (size === 1) view.setUint8(index, value);
      else if (size === 2) view.setUint16(index * size, value, true);
      else if (type === 10) view.setInt32(index * size, value, true);
      else view.setUint32(index * size, value, true);
    });
    tags.push({ tag, type, count: type === 5 || type === 10 ? values.length / 2 : values.length, bytes });
  };
  add(254, 4, [0]); add(256, 4, [width]); add(257, 4, [height]);
  add(258, 3, [16]); add(259, 3, [1]); add(262, 3, [32803]);
  add(271, 2, 'Classic'); add(272, 2, 'CFA Test Camera');
  add(273, 4, [0]); add(274, 3, [1]); add(277, 3, [1]);
  add(278, 4, [height]); add(279, 4, [width * height * 2]); add(284, 3, [1]);
  add(33421, 3, [2, 2]); add(33422, 1, [0, 1, 1, 2]);
  add(50706, 1, [1, 4, 0, 0]); add(50707, 1, [1, 1, 0, 0]);
  add(50708, 2, 'Classic CFA Test Camera'); add(50714, 5, [64, 1]);
  add(50717, 4, [4095]); add(50719, 4, [0, 0]); add(50720, 4, [width, height]);
  add(50721, 10, [1, 1, 0, 1, 0, 1, 0, 1, 1, 1, 0, 1, 0, 1, 0, 1, 1, 1]);
  add(50728, 5, [1, 1, 1, 1, 1, 1]); add(50778, 3, [21]);
  add(50829, 4, [0, 0, height, width]);
  tags.sort((a, b) => a.tag - b.tag);
  const headerSize = 8 + 2 + tags.length * 12 + 4;
  const extraSize = tags.reduce((size, tag) => size + (tag.bytes.length > 4 ? (tag.bytes.length + 1) & ~1 : 0), 0);
  const pixelOffset = headerSize + extraSize;
  const output = new ArrayBuffer(pixelOffset + width * height * 2);
  const view = new DataView(output);
  const bytes = new Uint8Array(output);
  view.setUint16(0, 0x4949, true); view.setUint16(2, 42, true); view.setUint32(4, 8, true);
  view.setUint16(8, tags.length, true);
  let cursor = headerSize;
  tags.forEach((tag, index) => {
    const offset = 10 + index * 12;
    view.setUint16(offset, tag.tag, true); view.setUint16(offset + 2, tag.type, true); view.setUint32(offset + 4, tag.count, true);
    if (tag.tag === 273) view.setUint32(offset + 8, pixelOffset, true);
    else if (tag.bytes.length <= 4) bytes.set(tag.bytes, offset + 8);
    else { view.setUint32(offset + 8, cursor, true); bytes.set(tag.bytes, cursor); cursor += (tag.bytes.length + 1) & ~1; }
  });
  const colors = [[3000, 260, 180], [200, 3000, 180], [180, 260, 3000]];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const band = Math.min(2, Math.floor(x / width * 3));
    const channel = y % 2 === 0 ? (x % 2 === 0 ? 0 : 1) : (x % 2 === 0 ? 1 : 2);
    const brightness = 0.35 + 0.65 * y / (height - 1);
    view.setUint16(pixelOffset + (y * width + x) * 2, Math.round(64 + colors[band][channel] * brightness), true);
  }
  return output;
}
