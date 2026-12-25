import type { FastifyInstance, FastifyPluginAsync } from 'fastify';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { DbExecutor } from '../billing/entitlementService.js';
import type { Actor } from '../marketplace/marketplaceService.js';

export interface WebRouteOptions {
  db: DbExecutor;
  getAuthUser: (request: { headers: Record<string, unknown> }) => Promise<Actor | null>;
  publicDir: string;
}

const FILES: Array<[url: string, file: string, type: string]> = [
  ['/', 'index.html', 'text/html; charset=utf-8'],
  ['/anfrage', 'index.html', 'text/html; charset=utf-8'],
  ['/app.js', 'app.js', 'text/javascript; charset=utf-8'],
  ['/style.css', 'style.css', 'text/css; charset=utf-8'],
];

export const webRoutes: FastifyPluginAsync<WebRouteOptions> = async (app: FastifyInstance, opts) => {
  for (const [url, file, type] of FILES) {
    app.get(url, async (_request, reply) => {
      const content = await readFile(join(opts.publicDir, file), 'utf8');
      return reply.type(type).header('content-security-policy', "default-src 'self'").send(content);
    });
  }

  app.get('/me', async (request, reply) => {
    const user = await opts.getAuthUser(request);
    if (!user) return reply.code(401).send({ error: 'UNAUTHORIZED' });
    return reply.code(200).send({ role: user.role });
  });
};
