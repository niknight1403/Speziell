import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { readLegalConfig, legalStatus, legalRevision, publicSignupAllowed } from '../src/legal/config.js';
import { imprintPage, privacyPage } from '../src/legal/pages.js';
import { webRoutes } from '../src/routes/web.js';
import { studioRoutes } from '../src/routes/studio.js';
import { seoPage } from '../src/showcase/pages.js';

// Synthetic values, exclusively for local/CI renderer tests. No real operator data.
const synthetic = () => ({
  LEGAL_OPERATOR_NAME: 'Fiktive CI-Prüffirma & Co.',
  LEGAL_OPERATOR_STREET: 'CI-Testweg 123',
  LEGAL_OPERATOR_POSTAL_CODE: '12345',
  LEGAL_OPERATOR_CITY: 'Testort',
  LEGAL_OPERATOR_COUNTRY: 'Deutschland',
  LEGAL_OPERATOR_EMAIL: 'operator-'+Math.random().toString(36).slice(2)+'@ci-fixture-renderer.de',
  LEGAL_IMPRINT_APPROVED: 'true',
  PUBLIC_SIGNUP_APPROVED: 'true',
  LEGAL_IMPRINT_REVIEW_DATE: '2026-01-01',
  LEGAL_IMPRINT_ADDITIONAL: 'Synthetischer Test des HTML-Renderers.',
  LEGAL_PRIVACY_APPROVED: 'true',
  LEGAL_PRIVACY_REVIEW_DATE: '2026-01-01',
  LEGAL_PRIVACY_BASES: 'Nur eine synthetische Konfigurationsprobe für CI.',
  LEGAL_PRIVACY_HOSTING: 'Nur eine synthetische Hosting-Konfigurationsprobe.',
  LEGAL_PRIVACY_RECIPIENTS: 'Nur eine synthetische Empfänger-Konfigurationsprobe.',
  LEGAL_PRIVACY_TRANSFERS: 'Nur eine synthetische Transfer-Konfigurationsprobe.',
  LEGAL_PRIVACY_RETENTION: 'Nur eine synthetische Speicher-Konfigurationsprobe.',
  LEGAL_PRIVACY_RIGHTS: 'Nur eine synthetische Rechte-Konfigurationsprobe.',
  LEGAL_PRIVACY_AUTHORITY: 'Nur eine synthetische Aufsichts-Konfigurationsprobe.',
  LEGAL_PRIVACY_CONSEQUENCES: 'Nur eine synthetische Konsequenzen-Konfigurationsprobe.',
  LEGAL_PRIVACY_AUTOMATED: 'Nur eine synthetische Matching-Konfigurationsprobe.',
  LEGAL_PRIVACY_PILOT: 'Nur eine synthetische Pilot-Konfigurationsprobe.',
  AUTH_SECRET: 'NEVER_PUBLIC_TEST_SECRET',
  DATABASE_URL: 'NEVER_PUBLIC_TEST_DATABASE',
  STRIPE_WEBHOOK_SECRET: 'NEVER_PUBLIC_TEST_STRIPE'
});
const now=new Date('2026-12-25T00:00:00Z');
const db={query:async()=>({rows:[]})} as never;
async function app(env:Record<string,string>) {
  const instance=Fastify();
  await instance.register(webRoutes,{db,getAuthUser:async()=>null,publicDir:'public',legalEnv:env});
  await instance.register(studioRoutes,{db,getAuthUser:async()=>null});
  return instance;
}
describe('Legal configuration',()=>{
  it('requires explicit operator approval and all provider fields',()=>{
    for (const key of ['LEGAL_OPERATOR_NAME','LEGAL_OPERATOR_STREET','LEGAL_OPERATOR_CITY','LEGAL_OPERATOR_POSTAL_CODE','LEGAL_OPERATOR_COUNTRY','LEGAL_OPERATOR_EMAIL','LEGAL_IMPRINT_APPROVED','LEGAL_IMPRINT_REVIEW_DATE']) {
      const c=readLegalConfig({...synthetic(),[key]:''},now);
      expect(legalStatus(c)).toEqual({imprintConfigured:false,privacyConfigured:false});
      expect(imprintPage(c)).not.toContain('CI-Prüffirma');
      expect(privacyPage(c)).not.toContain('CI-Prüffirma');
    }
  });
  it.each([{LEGAL_OPERATOR_EMAIL:'not-an-email'},{LEGAL_OPERATOR_EMAIL:'test@example.org'},{LEGAL_OPERATOR_STREET:'TODO'},{LEGAL_OPERATOR_CITY:'Test\u0000ort'},{LEGAL_OPERATOR_PHONE:'bad-phone!'},{LEGAL_IMPRINT_REVIEW_DATE:'2026-02-31'},{LEGAL_IMPRINT_REVIEW_DATE:'2027-01-01'}])('rejects invalid imprint values',patch=>{
    expect(readLegalConfig({...synthetic(),...patch},now).imprint).toBeNull();
  });
  it('requires independent privacy approval and complete reviewed processing sections',()=>{
    for (const key of ['LEGAL_PRIVACY_APPROVED','LEGAL_PRIVACY_REVIEW_DATE','LEGAL_PRIVACY_BASES','LEGAL_PRIVACY_HOSTING','LEGAL_PRIVACY_RECIPIENTS','LEGAL_PRIVACY_TRANSFERS','LEGAL_PRIVACY_RETENTION','LEGAL_PRIVACY_RIGHTS','LEGAL_PRIVACY_AUTHORITY','LEGAL_PRIVACY_CONSEQUENCES','LEGAL_PRIVACY_AUTOMATED','LEGAL_PRIVACY_PILOT']) {
      const c=readLegalConfig({...synthetic(),[key]:''},now);
      expect(legalStatus(c)).toEqual({imprintConfigured:true,privacyConfigured:false});
      expect(privacyPage(c)).not.toContain('CI-Prüffirma');
    }
    expect(readLegalConfig({...synthetic(),LEGAL_PRIVACY_RETENTION:'TODO: Aufbewahrung erst noch prüfen.'},now).privacy).toBeNull();
  });
  it('requires an independent exact-true public signup decision in addition to both legal notices',()=>{
    const env=synthetic();
    const config=readLegalConfig(env,now);
    expect(publicSignupAllowed(config,env)).toBe(true);
    for(const flag of [undefined,'','false','True','1','yes',' true ']) {
      expect(publicSignupAllowed(config,{...env,PUBLIC_SIGNUP_APPROVED:flag})).toBe(false);
    }
    for(const key of ['LEGAL_IMPRINT_APPROVED','LEGAL_PRIVACY_APPROVED','LEGAL_OPERATOR_EMAIL','LEGAL_PRIVACY_RETENTION']) {
      const bad={...env,[key]:''};
      expect(publicSignupAllowed(readLegalConfig(bad,now),bad)).toBe(false);
    }
    expect(legalRevision(readLegalConfig({...env,PUBLIC_SIGNUP_APPROVED:'false'},now))).toBe(legalRevision(config));
  });
  it('binds readiness to exact approved notice revision',()=>{
    const env=synthetic();
    const original=legalRevision(readLegalConfig(env,now));
    expect(original).toMatch(/^[a-f0-9]{64}$/);
    expect(legalRevision(readLegalConfig(env,now))).toBe(original);
    expect(legalRevision(readLegalConfig({...env,LEGAL_PRIVACY_RETENTION:'Anderer synthetischer CI-Aufbewahrungstext.'},now))).not.toBe(original);
    expect(legalRevision(readLegalConfig({...env,LEGAL_PRIVACY_APPROVED:'false'},now))).toBeNull();
    expect(legalRevision(readLegalConfig({...env,AUTH_SECRET:'different secret'},now))).toBe(original);
  });
  it('renders only allowlisted, HTML-escaped values',()=>{
    const c=readLegalConfig({...synthetic(),LEGAL_OPERATOR_NAME:'Fiktiv <img src=x onerror=alert(1)>',
      LEGAL_PRIVACY_BASES:'Synthetischer Text <script>alert(1)</script> & "q" <tag>'},now);
    expect(legalStatus(c)).toEqual({imprintConfigured:true,privacyConfigured:true});
    const imprint=imprintPage(c),privacy=privacyPage(c);
    expect(imprint).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(imprint).not.toContain('<img src=x');
    expect(privacy).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(privacy).not.toContain('<script>');
    for (const page of [imprint,privacy]) {
      expect(page).not.toContain('NEVER_PUBLIC_TEST_');
      expect(page).not.toContain('AUTH_SECRET');
    }
    expect(privacy).toContain('sessionStorage');
    expect(privacy).toContain('PDF');
    expect(privacy).toContain('Credit');
  });
});
describe('Public legal links and routes',()=>{
  it('shows incomplete notices and safe status when no config was approved',async()=>{
    const a=await app({LEGAL_OPERATOR_NAME:'PRIVATE-NOT-APPROVED'});
    try {
      for (const path of ['/impressum','/datenschutz']) {
        const r=await a.inject({method:'GET',url:path});
        expect(r.statusCode).toBe(200);
        expect(r.headers['cache-control']).toBe('no-store');
        expect(r.headers['x-robots-tag']).toBe('noindex, nofollow');
        expect(r.headers['content-security-policy']).toContain("default-src 'none'");
        expect(r.body).toContain('Noch nicht vollständig konfiguriert');
        expect(r.body).not.toContain('PRIVATE-NOT-APPROVED');
      }
      expect((await a.inject('/legal/status')).json()).toEqual({imprintConfigured:false,privacyConfigured:false,publicSignupAllowed:false});
      for (const path of ['/','/anfrage','/studio']) {
        const r=await a.inject(path);
        expect(r.statusCode).toBe(200);
        expect(r.body).toContain('href="/impressum"');
        expect(r.body).toContain('href="/datenschutz"');
        expect(r.body).toContain('id="legal-warning"');
        expect(r.body).toContain('/legal-status.js');
      }
      for (const path of ['/legal.css','/legal-status.js']) expect((await a.inject(path)).statusCode).toBe(200);
    } finally { await a.close(); }
  });
  it('serves confirmed operator details and processing sections without secrets',async()=>{
    const env=synthetic();
    const a=await app(env);
    try {
      const im=await a.inject('/impressum'), pr=await a.inject('/datenschutz');
      expect(im.statusCode).toBe(200);
      expect(im.body).toContain('Fiktive CI-Prüffirma &amp; Co.');
      expect(im.body).toContain(env.LEGAL_OPERATOR_EMAIL.replace('&','&amp;'));
      expect(pr.body).toContain(env.LEGAL_PRIVACY_RETENTION);
      expect(pr.body).not.toContain('NEVER_PUBLIC_TEST_SECRET');
      expect(im.headers['x-robots-tag']).toBeUndefined();
      expect((await a.inject('/legal/status')).json()).toEqual({imprintConfigured:true,privacyConfigured:true,publicSignupAllowed:true});
    } finally { await a.close(); }
  });
  it('public status exposes only the effective signup decision, not configuration values',async()=>{
    const env={...synthetic(),PUBLIC_SIGNUP_APPROVED:'false'};
    const a=await app(env);
    try {
      const r=await a.inject('/legal/status');
      expect(r.json()).toEqual({imprintConfigured:true,privacyConfigured:true,publicSignupAllowed:false});
      expect(r.body).not.toContain('PUBLIC_SIGNUP_APPROVED');
      expect(r.body).not.toContain(env.LEGAL_OPERATOR_NAME);
    } finally {await a.close();}
  });
  it('keeps legal links on SEO showcase pages',()=>{
    const html=seoPage('mikrozement','heinsberg',[],{publicUrl:'https://example.org',mediaUrl:'https://example.org/media',intakeUrl:'https://example.org/anfrage'});
    expect(html).toContain('href="/impressum"');
    expect(html).toContain('href="/datenschutz"');
  });
});
