import { join } from 'node:path';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import type { DbExecutor } from '../src/billing/entitlementService.js';
import { type Actor } from '../src/marketplace/marketplaceService.js';
import { coreRoutes } from '../src/routes/core.js';
import { marketplaceRoutes } from '../src/routes/marketplace.js';
import { speziellRoutes } from '../src/routes/speziell.js';
import { studioRoutes } from '../src/routes/studio.js';
import { webRoutes } from '../src/routes/web.js';

const ID = '11111111-1111-4111-8111-111111111111';
const privateCache = 'private, no-store';
const customer: Actor = { userId: ID, role: 'CUSTOMER' };

describe('S70 private cache policy', () => {
  it('keeps auth, contact, studio, export and identity responses private and non-storable', async () => {
    const db: DbExecutor = { query: async <T = unknown>(_sql: string, _params?: unknown[]) => ({ rows: [] as T[], rowCount: 0 }) };
    const app = Fastify({ logger: false });
    await app.register(coreRoutes, { db, secret: 'synthetic-cache-policy-test-secret', legalEnv: {} });
    await app.register(marketplaceRoutes, { db, getAuthUser: async () => customer });
    await app.register(speziellRoutes, {
      db, getAuthUser: async () => null, webhookSecret: 'synthetic-cache-policy-webhook-secret',
      publicUrl: 'https://example.invalid', mediaUrl: 'https://example.invalid/media', intakeUrl: 'https://example.invalid/anfrage',
    });
    await app.register(studioRoutes, { db, getAuthUser: async () => null });
    await app.register(webRoutes, { db, getAuthUser: async () => null, publicDir: join(process.cwd(), 'public'), legalEnv: {} });

    try {
      const cases = [
        { method: 'POST' as const, url: '/auth/register', payload: {}, expectedStatus: 400 },
        { method: 'POST' as const, url: '/auth/login', payload: {}, expectedStatus: 400 },
        { method: 'POST' as const, url: '/auth/logout', expectedStatus: 401 },
        { method: 'POST' as const, url: '/inquiries', expectedStatus: 401 },
        { method: 'GET' as const, url: '/inquiries/' + ID + '/inspiration', expectedStatus: 401 },
        { method: 'GET' as const, url: '/specialist/readiness', expectedStatus: 401 },
        { method: 'PUT' as const, url: '/specialist/profile', expectedStatus: 401 },
        { method: 'GET' as const, url: `/inquiries/${ID}/details`, expectedStatus: 401 },
        { method: 'GET' as const, url: `/leads/${ID}`, expectedStatus: 401 },
        { method: 'GET' as const, url: `/leads/${ID}/contact`, expectedStatus: 401 },
        { method: 'GET' as const, url: '/studio/me', expectedStatus: 401 },
        { method: 'GET' as const, url: '/studio/overview', expectedStatus: 401 },
        { method: 'GET' as const, url: '/studio/consents', expectedStatus: 401 },
        { method: 'GET' as const, url: '/studio/admin', expectedStatus: 401 },
        { method: 'GET' as const, url: `/media/${ID}.jpg`, expectedStatus: 404 },
        { method: 'GET' as const, url: '/me/export', expectedStatus: 200 },
        { method: 'GET' as const, url: '/me', expectedStatus: 401 },
        { method: 'GET' as const, url: '/health/live', expectedStatus: 200, expectedCache: 'no-store' },
        { method: 'GET' as const, url: '/health/ready', expectedStatus: 200, expectedCache: 'no-store' },
      ];
      for (const entry of cases) {
        const response = await app.inject({ method: entry.method, url: entry.url, ...('payload' in entry ? { payload: entry.payload } : {}) });
        expect(response.statusCode, `${entry.method} ${entry.url}`).toBe(entry.expectedStatus);
        expect(response.headers['cache-control'], `${entry.method} ${entry.url}`).toBe('expectedCache' in entry ? entry.expectedCache : privateCache);
      }
    } finally {
      await app.close();
    }
  });

  it('uses revalidation for public assets and keeps public legal status un-stored', async () => {
    const db: DbExecutor = { query: async <T = unknown>() => ({ rows: [] as T[], rowCount: 0 }) };
    const app = Fastify({ logger: false });
    await app.register(webRoutes, { db, getAuthUser: async () => null, publicDir: join(process.cwd(), 'public'), legalEnv: {} });
    try {
      const asset = await app.inject({ method: 'GET', url: '/style.css' });
      expect(asset.statusCode).toBe(200);
      expect(asset.headers['cache-control']).toBe('no-cache');
      const legal = await app.inject({ method: 'GET', url: '/legal/status' });
      expect(legal.statusCode).toBe(200);
      expect(legal.headers['cache-control']).toBe('no-store');
    } finally {
      await app.close();
    }
  });
});
