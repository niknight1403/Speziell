import Fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import type { Actor } from '../src/marketplace/marketplaceService.js';
import { marketplaceRoutes } from '../src/routes/marketplace.js';
import { wishesRoutes } from '../src/routes/wishes.js';
import { piecesRoutes } from '../src/routes/pieces.js';
import { craftRoutes } from '../src/routes/craft.js';
import { unikateRoutes } from '../src/routes/unikate.js';

const USER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const INQUIRY = '33333333-3333-4333-8333-333333333333';
const SPECIALIST = '44444444-4444-4444-8444-444444444444';

const cases: Array<{ role: Actor['role']; url: string; payload: Record<string, unknown> }> = [
  {
    role: 'CUSTOMER',
    url: '/wishes',
    payload: {
      title: 'Esstisch nach Maß', region: 'Berlin', description: 'Ein Tisch für die synthetische Testsuite.',
      budget: 900, consent: true, customerId: OTHER, role: 'ADMIN', status: 'approved',
    },
  },
  {
    role: 'SPECIALIST',
    url: '/pieces',
    payload: {
      title: 'Teststuhl', details: 'Synthetischer Stücktext für den Vertragstest.', category: 'Möbel', cents: 900,
      photo: 'YQ==', maker: OTHER, visibility: 'approved', ownerUserId: OTHER,
    },
  },
  {
    role: 'SPECIALIST',
    url: '/craft/cards',
    payload: {
      category: 'led-licht', title: 'Testlampe', description: 'Synthetischer Vertragstext für die Karte.',
      mime: 'image/jpeg', base64: 'YQ==', rights: true, specialistId: OTHER, status: 'approved', revision: 99,
    },
  },
  {
    role: 'SPECIALIST',
    url: '/craft/collections',
    payload: {
      title: 'Testkollektion', description: 'Synthetische Beschreibung für einen Vertragscheck.',
      cardIds: [INQUIRY, SPECIALIST], rights: true, specialistId: OTHER, status: 'approved',
    },
  },
  {
    role: 'SPECIALIST',
    url: '/unikate/listings',
    payload: {
      clientRequestId: INQUIRY, category: 'tische', title: 'Eigener Tisch',
      description: 'Synthetische Beschreibung für den API-Vertrag.', materials: 'Holz',
      dimensions: { widthMm: 1200, heightMm: 750, depthMm: 600 }, priceCents: 12990,
      pieceKind: 'unique', quantityTotal: 1, quantityAvailable: 1, pickup: true, shipping: false, rights: true,
      ownerUserId: OTHER, state: 'approved', sellerId: OTHER,
    },
  },
  {
    role: 'CUSTOMER',
    url: `/inquiries/${INQUIRY}/matches/${SPECIALIST}/messages`,
    payload: { body: 'Synthetische Nachricht für den Vertragstest.', clientMessageId: INQUIRY, senderUserId: OTHER, role: 'ADMIN' },
  },
];

describe('S81 API contracts and mass-assignment boundaries', () => {
  it('rejects security-sensitive extra mutation fields before database access while list-query extras stay ignored', async () => {
    const query = vi.fn(async (_sql: string, _params?: unknown[]) => ({ rows: [], rowCount: 0 }));
    let role: Actor['role'] = 'CUSTOMER';
    const app = Fastify({ logger: false });
    const options = { db: { query } as never, getAuthUser: async () => ({ userId: USER, role }) };
    await app.register(marketplaceRoutes, options);
    await app.register(wishesRoutes, options);
    await app.register(piecesRoutes, options);
    await app.register(craftRoutes, options);
    await app.register(unikateRoutes, options);

    try {
      for (const entry of cases) {
        role = entry.role;
        const response = await app.inject({ method: 'POST', url: entry.url, payload: entry.payload });
        expect(response.statusCode, entry.url).toBe(400);
      }
      expect(query).not.toHaveBeenCalled();

      role = 'CUSTOMER';
      const listed = await app.inject('/inquiries?limit=1&role=ADMIN&userId=22222222-2222-4222-8222-222222222222');
      expect(listed.statusCode).toBe(200);
      expect(listed.json()).toEqual({ items: [], nextCursor: null });
      expect(query).toHaveBeenCalledTimes(1);
      expect(query.mock.calls[0]?.[1]).toEqual([false, true, USER, false, null, null, 2]);
    } finally {
      await app.close();
    }
  });
});
