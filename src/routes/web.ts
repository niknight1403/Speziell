import type { FastifyInstance, FastifyPluginAsync } from 'fastify';
import { join } from 'node:path';
import type { DbExecutor } from '../billing/entitlementService.js';
import type { Actor } from '../marketplace/marketplaceService.js';
import type { LegalEnv } from '../legal/config.js';
import { legalRoutes } from './legal.js';
import { staticFile } from './staticFile.js';

export interface WebRouteOptions {
  db: DbExecutor;
  getAuthUser: (request: { headers: Record<string, unknown> }) => Promise<Actor | null>;
  publicDir: string;
  legalEnv?: LegalEnv;
}

const FILES: Array<[url: string, file: string, type: string]> = [
  ['/atelier.webp', 'atelier.webp', 'image/webp'],
  ['/', 'index.html', 'text/html; charset=utf-8'],
  ['/anfrage', 'index.html', 'text/html; charset=utf-8'],
  ['/craft.js', 'craft.js', 'text/javascript; charset=utf-8'],
  ['/unikate.js', 'unikate.js', 'text/javascript; charset=utf-8'],
  ['/app.js', 'app.js', 'text/javascript; charset=utf-8'],
  ['/locale-format.js', 'locale-format.js', 'text/javascript; charset=utf-8'],
  ['/style.css', 'style.css', 'text/css; charset=utf-8'],
  ['/accessibility.js', 'accessibility.js', 'text/javascript; charset=utf-8'],
];

export const webRoutes: FastifyPluginAsync<WebRouteOptions> = async (app: FastifyInstance, opts) => {
  for (const [url, file, type] of FILES) {
    staticFile(app, url, join(opts.publicDir, file), type, { 'content-security-policy': "default-src 'self'; img-src 'self' blob:; media-src blob:" });
  }

  legalRoutes(app, opts.publicDir, opts.legalEnv ?? process.env);

  app.get('/me', async (request, reply) => {
    reply.header('cache-control','private, no-store');
    const user = await opts.getAuthUser(request);
    if (!user) return reply.code(401).send({ error: 'UNAUTHORIZED' });
    return reply.code(200).send({ role: user.role });
  });
};
