import type { FastifyInstance, FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { DbExecutor } from '../billing/entitlementService.js';
import { sendSafeApiError } from '../db/apiError.js';
import { FeatureError, MarketplaceService, type Actor, type FeatureErrorCode } from '../marketplace/marketplaceService.js';
import { createRateLimiter } from '../marketplace/rateLimiter.js';
import { safeText } from '../text/safeText.js';

export interface MarketplaceRouteOptions {
  db: DbExecutor;
  getAuthUser: (request: { headers: Record<string, unknown> }) => Promise<Actor | null>;
}

const STATUS: Record<FeatureErrorCode, number> = {
  BAD_CURSOR: 400,
  INVALID_INPUT: 400,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  NOT_ALLOWED_NOW: 409,
  DUPLICATE_MESSAGE_ID: 409,
};

const id = z.string().uuid();
const InquiryParams = z.object({ inquiryId: id });
const ThreadParams = z.object({ inquiryId: id, specialistId: id });
const ListQuery = z.object({ limit: z.coerce.number().int().min(1).max(100).default(20), cursor: z.string().max(300).optional() });
const MessageListQuery=z.object({limit:z.coerce.number().int().min(1).max(200).default(200),cursor:z.string().max(300).optional()}).strict();
const ReadBody=z.object({messageId:id}).strict();
const MessageBody = z.object({ body: safeText(1,2000,true), clientMessageId: id }).strict();
const MonthQuery = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) });

export const marketplaceRoutes: FastifyPluginAsync<MarketplaceRouteOptions> = async (fastify: FastifyInstance, opts) => {
  const service = new MarketplaceService(opts.db);
  const allowMessage = createRateLimiter(20, 60_000);

  type Input = { params: unknown; query: unknown; body: unknown };

  function route<T>(
    method: 'get' | 'post',
    url: string,
    schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } },
    handler: (input: T, user: Actor) => Promise<unknown>,
    pick: (request: Input) => unknown,
    allow?: (key: string) => boolean,
  ) {
    fastify[method](url, async (request, reply) => {
      try {
        reply.header('cache-control','private, no-store');
        const user = await opts.getAuthUser(request);
        if (!user) return reply.code(401).send({ error: 'UNAUTHORIZED' });
        if (allow && !allow(user.userId)) return reply.code(429).send({ error: 'RATE_LIMITED' });
        const input = schema.safeParse(pick(request));
        if (!input.success) return reply.code(400).send({ error: 'VALIDATION_FAILED' });
        return reply.code(200).send(await handler(input.data, user));
      } catch (err) {
        if (err instanceof FeatureError) return reply.code(STATUS[err.code]).send({ error: err.code });
        return sendSafeApiError(err, reply, request.log);
      }
    });
  }

  const params = (r: Input) => r.params;
  const query = (r: Input) => r.query;

  route('get', '/inquiries', ListQuery, (q, u) => service.listInquiries(u, q.limit, q.cursor), query);
  route('get', '/inquiries/:inquiryId/quotes', InquiryParams, (p, u) => service.compareQuotes(p.inquiryId, u), params);
  route('get', '/inquiries/:inquiryId/history', InquiryParams, (p, u) => service.history(p.inquiryId, u), params);
  route('post', '/inquiries/:inquiryId/matches/:specialistId/decline', ThreadParams,
    (p, u) => service.declineMatch(p.inquiryId, p.specialistId, u), params);
  route('get','/messages/inbox',ListQuery,(q,u)=>service.inbox(u,q.limit,q.cursor),query);
  route('get','/inquiries/:inquiryId/matches/:specialistId/messages',ThreadParams.extend(MessageListQuery.shape).strict(),
    (p,u)=>service.listMessages(p.inquiryId,p.specialistId,u,p.limit,p.cursor),
    r=>({...r.params as object,...r.query as object}));
  route('post','/inquiries/:inquiryId/matches/:specialistId/messages/read',ThreadParams.extend(ReadBody.shape).strict(),
    (p,u)=>service.markRead(p.inquiryId,p.specialistId,u,p.messageId),
    r=>{const b=ReadBody.safeParse(r.body);return b.success?{...r.params as object,...b.data}:{};},createRateLimiter(60,60_000));
  route('post', '/inquiries/:inquiryId/matches/:specialistId/messages', ThreadParams.extend({ body: z.string(), clientMessageId: id }),
    (i, u) => service.sendMessage(i.inquiryId, i.specialistId, u, i.body, i.clientMessageId),
    (r) => {
      const body = MessageBody.safeParse(r.body);
      return body.success ? { ...(r.params as object), ...body.data } : {};
    },
    allowMessage);
  route('get', '/reports/platform-fees', MonthQuery, (q, u) => service.platformFees(q.month, u), query);
  route('get', '/me/export', z.object({}), (_i, u) => service.exportOwnData(u), () => ({}));

  // Liveness reports only that this process can serve HTTP; it must not query auth or the database.
  fastify.get('/health/live', async (_request, reply) => {
    reply.header('cache-control', 'no-store');
    return reply.code(200).send({ status: 'ok' });
  });

  // Sprint 20: ohne Anmeldung, gibt keine Details preis.
  fastify.get('/health/ready', async (request, reply) => {
    reply.header('cache-control', 'no-store');
    try {
      await opts.db.query('SELECT 1');
      return reply.code(200).send({ status: 'ok' });
    } catch {
      request.log.error('Datenbank nicht erreichbar');
      return reply.code(503).send({ status: 'unavailable' });
    }
  });
};
