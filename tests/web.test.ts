import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { webRoutes } from '../src/routes/web.js';

const db = { query: async () => ({ rows: [] }) } as never;

describe('Weboberfläche', () => {
  it('liefert Startseite und Skript aus', async () => {
    const app = Fastify();
    await app.register(webRoutes, { db, getAuthUser: async () => null, publicDir: 'public' });
    for (const url of ['/', '/anfrage', '/app.js', '/locale-format.js', '/style.css']) {
      expect((await app.inject({ method: 'GET', url })).statusCode).toBe(200);
    }
    await app.close();
  });

  it('verlangt für /me eine Anmeldung', async () => {
    const app = Fastify();
    await app.register(webRoutes, { db, getAuthUser: async () => null, publicDir: 'public' });
    expect((await app.inject({ method: 'GET', url: '/me' })).statusCode).toBe(401);
    await app.close();
  });
});
