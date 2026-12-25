import { describe, expect, it } from 'vitest';
import { createToken, hashPassword, readToken, verifyPassword } from '../src/auth/auth.js';

const SECRET = 'x'.repeat(32);

describe('Anmeldung', () => {
  it('prüft Passwörter', async () => {
    const stored = await hashPassword('richtiges-passwort');
    expect(await verifyPassword('richtiges-passwort', stored)).toBe(true);
    expect(await verifyPassword('falsches-passwort', stored)).toBe(false);
  });
  it('lehnt abgelaufene, fremde und veränderte Tokens ab', () => {
    const token = createToken('user-1', SECRET, 1000);
    expect(readToken(token, SECRET, 1001)).toBe('user-1');
    expect(readToken(token, SECRET, 1000 + 13 * 3600)).toBe(null);
    expect(readToken(token, 'y'.repeat(32), 1001)).toBe(null);
    expect(readToken('a' + token, SECRET, 1001)).toBe(null);
  });
});
