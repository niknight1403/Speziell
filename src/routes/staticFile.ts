import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { brotliCompress, gzip } from 'node:zlib';
import type { FastifyInstance } from 'fastify';

const br = promisify(brotliCompress);
const gz = promisify(gzip);

async function load(path: string) {
  const raw = await readFile(path);
  const [brotli, zipped] = await Promise.all([br(raw), gz(raw)]);
  return { raw, br: brotli, gzip: zipped, hash: createHash('sha256').update(raw).digest('base64url').slice(0, 16) };
}

/** Honor quality values, explicit refusals, wildcard and identity fallback. */
export function chooseEncoding(value: string): 'br' | 'gzip' | 'identity' | null {
  const qualities = new Map<string, number>();
  for (const token of value.toLowerCase().split(',')) {
    const [encoding, ...params] = token.trim().split(';');
    if (!encoding) continue;
    const q = params.map(p => p.trim()).find(p => p.startsWith('q='));
    const quality = !q ? 1 : /^q=(?:0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/.test(q) ? Number(q.slice(2)) : 0;
    qualities.set(encoding.trim(), quality);
  }
  const wildcard = qualities.get('*');
  const identity = qualities.get('identity') ?? (wildcard === 0 ? 0 : 1);
  const available = (['br', 'gzip'] as const).map(encoding => ({ encoding, q: qualities.get(encoding) ?? wildcard ?? 0 }));
  const possible = available.filter(x => x.q > 0).sort((a, b) => b.q - a.q);
  // Prefer compression when accepted at equal or greater quality; otherwise honor identity.
  if (possible[0] && (identity === 0 || possible[0].q >= identity)) return possible[0].encoding;
  return identity > 0 ? 'identity' : null;
}

/** Liefert eine Datei komprimiert und mit ETag aus. Sie wird nur einmal je Prozess gelesen. */
export function staticFile(app: FastifyInstance, url: string, path: string, type: string, headers: Record<string, string>) {
  let cached: ReturnType<typeof load> | undefined;
  app.get(url, async (request, reply) => {
    const encoding = chooseEncoding(String(request.headers['accept-encoding'] ?? ''));
    reply.headers({ ...headers, vary: 'accept-encoding', 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' });
    if (encoding === null) return reply.code(406).send({ error: 'NOT_ACCEPTABLE' });
    cached ??= load(path).catch((err: unknown) => { cached = undefined; throw err; });
    const file = await cached;
    const etag = `"${file.hash}${encoding !== 'identity' ? `-${encoding}` : ''}"`;
    reply.header('etag', etag);
    if (String(request.headers['if-none-match'] ?? '').split(',').some(value => {
      const tag = value.trim().replace(/^W\//, '');
      return tag === '*' || tag === etag;
    })) return reply.code(304).send();
    if (encoding !== 'identity') reply.header('content-encoding', encoding);
    return reply.type(type).send(encoding === 'identity' ? file.raw : file[encoding]);
  });
}
