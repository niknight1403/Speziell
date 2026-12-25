import { describe, expect, it } from 'vitest';
import Fastify from 'fastify';
import {coreRoutes} from '../src/routes/core.js';
import { createHmac } from 'node:crypto';
import { createToken, hashPassword, readToken, readSession,readAuthorization,verifyPassword } from '../src/auth/auth.js';
const SECRET='x'.repeat(32),USER='11111111-1111-4111-8111-111111111101';
function signedText(text:string){
  const payload=Buffer.from(text).toString('base64url');
  return payload+'.'+createHmac('sha256',SECRET).update(payload).digest('base64url');
}
const signed=(value:unknown)=>signedText(JSON.stringify(value));
describe('Anmeldung',()=>{
  it('prüft Passwörter',async()=>{
    const stored=await hashPassword('richtiges-passwort');
    expect(await verifyPassword('richtiges-passwort',stored)).toBe(true);
    expect(await verifyPassword('falsches-passwort',stored)).toBe(false);
    expect(await verifyPassword('richtiges-passwort','malformed:hash')).toBe(false);
  });
  it('lehnt abgelaufene, fremde und veränderte Tokens ab',()=>{
    const token=createToken(USER,SECRET,1000);
    expect(readToken(token,SECRET,1001)).toBe(USER);
    expect(readToken(token,SECRET,1000+12*3600)).toBe(null);
    expect(readToken(token,'y'.repeat(32),1001)).toBe(null);
    expect(readToken('a'+token,SECRET,1001)).toBe(null);
  });
  it('bewahrt alte tatsächlich gültige UUID-Token und trennt neue gleichzeitige Anmeldungen',()=>{
    const old=signed({sub:USER,exp:2000});
    expect(readToken(old,SECRET,1000)).toBe(USER);
    const a=createToken(USER,SECRET,1000),b=createToken(USER,SECRET,1000);
    expect(a).not.toBe(b);
    expect(readSession(a,SECRET,1001)?.digest).not.toBe(readSession(b,SECRET,1001)?.digest);
  });
  it.each([
    signedText('not json'),signedText('null'),signedText('[]'),signed({sub:'bad',exp:2000}),signed({sub:USER+'\n',exp:2000}),
    signed({sub:USER,exp:'2000'}),signed({sub:USER,exp:1000}),signed({sub:USER,exp:100000}),
    signed({sub:USER,exp:2000,extra:true}),signed({sub:USER,exp:2000,jti:'bad'}),
    signedText('{"sub":"'+USER+'","sub":"'+USER+'","exp":2000}'),
    signedText('{"exp":2000,"sub":"'+USER+'"}'),signed({sub:USER,exp:2000})+'\n',
    'x'.repeat(513),'a.b.c'
  ])('lehnt ungültige oder nicht kanonische signierte Eingaben geschlossen ab',token=>{
    expect(readSession(token,SECRET,1000)).toBeNull();
  });
  it('meldet fehlgeschlagene persistente Abmeldung ohne interne DB-Details oder Token',async()=>{
    const app=Fastify({logger:false});
    await app.register(coreRoutes,{secret:SECRET,db:{query:async()=>{throw new Error('DB_PRIVATE_ERROR');}}});
    try{
      const token=createToken(USER,SECRET);
      const r=await app.inject({method:'POST',url:'/auth/logout',headers:{authorization:'Bearer '+token}});
      expect(r.statusCode).toBe(503);expect(r.json()).toEqual({error:'SESSION_REVOCATION_UNAVAILABLE'});
      expect(r.body).not.toContain(token);expect(r.body).not.toContain('DB_PRIVATE_ERROR');
      expect(r.headers['cache-control']).toBe('private, no-store');
    }finally{await app.close();}
  });
  it('prüft nur einen tatsächlich passenden Bearer-Header',()=>{
    const token=createToken(USER,SECRET);
    expect(readAuthorization('Bearer '+token,SECRET)?.userId).toBe(USER);
    expect(readAuthorization(['Bearer '+token],SECRET)).toBeNull();
    expect(readAuthorization('Bearer '+token+' ',SECRET)).toBeNull();
    expect(readAuthorization('Token '+token,SECRET)).toBeNull();
  });
});
