import { readFileSync } from 'node:fs';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import type { DbExecutor } from '../src/billing/entitlementService.js';
import { sendSafeApiError } from '../src/db/apiError.js';
import { applyMutationBodyLimits, DEFAULT_MUTATION_BODY_LIMIT } from '../src/http/requestLimits.js';
import { coreRoutes } from '../src/routes/core.js';
import { studioRoutes } from '../src/routes/studio.js';

const serverSource = readFileSync(new URL('../src/server.ts', import.meta.url), 'utf8');

describe('S72 JSON-Größenlimits für Mutationsrouten', () => {
  it('setzt die Richtlinie vor allen Routen und begrenzt POST, PUT und PATCH vor dem Handler', async () => {
    const policyPosition = serverSource.indexOf('applyMutationBodyLimits(app);');
    const firstRoutePosition = serverSource.indexOf('await app.register(');
    expect(policyPosition).toBeGreaterThanOrEqual(0);
    expect(firstRoutePosition).toBeGreaterThan(policyPosition);

    const app = Fastify({ logger: false });
    applyMutationBodyLimits(app);
    app.setErrorHandler((error, _request, reply) => sendSafeApiError(error, reply, app.log));
    let handlerCalls = 0;
    const handler = async () => {
      handlerCalls += 1;
      return { accepted: true };
    };

    for (const method of ['POST', 'PUT', 'PATCH'] as const) {
      app.route({ method, url: `/mutation/${method.toLowerCase()}`, handler });
    }
    app.route({ method: 'POST', url: '/large-json', bodyLimit: DEFAULT_MUTATION_BODY_LIMIT + 16_384, handler });
    await app.register(async (nested) => {
      nested.post('/nested-mutation', handler);
    });

    try {
      const small = await app.inject({ method: 'POST', url: '/mutation/post', payload: { safe: true } });
      expect(small.statusCode).toBe(200);
      expect(small.json()).toEqual({ accepted: true });
      expect(handlerCalls).toBe(1);

      const overLimit = JSON.stringify({ marker: 'S72_PRIVATE_BODY_CANARY', data: 'x'.repeat(DEFAULT_MUTATION_BODY_LIMIT) });
      for (const method of ['POST', 'PUT', 'PATCH'] as const) {
        const rejected = await app.inject({
          method,
          url: `/mutation/${method.toLowerCase()}`,
          payload: overLimit,
          headers: { 'content-type': 'application/json' },
        });
        expect(rejected.statusCode, method).toBe(413);
        expect(rejected.body).not.toContain('S72_PRIVATE_BODY_CANARY');
        expect(rejected.json()).toEqual({ error: 'BAD_REQUEST' });
      }
      expect(handlerCalls).toBe(1);

      const explicitException = await app.inject({
        method: 'POST', url: '/large-json', payload: overLimit,
        headers: { 'content-type': 'application/json' },
      });
      expect(explicitException.statusCode).toBe(200);
      expect(handlerCalls).toBe(2);

      const nestedRejected = await app.inject({
        method: 'POST', url: '/nested-mutation', payload: overLimit,
        headers: { 'content-type': 'application/json' },
      });
      expect(nestedRejected.statusCode).toBe(413);
      expect(nestedRejected.body).not.toContain('S72_PRIVATE_BODY_CANARY');
      expect(handlerCalls).toBe(2);
    } finally {
      await app.close();
    }
  });

  it('begrenzt eine echte Authroute, lässt normale JSON-Validierung laufen und erhält den größeren PDF-Upload', async () => {
    const db: DbExecutor = { query: async <T = unknown>() => ({ rows: [] as T[], rowCount: 0 }) };
    const app = Fastify({ logger: false });
    applyMutationBodyLimits(app);
    app.setErrorHandler((error, request, reply) => sendSafeApiError(error, reply, request.log));
    await app.register(coreRoutes, { db, secret: 'synthetic-s72-secret', legalEnv: {} });
    await app.register(studioRoutes, { db, getAuthUser: async () => null });

    try {
      const normal = await app.inject({ method: 'POST', url: '/auth/login', payload: {} });
      expect(normal.statusCode).toBe(400);
      expect(normal.json()).toEqual({ error: 'VALIDATION_FAILED' });

      const overLimit = JSON.stringify({ marker: 'S72_AUTH_BODY_CANARY', data: 'x'.repeat(DEFAULT_MUTATION_BODY_LIMIT) });
      const rejected = await app.inject({
        method: 'POST', url: '/auth/login', payload: overLimit,
        headers: { 'content-type': 'application/json' },
      });
      expect(rejected.statusCode).toBe(413);
      expect(rejected.body).not.toContain('S72_AUTH_BODY_CANARY');
      expect(rejected.json()).toEqual({ error: 'BAD_REQUEST' });

      const largePdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(DEFAULT_MUTATION_BODY_LIMIT + 1, 0x41)]);
      const upload = await app.inject({ method: 'POST', url: '/media', payload: largePdf, headers: { 'content-type': 'application/pdf' } });
      expect(upload.statusCode).toBe(401);
      expect(upload.body).not.toContain('%PDF-1.4');
    } finally {
      await app.close();
    }
  });
});
