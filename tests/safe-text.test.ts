import { describe, expect, it } from 'vitest';
import { containsUnsafeUnicodeControls, safeText } from '../src/text/safeText.js';

describe('safeText Unicode boundaries', () => {
  it('rejects C0, C1, DEL and bidi controls', () => {
    for (const value of [
      '\u0000', '\u001f', '\u007f', '\u0085', '\u009f',
      '\u061c', '\u200e', '\u200f', '\u202a', '\u202e', '\u2066', '\u2069', '\u206a', '\u206f',
    ]) {
      expect(containsUnsafeUnicodeControls(`a${value}b`), value).toBe(true);
      expect(safeText(1, 20, true).safeParse(`a${value}b`).success, value).toBe(false);
    }
  });

  it('allows only explicitly enabled tab/newline/carriage-return whitespace', () => {
    for (const whitespace of ['\t', '\n', '\r']) {
      expect(containsUnsafeUnicodeControls(`a${whitespace}b`, true)).toBe(false);
      expect(containsUnsafeUnicodeControls(`a${whitespace}b`, false)).toBe(true);
    }
    expect(containsUnsafeUnicodeControls('a\u000bb', true)).toBe(true);
  });

  it('keeps harmless markup literal instead of stripping or interpreting it', () => {
    const literal = 'Zeile 1\n<b>Als Text behalten</b>';
    expect(safeText(1, 2000, true).parse(literal)).toBe(literal);
  });
});
