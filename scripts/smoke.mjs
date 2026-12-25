// Echter Durchlauf gegen Server und PostgreSQL: Registrierung bis Abschluss.
import assert from 'node:assert';
import {uploadSyntheticReference} from './synthetic-jpeg.mjs';
const base = process.env.BASE_URL ?? 'http://localhost:3000';
const niche = '33333333-3333-4333-8333-333333333301';
async function call(method, path, body, token) {
  const res = await fetch(base + path, {
    method,
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json();
  assert.ok(res.ok, `${method} ${path}: ${res.status} ${JSON.stringify(json)}`);
  console.log('OK', method, path);
  return json;
}
for (const path of ['/', '/app.js', '/style.css']) assert.ok((await fetch(base + path)).ok, path);
const run = Date.now();
const account = (role) => call('POST', '/auth/register', { email: `${role.toLowerCase()}${run}@example.org`, password: 'smoke-test-passwort', role });
const customer = (await account('CUSTOMER')).token;
const specialist = (await account('SPECIALIST')).token;
const { specialistId } = await call('PUT', '/specialist/profile', {
  companyName: 'Testbetrieb', postalCode: '52525', city: 'Heinsberg', latitude: 51.06, longitude: 6.1,
  serviceRadiusKm: 100, nicheId: niche, methodSummary: 'Test', portfolioTitle: 'Treppe', portfolioImageKey: 'treppe.jpg',
}, specialist);
await uploadSyntheticReference(base,specialist,niche);
const { inquiryId } = await call('POST', '/inquiries', { nicheId: niche }, customer);
await call('PUT','/showcase/profile',{tags:['mikrozement'],freeKm:20,eurPerKm:0.5},specialist);
await call('POST',`/inquiries/${inquiryId}/details`,{tags:['mikrozement'],region:'heinsberg',description:'Rein synthetische CI-Anfrage für Matching und Angebot. Keine echten Kontaktdaten oder Aufträge.',contactName:'Test Kunde',contactEmail:'test@example.invalid',contactPhone:'00000000'},customer);
assert.equal((await call('GET', '/me', undefined, customer)).role, 'CUSTOMER');
const listed = (await call('GET', '/inquiries?limit=100', undefined, customer)).items;
assert.ok(listed.some(item => item.id === inquiryId && typeof item.niche === 'string' && item.niche.length > 0), 'Anfrage muss ihren Bereich anzeigen');
const match = await call('POST', `/inquiries/${inquiryId}/match`, { customerLat: 51.06, customerLon: 6.1, limit: 50 }, customer);
assert.ok(match.matches.length > 0, 'keine Treffer');
const step = (body, token) => call('POST', `/inquiries/${inquiryId}/transition`, body, token);
await step({ targetStatus: 'QUOTED', specialistId, quotedAmountEur: 1200 }, specialist);
const offer=(await call('GET',`/inquiries/${inquiryId}`,undefined,customer)).matches.find(m=>m.specialistId===specialistId);
assert.ok(offer?.quoteRevision,'must have exact quote revision');
await step({targetStatus:'BOOKED',specialistId,quoteRevision:offer.quoteRevision,acceptedAmountEur:offer.quotedAmountEur},customer);
await step({ targetStatus: 'COMPLETED' }, customer);
assert.equal((await call('GET', `/inquiries/${inquiryId}`, undefined, customer)).status, 'COMPLETED');
console.log('Durchlauf erfolgreich');
