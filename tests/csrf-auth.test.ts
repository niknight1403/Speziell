import { readFile } from 'node:fs/promises';
import Fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import { createToken } from '../src/auth/auth.js';
import { createGetAuthUser, coreRoutes } from '../src/routes/core.js';
import { studioRoutes } from '../src/routes/studio.js';
import { craftRoutes } from '../src/routes/craft.js';
import { unikateRoutes } from '../src/routes/unikate.js';

const USER = '11111111-1111-4111-8111-111111111111';
const ITEM = '22222222-2222-4222-8222-222222222222';
const SECRET = 'synthetic-s76-secret';

describe('CSRF-Grenze ohne Cookie-Authentifizierung', () => {
  it('weist einen gültigen, aber ausschließlich als Cookie gesendeten Token an Mutationsrouten ab', async () => {
    const query = vi.fn(async () => ({ rows: [], rowCount: 0 }));
    const db = { query } as never;
    const getAuthUser = createGetAuthUser(db, SECRET);
    const app = Fastify({ logger: false });
    await app.register(coreRoutes, { db, secret: SECRET, legalEnv: {} });
    await app.register(studioRoutes, { db, getAuthUser });
    await app.register(craftRoutes, { db, getAuthUser });
    await app.register(unikateRoutes, { db, getAuthUser });

    const cookie = `session=${createToken(USER, SECRET)}`;
    const mutations = [
      { method: 'POST', url: '/auth/logout' },
      { method: 'POST', url: '/inquiries', payload: { nicheId: ITEM } },
      { method: 'PUT', url: '/studio/portfolio', payload: { title: 'Synthetic work', fileKey: `${ITEM}.jpg` } },
      { method: 'PUT', url: `/craft/favorites/${ITEM}`, payload: { saved: true } },
      { method: 'POST', url: '/unikate/listings', payload: {} },
    ] as const;

    for (const mutation of mutations) {
      const response = await app.inject({ ...mutation, headers: { cookie } });
      expect(response.statusCode, `${mutation.method} ${mutation.url}`).toBe(401);
      expect(response.json(), `${mutation.method} ${mutation.url}`).toEqual({ error: 'UNAUTHORIZED' });
    }
    expect(query).not.toHaveBeenCalled();
    await app.close();
  });

  it('dokumentiert die Browser-Grenze als tabgebundenes sessionStorage plus Bearer-Header', async () => {
    const appSource = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
    const studioSource = await readFile(new URL('../public/studio/app.js', import.meta.url), 'utf8');
    expect(appSource).toContain("sessionStorage.getItem('token')");
    expect(appSource).toContain("headers.authorization = 'Bearer ' + requestToken");
    expect(studioSource).toContain("sessionStorage.getItem('studio-token')");
    expect(studioSource).toContain("authorization:'Bearer '+requestToken");
    expect(appSource + studioSource).not.toMatch(/document\.cookie|credentials\s*:\s*['"]include['"]/i);
  });
});
