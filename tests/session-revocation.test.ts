import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import type { DbExecutor } from '../src/billing/entitlementService.js';
import { createToken } from '../src/auth/auth.js';
import { createGetAuthUser, coreRoutes } from '../src/routes/core.js';
import { studioRoutes } from '../src/routes/studio.js';

const SECRET = 's'.repeat(32);
const USER = '11111111-1111-4111-8111-111111111101';
const MUTATION = /\b(?:INSERT|UPDATE|DELETE|MERGE)\b/i;

describe('Sitzungswiderruf über geschützte Routen', () => {
  it('blockiert nach tatsächlichem Logout API- und Studio-Mutationen vor jedem Handler-Schreibzugriff', async () => {
    const revokedDigests = new Set<string>();
    const calls: Array<{ sql: string; params: unknown[] }> = [];
    const db = {
      query: async (sql: string, params: unknown[] = []) => {
        calls.push({ sql, params });
        if (sql.startsWith('INSERT INTO revoked_sessions')) {
          revokedDigests.add(String(params[0]));
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('SELECT role FROM users')) {
          return revokedDigests.has(String(params[1]))
            ? { rows: [], rowCount: 0 }
            : { rows: [{ role: 'CUSTOMER' }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      },
    } as unknown as DbExecutor;
    const getAuthUser = createGetAuthUser(db, SECRET);
    const app = Fastify({ logger: false });
    await app.register(coreRoutes, { db, secret: SECRET });
    await app.register(studioRoutes, { db, getAuthUser });

    const token = createToken(USER, SECRET);
    try {
      const logout = await app.inject({ method: 'POST', url: '/auth/logout', headers: { authorization: `Bearer ${token}` } });
      expect(logout.statusCode).toBe(200);
      expect(revokedDigests.size).toBe(1);
      const writesAfterLogout = calls.filter(({ sql }) => MUTATION.test(sql));
      expect(writesAfterLogout).toHaveLength(1);
      expect(writesAfterLogout[0]?.sql).toContain('INSERT INTO revoked_sessions');

      const protectedRequests = [
        { name: 'API inquiry create', method: 'POST', url: '/inquiries', payload: { nicheId: '22222222-2222-4222-8222-222222222201' } },
        { name: 'API specialist readiness', method: 'GET', url: '/specialist/readiness' },
        { name: 'Studio identity', method: 'GET', url: '/studio/me' },
        { name: 'Studio overview', method: 'GET', url: '/studio/overview' },
        { name: 'Studio portfolio update', method: 'PUT', url: '/studio/portfolio', payload: {} },
        { name: 'Studio project delete', method: 'DELETE', url: `/studio/projects/${USER}` },
        { name: 'Studio media upload', method: 'POST', url: '/media', headers: { 'content-type': 'image/jpeg' }, payload: Buffer.from('synthetic upload') },
      ] as const;

      for (const request of protectedRequests) {
        const response = await app.inject({
          method: request.method,
          url: request.url,
          headers: { authorization: `Bearer ${token}`, ...('headers' in request ? request.headers : {}) },
          ...('payload' in request ? { payload: request.payload } : {}),
        });
        expect(response.statusCode, request.name).toBe(401);
        expect(response.json(), request.name).toEqual({ error: 'UNAUTHORIZED' });
        expect(response.body, request.name).not.toContain(token);
      }

      const writesAfterRequests = calls.filter(({ sql }) => MUTATION.test(sql));
      expect(writesAfterRequests).toHaveLength(1);
      expect(writesAfterRequests[0]?.sql).toContain('INSERT INTO revoked_sessions');
      expect(calls.filter(({ sql }) => sql.includes('SELECT role FROM users'))).toHaveLength(protectedRequests.length);
    } finally {
      await app.close();
    }
  });
});
