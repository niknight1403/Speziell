import { z } from 'zod';

export function normalizeAccountEmail(value: string): string {
  return value.trim().normalize('NFC').toLowerCase().normalize('NFC');
}

export const accountEmailSchema = z.string()
  .transform(normalizeAccountEmail)
  .pipe(z.string().email().max(200));
