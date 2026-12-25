import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { gunzipSync, brotliDecompressSync } from 'node:zlib';
import { readFile } from 'node:fs/promises';
import { chooseEncoding } from '../src/routes/staticFile.js';
import { trustedProxyCidrs } from '../src/routes/trustedProxy.js';
import { coreRoutes } from '../src/routes/core.js';
import { webRoutes } from '../src/routes/web.js';
import { createRateLimiter } from '../src/marketplace/rateLimiter.js';
import type { DbExecutor } from '../src/billing/entitlementService.js';

const db: DbExecutor = { query: async () => ({ rows: [], rowCount: 0 }) };

describe('Produktionshärtung', () => {
  it('respects compression q=0 and unsupported identity', () => {
    expect(chooseEncoding('br;q=0,gzip')).toBe('gzip');
    expect(chooseEncoding('gzip;q=0,br;q=0')).toBe('identity');
    expect(chooseEncoding('identity;q=0,*;q=0')).toBeNull();
    expect(chooseEncoding('gzip;q=1,br;q=0.5')).toBe('gzip');
    expect(chooseEncoding('')).toBe('identity');
  });
  it('serves actual compressed bytes and variant-specific ETags', async () => {
    const app = Fastify();
    await app.register(webRoutes, { db, getAuthUser: async () => null, publicDir: 'public' });
    try {
      const raw = await readFile('public/app.js');
      const gz = await app.inject({url:'/app.js',headers:{'accept-encoding':'gzip, br;q=0'}});
      const br = await app.inject({url:'/app.js',headers:{'accept-encoding':'br'}});
      expect(gz.headers['content-encoding']).toBe('gzip');
      expect(br.headers['content-encoding']).toBe('br');
      expect(gunzipSync(gz.rawPayload)).toEqual(raw);
      expect(brotliDecompressSync(br.rawPayload)).toEqual(raw);
      expect(gz.headers.etag).not.toBe(br.headers.etag);
      expect((await app.inject({url:'/app.js',headers:{'accept-encoding':'gzip','if-none-match':`W/${gz.headers.etag}`}})).statusCode).toBe(304);
      expect((await app.inject({url:'/app.js',headers:{'accept-encoding':'identity;q=0,*;q=0'}})).statusCode).toBe(406);
    } finally { await app.close(); }
  });
  it('rejects spoofed proxy headers and rate limits a single client', async () => {
    const app = Fastify({trustProxy:trustedProxyCidrs(undefined)});
    await app.register(coreRoutes,{db,secret:'x'.repeat(32)});
    try {
      for(let i=0;i<11;i++) {
        const r=await app.inject({method:'POST',url:'/auth/login',remoteAddress:'203.0.113.1',headers:{'x-forwarded-for':`198.51.100.${i}`,'x-real-ip':`198.51.100.${i}`},payload:{email:'test@example.invalid',password:'incorrect'}});
        expect(r.statusCode).toBe(i===10?429:401);
      }
    } finally {await app.close();}
  });
  it('trusts only explicit valid CIDRs and caps unknown keys', () => {
    expect(trustedProxyCidrs('127.0.0.1,10.0.0.0/8')).toEqual(['127.0.0.1','10.0.0.0/8']);
    for (const bad of ['true','*','0.0.0.0/0','::/0','10.0.0.1/99','127.0.0.1,']) expect(()=>trustedProxyCidrs(bad)).toThrow();
    let t=0; const allow=createRateLimiter(2,1000,()=>t);
    for(let i=0;i<10_000;i++) expect(allow(String(i))).toBe(true);
    expect(allow('overflow')).toBe(false); expect(allow('1')).toBe(true); expect(allow('1')).toBe(false);
    t=1000; expect(allow('overflow')).toBe(true);
  });
});
