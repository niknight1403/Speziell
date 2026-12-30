import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { wishesRoutes } from '../src/routes/wishes.js';
import { studioRoutes } from '../src/routes/studio.js';
import type { Actor } from '../src/marketplace/marketplaceService.js';

const USER_ID = '11111111-1111-4111-8111-111111111101';
const WISH_ID = 'ff22eb38-a862-4324-b121-8d75cf8e4519';
const ROLES = ['ANONYMOUS', 'CUSTOMER', 'SPECIALIST', 'ADMIN'] as const;
type MatrixRole = (typeof ROLES)[number];

type RouteCase = {
  id: string;
  method: 'GET' | 'POST';
  route: string;
  path: string;
  payload?: Record<string, unknown>;
  expected: Record<MatrixRole, number>;
};

const validWish = {
  title: 'Esstisch nach Maß',
  region: 'Berlin',
  budget: 900,
  description: 'Ein großer Tisch aus Eiche für unsere Küche.',
  consent: true,
};

const roleRouteMatrix: readonly RouteCase[] = [
  {
    id: 'wish creation is customer-only',
    method: 'POST',
    route: '/wishes',
    path: '/wishes',
    payload: validWish,
    expected: { ANONYMOUS: 403, CUSTOMER: 201, SPECIALIST: 403, ADMIN: 403 },
  },
  {
    id: 'wish review is admin-only',
    method: 'POST',
    route: '/wishes/:id/review',
    path: `/wishes/${WISH_ID}/review`,
    payload: { approve: true },
    expected: { ANONYMOUS: 403, CUSTOMER: 403, SPECIALIST: 403, ADMIN: 200 },
  },
  {
    id: 'wish response is specialist-only',
    method: 'POST',
    route: '/wishes/:id/respond',
    path: `/wishes/${WISH_ID}/respond`,
    payload: { message: 'Ich kann den Tisch anfertigen.', consent: true },
    expected: { ANONYMOUS: 403, CUSTOMER: 403, SPECIALIST: 200, ADMIN: 403 },
  },
  {
    id: 'studio identity is available to every authenticated role',
    method: 'GET',
    route: '/studio/me',
    path: '/studio/me',
    expected: { ANONYMOUS: 401, CUSTOMER: 200, SPECIALIST: 200, ADMIN: 200 },
  },
];

async function setup(role: MatrixRole) {
  const actor: Actor | null = role === 'ANONYMOUS' ? null : { userId: USER_ID, role };
  const registered = new Set<string>();
  const db = {
    query: async () => ({ rows: [{ id: WISH_ID }], rowCount: 1 }),
  };
  const app = Fastify({ logger: false });
  app.addHook('onRoute', (route) => {
    const methods = Array.isArray(route.method) ? route.method : [route.method];
    for (const method of methods) registered.add(`${method} ${route.url}`);
  });
  const getAuthUser = async () => actor;
  await app.register(wishesRoutes, { db, getAuthUser });
  await app.register(studioRoutes, { db, getAuthUser });
  await app.ready();
  return { app, registered };
}

describe('S56 maschinenlesbare Endpunkt-Rollenmatrix', () => {
  it('verweist ausschließlich auf registrierte Methoden und Routen', async () => {
    const context = await setup('ANONYMOUS');
    try {
      for (const entry of roleRouteMatrix) {
        expect(context.registered.has(`${entry.method} ${entry.route}`), entry.id).toBe(true);
      }
    } finally {
      await context.app.close();
    }
  });

  for (const entry of roleRouteMatrix) {
    for (const role of ROLES) {
      it(`${entry.id}: ${role} → ${entry.expected[role]}`, async () => {
        const context = await setup(role);
        try {
          const response = await context.app.inject({
            method: entry.method,
            url: entry.path,
            ...(entry.payload ? { payload: entry.payload } : {}),
          });
          expect(response.statusCode, `${entry.method} ${entry.route} as ${role}`).toBe(entry.expected[role]);
        } finally {
          await context.app.close();
        }
      });
    }
  }
});
