import { decode, encode } from 'jpeg-js';

const FRAME_MARKERS = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

/** Recognize only the header shape; this does not parse or validate PDF contents. */
function hasPdfHeader(input: Buffer): boolean {
  if (input.length < 9 || input.subarray(0, 8).toString('latin1').match(/^%PDF-\d\.\d$/) === null) return false;
  return input[8] === 0x0a || input[8] === 0x0d;
}

/** Check the JPEG frame header before the decoder allocates its pixel buffer. */
function readFrameDimensions(input: Buffer): { width: number; height: number } | null {
  if (input.length < 4 || input[0] !== 0xff || input[1] !== 0xd8) return null;
  let pos = 2;
  while (pos < input.length) {
    if (input[pos] !== 0xff) return null;
    while (input[pos] === 0xff) pos += 1;
    if (pos >= input.length) return null;
    const marker = input[pos++]!;
    if (marker === 0x00 || marker === 0xd9 || marker === 0xda) return null;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (pos + 2 > input.length) return null;
    const length = input.readUInt16BE(pos);
    if (length < 2 || pos + length > input.length) return null;
    if (FRAME_MARKERS.has(marker)) {
      if (length < 11) return null;
      const components = input[pos + 7]!;
      if (components < 1 || components > 4 || length !== 8 + components * 3) return null;
      const height = input.readUInt16BE(pos + 3);
      const width = input.readUInt16BE(pos + 5);
      if (width < 1 || height < 1 || width > 2000 || height > 2000) return null;
      return { width, height };
    }
    pos += length;
  }
  return null;
}

/** Read the single TIFF orientation tag from APP1/EXIF; malformed EXIF fails closed. */
function readExifOrientation(input: Buffer): number | null {
  if (input.length < 4 || input[0] !== 0xff || input[1] !== 0xd8) return null;
  let pos = 2;
  while (pos < input.length) {
    if (input[pos] !== 0xff) return null;
    while (input[pos] === 0xff) pos += 1;
    if (pos >= input.length) return null;
    const marker = input[pos++]!;
    if (marker === 0x00) return null;
    if (marker === 0xda || marker === 0xd9) return 1;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (pos + 2 > input.length) return null;
    const length = input.readUInt16BE(pos);
    if (length < 2 || pos + length > input.length) return null;
    const end = pos + length;
    const payload = pos + 2;
    if (marker === 0xe1 && payload + 6 <= end && input.subarray(payload, payload + 6).toString('latin1') === 'Exif\0\0') {
      const tiff = payload + 6;
      if (tiff + 8 > end) return null;
      const order = input.toString('latin1', tiff, tiff + 2);
      if (order !== 'II' && order !== 'MM') return null;
      const littleEndian = order === 'II';
      const read16 = (offset: number): number | null => offset >= tiff && offset + 2 <= end
        ? littleEndian ? input.readUInt16LE(offset) : input.readUInt16BE(offset)
        : null;
      const read32 = (offset: number): number | null => offset >= tiff && offset + 4 <= end
        ? littleEndian ? input.readUInt32LE(offset) : input.readUInt32BE(offset)
        : null;
      if (read16(tiff + 2) !== 42) return null;
      const ifdOffset = read32(tiff + 4);
      if (ifdOffset === null) return null;
      const ifd = tiff + ifdOffset;
      const entries = read16(ifd);
      if (entries === null || ifd + 2 + entries * 12 + 4 > end) return null;
      for (let i = 0; i < entries; i += 1) {
        const entry = ifd + 2 + i * 12;
        if (read16(entry) !== 0x0112) continue;
        if (read16(entry + 2) !== 3 || read32(entry + 4) !== 1) return null;
        const orientation = read16(entry + 8);
        return orientation !== null && orientation >= 1 && orientation <= 8 ? orientation : null;
      }
      return 1;
    }
    pos = end;
  }
  return 1;
}

function orientPixels(pixels: { data: Uint8Array; width: number; height: number }, orientation: number) {
  if (orientation === 1) return pixels;
  const { width, height } = pixels;
  const swapsAxes = orientation >= 5;
  const outWidth = swapsAxes ? height : width;
  const outHeight = swapsAxes ? width : height;
  const data = new Uint8Array(pixels.data.length);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let dx: number;
      let dy: number;
      switch (orientation) {
        case 2: dx = width - 1 - x; dy = y; break;
        case 3: dx = width - 1 - x; dy = height - 1 - y; break;
        case 4: dx = x; dy = height - 1 - y; break;
        case 5: dx = y; dy = x; break;
        case 6: dx = height - 1 - y; dy = x; break;
        case 7: dx = height - 1 - y; dy = width - 1 - x; break;
        case 8: dx = y; dy = width - 1 - x; break;
        default: return pixels;
      }
      const source = (y * width + x) * 4;
      const target = (dy * outWidth + dx) * 4;
      data.set(pixels.data.subarray(source, source + 4), target);
    }
  }
  return { data, width: outWidth, height: outHeight };
}

/**
 * Entfernt EXIF/GPS, XMP und Kommentare und verwirft alles nach dem Bildende.
 * Liefert null, wenn die Datei kein vollständiges JPEG ist.
 */
export function cleanJpeg(input: Buffer): Buffer | null {
  if (input.length < 4 || input[0] !== 0xff || input[1] !== 0xd8) return null;
  const parts: Buffer[] = [input.subarray(0, 2)];
  let pos = 2;
  let sawScan = false;
  while (pos + 1 < input.length) {
    if (input[pos] !== 0xff) return null;
    const marker = input[pos + 1]!;
    if (marker === 0xff) { pos += 1; continue; }
    if (marker === 0xd9) {
      parts.push(input.subarray(pos, pos + 2));
      return sawScan ? Buffer.concat(parts) : null;
    }
    if (pos + 4 > input.length) return null;
    const length = input.readUInt16BE(pos + 2);
    let end = pos + 2 + length;
    if (length < 2 || end > input.length) return null;
    if (marker === 0xda) {
      sawScan = true;
      // Bilddaten laufen bis zum nächsten echten Marker (nicht 00 und nicht RST0-7).
      while (end + 1 < input.length) {
        const next = input[end + 1]!;
        if (input[end] === 0xff && next !== 0x00 && next !== 0xff && !(next >= 0xd0 && next <= 0xd7)) break;
        end += 1;
      }
    }
    // Behalten: JFIF (E0), Farbprofil (E2 mit ICC) und Adobe-Farbinfo (EE).
    const icc = marker === 0xe2 && input.subarray(pos + 4, pos + 15).toString('latin1') === 'ICC_PROFILE';
    const metadata = marker === 0xfe || (marker >= 0xe1 && marker <= 0xef && marker !== 0xee && !icc);
    if (!metadata) parts.push(input.subarray(pos, end));
    pos = end;
  }
  return null;
}

/** Entscheidet nach dem Inhalt, nicht nach Dateiname oder angegebenem Typ. */
export function checkFile(input: Buffer): { mime: 'image/jpeg' | 'application/pdf'; ext: 'jpg' | 'pdf'; data: Buffer } | null {
  if(input.length<1||input.length>5*1024*1024)return null;
  const frame = readFrameDimensions(input);
  const orientation = readExifOrientation(input);
  const jpeg = cleanJpeg(input);
  if (jpeg && frame && orientation !== null) {
    try {
      // Decode real pixels (not markers), bound resource use, and re-encode
      // only oriented pixels so no original EXIF, XMP, ICC, comments or trailer survive.
      const pixels=decode(jpeg,{tolerantDecoding:false,maxResolutionInMP:4,maxMemoryUsageInMB:64});
      if(pixels.width!==frame.width||pixels.height!==frame.height)return null;
      const oriented=orientPixels(pixels,orientation);
      const data=Buffer.from(encode({data:oriented.data,width:oriented.width,height:oriented.height},85).data);
      if(!data.length||data.length>5*1024*1024)return null;
      return {mime:'image/jpeg',ext:'jpg',data};
    } catch { return null; }
  }
  if (hasPdfHeader(input)) return { mime: 'application/pdf', ext: 'pdf', data: input };
  return null;
}
