import { describe, expect, it } from 'vitest';
import { contentDispositionForMedia } from '../src/http/contentDisposition.js';

describe('private media Content-Disposition', () => {
  it.each([
    ['image/jpeg', 'inline; filename="speziell-bild.jpg"'],
    ['application/pdf', 'attachment; filename="speziell-dokument.pdf"'],
    ['video/mp4', 'inline; filename="speziell-video.mp4"'],
  ])('uses a fixed ASCII filename for %s', (mime, expected) => {
    const value = contentDispositionForMedia(mime);
    expect(value).toBe(expected);
    expect(value).not.toMatch(/[\r\n]/);
    expect(value).toMatch(/^[\x20-\x7e]+$/);
  });

  it('rejects unsupported or CR/LF-injected media types', () => {
    expect(() => contentDispositionForMedia('image/jpeg\r\nX-Injected: yes')).toThrow('UNSUPPORTED_MEDIA_TYPE');
    expect(() => contentDispositionForMedia('text/html')).toThrow('UNSUPPORTED_MEDIA_TYPE');
  });
});
