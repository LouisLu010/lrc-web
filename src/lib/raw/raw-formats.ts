const RAW_EXTENSION = /\.(arw|cr2|cr3|crw|nef|nrw|raf|rw2|orf|pef|srw|dng|raw|rwl|3fr|fff|iiq|kdc|dcr|mos|mrw|x3f)$/i;
const RAW_MIME_TYPES = new Set(['image/x-adobe-dng', 'image/dng', 'image/x-canon-cr2', 'image/x-canon-cr3', 'image/x-canon-crw', 'image/x-nikon-nef', 'image/x-nikon-nrw', 'image/x-sony-arw', 'image/x-fuji-raf', 'image/x-panasonic-rw2', 'image/x-olympus-orf', 'image/x-pentax-pef', 'image/x-samsung-srw', 'image/x-raw']);

export const RAW_INPUT_ACCEPT = '.arw,.cr2,.cr3,.crw,.nef,.nrw,.raf,.rw2,.orf,.pef,.srw,.dng,.raw,.rwl,.3fr,.fff,.iiq,.kdc,.dcr,.mos,.mrw,.x3f';

export function isRawFile(file: Pick<File, 'name' | 'type'>): boolean {
  return RAW_EXTENSION.test(file.name) || RAW_MIME_TYPES.has(file.type.toLowerCase());
}

export function rawMimeType(file: Pick<File, 'name' | 'type'>): string {
  if (RAW_MIME_TYPES.has(file.type.toLowerCase())) return file.type.toLowerCase();
  return /\.dng$/i.test(file.name) ? 'image/x-adobe-dng' : 'image/x-raw';
}
