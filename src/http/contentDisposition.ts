const CONTENT_DISPOSITION = new Map<string, string>([
  ['image/jpeg', 'inline; filename="speziell-bild.jpg"'],
  ['application/pdf', 'attachment; filename="speziell-dokument.pdf"'],
  ['video/mp4', 'inline; filename="speziell-video.mp4"'],
]);

/** Uses only fixed ASCII filenames selected by an exact, trusted media type. */
export function contentDispositionForMedia(mime: string): string {
  const header = CONTENT_DISPOSITION.get(mime);
  if (!header) throw new TypeError('UNSUPPORTED_MEDIA_TYPE');
  return header;
}
