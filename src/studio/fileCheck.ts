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
  const jpeg = cleanJpeg(input);
  if (jpeg && frame) {
    try {
      // Decode real pixels (not markers), bound resource use, and re-encode
      // only pixels so no original EXIF, XMP, ICC, comments or trailer survive.
      const pixels=decode(jpeg,{tolerantDecoding:false,maxResolutionInMP:4,maxMemoryUsageInMB:64});
      if(pixels.width!==frame.width||pixels.height!==frame.height)return null;
      const data=Buffer.from(encode({data:pixels.data,width:pixels.width,height:pixels.height},85).data);
      if(!data.length||data.length>5*1024*1024)return null;
      return {mime:'image/jpeg',ext:'jpg',data};
    } catch { return null; }
  }
  if (hasPdfHeader(input)) return { mime: 'application/pdf', ext: 'pdf', data: input };
  return null;
}
