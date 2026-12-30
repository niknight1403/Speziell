import Fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import type { Actor } from '../src/marketplace/marketplaceService.js';
import { wishesRoutes } from '../src/routes/wishes.js';
import { piecesRoutes } from '../src/routes/pieces.js';
import { marketplaceRoutes } from '../src/routes/marketplace.js';
import { craftRoutes } from '../src/routes/craft.js';
import { unikateRoutes } from '../src/routes/unikate.js';

const USER = '11111111-1111-4111-8111-111111111111';
const SPECIALIST = '22222222-2222-4222-8222-222222222222';
const INQUIRY = '33333333-3333-4333-8333-333333333333';
const CUSTOMER: Actor = { userId: USER, role: 'CUSTOMER' };
const syntheticLegal = {
  LEGAL_IMPRINT_APPROVED: 'true',
  LEGAL_IMPRINT_REVIEW_DATE: '2026-12-29',
  LEGAL_OPERATOR_NAME: 'Synthetic pagination fixture',
  LEGAL_OPERATOR_STREET: 'Synthetic fixture street 1',
  LEGAL_OPERATOR_POSTAL_CODE: '52525',
  LEGAL_OPERATOR_CITY: 'Synthetic City',
  LEGAL_OPERATOR_COUNTRY: 'Germany',
  LEGAL_OPERATOR_EMAIL: 'pagination@fixture.example.de',
  LEGAL_PRIVACY_APPROVED: 'true',
  LEGAL_PRIVACY_REVIEW_DATE: '2026-12-29',
  LEGAL_PRIVACY_BASES: 'Synthetic legal basis for pagination tests',
  LEGAL_PRIVACY_HOSTING: 'Synthetic hosting description for pagination tests',
  LEGAL_PRIVACY_RECIPIENTS: 'Synthetic recipients description for pagination tests',
  LEGAL_PRIVACY_TRANSFERS: 'Synthetic transfers description for pagination tests',
  LEGAL_PRIVACY_RETENTION: 'Synthetic retention description for pagination tests',
  LEGAL_PRIVACY_RIGHTS: 'Synthetic rights description for pagination tests',
  LEGAL_PRIVACY_AUTHORITY: 'Synthetic authority description for pagination tests',
  LEGAL_PRIVACY_CONSEQUENCES: 'Synthetic consequences for pagination tests only',
  LEGAL_PRIVACY_AUTOMATED: 'Synthetic automated decisions for pagination tests',
  LEGAL_PRIVACY_PILOT: 'Synthetic private test pilot description only',
  PUBLIC_SIGNUP_APPROVED: 'true',
} as const;

const restoreEnv = (keys: readonly string[], previous: Map<string, string | undefined>) => {
  for (const key of keys) {
    const value = previous.get(key);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
};

describe('S78 bounded list pagination', () => {
  it('rejects invalid limits before database access and keeps valid boundary pages empty and stable', async () => {
    const envKeys = Object.keys(syntheticLegal);
    const previous = new Map(envKeys.map((key) => [key, process.env[key]]));
    for (const [key, value] of Object.entries(syntheticLegal)) process.env[key] = value;

    const query = vi.fn(async (sql: string) => {
      if (sql.includes('JOIN inquiry_matches m ON m.inquiry_id = i.id AND m.specialist_id = $2')) {
        return { rows: [{ inquiry_status: 'QUOTED', customer_id: USER, owner_user_id: SPECIALIST,
          match_status: 'QUOTED', unlocked: false, contact_granted: false,
          contact_name: null, contact_email: null, contact_phone: null }], rowCount: 1 };
      }
      if (sql.includes('SELECT (SELECT count(*)::text')) {
        return { rows: [{ unread_count: '0', last_read_message_id: null }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });
    const app = Fastify({ logger: false });
    const options = { db: { query } as never, getAuthUser: async () => CUSTOMER };
    await app.register(wishesRoutes, options);
    await app.register(piecesRoutes, options);
    await app.register(marketplaceRoutes, options);
    await app.register(craftRoutes, options);
    await app.register(unikateRoutes, options);

    const invalidQueries = [
      ...['-1', '1000001', 'abc', '1.5'].flatMap((value) => [
        `/wishes?offset=${value}`,
        `/discover?offset=${value}`,
      ]),
      ...['-1', '101', 'abc', '1.5'].flatMap((value) => [
        `/inquiries?limit=${value}`,
        `/messages/inbox?limit=${value}`,
      ]),
      ...['-1', '201', 'abc', '1.5'].map((value) =>
        `/inquiries/${INQUIRY}/matches/${SPECIALIST}/messages?limit=${value}`),
      ...['-1', '0', '25', 'abc', '1.5'].map((value) => `/craft/cards?limit=${value}`),
      ...['-1', '0', '25', 'abc', '1.5'].map((value) => `/unikate/catalog?limit=${value}`),
    ];

    try {
      const callsBeforeInvalid = query.mock.calls.length;
      for (const url of invalidQueries) {
        const response = await app.inject({ method: 'GET', url });
        expect(response.statusCode, url).toBe(400);
        expect(response.json(), url).toMatchObject({ error: 'VALIDATION_FAILED' });
      }
      expect(query.mock.calls.length).toBe(callsBeforeInvalid);

      const emptyPages: Array<[string, unknown]> = [
        ['/wishes?offset=0', { items: [], more: false }],
        ['/wishes?offset=1000000', { items: [], more: false }],
        ['/discover?offset=0', { items: [], more: false }],
        ['/discover?offset=1000000', { items: [], more: false }],
        ['/inquiries?limit=1', { items: [], nextCursor: null }],
        ['/inquiries?limit=100', { items: [], nextCursor: null }],
        ['/messages/inbox?limit=1', { items: [], nextCursor: null }],
        ['/messages/inbox?limit=100', { items: [], nextCursor: null }],
        [`/inquiries/${INQUIRY}/matches/${SPECIALIST}/messages?limit=1`,
          { messages: [], nextCursor: null, unreadCount: 0, lastReadMessageId: null }],
        [`/inquiries/${INQUIRY}/matches/${SPECIALIST}/messages?limit=200`,
          { messages: [], nextCursor: null, unreadCount: 0, lastReadMessageId: null }],
        ['/craft/cards?limit=1', { cards: [], nextCursor: null }],
        ['/craft/cards?limit=24', { cards: [], nextCursor: null }],
        ['/unikate/catalog?limit=1', { listings: [], more: false, nextCursor: null }],
        ['/unikate/catalog?limit=24', { listings: [], more: false, nextCursor: null }],
      ];
      for (const [url, expected] of emptyPages) {
        const response = await app.inject({ method: 'GET', url });
        expect(response.statusCode, url).toBe(200);
        expect(response.json(), url).toEqual(expected);
      }
    } finally {
      await app.close();
      restoreEnv(envKeys, previous);
    }
  });
});
