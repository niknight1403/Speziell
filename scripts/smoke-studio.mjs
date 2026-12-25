// Echter Durchlauf: Foto hochladen, Projekt anlegen, freigeben und Freigabe widerrufen.
import assert from 'node:assert';
import {syntheticJpeg,attachFixtureMetadata} from './synthetic-jpeg.mjs';
const base = process.env.BASE_URL ?? 'http://localhost:3000';
const niche = '33333333-3333-4333-8333-333333333301';
async function raw(method, path, body, token) {
  const binary = body instanceof Uint8Array;
  return fetch(base + path, {
    method,
    headers: { ...(body ? { 'content-type': binary ? 'image/jpeg' : 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? (binary ? body : JSON.stringify(body)) : undefined,
  });
}
async function call(...args) {
  const res = await raw(...args);
  const json = await res.json();
  assert.ok(res.ok, `${args[0]} ${args[1]}: ${res.status} ${JSON.stringify(json)}`);
  console.log('OK', args[0], args[1]);
  return json;
}
const photo=attachFixtureMetadata(syntheticJpeg());
const run = Date.now();
const account = async (role) => (await call('POST', '/auth/register', { email: `studio-${role.toLowerCase()}${run}@example.org`, password: 'smoke-test-passwort', role })).token;
const customer = await account('CUSTOMER');
const specialist = await account('SPECIALIST');
const { specialistId } = await call('PUT', '/specialist/profile', {
  companyName: 'Studiobetrieb', postalCode: '52525', city: 'Heinsberg', latitude: 51.06, longitude: 6.1,
  serviceRadiusKm: 100, nicheId: niche, methodSummary: 'Test', portfolioTitle: 'Treppe', portfolioImageKey: 'referenz.jpg',
}, specialist);
await call('PUT', '/showcase/profile', { tags: ['mikrozement'], freeKm: 20, eurPerKm: 0.5 }, specialist);
const upload = async () => (await call('POST', '/media', photo, specialist)).fileKey;
await call('PUT', '/studio/portfolio', { nicheId:niche,title: 'Treppe', fileKey: await upload() }, specialist);

const { inquiryId } = await call('POST', '/inquiries', { nicheId: niche }, customer);
await call('PUT','/showcase/profile',{tags:['mikrozement'],freeKm:20,eurPerKm:0.5},specialist);
await call('POST',`/inquiries/${inquiryId}/details`,{tags:['mikrozement'],region:'heinsberg',description:'Rein synthetische CI-Anfrage für Matching und Angebot. Keine echten Kontaktdaten oder Aufträge.',contactName:'Test Kunde',contactEmail:'test@example.invalid',contactPhone:'00000000'},customer);
await call('POST', `/inquiries/${inquiryId}/match`, { customerLat: 51.06, customerLon: 6.1, limit: 50 }, customer);
const step = (body, token) => call('POST', `/inquiries/${inquiryId}/transition`, body, token);
await step({ targetStatus: 'QUOTED', specialistId, quotedAmountEur: 1200 }, specialist);
const offer=(await call('GET',`/inquiries/${inquiryId}`,undefined,customer)).matches.find(m=>m.specialistId===specialistId);
assert.ok(offer?.quoteRevision,'must have exact quote revision');
await step({targetStatus:'BOOKED',specialistId,quoteRevision:offer.quoteRevision,acceptedAmountEur:offer.quotedAmountEur},customer);
await step({ targetStatus: 'COMPLETED' }, customer);
assert.equal((await call('GET', '/studio/overview', undefined, specialist)).completedInquiries.length, 1);

const beforeKey = await upload();
const { id } = await call('POST', '/showcase/projects', {
  inquiryId, tag: 'mikrozement', region: 'heinsberg', title: 'Treppe aus Mikrozement', roomType: 'Treppenhaus',
  budgetMinEur: 1000, budgetMaxEur: 2000, durationDays: 5, beforeKey, afterKey: await upload(),
}, specialist);
const status = async (token) => (await raw('GET', `/media/${beforeKey}`, undefined, token)).status;
assert.equal(await status(), 404, 'Foto darf vor der Freigabe nicht öffentlich sein');
assert.equal(await status(customer), 200, 'Kunde muss das Foto vor der Freigabe sehen');
await call('POST', `/showcase/projects/${id}/consent`, undefined, customer);
const open = await raw('GET', `/media/${beforeKey}`);
assert.equal(open.status, 200, 'Foto muss nach der Freigabe öffentlich sein');
assert.ok(!Buffer.from(await open.arrayBuffer()).includes('GEHEIM'), 'Standortdaten müssen entfernt sein');
await call('POST', `/showcase/projects/${id}/withdraw`, undefined, customer);
assert.equal(await status(), 404, 'Foto muss nach dem Widerruf gesperrt sein');
await call('DELETE', `/studio/projects/${id}`, undefined, specialist);
assert.equal(await status(specialist), 404, 'Foto muss gelöscht sein');
assert.equal((await raw('GET', '/studio')).status, 200);
console.log('Studio-Durchlauf erfolgreich');

// Legal entrypoints: real running server (no operator secrets or production values).
for (const path of ['/','/anfrage','/studio']) {
  const response=await raw('GET',path);
  assert.equal(response.status,200);
  const html=await response.text();
  assert.ok(html.includes('href="/impressum"')&&html.includes('href="/datenschutz"')&&html.includes('id="legal-warning"'));
}
const legalStatusResponse=await raw('GET','/legal/status');
assert.equal(legalStatusResponse.status,200);
const legalStatus=await legalStatusResponse.json();
assert.deepEqual(Object.keys(legalStatus).sort(),['imprintConfigured','privacyConfigured','publicSignupAllowed']);
for (const [path,configured] of [['/impressum',legalStatus.imprintConfigured],['/datenschutz',legalStatus.privacyConfigured]]) {
  const response=await raw('GET',path);
  assert.equal(response.status,200);
  assert.equal(response.headers.get('cache-control'),'no-store');
  const html=await response.text();
  assert.equal(html.includes('Noch nicht vollständig konfiguriert'),!configured);
}
console.log('Rechtliche Links und öffentliche Rechtshinweise im laufenden HTTP-Dienst geprüft.');
