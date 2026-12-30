import { createHash } from 'node:crypto';
import { containsUnsafeUnicodeControls } from '../text/safeText.js';
export type LegalEnv = Readonly<Record<string, string | undefined>>;
export interface Imprint {
  name: string; street: string; postalCode: string; city: string; country: string; email: string;
  phone?: string; additional?: string; reviewedOn: string;
}
export interface PrivacyDetails {
  reviewedOn: string; bases: string; hosting: string; recipients: string; transfers: string;
  retention: string; rights: string; authority: string; consequences: string; automated: string;
  dpo?: string; pilot: string;
}
export interface LegalConfig { imprint: Imprint | null; privacy: PrivacyDetails | null }
const PLACEHOLDER = /^(?:[-–—]+|tbd|todo|n\/a|unbekannt|offen|nicht konfiguriert|platzhalter|muster(?:text|firma|straße)?|change[ _-]?me|your[ _-].+|<[^<>]+>)$/i;
function value(env: LegalEnv, key: string, min: number, max: number, multiline = false): string | null {
  const x = env[key]?.replace(/\r\n/g, '\n').trim();
  if (!x || x.length < min || x.length > max || PLACEHOLDER.test(x) || /\b(?:TODO|TBD)\b|\[(?:eintragen|ausfüllen|hier einfügen)\]/i.test(x) || containsUnsafeUnicodeControls(x,true) ||
      (!multiline && /[\n\t]/.test(x))) return null;
  return x;
}
function date(env: LegalEnv, key: string, now: Date): string | null {
  const x=value(env,key,10,10);
  if (!x || !/^\d{4}-\d{2}-\d{2}$/.test(x)) return null;
  const dt=new Date(x+'T00:00:00Z');
  return Number.isFinite(dt.getTime()) && dt.toISOString().slice(0,10)===x && dt.getTime() <= now.getTime() ? x : null;
}
function email(env: LegalEnv): string | null {
  const x=value(env,'LEGAL_OPERATOR_EMAIL',5,200);
  if (!x || !/^[a-z0-9.!#$%&'*+/=?^_{}|~-]+@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}$/i.test(x)) return null;
  const domain=x.split('@')[1].toLowerCase();
  if (/(?:^|\.)(?:example\.(?:org|com|net)|example|invalid|test|localhost)$/.test(domain)) return null;
  return x;
}
function optional(env: LegalEnv,key:string,max:number): string | undefined | null {
  if (!env[key]?.trim()) return undefined;
  return value(env,key,2,max,true);
}
function getImprint(env: LegalEnv, now: Date): Imprint | null {
  if (env.LEGAL_IMPRINT_APPROVED !== 'true') return null;
  const reviewedOn=date(env,'LEGAL_IMPRINT_REVIEW_DATE',now);
  const name=value(env,'LEGAL_OPERATOR_NAME',2,200);
  const street=value(env,'LEGAL_OPERATOR_STREET',3,200);
  const postalCode=value(env,'LEGAL_OPERATOR_POSTAL_CODE',3,12);
  const city=value(env,'LEGAL_OPERATOR_CITY',2,120);
  const country=value(env,'LEGAL_OPERATOR_COUNTRY',2,120);
  const contact=email(env);
  const phone=optional(env,'LEGAL_OPERATOR_PHONE',50);
  const additional=optional(env,'LEGAL_IMPRINT_ADDITIONAL',4000);
  if (!reviewedOn || !name || !street || !postalCode || !city || !country || !contact || phone===null || additional===null ||
      !/^[A-Z0-9](?:[A-Z0-9 -]*[A-Z0-9])$/i.test(postalCode) || (phone && !/^[+0-9 ()/-]{5,50}$/.test(phone))) return null;
  return {name,street,postalCode,city,country,email:contact,phone,additional,reviewedOn};
}
function getPrivacy(env: LegalEnv, now: Date): PrivacyDetails | null {
  if (env.LEGAL_PRIVACY_APPROVED !== 'true') return null;
  const reviewedOn=date(env,'LEGAL_PRIVACY_REVIEW_DATE',now);
  const field=(key:string)=>value(env,key,24,6000,true);
  const bases=field('LEGAL_PRIVACY_BASES'),hosting=field('LEGAL_PRIVACY_HOSTING'),recipients=field('LEGAL_PRIVACY_RECIPIENTS');
  const transfers=field('LEGAL_PRIVACY_TRANSFERS'),retention=field('LEGAL_PRIVACY_RETENTION'),rights=field('LEGAL_PRIVACY_RIGHTS');
  const authority=field('LEGAL_PRIVACY_AUTHORITY'),consequences=field('LEGAL_PRIVACY_CONSEQUENCES'),automated=field('LEGAL_PRIVACY_AUTOMATED');
  const dpo=optional(env,'LEGAL_PRIVACY_DPO_CONTACT',2000);
  const pilot=field('LEGAL_PRIVACY_PILOT');
  if (!reviewedOn || !bases || !hosting || !recipients || !transfers || !retention || !rights || !authority || !consequences || !automated || dpo===null || !pilot) return null;
  return {reviewedOn,bases,hosting,recipients,transfers,retention,rights,authority,consequences,automated,dpo,pilot};
}
/** Only explicitly named public display fields are read. Never serialize process.env. */
export function readLegalConfig(env: LegalEnv, now = new Date()): LegalConfig {
  const imprint=getImprint(env,now);
  return {imprint,privacy:imprint ? getPrivacy(env,now) : null};
}
export function legalStatus(config: LegalConfig) {
  return {imprintConfigured:Boolean(config.imprint),privacyConfigured:Boolean(config.privacy)};
}

/** Bind each manual pilot attestation to the exact approved public notice content. */
export function legalRevision(config: LegalConfig): string | null {
  if (!config.imprint || !config.privacy) return null;
  return createHash('sha256').update(JSON.stringify({noticeTextRevision:'S35-checkout-v1',config})).digest('hex');
}


/** Public registration requires an independent operator launch decision, not just legal text. */
export function publicSignupAllowed(config: LegalConfig, env: LegalEnv): boolean {
  return Boolean(config.imprint && config.privacy && env.PUBLIC_SIGNUP_APPROVED==='true');
}
