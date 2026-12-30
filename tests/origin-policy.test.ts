import { readFile } from 'node:fs/promises';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { coreRoutes } from '../src/routes/core.js';
import { webRoutes } from '../src/routes/web.js';

const db = { query: async () => ({ rows: [], rowCount: 0 }) } as never;
const foreignOrigin = 'https://foreign.invalid';

function expectNoCorsGrant(headers: Record<string, string | string[] | undefined>) {
  expect(Object.keys(headers).some((name) => name.toLowerCase().startsWith('access-control-'))).toBe(false);
}

describe('same-origin-only browser access', () => {
  it('does not grant a foreign Origin access to the public web response', async () => {
    const app = Fastify({ logger: false });
    await app.register(webRoutes, { db, getAuthUser: async () => null, publicDir: 'public' });

    const response = await app.inject({ method: 'GET', url: '/', headers: { origin: foreignOrigin } });
    expect(response.statusCode).toBe(200);
    expectNoCorsGrant(response.headers);
    await app.close();
  });

  it('does not grant CORS access to a foreign-Origin API request or preflight', async () => {
    const app = Fastify({ logger: false });
    await app.register(coreRoutes, { db, secret: 'synthetic-s75-secret', legalEnv: {} });

    const request = await app.inject({
      method: 'POST', url: '/auth/login', headers: { origin: foreignOrigin }, payload: {},
    });
    expect(request.statusCode).toBe(400);
    expectNoCorsGrant(request.headers);

    const preflight = await app.inject({
      method: 'OPTIONS', url: '/auth/login',
      headers: {
        origin: foreignOrigin,
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'content-type',
      },
    });
    expect(preflight.statusCode).toBe(404);
    expectNoCorsGrant(preflight.headers);
    await app.close();
  });

  it('keeps the production server entrypoint free of permissive CORS setup', async () => {
    const source = await readFile(new URL('../src/server.ts', import.meta.url), 'utf8');
    expect(source).not.toMatch(/@fastify\/cors/i);
    expect(source).not.toMatch(/access-control-allow-origin/i);
  });
});
