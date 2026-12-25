// Real HTTP + PostgreSQL pilot acceptance, ONLY in ephemeral CI. Never against production.
import assert from 'node:assert/strict';
import {uploadSyntheticReference} from './synthetic-jpeg.mjs';
import Fastify from 'fastify';
import {pilotRoutes} from '../dist/routes/pilot.js';
import {createGetAuthUser} from '../dist/routes/core.js';
import {randomUUID} from 'node:crypto';
import {hashPassword} from '../dist/auth/auth.js';
import {createDb} from '../dist/db/pool.js';
import {PilotService} from '../dist/pilot/service.js';
import {verifyPilotBrowser} from './smoke-pilot-browser.mjs';
const dbUrl=new URL(process.env.DATABASE_URL??'');
const base='http://localhost:3000';
assert.equal(process.env.CI,'true');
assert.equal(process.env.SPEZIELL_PILOT_TEST,'1');
assert.ok(['localhost','127.0.0.1'].includes(dbUrl.hostname)&&dbUrl.pathname==='/speziell');
const {db,pool}=createDb(dbUrl.href);
const note='CI-Nachweis: neutraler Testdatensatz, keine echten Kontakte.';
const route='/studio/pilot';
const niche='33333333-3333-4333-8333-333333333301';
const name='Pilot-Testbetrieb '+randomUUID();
async function request(method,path,token,body,status=200) {
  const r=await fetch(base+path,{method,headers:{...(token?{authorization:'Bearer '+token}:{}),...(body===undefined?{}:{'content-type':'application/json'})},body:body===undefined?undefined:JSON.stringify(body)});
  const json=await r.json();
  assert.equal(r.status,status,method+' '+path+' '+JSON.stringify(json));
  if(path.startsWith(route)) assert.equal(r.headers.get('cache-control'),'private, no-store');
  return json;
}
try {
  const initial=await db.query("SELECT state FROM speziell_pilot WHERE id=1");
  assert.equal(initial.rows[0].state,'ready');
  assert.equal((await db.query('SELECT count(*)::int AS n FROM pilot_candidates')).rows[0].n,0);
  const account=async role=>{
    const mail='pilot-ci-'+randomUUID()+'@example.org', password='test-passwort-nur-ci';
    await db.query('INSERT INTO users (email,password_hash,role) VALUES ($1,$2,$3)',[mail,await hashPassword(password),role]);
    return (await request('POST','/auth/login',null,{email:mail,password})).token;
  };
  const admin=await account('ADMIN'), customer=await account('CUSTOMER'), specialist=await account('SPECIALIST');
  await request('GET',route,null,undefined,401);
  await request('GET',route,customer,undefined,403);
  await request('POST',route+'/control',specialist,{action:'start'},403);
  // Two real synthetic admins model separate operator and read-side reviewer;
  // retain production 40/min per-account rate limit, no elevated test bypass.
  const reviewer=await account('ADMIN');
  const get=()=>request('GET',route,reviewer);
  const post=(path,b,status)=>request('POST',route+path,admin,b,status);
  const candidate={name,city:'Heinsberg',niche:'mikrozement',sourceUrl:'https://example.org/leistungen/',evidence:note,status:'candidate'};
  await post('/import',[{...candidate,status:'active'}],400);
  const imported=await post('/import',[candidate,{...candidate,name:'anderer Testname',sourceUrl:'http://www.example.org/leistungen?x=y'}]);
  assert.deepEqual(imported,{added:1,duplicates:1});
  assert.deepEqual((await get()).plan.metrics,{candidates:1,optedIn:0,approved:0,feedback:0,profiles:0,inquiries:0,offers:0});
  await verifyPilotBrowser(admin,'Recherche – unkontaktiert',candidate);
  // Temporarily exercise the real backend routes against an incomplete legal
  // configuration in the isolated CI DB. Private preparation must still work.
  const incomplete = () => {
    const a=Fastify();
    a.register(pilotRoutes,{db,getAuthUser:createGetAuthUser(db,process.env.AUTH_SECRET),legalEnv:{}});
    return a;
  };
  const gateCall=(a,path,body,status=200)=>a.inject({method:body===undefined?'GET':'POST',url:route+path,headers:{authorization:'Bearer '+admin},payload:body}).then(r=>{
    assert.equal(r.statusCode,status,route+path+' '+r.body);return r.json();
  });
  const first=incomplete();
  try {
    assert.equal((await gateCall(first,'/import',[candidate])).duplicates,1);
    await gateCall(first,'/control',{action:'start'});
    const denied=await gateCall(first,'/legal',{verified:true,evidence:note,confirmed:true},409);
    assert.equal(denied.error,'PILOT_LEGAL_NOTICES_REQUIRED');
  } finally { await first.close(); }
  const c=(await get()).candidates[0];
  const change=(action,extra={},status=200)=>post('/candidates/'+c.id,{action,evidence:note,confirmed:true,...extra},status);
  await change('approve',{},409);
  await change('opt_in',{confirmed:false},400);
  await change('opt_in');
  await change('approve',{},409);
  await post('/legal',{verified:true,evidence:note,confirmed:false},400);
  await post('/legal',{verified:true,evidence:note,confirmed:true});
  // Simulate deployment with notices disabled after prior attestation: no
  // historical data deletion, but a fresh verified legal revision is required.
  const disabled=incomplete();
  try {
    const overview=await gateCall(disabled,'');
    assert.equal(overview.legalAttested,true);
    assert.equal(overview.legalNoticesConfigured,false);
    assert.equal(overview.legalVerified,false);
    assert.equal(overview.canApproveOutreach,false);
    assert.equal(overview.candidates.length,1);
    assert.equal(overview.candidates[0].status,'opted_in');
    const denyApproval=await gateCall(disabled,'/candidates/'+c.id,{action:'approve',evidence:note,confirmed:true},409);
    assert.equal(denyApproval.error,'PILOT_LEGAL_NOTICES_REQUIRED');
    const denyInquiry=await gateCall(disabled,'/inquiries',{inquiryId:randomUUID(),evidence:note,confirmed:true},409);
    assert.equal(denyInquiry.error,'PILOT_LEGAL_NOTICES_REQUIRED');
    assert.ok(overview.audit.some(e=>e.event==='legal_notice_revision_invalidated'));
  } finally {await disabled.close();}
  await change('approve',{},409); // original server restored, old revision still invalidated
  await post('/legal',{verified:true,evidence:note,confirmed:true});
  await post('/control',{action:'pause'});
  await change('approve',{},409);
  await post('/control',{action:'resume'});
  await change('approve');
  await change('feedback');
  await change('activate',{profileId:randomUUID()},409);
  const {specialistId}=await request('PUT','/specialist/profile',specialist,{
    companyName:name,postalCode:'52525',city:'Heinsberg',latitude:51.06,longitude:6.1,serviceRadiusKm:30,
    nicheId:niche,methodSummary:'CI-Test',portfolioTitle:'CI-Test',portfolioImageKey:'test.jpg'});
  await change('activate',{profileId:specialistId},409); // valid identity/location alone not matching ready
  await uploadSyntheticReference(base,specialist,niche);
  await request('PUT','/showcase/profile',specialist,{tags:['mikrozement'],freeKm:20,eurPerKm:0.5});
  // Now readiness is independently satisfied, so each old identity/location negative is meaningful.
  assert.equal((await request('GET','/specialist/readiness',specialist)).ready,true);
  await db.query("UPDATE specialist_profiles SET company_name='Fremdbetrieb CI' WHERE id=$1",[specialistId]);
  await change('activate',{profileId:specialistId},409);
  await db.query("UPDATE specialist_profiles SET company_name=$2,latitude=52,longitude=13 WHERE id=$1",[specialistId,name]);
  await change('activate',{profileId:specialistId},409);
  await db.query("UPDATE specialist_profiles SET latitude=51.06,longitude=6.1 WHERE id=$1",[specialistId]);
  await change('activate',{profileId:specialistId});
  assert.equal((await get()).plan.metrics.profiles,1);
  await db.query("UPDATE specialist_profiles SET company_name='Geänderter Fremdname CI' WHERE id=$1",[specialistId]);
  assert.equal((await get()).plan.metrics.profiles,0);
  await db.query("UPDATE specialist_profiles SET company_name=$2 WHERE id=$1",[specialistId,name]);
  await db.query('UPDATE specialist_niches SET is_enabled=false WHERE specialist_id=$1',[specialistId]);
  assert.equal((await get()).plan.metrics.profiles,0);
  await db.query('UPDATE specialist_niches SET is_enabled=true WHERE specialist_id=$1',[specialistId]);
  assert.equal((await get()).plan.metrics.profiles,1);
  const {inquiryId}=await request('POST','/inquiries',customer,{nicheId:niche},201);
  const link={inquiryId,evidence:note,confirmed:true};
  await post('/inquiries',link,409);
  await request('POST','/inquiries/'+inquiryId+'/details',customer,{
    tags:['mikrozement'],region:'heinsberg',description:note.repeat(3),contactName:'Test CI',contactEmail:'test@example.org',contactPhone:'00000000'});
  await request('POST','/admin/inquiries/'+inquiryId+'/qualify',admin);
  await db.query("UPDATE inquiry_details SET region='koeln' WHERE inquiry_id=$1",[inquiryId]);
  await post('/inquiries',link,409);
  await db.query("UPDATE inquiry_details SET region='heinsberg' WHERE inquiry_id=$1",[inquiryId]);
  await post('/inquiries',link);
  await post('/inquiries',link);
  assert.equal((await get()).plan.metrics.inquiries,1);
  assert.equal((await get()).plan.metrics.offers,0);
  const match=await request('POST','/inquiries/'+inquiryId+'/match',customer,{customerLat:51.06,customerLon:6.1,limit:50});
  assert.ok(match.matches.some(x=>x.specialist_id===specialistId),'The actual specialist must pass tag and portfolio matching');
  await request('POST','/inquiries/'+inquiryId+'/transition',specialist,{targetStatus:'QUOTED',specialistId,quotedAmountEur:1200});
  let state=await get();
  assert.equal(state.plan.metrics.offers,1);
  await db.query("UPDATE inquiry_details SET region='koeln' WHERE inquiry_id=$1",[inquiryId]);
  assert.equal((await get()).plan.metrics.inquiries,0);assert.equal((await get()).plan.metrics.offers,0);
  await db.query("UPDATE inquiry_details SET region='heinsberg' WHERE inquiry_id=$1",[inquiryId]);
  assert.equal((await get()).plan.metrics.inquiries,1);assert.equal((await get()).plan.metrics.offers,1);
  assert.equal(state.plan.budgetCents,0);
  assert.equal(state.canApproveOutreach,true);
  assert.ok(!JSON.stringify(state).includes('test@example.org'));
  await post('/legal',{verified:false,evidence:note,confirmed:true});
  state=await get();
  assert.equal(state.canApproveOutreach,false);
  assert.equal(state.plan.metrics.approved,0);
  assert.equal(state.plan.metrics.feedback,1);
  await post('/inquiries',link,409);
  await post('/decision',{decision:'continue',evidence:note,confirmed:true},409);
  // Expiry and periodic tick exercised using test-only DB clock adjustment.
  await new Promise(r=>setTimeout(r,1500));
  await db.query("UPDATE speziell_pilot SET started_at=now()-interval '336 hours 1 second',ends_at=now()-interval '1 second' WHERE id=1");
  await new PilotService(db).tick();
  assert.equal((await get()).plan.state,'finished');
  await post('/decision',{decision:'revise',evidence:note,confirmed:true});
  assert.equal((await get()).decision,'revise');
  // No outgoing actions or credit mutations by the pilot.
  assert.equal((await db.query('SELECT count(*)::int AS n FROM credit_ledger WHERE specialist_id=$1',[specialistId])).rows[0].n,0);
  console.log('Pilot: echte HTTP/DB-Abnahme, Admin-Schutz, JSON-Deduplizierung, öffentlicher Rechtstext-Revisionsschutz, Gate, Pause, Profil/Anfrage/Angebot, Widerruf, Ablauf und Entscheidung erfolgreich.');
} finally { await pool.end(); }
