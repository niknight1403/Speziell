import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { safeLoggerOptions } from '../src/logger.js';
import { coreRoutes } from '../src/routes/core.js';

const SECRET = 's'.repeat(32);
const MARKERS = [
  'S60_RAW_AUTHORIZATION_MARKER',
  'S60_RAW_COOKIE_MARKER',
  'S60_RAW_PASSWORD_MARKER',
  'S60_RAW_BODY_TOKEN_MARKER',
  'S60_RAW_SET_COOKIE_MARKER',
];

describe('S60 sensible Auth-Daten in Logs und Fehlerantworten', () => {
  it('redigiert synthetische Auth-/Cookie-/Passwort-/Tokenwerte auch bei strukturiertem Request-Logging', async () => {
    const logs: string[] = [];
    const app = Fastify({
      logger: {
        ...safeLoggerOptions(),
        level: 'trace',
        serializers: {
          req: (request) => {
            const data = request as typeof request & { body?: unknown };
            return { headers: data.headers, body: data.body };
          },
          res: (response) => ({ headers: response.headers }),
        },
        stream: { write: (line: string) => { logs.push(line); } },
      },
    });
    app.addHook('preHandler', async (request) => {
      request.log.info({
        req: { headers: request.headers, body: request.body },
        res: { headers: { 'set-cookie': MARKERS[4] } },
      }, 'S60 structured auth log probe');
    });
    await app.register(coreRoutes, {
      secret: SECRET,
      db: { query: async () => ({ rows: [], rowCount: 0 }) },
    });

    try {
      const login = await app.inject({
        method: 'POST',
        url: '/auth/login',
        headers: {
          authorization: `Bearer ${MARKERS[0]}`,
          cookie: `session=${MARKERS[1]}`,
        },
        payload: { email: 'unknown@example.com', password: MARKERS[2] },
      });
      const logout = await app.inject({
        method: 'POST',
        url: '/auth/logout',
        headers: {
          authorization: `Bearer ${MARKERS[0]}`,
          cookie: `session=${MARKERS[1]}`,
        },
        payload: { token: MARKERS[3] },
      });
      const logText = logs.join('');

      expect(login.statusCode).toBe(401);
      expect(login.json()).toEqual({ error: 'INVALID_CREDENTIALS' });
      expect(logout.statusCode).toBe(400);
      expect(logout.json()).toEqual({ error: 'VALIDATION_FAILED' });
      for (const marker of MARKERS) {
        expect(logText).not.toContain(marker);
        expect(login.body).not.toContain(marker);
        expect(logout.body).not.toContain(marker);
      }
      expect(logText).toContain('[redacted]');
    } finally {
      await app.close();
    }
  });
});
