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
  const jpeg = cleanJpeg(input);
  if (jpeg) return { mime: 'image/jpeg', ext: 'jpg', data: jpeg };
  if (input.subarray(0, 5).toString('latin1') === '%PDF-') return { mime: 'application/pdf', ext: 'pdf', data: input };
  return null;
}
