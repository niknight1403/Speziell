import type { FastifyInstance, FastifyPluginAsync, FastifyReply } from 'fastify';
import { z } from 'zod';
import type { DbExecutor } from '../billing/entitlementService.js';
import type { Actor } from '../marketplace/marketplaceService.js';
import { createRateLimiter } from '../marketplace/rateLimiter.js';
import { ShowcaseError } from '../showcase/showcaseService.js';
import { StudioService } from '../studio/studioService.js';
import { sendSafeApiError } from '../db/apiError.js';
import { staticFile } from './staticFile.js';
import { safeText } from '../text/safeText.js';
import { contentDispositionForMedia } from '../http/contentDisposition.js';

export interface StudioRouteOptions {
  db: DbExecutor;
  getAuthUser: (request: { headers: Record<string, unknown> }) => Promise<Actor | null>;
}

const MAX_BYTES = 5 * 1024 * 1024;
const ById = z.object({ id: z.string().uuid() });
const ByKey = z.object({ key: z.string().regex(/^[0-9a-f-]{36}\.(jpg|pdf)$/) });
const Portfolio = z.object({
  nicheId:z.string().uuid().optional(), title: safeText(3,120), fileKey: z.string().regex(/^[0-9a-f-]{36}\.jpg$/),
}).strict();
const PAGE_CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src blob:; media-src blob:; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'";

export const studioRoutes: FastifyPluginAsync<StudioRouteOptions> = async (app: FastifyInstance, opts) => {
  const service = new StudioService(opts.db);
  const allow = createRateLimiter(60, 60_000);
  const allowUpload = createRateLimiter(20, 60_000);
  type Req = { headers: Record<string, unknown>; params: unknown; body: unknown };

  const guard = async (reply: FastifyReply, work: () => Promise<unknown>) => {
    try {
      return await work();
    } catch (err) {
      if (err instanceof ShowcaseError) return reply.code(err.status).send({ error: err.code });
      return sendSafeApiError(err, reply, app.log);
    }
  };
  const parse = <T>(schema: z.ZodType<T>, value: unknown): T => {
    const result = schema.safeParse(value);
    if (!result.success) throw new ShowcaseError(400, 'VALIDATION_FAILED');
    return result.data;
  };
  const user = async (req: Req, limiter: (key: string) => boolean): Promise<Actor> => {
    const actor = await opts.getAuthUser(req);
    if (!actor) throw new ShowcaseError(401, 'UNAUTHORIZED');
    if (!limiter(actor.userId)) throw new ShowcaseError(429, 'RATE_LIMITED');
    return actor;
  };
  const authed = (method: 'get' | 'put' | 'delete', url: string, run: (actor: Actor, req: Req) => Promise<unknown>) => {
    app[method](url, (request, reply) => guard(reply, async () => {
      reply.header('cache-control', 'private, no-store');
      const req = request as Req;
      return reply.code(200).send(await run(await user(req, allow), req));
    }));
  };

  authed('get', '/studio/me', async (u) => ({ role: u.role }));
  authed('get', '/studio/overview', (u) => service.overview(u));
  authed('get', '/studio/consents', (u) => service.customerProjects(u));
  authed('get', '/studio/admin', (u) => service.adminQueue(u));
  authed('put', '/studio/portfolio', (u, r) => service.setPortfolioImage(u, parse(Portfolio, r.body)));
  authed('delete', '/studio/projects/:id', (u, r) => service.deleteProject(u, parse(ById, r.params).id));

  app.get('/media/:key', (request, reply) => guard(reply, async () => {
    reply.header('cache-control', 'private, no-store');
    const req = request as Req;
    const { key } = parse(ByKey, req.params);
    const file = await service.file(await opts.getAuthUser(req), key);
    const disposition = contentDispositionForMedia(file.mime);
    // no-store: Nach einem Widerruf darf kein Zwischenspeicher das Foto weiter ausliefern.
    return reply.type(file.mime)
      .header('x-content-type-options', 'nosniff')
      .header('content-security-policy', "default-src 'none'; sandbox")
      .header('content-disposition', disposition)
      .send(file.data);
  }));

  const page = (url: string, name: string, type: string) =>
    staticFile(app, url, `public/studio/${name}`, type, { 'content-security-policy': PAGE_CSP });
  page('/studio', 'index.html', 'text/html; charset=utf-8');
  page('/studio/app.js', 'app.js', 'text/javascript; charset=utf-8');
  page('/studio/style.css', 'style.css', 'text/css; charset=utf-8');

  // Eigener Kontext: nur hier werden Binärdaten angenommen.
  await app.register(async (upload: FastifyInstance) => {
    upload.addContentTypeParser(['image/jpeg', 'application/pdf'], { parseAs: 'buffer', bodyLimit: MAX_BYTES },
      (_request, body, done) => done(null, body));
    upload.post('/media', { bodyLimit: MAX_BYTES }, (request, reply) => guard(reply, async () => {
      reply.header('cache-control', 'private, no-store');
      const req = request as Req;
      const contentType = req.headers['content-type'];
      const contentLength = req.headers['content-length'];
      return reply.code(201).send(await service.upload(await user(req, allowUpload), req.body,
        typeof contentType === 'string' ? contentType : undefined,
        typeof contentLength === 'string' ? contentLength : undefined));
    }));
  });
};
