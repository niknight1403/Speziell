import { createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

const derive = (password: string, salt: Buffer) =>
  new Promise<Buffer>((resolve, reject) => scrypt(password, salt, 64, (err, key) => (err ? reject(err) : resolve(key))));

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${(await derive(password, salt)).toString('hex')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [salt, hash] = stored.split(':');
  if (!salt || !hash) return false;
  const expected = Buffer.from(hash, 'hex');
  const actual = await derive(password, Buffer.from(salt, 'hex'));
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

const sign = (data: string, secret: string) => createHmac('sha256', secret).update(data).digest('base64url');

export function createToken(userId: string, secret: string, nowSec = Math.floor(Date.now() / 1000)): string {
  const data = Buffer.from(JSON.stringify({ sub: userId, exp: nowSec + 12 * 3600 })).toString('base64url');
  return `${data}.${sign(data, secret)}`;
}

export function readToken(token: string, secret: string, nowSec = Math.floor(Date.now() / 1000)): string | null {
  const [data, signature, extra] = token.split('.');
  if (!data || !signature || extra !== undefined) return null;
  const a = Buffer.from(signature);
  const b = Buffer.from(sign(data, secret));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  const payload = JSON.parse(Buffer.from(data, 'base64url').toString()) as { sub: string; exp: number };
  return payload.exp > nowSec ? payload.sub : null;
}
