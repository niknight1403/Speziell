import Fastify from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DbExecutor } from '../src/billing/entitlementService.js';
import {
  inquiriesWorkflowRoute,
  type InquiriesWorkflowRouteOptions,
} from '../src/routes/inquiriesWorkflow.js';
import { speziellRoutes } from '../src/routes/speziell.js';

const INQUIRY_ID = '55555555-5555-4555-8555-555555555501';
const NICHE_ID = '33333333-3333-4333-8333-333333333301';
const INVALID_UUID = 'nicht-eine-uuid-123';
const QUOTE_REV='77777777-7777-4777-8777-777777777701';
const CUSTOMER_ID = '11111111-1111-4111-8111-111111111199';
const OTHER_CUSTOMER_ID = '11111111-1111-4111-8111-111111111188';
const SPECIALIST_USER_ID = '11111111-1111-4111-8111-111111111101';
const ADMIN_ID = '11111111-1111-4111-8111-111111111100';
const SPECIALIST_A_ID = '22222222-2222-4222-8222-222222222201';
const SPECIALIST_B_ID = '22222222-2222-4222-8222-222222222202';

type GetAuthUser = InquiriesWorkflowRouteOptions['getAuthUser'];
type AuthUser = Awaited<ReturnType<GetAuthUser>>;

const CUSTOMER: AuthUser = { userId: CUSTOMER_ID, role: 'CUSTOMER' };
const OTHER_CUSTOMER: AuthUser = { userId: OTHER_CUSTOMER_ID, role: 'CUSTOMER' };
const SPECIALIST: AuthUser = { userId: SPECIALIST_USER_ID, role: 'SPECIALIST' };
const ADMIN: AuthUser = { userId: ADMIN_ID, role: 'ADMIN' };

interface DbState {
  status: 'SUBMITTED' | 'MATCHED' | 'QUOTED' | 'BOOKED' | 'COMPLETED' | 'CANCELED';
  inquiryExists?: boolean;
  detailsSaved?: boolean;
  quotedSpecialistIds?: string[];
  matchedSpecialistIds?: string[];
}

function createStrictRouteDb(state: DbState) {
  const queries: Array<{ sql: string; params: unknown[] }> = [];

  const respond = (sql: string, params: unknown[]): unknown[] => {
    if (/^SELECT id, customer_id, (niche_id, )?status, billing_mode_used(?:, EXISTS .*? AS details_saved)? FROM inquiries/.test(sql)) {
      if (state.inquiryExists === false) {
        return [];
      }
      return [
        {
          id: INQUIRY_ID,
          customer_id: CUSTOMER_ID,
          niche_id: NICHE_ID,
          details_saved: state.detailsSaved !== false,
          status: state.status,
          billing_mode_used: 'subscription_slots',
        },
      ];
    }
    if (sql.startsWith('SELECT specialist_id,status,quote_revision,quoted_amount_eur FROM inquiry_matches')) {
      const id = String(params[1]);
      return state.quotedSpecialistIds?.includes(id) ? [{ specialist_id:id,status:'QUOTED',quote_revision:QUOTE_REV,quoted_amount_eur:1200 }] : [];
    }
    if (sql.startsWith('SELECT sp.user_id, im.specialist_id')) {
      return [];
    }
    if (sql.startsWith('WITH params AS')) {
      return (state.matchedSpecialistIds ?? []).map((id) => ({ specialist_id: id }));
    }
    if (
      sql.startsWith('WITH matched AS') ||
      sql.startsWith('UPDATE inquiries SET status = $2')
    ) {
      return [{ id: INQUIRY_ID }];
    }
    throw new Error(`UNEXPECTED_SQL_IN_ROUTE_TEST: ${sql}`);
  };

  const query = vi.fn(async (rawSql: string, params: unknown[] = []) => {
    const sql = rawSql.replace(/\s+/g, ' ').trim();
    queries.push({ sql, params });
    const rows = respond(sql, params);
    return { rowCount: rows.length, rows };
  });

  return { db: { query } as unknown as DbExecutor, queries };
}

async function buildApp(db: DbExecutor, getAuthUser: GetAuthUser) {
  const app = Fastify({ logger: false });
  await app.register(inquiriesWorkflowRoute, { db, getAuthUser });
  await app.ready();
  return app;
}

describe('inquiriesWorkflowRoute (fastify.inject)', () => {
  const apps: Array<Awaited<ReturnType<typeof buildApp>>> = [];

  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
  });

  async function setup(state: DbState, auth: AuthUser | GetAuthUser) {
    const { db, queries } = createStrictRouteDb(state);
    const app = await buildApp(db, typeof auth === 'function' ? auth : async () => auth);
    apps.push(app);

    const post = (
      action: 'match' | 'transition',
      payload: Record<string, unknown>,
      inquiryId = INQUIRY_ID,
    ) =>
      app.inject({
        method: 'POST',
        url: `/inquiries/${inquiryId}/${action}`,
        headers: { authorization: 'Bearer valid-customer-token' },
        payload,
      });

    return { post, queries };
  }

  describe('GET und Fehlerbehandlung', () => {
    const url = `/inquiries/${INQUIRY_ID}`;

    it.each<[string, AuthUser, number]>([
      ['den Auftraggeber', CUSTOMER, 200],
      ['einen fremden Kunden', OTHER_CUSTOMER, 403],
      ['anonyme Aufrufe', null, 401],
    ])('antwortet für %s', async (_label, user, status) => {
      const app = await buildApp(createStrictRouteDb({ status: 'QUOTED' }).db, async () => user);
      apps.push(app);
      const res = await app.inject({ method: 'GET', url });
      expect(res.statusCode).toBe(status);
    });

    it('gibt bei unerwarteten Fehlern keine Details preis', async () => {
      const app = await buildApp(createStrictRouteDb({ status: 'QUOTED' }).db, async () => {
        throw new Error('geheimes Detail');
      });
      apps.push(app);
      const res = await app.inject({ method: 'GET', url });
      expect(res.statusCode).toBe(500);
      expect(res.json()).toEqual({ error: 'INTERNAL_SERVER_ERROR' });
    });

    it('liefert 400 bei unbekannten Feldern', async () => {
      const { post, queries } = await setup({ status: 'BOOKED' }, CUSTOMER);
      const res = await post('transition', { targetStatus: 'COMPLETED', extra: true });
      expect(res.statusCode).toBe(400);
      expect(queries).toHaveLength(0);
    });
  });

  describe('POST /inquiries/:inquiryId/match', () => {
    const location = { customerLat: 52.52, customerLon: 13.405 };

    it('liefert 401 UNAUTHORIZED ohne authentifizierten Nutzer', async () => {
      const { post, queries } = await setup({ status: 'SUBMITTED' }, null);
      const res = await post('match', location);

      expect(res.statusCode).toBe(401);
      expect(res.json()).toEqual({ error: 'UNAUTHORIZED' });
      expect(queries).toHaveLength(0);
    });

    it.each<[string, AuthUser]>([
      ['einen fremden Kunden', OTHER_CUSTOMER],
      ['einen Betrieb', SPECIALIST],
    ])('liefert 403 FORBIDDEN für %s, ohne Betriebsdaten zu laden', async (_label, user) => {
      const { post, queries } = await setup(
        { status: 'SUBMITTED', matchedSpecialistIds: [SPECIALIST_A_ID] },
        user,
      );
      const res = await post('match', location);

      expect(res.statusCode).toBe(403);
      expect(res.json()).toMatchObject({ error: 'FORBIDDEN' });
      expect(res.json()).not.toHaveProperty('matches');
      expect(queries).toHaveLength(1);
    });

    it('verrät Fremden den Status einer abgeschlossenen Anfrage nicht', async () => {
      const { post } = await setup({ status: 'COMPLETED' }, OTHER_CUSTOMER);
      const res = await post('match', location);

      expect(res.statusCode).toBe(403);
      expect(res.json()).toMatchObject({ error: 'FORBIDDEN' });
    });

    it.each<[string, AuthUser]>([
      ['den Auftraggeber', CUSTOMER],
      ['ADMIN', ADMIN],
    ])('liefert 200 und die Treffer für %s', async (_label, user) => {
      const { post, queries } = await setup(
        { status: 'SUBMITTED', matchedSpecialistIds: [SPECIALIST_A_ID, SPECIALIST_B_ID] },
        user,
      );
      const res = await post('match', location);

      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({
        inquiryId: INQUIRY_ID,
        status: 'MATCHED',
        matchedCount: 2,
      });
      expect(queries[1]?.params).toEqual([NICHE_ID, 52.52, 13.405, 15, INQUIRY_ID]);
    });

    it('liefert 400 VALIDATION_FAILED bei ungültigen Koordinaten', async () => {
      const { post, queries } = await setup({ status: 'SUBMITTED' }, CUSTOMER);
      const res = await post('match', { customerLat: 91, customerLon: 13.405 });

      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ error: 'VALIDATION_FAILED' });
      expect(queries).toHaveLength(0);
    });

    it('liefert 404 NOT_FOUND bei unbekannter Anfrage', async () => {
      const { post } = await setup({ status: 'SUBMITTED', inquiryExists: false }, CUSTOMER);
      const res = await post('match', location);

      expect(res.statusCode).toBe(404);
      expect(res.json()).toMatchObject({ error: 'NOT_FOUND' });
    });

    it('liefert 409 INVALID_TRANSITION, wenn die Anfrage bereits gebucht ist', async () => {
      const { post } = await setup({ status: 'BOOKED' }, CUSTOMER);
      const res = await post('match', location);

      expect(res.statusCode).toBe(409);
      expect(res.json()).toMatchObject({ error: 'INVALID_TRANSITION' });
    });
  });

  describe('POST /inquiries/:inquiryId/transition', () => {
    it('liefert 401 UNAUTHORIZED ohne authentifizierten Nutzer', async () => {
      const { post } = await setup({ status: 'QUOTED' }, null);
      const res = await post('transition', {
        targetStatus: 'BOOKED',
        specialistId: SPECIALIST_A_ID,
      });

      expect(res.statusCode).toBe(401);
      expect(res.json()).toEqual({ error: 'UNAUTHORIZED' });
    });

    it('liefert 400 VALIDATION_FAILED bei ungültiger Inquiry-UUID', async () => {
      const { post, queries } = await setup({ status: 'QUOTED' }, CUSTOMER);
      const res = await post('transition', { targetStatus: 'COMPLETED' }, INVALID_UUID);

      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ error: 'VALIDATION_FAILED' });
      expect(queries).toHaveLength(0);
    });

    it('liefert 403 FORBIDDEN, wenn ein fremder Kunde buchen will', async () => {
      const { post } = await setup(
        { status: 'QUOTED', quotedSpecialistIds: [SPECIALIST_A_ID] },
        OTHER_CUSTOMER,
      );
      const res = await post('transition', {
        targetStatus: 'BOOKED',
        specialistId: SPECIALIST_A_ID,
      });

      expect(res.statusCode).toBe(403);
      expect(res.json()).toMatchObject({ error: 'FORBIDDEN' });
    });

    it('liefert 409 NO_VALID_QUOTE bei Buchung eines Betriebs ohne Angebot', async () => {
      const { post } = await setup(
        { status: 'QUOTED', quotedSpecialistIds: [SPECIALIST_A_ID] },
        CUSTOMER,
      );
      const res = await post('transition', {
        targetStatus: 'BOOKED',
        specialistId: SPECIALIST_B_ID,quoteRevision:QUOTE_REV,acceptedAmountEur:1200,
      });

      expect(res.statusCode).toBe(409);
      expect(res.json()).toMatchObject({ error: 'NO_VALID_QUOTE' });
    });

    it('liefert 422 MISSING_QUOTE bei BOOKED ohne specialistId', async () => {
      const { post } = await setup({ status: 'QUOTED' }, CUSTOMER);
      const res = await post('transition', { targetStatus: 'BOOKED' });

      expect(res.statusCode).toBe(422);
      expect(res.json()).toMatchObject({ error: 'MISSING_QUOTE' });
    });

    it('reicht den Authorization-Header weiter und führt BOOKED -> COMPLETED aus', async () => {
      const getAuthUser = vi.fn(async (request: { headers: Record<string, unknown> }) =>
        request.headers.authorization === 'Bearer valid-customer-token' ? CUSTOMER : null,
      );
      const { post, queries } = await setup({ status: 'BOOKED' }, getAuthUser);
      const res = await post('transition', { targetStatus: 'COMPLETED' });

      expect(getAuthUser).toHaveBeenCalledTimes(1);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({
        inquiryId: INQUIRY_ID,
        previousStatus: 'BOOKED',
        status: 'COMPLETED',
      });
      expect(queries[1]?.params).toEqual([INQUIRY_ID, 'COMPLETED', 'BOOKED']);
    });
  });
});

describe('speziellRoutes', () => {
  async function build(user: AuthUser | null) {
    const app = Fastify({ logger: false });
    const db: DbExecutor = { query: async () => { throw new Error('KEIN_DB_ZUGRIFF_ERWARTET'); } };
    await app.register(speziellRoutes, {
      db, getAuthUser: async () => user, webhookSecret: 'whsec_test',
      publicUrl: 'https://s.test', mediaUrl: 'https://m.test', intakeUrl: 'https://s.test/anfrage',
    });
    await app.ready();
    return app;
  }
  it('verlangt Anmeldung, prüft Eingaben, Rollen und Signatur', async () => {
    const anon = await build(null);
    expect((await anon.inject({ method: 'POST', url: `/leads/${INQUIRY_ID}/unlock` })).statusCode).toBe(401);
    expect((await anon.inject({ method: 'POST', url: '/webhooks/stripe', headers: { 'content-type': 'application/json' }, payload: '{}' })).statusCode).toBe(400);
    const customer = await build(CUSTOMER);
    expect((await customer.inject({ method: 'POST', url: `/leads/${INVALID_UUID}/unlock` })).statusCode).toBe(400);
    expect((await customer.inject({ method: 'POST', url: `/leads/${INQUIRY_ID}/unlock` })).statusCode).toBe(403);
    await anon.close();
    await customer.close();
  });
});
