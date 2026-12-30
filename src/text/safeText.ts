import { z } from 'zod';

const C0_C1_CONTROLS = /[\u0000-\u001f\u007f-\u009f]/u;
const BIDI_CONTROLS = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u206f]/u;

export function containsUnsafeUnicodeControls(value: string, allowTextWhitespace = false): boolean {
  const checked = allowTextWhitespace ? value.replace(/[\t\n\r]/g, '') : value;
  return C0_C1_CONTROLS.test(checked) || BIDI_CONTROLS.test(value);
}

export function safeText(min: number, max: number, allowTextWhitespace = false) {
  return z.string().trim().min(min).max(max)
    .refine((value) => !containsUnsafeUnicodeControls(value, allowTextWhitespace));
}
