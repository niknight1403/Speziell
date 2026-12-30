import Fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import { safeLoggerOptions } from '../src/logger.js';
import { studioRoutes } from '../src/routes/studio.js';

const USER = '11111111-1111-4111-8111-111111111111';
const PROJECT = '22222222-2222-4222-8222-222222222222';
const FILE = '33333333-3333-4333-8333-333333333333.jpg';
const SQL_CANARY = 'S77_RAW_SQL_CANARY';
const PARAM_CANARY = 'S77_RAW_BIND_PARAMETER_CANARY';

describe('Studio DB-Fehlergrenzen', () => {
  it('liefert für alle DB-gestützten Studio-Routen nur begrenzte Fehler und loggt keine SQL-/Bind-Details', async () => {
    const logs: string[] = [];
    const failure = Object.assign(new Error(`${SQL_CANARY}: SELECT private_column FROM private_table`), {
      code: 'XX000', detail: PARAM_CANARY, hint: `bind=${PARAM_CANARY}`,
    });
    const query = vi.fn(async () => { throw failure; });
    let role: 'CUSTOMER' | 'SPECIALIST' | 'ADMIN' = 'SPECIALIST';
    const app = Fastify({
      logger: {
        ...safeLoggerOptions(),
        level: 'trace',
        stream: { write: (line: string) => { logs.push(line); } },
      },
    });
    await app.register(studioRoutes, {
      db: { query } as never,
      getAuthUser: async () => ({ userId: USER, role }),
    });

    const routes = [
      { method: 'GET', url: '/studio/overview', role: 'SPECIALIST' },
      { method: 'GET', url: '/studio/consents', role: 'CUSTOMER' },
      { method: 'GET', url: '/studio/admin', role: 'ADMIN' },
      { method: 'PUT', url: '/studio/portfolio', role: 'SPECIALIST', payload: { title: 'Synthetic item', fileKey: FILE } },
      { method: 'DELETE', url: `/studio/projects/${PROJECT}`, role: 'SPECIALIST' },
      { method: 'GET', url: `/media/${FILE}`, role: 'CUSTOMER' },
      { method: 'POST', url: '/media', role: 'SPECIALIST', headers: { 'content-type': 'image/jpeg' }, payload: Buffer.from([0xff, 0xd8, 0xff, 0xd9]) },
    ] as const;

    try {
      for (const route of routes) {
        role = route.role;
        const response = await app.inject(route);
        expect(response.statusCode, `${route.method} ${route.url}`).toBe(500);
        expect(response.json(), `${route.method} ${route.url}`).toEqual({ error: 'INTERNAL_SERVER_ERROR' });
        expect(response.headers['cache-control'], `${route.method} ${route.url}`).toBe('private, no-store');
        expect(response.body).not.toContain(SQL_CANARY);
        expect(response.body).not.toContain(PARAM_CANARY);
      }
      expect(query).toHaveBeenCalled();
      const logText = logs.join('');
      expect(logText).not.toContain(SQL_CANARY);
      expect(logText).not.toContain(PARAM_CANARY);
      expect(logText).not.toContain('private_column');
      expect(logText).toContain('Unexpected server error');
    } finally {
      await app.close();
    }
  });
});
