import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import type { DbExecutor } from '../src/billing/entitlementService.js';
import { inquiriesWorkflowRoute } from '../src/routes/inquiriesWorkflow.js';

const INQUIRY_ID = '55555555-5555-4555-8555-555555555501';
const CUSTOMER = { userId: '11111111-1111-4111-8111-111111111199', role: 'CUSTOMER' as const };

async function requestWithDatabaseFailure(code: string) {
  const logs: string[] = [];
  const raw = Object.assign(new Error('DB_PRIVATE_MARKER_MESSAGE'), {
    code,
    query: 'SELECT DB_PRIVATE_MARKER_SQL',
    parameters: ['DB_PRIVATE_MARKER_PARAMETER'],
    detail: 'DB_PRIVATE_MARKER_DETAIL',
  });
  const db = {
    query: async () => { throw raw; },
  } as unknown as DbExecutor;
  const app = Fastify({
    logger: {
      level: 'trace',
      stream: { write: (line: string) => { logs.push(line); } },
    },
  });
  await app.register(inquiriesWorkflowRoute, { db, getAuthUser: async () => CUSTOMER });
  await app.ready();
  try {
    const response = await app.inject({ method: 'GET', url: `/inquiries/${INQUIRY_ID}` });
    return { response, logs: logs.join('') };
  } finally {
    await app.close();
  }
}

describe('sichere API-Fehlerklassifizierung', () => {
  it.each([
    ['23505', 409, 'DATA_CONFLICT', 'Database constraint rejected request'],
    ['ECONNREFUSED', 503, 'DATABASE_UNAVAILABLE', 'Database connection unavailable'],
  ] as const)('begrenzt %s auf eine stabile Antwort und einen statischen Logeintrag', async (code, status, error, logMessage) => {
    const { response, logs } = await requestWithDatabaseFailure(code);
    const body = JSON.stringify(response.json());

    expect(response.statusCode).toBe(status);
    expect(response.json()).toEqual({ error });
    expect(logs).toContain(logMessage);
    for (const marker of ['DB_PRIVATE_MARKER_MESSAGE', 'DB_PRIVATE_MARKER_SQL', 'DB_PRIVATE_MARKER_PARAMETER', 'DB_PRIVATE_MARKER_DETAIL']) {
      expect(body).not.toContain(marker);
      expect(logs).not.toContain(marker);
    }
  });
});
