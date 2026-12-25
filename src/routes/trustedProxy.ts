import { isIP } from 'node:net';

/** Never trust forwarded addresses merely because the app is hosted on Railway. */
export function trustedProxyCidrs(raw: string | undefined): false | string[] {
  if (!raw?.trim()) return false;
  const cidrs = raw.split(',').map(value => value.trim());
  if (cidrs.length > 32 || cidrs.some(value => {
    const [address, prefix, ...extra] = value.split('/');
    const kind = isIP(address);
    if (!kind || extra.length) return true;
    if (prefix === undefined) return false;
    const bits = Number(prefix);
    return !/^\d+$/.test(prefix) || bits < 1 || bits > (kind === 4 ? 32 : 128);
  })) throw new Error('TRUST_PROXY_CIDRS enthält eine ungültige oder zu breite Adresse.');
  return cidrs;
}
