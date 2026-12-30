import { encode,decode } from 'jpeg-js';
import Fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import { studioRoutes } from '../src/routes/studio.js';
import { checkFile, cleanJpeg } from '../src/studio/fileCheck.js';
import { StudioService } from '../src/studio/studioService.js';

const seg = (marker: number, data: string) => {
  const body = Buffer.from(data, 'latin1');
  return Buffer.concat([Buffer.from([0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 255]), body]);
};
const SOI = Buffer.from([0xff, 0xd8]);
const EOI = Buffer.from([0xff, 0xd9]);
const scan = Buffer.concat([seg(0xda, 'kopf'), Buffer.from([1, 2, 0xff, 0x00, 3, 0xff, 0xd0, 4])]);
const jpeg = Buffer.concat([SOI, seg(0xe0, 'JFIF'), seg(0xe1, 'Exif GPS-GEHEIM'), seg(0xfe, 'KOMMENTAR'), seg(0xdb, 'tabelle'), scan, EOI, Buffer.from('ANHANG')]);
// Unit tests use the same real decoder; integration exercises the bounded worker.
vi.mock('../src/studio/validateUpload.js',()=>({validateUpload:async(input:Buffer)=>checkFile(input)}));
const genuineBase=Buffer.from(encode({width:8,height:8,data:Buffer.alloc(8*8*4,120)},85).data);
const genuine=Buffer.concat([SOI,seg(0xe1,'Exif GPS-GEHEIM'),genuineBase.subarray(2),Buffer.from('ANHANG')]);
const FRAME_MARKERS=new Set([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf]);
function frameMarkerOffset(input:Buffer){for(let i=2;i+1<input.length;i++)if(input[i]===0xff&&FRAME_MARKERS.has(input[i+1]!))return i;throw new Error('synthetic JPEG frame marker missing');}
function withFrameDimensions(input:Buffer,width:number,height:number){const out=Buffer.from(input),offset=frameMarkerOffset(out);out.writeUInt16BE(height,offset+5);out.writeUInt16BE(width,offset+7);return out;}
const KEY = '11111111-1111-4111-8111-111111111111.jpg';
const USER = '22222222-2222-4222-8222-222222222222';

async function setup(role: string | null, rowsFor: (sql: string) => unknown[]) {
  const query = vi.fn(async (sql: string, _params?: unknown[]) => ({ rows: rowsFor(sql) }));
  const app = Fastify();
  await app.register(studioRoutes, { db: { query } as never, getAuthUser: async () => (role ? { userId: USER, role } as never : null) });
  await app.ready();
  return { app, query };
}
const post = (app: any, payload: Buffer, extraHeaders: Record<string, string> = {}) => app.inject({ method: 'POST', url: '/media', headers: { 'content-type': 'image/jpeg', ...extraHeaders }, payload });

describe('Dateiprüfung', () => {
  it('entfernt GPS, Kommentare und angehängte Daten, behält aber das Bild', () => {
    const out = cleanJpeg(jpeg)!;
    const text = out.toString('latin1');
    for (const secret of ['GEHEIM', 'KOMMENTAR', 'ANHANG']) expect(text.includes(secret)).toBe(false);
    expect(out.equals(Buffer.concat([SOI, seg(0xe0, 'JFIF'), seg(0xdb, 'tabelle'), scan, EOI]))).toBe(true);
  });
  it('lehnt abgeschnittene und fremde Dateien ab', () => {
    expect(checkFile(jpeg.subarray(0, 40))).toBe(null);
    expect(checkFile(jpeg)).toBe(null);
    const real=checkFile(genuine)!;expect(decode(real.data).width).toBe(8);expect(real.data.includes('GEHEIM')).toBe(false);
    expect(checkFile(Buffer.from('<svg onload=alert(1)>'))).toBe(null);
    expect(checkFile(Buffer.alloc(0))).toBe(null);
    expect(checkFile(Buffer.from('%PDF-1.7\nx'))!.ext).toBe('pdf');
  });
  it('weist abgeschnittene Marker, ungültige Frame-Längen und übergroße Dimensionen vor dem Decode ab',()=>{
    const eoi=genuine.indexOf(EOI);expect(eoi).toBeGreaterThan(0);
    for(let end=2;end<eoi+2;end++)expect(checkFile(genuine.subarray(0,end))).toBeNull();
    expect(checkFile(Buffer.concat([SOI,Buffer.from([0xff])]))).toBeNull();
    expect(checkFile(Buffer.concat([SOI,Buffer.from([0xff,0xe0,0x00,0x10,0x00])]))).toBeNull();
    const badLength=Buffer.from(genuine);badLength.writeUInt16BE(9,frameMarkerOffset(badLength)+2);
    expect(checkFile(badLength)).toBeNull();
    expect(checkFile(withFrameDimensions(genuine,0,8))).toBeNull();
    expect(checkFile(withFrameDimensions(genuine,2001,8))).toBeNull();
    expect(checkFile(withFrameDimensions(genuine,8,2001))).toBeNull();
  });
  it('prüft PDF-Headerform, ohne den Dokumentinhalt als PDF zu validieren',()=>{
    const headerOnly=Buffer.from('%PDF-1.7\nkein echter PDF-Inhalt');
    const accepted=checkFile(headerOnly);
    expect(accepted).toMatchObject({mime:'application/pdf',ext:'pdf'});
    expect(accepted?.data.equals(headerOnly)).toBe(true);
    for(const fake of ['%PDF-','%PDF-1.x\nFake','%PDF-1.7 Fake','%PDF-not-a-document\n'])expect(checkFile(Buffer.from(fake))).toBeNull();
  });
});

describe('Studio-Endpunkte', () => {
  it('speichert ein bereinigtes Foto', async () => {
    const { app, query } = await setup('SPECIALIST', (sql) => {
      if (sql.includes('FROM users')) return [{ id: USER }];
      if (sql.includes('count(*)')) return [{ count: 0 }];
      if (sql.includes('INSERT INTO media_files')) return [{ key: KEY }];
      return [];
    });
    const res = await post(app, genuine, { 'content-disposition': 'attachment; filename="spoof.pdf"' });
    expect(res.statusCode).toBe(201);
    expect(res.json().fileKey).toMatch(/^[0-9a-f-]{36}\.jpg$/);
    const insert = (query.mock?.calls ?? (query as any).calls).find(([sql]: [string]) => sql.includes('INSERT INTO media_files'));
    const data = insert[1][3] as Buffer;
    expect(data.toString('latin1').includes('GEHEIM')).toBe(false);
  });
  it.each([[null, 401], ['CUSTOMER', 403]])('Upload als %s ergibt %s', async (role: string | null, status: number) => {
    const { app } = await setup(role, () => []);
    expect((await post(app, jpeg)).statusCode).toBe(status);
  });
  it('meldet ungültige Dateien und das Dateilimit', async () => {
    const { app } = await setup('SPECIALIST', (sql) => {
      if (sql.includes('FROM users')) return [{ id: USER }];
      if (sql.includes('count(*)')) return [{ count: 100 }];
      return [];
    });
    expect((await post(app, Buffer.from('kein bild'))).statusCode).toBe(400);
    const full = await post(app, jpeg);
    expect(full.statusCode).toBe(409);
    expect(full.json()).toEqual({ error: 'FILE_LIMIT' });
  });
  it('weist Content-Type-Spoofing und abweichende deklarierte Länge vor dem INSERT ab', async () => {
    const { app, query } = await setup('SPECIALIST', (sql) => {
      if (sql.includes('FROM users')) return [{ id: USER }];
      if (sql.includes('count(*)')) return [{ count: 0 }];
      return [];
    });
    const spoofed = await post(app, genuine, { 'content-type': 'application/pdf' });
    expect(spoofed.statusCode).toBe(400);
    expect(spoofed.json()).toEqual({ error: 'INVALID_FILE' });
    expect(query.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO media_files'))).toBe(false);

    const lengthQuery = vi.fn(async () => ({ rows: [], rowCount: 0 }));
    const service = new StudioService({ query: lengthQuery } as never);
    await expect(service.upload({ userId: USER, role: 'SPECIALIST' }, genuine, 'image/jpeg', String(genuine.length + 1)))
      .rejects.toMatchObject({ code: 'INVALID_FILE' });
    expect(lengthQuery).not.toHaveBeenCalled();
    await app.close();
  });
  it('verrät nicht, ob eine gesperrte Datei existiert', async () => {
    const { app } = await setup(null, () => []);
    expect((await app.inject({ method: 'GET', url: `/media/${KEY}` })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/media/geheim.txt' })).statusCode).toBe(400);
  });
  it('liefert private Downloads mit festem Dateinamen und weist injizierte MIME-Werte ab', async () => {
    const bytes = Buffer.from('%PDF-1.7 synthetic');
    const { app } = await setup('CUSTOMER', () => [{ mime: 'application/pdf', data: bytes }]);
    const response = await app.inject({ method: 'GET', url: `/media/${KEY}` });
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-disposition']).toBe('attachment; filename="speziell-dokument.pdf"');
    expect(response.headers['content-disposition']).not.toMatch(/[\r\n]/);
    expect(response.headers['cache-control']).toBe('private, no-store');
    expect(response.body).toBe(bytes.toString());
    await app.close();

    const invalid = await setup('CUSTOMER', () => [{ mime: 'application/pdf\r\nX-Injected: yes', data: bytes }]);
    const rejected = await invalid.app.inject({ method: 'GET', url: `/media/${KEY}` });
    expect(rejected.statusCode).toBe(500);
    expect(rejected.headers['content-disposition']).toBeUndefined();
    expect(rejected.headers['x-injected']).toBeUndefined();
    expect(rejected.headers['cache-control']).toBe('private, no-store');
    await invalid.app.close();
  });
  it('lässt nur Admins an die Prüfliste', async () => {
    const { app } = await setup('CUSTOMER', () => []);
    expect((await app.inject({ method: 'GET', url: '/studio/admin' })).statusCode).toBe(403);
  });
  it('verlangt vor dem Studio ein Betriebsprofil', async () => {
    const { app } = await setup('SPECIALIST', () => []);
    const res = await app.inject({ method: 'GET', url: '/studio/overview' });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: 'PROFILE_MISSING' });
  });
  it('löscht beim Entfernen eines Projekts auch dessen Fotos', async () => {
    const { app, query } = await setup('SPECIALIST', (sql) => sql.startsWith('DELETE FROM showcase') ? [{ before_key: 'a', after_key: 'b' }] : [{ id: 's' }]);
    const res = await app.inject({ method: 'DELETE', url: `/studio/projects/${USER}` });
    expect(res.statusCode).toBe(200);
    const calls = query.mock?.calls ?? (query as any).calls;
    expect(calls[2][1]).toEqual([['a', 'b'], USER]);
  });
});
