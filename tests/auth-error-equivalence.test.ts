import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { hashPassword } from '../src/auth/auth.js';
import type { DbExecutor } from '../src/billing/entitlementService.js';
import type { LegalEnv } from '../src/legal/config.js';
import { coreRoutes } from '../src/routes/core.js';

const SECRET = 's'.repeat(32);
const USER_ID = '11111111-1111-4111-8111-111111111101';
const LEGAL_ENV: LegalEnv = {
  LEGAL_OPERATOR_NAME: 'S59 synthetische Prüffirma',
  LEGAL_OPERATOR_STREET: 'S59-Testweg 1',
  LEGAL_OPERATOR_POSTAL_CODE: '12345',
  LEGAL_OPERATOR_CITY: 'Testort',
  LEGAL_OPERATOR_COUNTRY: 'Deutschland',
  LEGAL_OPERATOR_EMAIL: 'operator@ci-fixture-renderer.de',
  LEGAL_IMPRINT_APPROVED: 'true',
  LEGAL_IMPRINT_REVIEW_DATE: '2026-01-01',
  LEGAL_IMPRINT_ADDITIONAL: 'Synthetische S59-Konfiguration für lokale Tests.',
  LEGAL_PRIVACY_APPROVED: 'true',
  LEGAL_PRIVACY_REVIEW_DATE: '2026-01-01',
  LEGAL_PRIVACY_BASES: 'Synthetische S59 Rechtsgrundlagen für lokale Tests.',
  LEGAL_PRIVACY_HOSTING: 'Synthetische Hostingangabe für lokale Tests.',
  LEGAL_PRIVACY_RECIPIENTS: 'Synthetische Empfängerangabe für lokale Tests.',
  LEGAL_PRIVACY_TRANSFERS: 'Synthetische Transferangabe für lokale Tests.',
  LEGAL_PRIVACY_RETENTION: 'Synthetische Aufbewahrungsangabe für lokale Tests.',
  LEGAL_PRIVACY_RIGHTS: 'Synthetische Rechteangabe für lokale Tests.',
  LEGAL_PRIVACY_AUTHORITY: 'Synthetische Aufsichtsangabe für lokale Tests.',
  LEGAL_PRIVACY_CONSEQUENCES: 'Synthetische Folgenangabe für lokale Tests.',
  LEGAL_PRIVACY_AUTOMATED: 'Synthetische Automationsangabe für lokale Tests.',
  LEGAL_PRIVACY_PILOT: 'Synthetische Pilotangabe für lokale Tests.',
  PUBLIC_SIGNUP_APPROVED: 'false',
};

describe('S59 nicht unterscheidbare Auth-Fehlerantworten', () => {
  it('vereinheitlicht unbekanntes Konto und falsches Passwort; geschlossene Registrierung ändert keine Konten', async () => {
    const existing = {
      id: USER_ID,
      password_hash: await hashPassword('synthetic-correct-password'),
    };
    const accounts = new Map([[ 'known@example.com', existing ]]);
    const databaseStatements: string[] = [];
    const db = {
      query: async (sql: string, params: unknown[] = []) => {
        databaseStatements.push(sql);
        if (sql.startsWith('SELECT id, password_hash FROM users')) {
          const account = accounts.get(String(params[0]));
          return { rows: account ? [account] : [], rowCount: account ? 1 : 0 };
        }
        if (sql.startsWith('INSERT INTO users')) {
          const email = String(params[0]);
          if (accounts.has(email)) return { rows: [], rowCount: 0 };
          return { rows: [], rowCount: 0 };
        }
        return { rows: [], rowCount: 0 };
      },
    } as unknown as DbExecutor;
    const app = Fastify({ logger: false });
    await app.register(coreRoutes, { db, secret: SECRET, legalEnv: LEGAL_ENV });
    const accountCount = accounts.size;

    try {
      const unknown = await app.inject({
        method: 'POST', url: '/auth/login',
        payload: { email: 'unknown@example.com', password: 'synthetic-wrong-password' },
      });
      const wrongPassword = await app.inject({
        method: 'POST', url: '/auth/login',
        payload: { email: 'known@example.com', password: 'synthetic-wrong-password' },
      });
      const registrationClosed = await app.inject({
        method: 'POST', url: '/auth/register',
        payload: { email: 'new@example.com', password: 'synthetic-new-account-password', role: 'CUSTOMER' },
      });

      expect(unknown.statusCode).toBe(401);
      expect(wrongPassword.statusCode).toBe(unknown.statusCode);
      expect(unknown.json()).toEqual({ error: 'INVALID_CREDENTIALS' });
      expect(wrongPassword.json()).toEqual(unknown.json());
      expect(unknown.headers['cache-control']).toBe('private, no-store');
      expect(wrongPassword.headers['cache-control']).toBe(unknown.headers['cache-control']);
      expect(registrationClosed.statusCode).toBe(503);
      expect(registrationClosed.json()).toEqual({ error: 'PUBLIC_SIGNUP_CLOSED' });
      expect(registrationClosed.body).not.toContain('known@example.com');
      expect(registrationClosed.body).not.toContain(USER_ID);
      expect(registrationClosed.body).not.toContain('token');
      expect(accounts.size).toBe(accountCount);
      expect(databaseStatements.filter((sql) => sql.startsWith('SELECT id, password_hash FROM users'))).toHaveLength(2);
      expect(databaseStatements.some((sql) => sql.startsWith('INSERT INTO users'))).toBe(false);
    } finally {
      await app.close();
    }
  });
});
