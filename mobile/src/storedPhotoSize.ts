/** Read only format metadata; never base64-decode the full synced photo to lay out a note. */
export function storedPhotoSize(data: string, type: string): { width: number; height: number } | undefined {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const length = Math.floor(data.length * 3 / 4) - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0);
  const byte = (i: number) => {
    const offset = Math.floor(i / 3) * 4 + (i % 3);
    const a = alphabet.indexOf(data[offset] || '='), b = alphabet.indexOf(data[offset + 1] || '=');
    const shift = 2 * (i % 3) + 2;
    return ((a << shift) | (b >> (6 - shift))) & 255;
  };
  const u16 = (i: number, little = false) => little ? byte(i) + byte(i + 1) * 256 : byte(i) * 256 + byte(i + 1);
  const u32 = (i: number, little = false) => little ? u16(i, true) + u16(i + 2, true) * 65536 : u16(i) * 65536 + u16(i + 2);
  const result = (width: number, height: number, orientation = 1) =>
    width > 0 && height > 0 && width * height <= 60_000_000
      ? orientation >= 5 && orientation <= 8 ? { width: height, height: width } : { width, height }
      : undefined;
  const rotation = (start: number, end: number) => {
    if (end - start < 8) return 1;
    const order = u16(start), little = order === 0x4949;
    if ((!little && order !== 0x4d4d) || u16(start + 2, little) !== 42) return 1;
    const ifd = start + u32(start + 4, little);
    if (ifd < start + 8 || ifd + 2 > end) return 1;
    for (let i = ifd + 2, n = Math.min(u16(ifd, little), 128); n > 0 && i + 12 <= end; i += 12, n--) {
      if (u16(i, little) === 0x112 && u16(i + 2, little) === 3 && u32(i + 4, little) === 1)
        return u16(i + 8, little);
    }
    return 1;
  };

  if (type === 'image/png' && data.startsWith('iVBORw0KGgo') && length >= 33 && u32(12) === 0x49484452) {
    let orientation = 1;
    for (let i = 8, n = 0; n < 128 && i + 12 <= length; n++) {
      const size = u32(i), kind = u32(i + 4), next = i + 12 + size;
      if (next > length) break;
      if (kind === 0x65584966) { orientation = rotation(i + 8, next - 4); break; } // eXIf
      if (kind === 0x49444154) break; // IDAT
      i = next;
    }
    return result(u32(16), u32(20), orientation);
  }
  if (type !== 'image/jpeg' || length < 4 || u16(0) !== 0xffd8) return;
  let width = 0, height = 0, orientation = 1;
  for (let i = 2, n = 0; n < 256 && i + 4 <= length; n++) {
    if (byte(i++) !== 0xff) break;
    while (i < Math.min(length, 128 * 1024) && byte(i) === 0xff) i++;
    const marker = byte(i++);
    if (marker === 0xda || marker === 0xd9 || i + 2 > length) break;
    const size = u16(i), end = i + size;
    if (size < 2 || end > length) break;
    if (marker === 0xe1 && size >= 8 && u32(i + 2) === 0x45786966 && u16(i + 6) === 0) orientation = rotation(i + 8, end);
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker) && size >= 8) {
      height = u16(i + 3); width = u16(i + 5);
    }
    i = end;
  }
  return result(width, height, orientation);
}
