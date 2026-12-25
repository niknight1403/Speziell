import type { FastifyInstance, FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { DbExecutor } from '../billing/entitlementService.js';
import {
  InquiryWorkflowService,
  TransitionInquiryInputSchema,
  WorkflowError,
  type WorkflowErrorCode,
} from '../orders/inquiryWorkflowService.js';

export interface InquiriesWorkflowRouteOptions {
  db: DbExecutor;
  getAuthUser: (request: {
    headers: Record<string, unknown>;
  }) => Promise<{ userId: string; role: 'CUSTOMER' | 'SPECIALIST' | 'ADMIN' } | null>;
}

const InquiryParamsSchema = z.object({
  inquiryId: z.string().uuid(),
});

const MatchBodySchema = z
  .object({
  customerLat: z.number().min(-90).max(90),
  customerLon: z.number().min(-180).max(180),
  limit: z.number().int().min(1).max(50).optional(),
  })
  .strict();

const TransitionBodySchema = TransitionInquiryInputSchema.omit({ inquiryId: true });

function mapWorkflowErrorToHttpStatus(code: WorkflowErrorCode): number {
  switch (code) {
    case 'NOT_FOUND':
      return 404;
    case 'FORBIDDEN':
      return 403;
    case 'MISSING_QUOTE':
      return 422;
    case 'NO_VALID_QUOTE':
    case 'NO_ACTIVE_SUBSCRIPTION':
    case 'STALE_QUOTE':
    case 'DETAILS_REQUIRED':
    case 'INVALID_TRANSITION':
      return 409;
  }
}

export const inquiriesWorkflowRoute: FastifyPluginAsync<
  InquiriesWorkflowRouteOptions
> = async (fastify: FastifyInstance, opts) => {
  const workflow = new InquiryWorkflowService(opts.db);

  // Fängt auch Fehler aus getAuthUser ab, ohne interne Details an den Client zu geben.
  fastify.setErrorHandler((err, request, reply) => {
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status >= 400 && status < 500) {
      return reply.code(status).send({ error: 'BAD_REQUEST' });
    }
    request.log.error({ err }, 'Unerwarteter Fehler');
    return reply.code(500).send({ error: 'INTERNAL_SERVER_ERROR' });
  });

  // GET /inquiries/:inquiryId
  fastify.get('/inquiries/:inquiryId', async (request, reply) => {
    reply.header('cache-control','private, no-store');
    const user = await opts.getAuthUser(request);
    if (!user) {
      return reply.code(401).send({ error: 'UNAUTHORIZED' });
    }
    const params = InquiryParamsSchema.safeParse(request.params);
    if (!params.success) {
      return reply.code(400).send({ error: 'VALIDATION_FAILED', params: params.error.flatten() });
    }
    try {
      return reply.code(200).send(await workflow.getInquiry(params.data.inquiryId, user));
    } catch (err) {
      if (err instanceof WorkflowError) {
        return reply
          .code(mapWorkflowErrorToHttpStatus(err.code))
          .send({ error: err.code, message: err.message });
      }
      throw err;
    }
  });

  // POST /inquiries/:inquiryId/match
  fastify.post('/inquiries/:inquiryId/match', async (request, reply) => {
    const user = await opts.getAuthUser(request);
    if (!user) {
      return reply.code(401).send({ error: 'UNAUTHORIZED' });
    }

    const params = InquiryParamsSchema.safeParse(request.params);
    const body = MatchBodySchema.safeParse(request.body);
    if (!params.success || !body.success) {
      return reply.code(400).send({
        error: 'VALIDATION_FAILED',
        params: params.success ? undefined : params.error.flatten(),
        body: body.success ? undefined : body.error.flatten(),
      });
    }

    try {
      const result = await workflow.runMatching(
        {
          inquiryId: params.data.inquiryId,
          customerLat: body.data.customerLat,
          customerLon: body.data.customerLon,
          limit: body.data.limit ?? 15,
        },
        user,
      );
      return reply.code(200).send(result);
    } catch (err) {
      if (err instanceof WorkflowError) {
        const statusCode = mapWorkflowErrorToHttpStatus(err.code);
        return reply.code(statusCode).send({ error: err.code, message: err.message });
      }
      request.log.error({ err }, 'Fehler beim Nischen-Matching');
      return reply.code(500).send({ error: 'INTERNAL_SERVER_ERROR' });
    }
  });

  // POST /inquiries/:inquiryId/transition
  fastify.post('/inquiries/:inquiryId/transition', async (request, reply) => {
    const user = await opts.getAuthUser(request);
    if (!user) {
      return reply.code(401).send({ error: 'UNAUTHORIZED' });
    }

    const params = InquiryParamsSchema.safeParse(request.params);
    const body = TransitionBodySchema.safeParse(request.body);
    if (!params.success || !body.success) {
      return reply.code(400).send({
        error: 'VALIDATION_FAILED',
        params: params.success ? undefined : params.error.flatten(),
        body: body.success ? undefined : body.error.flatten(),
      });
    }

    try {
      const result = await workflow.transitionStatus(
        {
          inquiryId: params.data.inquiryId,
          ...body.data,
        },
        user,
      );
      return reply.code(200).send(result);
    } catch (err) {
      if (err instanceof WorkflowError) {
        const statusCode = mapWorkflowErrorToHttpStatus(err.code);
        return reply.code(statusCode).send({ error: err.code, message: err.message });
      }
      request.log.error({ err }, 'Fehler beim Statusübergang');
      return reply.code(500).send({ error: 'INTERNAL_SERVER_ERROR' });
    }
  });
};
