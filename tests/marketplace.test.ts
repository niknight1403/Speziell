import { createHmac } from 'node:crypto';
import { Writable } from 'node:stream';
import Fastify from 'fastify';
import { maskContacts } from '../src/monetization/rules.js';
import { applyBillingEvent, verifySignature } from '../src/monetization/webhook.js';
import { projectPage } from '../src/showcase/pages.js';
import { ShowcaseService } from '../src/showcase/showcaseService.js';
import { describe, expect, it } from 'vitest';
import type { DbExecutor } from '../src/billing/entitlementService.js';
import { expireStaleInquiries } from '../src/marketplace/expireStaleInquiries.js';
import { MarketplaceService, type Actor } from '../src/marketplace/marketplaceService.js';
import { createRateLimiter } from '../src/marketplace/rateLimiter.js';
import { marketplaceRoutes } from '../src/routes/marketplace.js';

const INQ = '55555555-5555-4555-8555-555555555501';
const SPEC = '22222222-2222-4222-8222-222222222201';
const MSG = '33333333-3333-4333-8333-333333333301';
const customer: Actor = { userId: '11111111-1111-4111-8111-111111111199', role: 'CUSTOMER' };
const owner: Actor = { userId: '11111111-1111-4111-8111-111111111101', role: 'SPECIALIST' };
const stranger: Actor = { userId: '11111111-1111-4111-8111-111111111188', role: 'CUSTOMER' };
const admin: Actor = { userId: '11111111-1111-4111-8111-111111111100', role: 'ADMIN' };
const thread = { inquiry_status: 'QUOTED', customer_id: customer.userId, owner_user_id: owner.userId, match_status: 'QUOTED' };

/** Strikter Mock: jede Query braucht genau die nächste vorbereitete Antwort. */
function scripted(...steps: Array<[string, unknown[]]>) {
  const calls: unknown[][] = [];
  const db: DbExecutor = {
    query: async (sql: string, params?: unknown[]) => {
      const step = steps.shift();
      if (!step || !sql.includes(step[0])) throw new Error(`UNEXPECTED_SQL: ${sql}`);
      calls.push(params ?? []);
      return { rows: step[1] as never[], rowCount: step[1].length };
    },
  };
  return { db, calls };
}

const message = { id: 'm1', inquiry_id: INQ, specialist_id: SPEC, sender_user_id: customer.userId, body: 'Hallo', created_at: 'x' };

describe('Sprints 11-13', () => {
  it('blättert mit Cursor ohne Verlust der Mikrosekunden', async () => {
    const row = { id: INQ, status: 'QUOTED', updated_at: '2026-12-25T09:00:00.123456Z' };
    const { db, calls } = scripted(['FROM inquiries i', [row, row]], ['FROM inquiries i', []]);
    const service = new MarketplaceService(db);
    const first = await service.listInquiries(customer, 1);
    expect(first.items).toHaveLength(1);
    await service.listInquiries(customer, 1, String(first.nextCursor));
    expect(calls[1]?.[4]).toBe(row.updated_at);
    expect(calls[1]?.[5]).toBe(INQ);
  });
  it('lehnt kaputte oder nicht kanonische UTC-Cursor ohne DB-Zugriff ab', async () => {
    const {db,calls}=scripted();const service=new MarketplaceService(db);
    const legacy=Buffer.from(JSON.stringify(['2026-12-25 10:00:00.123456+01',INQ])).toString('base64url');
    const invalidId=Buffer.from(JSON.stringify(['2026-12-25T09:00:00.123456Z','not-a-uuid'])).toString('base64url');
    const padded=Buffer.from(JSON.stringify(['2026-12-25T09:00:00.123456Z',INQ])).toString('base64url')+'=';
    for(const cursor of ['','kaputt',legacy,invalidId,padded,'A'.repeat(301)]){
      await expect(service.listInquiries(customer,5,cursor)).rejects.toMatchObject({code:'BAD_CURSOR'});
    }
    expect(calls).toHaveLength(0);
  });
  it('verbirgt fremde Angebote', async () => {
    const { db } = scripted(['SELECT customer_id', [{ customer_id: customer.userId }]]);
    await expect(new MarketplaceService(db).compareQuotes(INQ, stranger)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
  it('Vergleich liefert keine Plattformgebühr', async () => {
    let seen = '';
    const db: DbExecutor = { query: async (sql: string) => { seen += sql; return { rows: [{ customer_id: customer.userId }] as never[], rowCount: 1 }; } };
    await new MarketplaceService(db).compareQuotes(INQ, customer);
    expect(seen.includes('platform_fee_eur')).toBe(false);
  });
  it('Betrieb lehnt das eigene Match ab', async () => {
    const { db } = scripted(['JOIN inquiry_matches m', [thread]], ["SET status = 'DECLINED'", [{}]]);
    expect(await new MarketplaceService(db).declineMatch(INQ, SPEC, owner)).toMatchObject({ status: 'DECLINED' });
  });
  it('Ablehnen nach Buchung schlägt fehl', async () => {
    const { db } = scripted(['JOIN inquiry_matches m', [thread]], ['FOR UPDATE', []]);
    await expect(new MarketplaceService(db).declineMatch(INQ, SPEC, owner)).rejects.toMatchObject({ code: 'NOT_ALLOWED_NOW' });
  });
});

describe('Sprints 14-19', () => {
  it('Fremde lesen keine Nachrichten', async () => {
    const { db } = scripted(['JOIN inquiry_matches m', [thread]]);
    await expect(new MarketplaceService(db).listMessages(INQ, SPEC, stranger)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
  it('ADMIN liest, schreibt aber nicht', async () => {
    const { db } = scripted(['JOIN inquiry_matches m', [thread]]);
    await expect(new MarketplaceService(db).sendMessage(INQ, SPEC, admin, 'x', MSG)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
  it('keine Nachricht nach Ablehnung', async () => {
    const { db } = scripted(['JOIN inquiry_matches m', [{ ...thread, match_status: 'DECLINED' }]]);
    await expect(new MarketplaceService(db).sendMessage(INQ, SPEC, customer, 'x', MSG)).rejects.toMatchObject({ code: 'NOT_ALLOWED_NOW' });
  });
  it('weist Unicode-Steuer- und Bidi-Zeichen vor jedem Datenbankzugriff ab', async () => {
    const { db, calls } = scripted();
    const service = new MarketplaceService(db);
    for (const body of ['Text\u0000', 'Text\u0085', 'Text\u202e']) {
      await expect(service.sendMessage(INQ, SPEC, customer, body, MSG)).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    }
    expect(calls).toHaveLength(0);
  });
  it('bewahrt erlaubte Zeilenumbrüche und Markup als reinen Nachrichtentext', async () => {
    const body = 'Erste Zeile\n<b>Keine HTML-Ausführung</b>';
    const { db, calls } = scripted(['JOIN inquiry_matches m', [thread]], ['INSERT INTO inquiry_messages', [{ ...message, body }]]);
    const saved = await new MarketplaceService(db).sendMessage(INQ, SPEC, customer, body, MSG);
    expect(calls[1]?.[3]).toBe(body);
    expect(saved.body).toBe(body);
  });
  it('wiederverwendete Nachrichten-ID mit anderem Text wird abgelehnt', async () => {
    const { db } = scripted(['JOIN inquiry_matches m', [thread]], ['INSERT INTO inquiry_messages', [message]]);
    await expect(new MarketplaceService(db).sendMessage(INQ, SPEC, customer, 'Neu', MSG)).rejects.toMatchObject({ code: 'DUPLICATE_MESSAGE_ID' });
  });
  it('lehnt einen kaputten oder fremden Nachrichten-Cursor vor DB-Zugriff ab',async()=>{
    const {db,calls}=scripted();const service=new MarketplaceService(db);
    const foreign=Buffer.from(JSON.stringify(['anderer-thread','12'])).toString('base64url');
    const zero=Buffer.from(JSON.stringify([INQ+':'+SPEC,'0'])).toString('base64url');
    const overflow=Buffer.from(JSON.stringify([INQ+':'+SPEC,'9223372036854775808'])).toString('base64url');
    const padded=Buffer.from(JSON.stringify([INQ+':'+SPEC,'12'])).toString('base64url')+'=';
    for(const cursor of ['','kaputt',foreign,zero,overflow,padded]){
      await expect(service.listMessages(INQ,SPEC,customer,10,cursor)).rejects.toMatchObject({code:'BAD_CURSOR'});
    }
    expect(calls).toHaveLength(0);
  });
  it('bindet Inbox-Cursor an Rolle und Nutzer und verwirft Manipulation vor DB-Zugriff',async()=>{
    const {db,calls}=scripted();const service=new MarketplaceService(db);
    const foreign=Buffer.from(JSON.stringify(['inbox:CUSTOMER:'+stranger.userId,'12'])).toString('base64url');
    await expect(service.inbox(customer,10,'')).rejects.toMatchObject({code:'BAD_CURSOR'});
    await expect(service.inbox(customer,10,foreign)).rejects.toMatchObject({code:'BAD_CURSOR'});
    const overflow=Buffer.from(JSON.stringify(['inbox:CUSTOMER:'+customer.userId,'9223372036854775808'])).toString('base64url');
    await expect(service.inbox(customer,10,overflow)).rejects.toMatchObject({code:'BAD_CURSOR'});
    expect(calls).toHaveLength(0);
  });
  it('verbietet ADMIN einen eigenen Lesemarker und fremden Nutzern den Marker',async()=>{
    await expect(new MarketplaceService(scripted().db).markRead(INQ,SPEC,admin,MSG)).rejects.toMatchObject({code:'FORBIDDEN'});
    const {db}=scripted(['JOIN inquiry_matches m',[thread]]);
    await expect(new MarketplaceService(db).markRead(INQ,SPEC,stranger,MSG)).rejects.toMatchObject({code:'NOT_FOUND'});
  });
  it('Limit sperrt und öffnet nach dem Fenster', () => {
    let time = 0;
    const allow = createRateLimiter(2, 1000, () => time);
    expect([allow('a'), allow('a'), allow('a'), allow('b')]).toEqual([true, true, false, true]);
    time = 1000;
    expect(allow('a')).toBe(true);
  });
  it('Ablauf-Job schreibt ohne apply nichts', async () => {
    let seen = '';
    const db: DbExecutor = { query: async (sql: string) => { seen = sql; return { rows: [{ id: INQ }] as never[], rowCount: 1 }; } };
    expect(await expireStaleInquiries(db)).toEqual({ applied: false, inquiryIds: [INQ] });
    expect(seen.includes('UPDATE')).toBe(false);
    await expireStaleInquiries(db, 30, { apply: true });
    expect(seen.includes("SET status = 'CANCELED'")).toBe(true);
    await expect(expireStaleInquiries(db, 1)).rejects.toMatchObject({ name: 'RangeError' });
  });
  it('S130 verwendet eine feste Test-Uhr für Ablaufgrenze und Zustandsstempel', async () => {
    const fixedNow = new Date('2026-12-31T00:00:00.000Z');
    let seenSql = '';
    let seenParams: unknown[] | undefined;
    const db: DbExecutor = {
      query: async (sql, params) => { seenSql = sql; seenParams = params; return { rows: [{ id: INQ }] as never[], rowCount: 1 }; },
    };
    expect(await expireStaleInquiries(db, 30, { apply: true, now: fixedNow })).toEqual({ applied: true, inquiryIds: [INQ] });
    expect(seenSql).toContain("updated_at = $2::timestamptz WHERE i.status IN ('SUBMITTED', 'MATCHED', 'QUOTED')");
    expect(seenSql).toContain('i.updated_at < $2::timestamptz - make_interval(days => $1::int)');
    expect(seenParams).toEqual([30, fixedNow]);
    await expect(expireStaleInquiries(db, 30, { now: new Date('invalid') })).rejects.toMatchObject({ name: 'RangeError' });
  });
  it('Gebührenbericht nur für ADMIN und centgenau', async () => {
    await expect(new MarketplaceService(scripted().db).platformFees('2026-12', customer)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const { db } = scripted(['WITH done', [{ fee_eur: '0.10' }, { fee_eur: '0.20' }]]);
    expect((await new MarketplaceService(db).platformFees('2026-12', admin)).totalFeeEur).toBe('0.30');
  });
  it('Export fragt nur mit der eigenen Nutzer-ID', async () => {
    const { db, calls } = scripted(['FROM inquiries', []], ['FROM specialist_profiles', []], ['FROM inquiry_matches', []], ['FROM inquiry_messages', []],['FROM inquiry_message_read_markers',[]]);
    await new MarketplaceService(db).exportOwnData(customer);
    expect(calls).toEqual([[customer.userId], [customer.userId], [customer.userId], [customer.userId],[customer.userId]]);
  });
});

describe('Routen und Sprint 20', () => {
  async function call(db: DbExecutor, user: Actor | null, method: 'GET' | 'POST', url: string, payload?: object) {
    const app = Fastify({ logger: false });
    await app.register(marketplaceRoutes, { db, getAuthUser: async () => user });
    const res = await app.inject({ method, url, ...(payload ? { payload } : {}) });
    await app.close();
    return res;
  }
  const url = `/inquiries/${INQ}/matches/${SPEC}/messages`;

  it('401 ohne Anmeldung', async () => {
    expect((await call(scripted().db, null, 'GET', '/me/export')).statusCode).toBe(401);
  });
  it('400 bei leerer Nachricht und falschem Monat', async () => {
    expect((await call(scripted().db, customer, 'POST', url, { body: '  ', clientMessageId: MSG })).statusCode).toBe(400);
    expect((await call(scripted().db, admin, 'GET', '/reports/platform-fees?month=2026-13')).statusCode).toBe(400);
  });
  it('weist leere und nichtkanonisch kodierte Cursor vor jedem DB-Zugriff ab',async()=>{
    const {db,calls}=scripted();
    for(const path of ['/inquiries?cursor=','/messages/inbox?cursor=','/inquiries?cursor=YQ%3D%3D',url+'?cursor=']){
      expect((await call(db,customer,'GET',path)).statusCode,path).toBe(400);
    }
    expect(calls).toHaveLength(0);
  });
  it('weist gefährliches Unicode im Request vor dem DB-Zugriff ab', async () => {
    const { db, calls } = scripted();
    const response = await call(db, customer, 'POST', url, { body: 'Text\u2066vertauscht', clientMessageId: MSG });
    expect(response.statusCode).toBe(400);
    expect(calls).toHaveLength(0);
  });
  it('200 beim Senden', async () => {
    const { db } = scripted(['JOIN inquiry_matches m', [thread]], ['INSERT INTO inquiry_messages', [message]]);
    expect((await call(db, customer, 'POST', url, { body: 'Hallo', clientMessageId: MSG })).statusCode).toBe(200);
  });
  it('500 ohne interne Details, 503 ohne Datenbank', async () => {
    const db: DbExecutor = { query: async () => { throw new Error('geheim'); } };
    const res = await call(db, customer, 'GET', '/me/export');
    expect(res.json()).toEqual({ error: 'INTERNAL_SERVER_ERROR' });
    expect((await call(db, null, 'GET', '/health/ready')).statusCode).toBe(503);
  });

  it('belegt Readiness-Schema und hält Datenbankfehler aus Antwort und Logs heraus', async () => {
    const reachable: DbExecutor = { query: async () => ({ rows: [] }) };
    const ready = await call(reachable, null, 'GET', '/health/ready');
    expect(ready.statusCode).toBe(200);
    expect(ready.headers['cache-control']).toBe('no-store');
    expect(ready.json()).toEqual({ status: 'ok' });

    const logLines: string[] = [];
    const stream = new Writable({
      write(chunk, _encoding, callback) {
        logLines.push(Buffer.from(chunk).toString('utf8'));
        callback();
      },
    });
    const dsnCanary = ['postgres://', 'synthetic:', 'dsn-canary', '@db.invalid/speziell'].join('');
    const tokenCanary = 'synthetic-access-token-canary';
    const authCanary = 'synthetic-auth-secret-canary';
    let failingQueries = 0;
    const failing: DbExecutor = {
      query: async () => { failingQueries += 1; throw new Error(`${dsnCanary} token=${tokenCanary} auth=${authCanary}`); },
    };
    const app = Fastify({ logger: { level: 'error', stream } });
    await app.register(marketplaceRoutes, { db: failing, getAuthUser: async () => null });
    const live = await app.inject({ method: 'GET', url: '/health/live' });
    expect(live.statusCode).toBe(200);
    expect(live.headers['cache-control']).toBe('no-store');
    expect(live.json()).toEqual({ status: 'ok' });
    expect(failingQueries).toBe(0);
    const unavailable = await app.inject({ method: 'GET', url: '/health/ready' });
    expect(unavailable.statusCode).toBe(503);
    expect(unavailable.headers['cache-control']).toBe('no-store');
    expect(unavailable.json()).toEqual({ status: 'unavailable' });
    expect(failingQueries).toBe(1);
    await app.close();

    const logs = logLines.join('');
    expect(logs).toContain('Datenbank nicht erreichbar');
    expect(logs).not.toContain(dsnCanary);
    expect(logs).not.toContain(tokenCanary);
    expect(logs).not.toContain(authCanary);
  });
});

describe('Speziell: Monetarisierung und Schaufenster', () => {
  const secret = 'whsec_test';
  const event = (amount: number) => ({
    id: 'evt_1', livemode:true, type: 'checkout.session.completed',
    data: { object: { id:'cs_live_fixture',mode:'payment',livemode:true,amount_total:amount,payment_status: 'paid', currency: 'eur', amount_subtotal: amount, metadata: { credits: '10', specialist_id: SPEC } } },
  });
  it('maskiert Kontaktdaten, aber keine Daten und Maße', () => {
    const out = maskContacts('Ruf 0171 2345678, +49 (0)30 1234567, a.b@firma.de, www.firma.de');
    expect(out).not.toMatch(/2345678|1234567|firma/);
    expect(maskContacts('Start 05.03.2026, 120 x 80 cm')).toBe('Start 05.03.2026, 120 x 80 cm');
  });
  it('prüft Webhook-Signatur und Alter', () => {
    const sig = createHmac('sha256', secret).update('1000.{}').digest('hex');
    expect(verifySignature('{}', `t=1000,v1=${sig}`, secret, 1000)).toBe(true);
    expect(verifySignature('{"a":1}', `t=1000,v1=${sig}`, secret, 1000)).toBe(false);
    expect(verifySignature('{}', `t=1000,v1=${sig}`, secret, 2000)).toBe(false);
  });
  it('schreibt Credits nur beim passenden Betrag und nur einmal gut', async () => {
    const { db, calls } = scripted(['INSERT INTO billing_events', [{ id: 1 }]], ['INSERT INTO billing_events', []]);
    expect(await applyBillingEvent(db, event(100))).toBe('IGNORED');
    expect(await applyBillingEvent(db, event(4900))).toBe('CREDITED');
    expect(await applyBillingEvent(db, event(4900))).toBe('IGNORED');
    expect(calls).toHaveLength(2);
  });
  it('meldet fehlende Credits mit 402 und sperrt Kontakte ohne Freischaltung', async () => {
    const poor = scripted(['FROM specialist_profiles', [{ id: SPEC }]], ['unlock_lead', [{ result: 'NO_CREDITS' }]]);
    await expect(new ShowcaseService(poor.db).unlock(owner, INQ)).rejects.toMatchObject({ status: 402 });
    const locked = scripted(['FROM specialist_profiles', [{ id: SPEC }]], ['FROM inquiry_details', []]);
    await expect(new ShowcaseService(locked.db).contact(owner, INQ)).rejects.toMatchObject({ code: 'LOCKED' });
  });
  it('verweigert Nachweise, wenn die Datei nicht dem Betrieb gehört', async () => {
    const foreign = scripted(
      ['SELECT id FROM specialist_profiles', [{ id: SPEC }]],
      ['FROM media_files', []],
    );
    await expect(new ShowcaseService(foreign.db).addProof(owner, {
      kind: 'CERTIFICATE', title: 'Nachweis', fileKey: 'foreign.pdf',
    })).rejects.toMatchObject({ status: 400, code: 'INVALID_FILE' });
    expect(foreign.calls).toHaveLength(2);
  });
  it('verweigert Projektbilder fremder Betriebe und PDF-Dateien', async () => {
    const project = {
      tag: 'mikrozement', region: 'koeln', title: 'Treppenhaus', roomType: 'Treppe',
      budgetMinEur: 1000, budgetMaxEur: 2000, durationDays: 5,
      beforeKey: 'own.jpg', afterKey: 'foreign.jpg',
    };
    const foreign = scripted(
      ['SELECT id FROM specialist_profiles', [{ id: SPEC }]],
      ['FROM media_files', [{ key: 'own.jpg' }]],
    );
    await expect(new ShowcaseService(foreign.db).addProject(owner, project))
      .rejects.toMatchObject({ status: 400, code: 'INVALID_FILE' });

    const pdf = scripted(
      ['SELECT id FROM specialist_profiles', [{ id: SPEC }]],
      ['FROM media_files', [{ key: 'after.jpg' }]],
    );
    await expect(new ShowcaseService(pdf.db).addProject(owner, {
      ...project, beforeKey: 'document.pdf', afterKey: 'after.jpg',
    })).rejects.toMatchObject({ status: 400, code: 'INVALID_FILE' });
    expect(foreign.calls).toHaveLength(2);
    expect(pdf.calls).toHaveLength(2);
  });
  it('erzeugt SEO-Seiten erst ab drei Projekten', async () => {
    const { db } = scripted(['FROM showcase_projects', [{}, {}]]);
    await expect(new ShowcaseService(db).seoProjects('mikrozement', 'koeln')).rejects.toMatchObject({ status: 404 });
  });
  it('escaped Nutzertexte in Projekt-Cards', () => {
    const html = projectPage(
      { id: 'p', specialist_id: SPEC, company_name: '<script>x</script>', tag: 'mikrozement', region: 'koeln', title: '"><img>',
        room_type: 'Flur', budget_min_eur: 1, budget_max_eur: 2, duration_days: 3, before_key: 'a.jpg', after_key: 'b.jpg', boosted: true },
      { publicUrl: 'https://s.test', mediaUrl: 'https://m.test', intakeUrl: 'https://s.test/anfrage' });
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('"><img>');
    expect(html).toContain('Anzeige');
  });
  it('maskiert alte Kontaktnachrichten auch nach Freischaltung bzw. angenommener Quote ohne Freigabe', async () => {
    const raw={...message,body:'Test Name test@example.invalid 0123456789'};
    for(const state of [{unlocked:true},{match_status:'ACCEPTED'}]) {
      const {db}=scripted(['FROM inquiries i',[{...thread,...state,contact_name:'Test Name',contact_granted:false}]],['FROM inquiry_messages',[raw]],['LEFT JOIN inquiry_message_read_markers',[{unread_count:'1',last_read_message_id:null}]]);
      const result=await new MarketplaceService(db).listMessages(INQ,SPEC,owner);
      expect(result.messages[0]?.body).not.toMatch(/Test Name|example.invalid|0123456789/);
    }
  });
  it('maskiert Nachrichten vor der Freischaltung', async () => {
    const stored = { ...message, body: '[Nummer verborgen]' };
    const { db, calls } = scripted(['FROM inquiries i', [thread]], ['INSERT INTO inquiry_messages', [stored]]);
    await new MarketplaceService(db).sendMessage(INQ, SPEC, customer, '0171 2345678', MSG);
    expect(calls[1]?.[3]).toBe('[Nummer verborgen]');
  });
});
