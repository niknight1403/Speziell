import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import type { DbExecutor } from '../src/billing/entitlementService.js';
import type { LegalEnv } from '../src/legal/config.js';
import { coreRoutes } from '../src/routes/core.js';

const SECRET = 's'.repeat(32);
const NORMALIZED_EMAIL = 'alice.example+tag@example.com';
const LEGAL_ENV: LegalEnv = {
  LEGAL_OPERATOR_NAME: 'S58 synthetische Prüffirma',
  LEGAL_OPERATOR_STREET: 'S58-Testweg 1',
  LEGAL_OPERATOR_POSTAL_CODE: '12345',
  LEGAL_OPERATOR_CITY: 'Testort',
  LEGAL_OPERATOR_COUNTRY: 'Deutschland',
  LEGAL_OPERATOR_EMAIL: 'operator@ci-fixture-renderer.de',
  LEGAL_IMPRINT_APPROVED: 'true',
  LEGAL_IMPRINT_REVIEW_DATE: '2026-01-01',
  LEGAL_IMPRINT_ADDITIONAL: 'Synthetische S58-Konfiguration für lokale Tests.',
  LEGAL_PRIVACY_APPROVED: 'true',
  LEGAL_PRIVACY_REVIEW_DATE: '2026-01-01',
  LEGAL_PRIVACY_BASES: 'Synthetische S58 Rechtsgrundlagen für lokale Tests.',
  LEGAL_PRIVACY_HOSTING: 'Synthetische Hostingangabe für lokale Tests.',
  LEGAL_PRIVACY_RECIPIENTS: 'Synthetische Empfängerangabe für lokale Tests.',
  LEGAL_PRIVACY_TRANSFERS: 'Synthetische Transferangabe für lokale Tests.',
  LEGAL_PRIVACY_RETENTION: 'Synthetische Aufbewahrungsangabe für lokale Tests.',
  LEGAL_PRIVACY_RIGHTS: 'Synthetische Rechteangabe für lokale Tests.',
  LEGAL_PRIVACY_AUTHORITY: 'Synthetische Aufsichtsangabe für lokale Tests.',
  LEGAL_PRIVACY_CONSEQUENCES: 'Synthetische Folgenangabe für lokale Tests.',
  LEGAL_PRIVACY_AUTOMATED: 'Synthetische Automationsangabe für lokale Tests.',
  LEGAL_PRIVACY_PILOT: 'Synthetische Pilotangabe für lokale Tests.',
  PUBLIC_SIGNUP_APPROVED: 'true',
};

function createApp(query: DbExecutor['query']) {
  const app = Fastify({ logger: false });
  const db = { query } as DbExecutor;
  return app.register(coreRoutes, { db, secret: SECRET, legalEnv: LEGAL_ENV }).then(() => app);
}

describe('S58 gemeinsame Account-Identifier-Normalisierung', () => {
  it('gibt Login und Registrierung dieselbe getrimmte, normalisierte E-Mail an die DB', async () => {
    const calls: Array<{ sql: string; email: unknown }> = [];
    const app = await createApp(async (sql, params = []) => {
      calls.push({ sql, email: params[0] });
      return { rows: [], rowCount: 0 };
    });
    try {
      const login = await app.inject({
        method: 'POST', url: '/auth/login',
        payload: { email: ' \u00a0Alice.Example+tag@EXAMPLE.COM\u00a0 ', password: 'synthetic-wrong-password' },
      });
      const register = await app.inject({
        method: 'POST', url: '/auth/register',
        payload: { email: 'alice.example+TAG@example.com', password: 'synthetic-valid-password', role: 'CUSTOMER' },
      });

      expect(login.statusCode).toBe(401);
      expect(login.json()).toEqual({ error: 'INVALID_CREDENTIALS' });
      expect(register.statusCode).toBe(409);
      expect(register.json()).toEqual({ error: 'EMAIL_TAKEN' });
      expect(calls).toHaveLength(2);
      expect(calls.every(({ email }) => email === NORMALIZED_EMAIL)).toBe(true);
      expect(register.body).not.toContain(NORMALIZED_EMAIL);
      expect(register.body).not.toContain('token');
      expect(register.body).not.toContain('userId');
    } finally {
      await app.close();
    }
  });

  it.each([
    'MÜNCHEN@example.com',
    'cafe\u0301@example.com',
    'person@bücher.example',
  ])('weist nicht unterstützte Unicode-Adresse vor jedem DB-Zugriff konsistent in Login und Registrierung ab: %s', async (email) => {
    let databaseCalls = 0;
    const app = await createApp(async () => {
      databaseCalls += 1;
      return { rows: [], rowCount: 0 };
    });
    try {
      const login = await app.inject({ method: 'POST', url: '/auth/login', payload: { email, password: 'synthetic-password' } });
      const register = await app.inject({ method: 'POST', url: '/auth/register', payload: { email, password: 'synthetic-valid-password', role: 'CUSTOMER' } });
      expect(login.statusCode).toBe(400);
      expect(login.json()).toEqual({ error: 'VALIDATION_FAILED' });
      expect(register.statusCode).toBe(400);
      expect(register.json()).toEqual({ error: 'VALIDATION_FAILED' });
      expect(databaseCalls).toBe(0);
    } finally {
      await app.close();
    }
  });
});
