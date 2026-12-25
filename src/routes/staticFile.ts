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

/** Liefert eine Datei komprimiert und mit ETag aus. Sie wird nur einmal je Prozess gelesen. */
export function staticFile(app: FastifyInstance, url: string, path: string, type: string, headers: Record<string, string>) {
  let cached: ReturnType<typeof load> | undefined;
  app.get(url, async (request, reply) => {
    cached ??= load(path).catch((err: unknown) => { cached = undefined; throw err; });
    const file = await cached;
    const accepted = String(request.headers['accept-encoding'] ?? '');
    const encoding = /\bbr\b/.test(accepted) ? 'br' : /\bgzip\b/.test(accepted) ? 'gzip' : null;
    const etag = `"${file.hash}${encoding ? `-${encoding}` : ''}"`;
    reply.headers({ ...headers, etag, vary: 'accept-encoding', 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' });
    if (request.headers['if-none-match'] === etag) return reply.code(304).send();
    if (encoding) reply.header('content-encoding', encoding);
    return reply.type(type).send(encoding ? file[encoding] : file.raw);
  });
}
