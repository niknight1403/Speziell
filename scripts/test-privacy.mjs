// Real synthetic PostgreSQL + HTTP + browser + private CLI acceptance.
// Refuse all environments other than the ephemeral hosted CI database.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,readFile,stat,symlink,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import Fastify from 'fastify';
import {createDb} from '../dist/db/pool.js';
import {hashPassword,readToken} from '../dist/auth/auth.js';
import {coreRoutes,createGetAuthUser} from '../dist/routes/core.js';
import {webRoutes} from '../dist/routes/web.js';
const dbUrl=new URL(process.env.DATABASE_URL??'');
assert.equal(process.env.CI,'true');
assert.equal(process.env.SPEZIELL_PRIVACY_TEST,'1');
assert.ok(['localhost','127.0.0.1'].includes(dbUrl.hostname)&&dbUrl.pathname==='/speziell');
const {db,pool}=createDb(dbUrl.href);
const secret=process.env.AUTH_SECRET;
const exec=promisify(execFile);
const temp=await mkdtemp(join(tmpdir(),'speziell-private-test-'));
const app=Fastify();
const approved=Fastify();
const launchClosed=Fastify();
const password='synthetic-ci-password-only';
const niche='33333333-3333-4333-8333-333333333301';
const account=async role=>{
  const email='privacy-ci-'+randomUUID()+'@example.org';
  const id=(await db.query('INSERT INTO users (email,password_hash,role,created_at) VALUES ($1,$2,$3,now()-interval \'3 days\') RETURNING id',[email,await hashPassword(password),role])).rows[0].id;
  return {id,email,role};
};
const direct=async(a,method,url,payload,status)=>{
  const response=await a.inject({method,url,payload});
  assert.equal(response.statusCode,status,method+' '+url+' '+response.body);
  return response.json();
};
const cli=async(args,success=true)=>{
  try{
    const r=await exec(process.execPath,['scripts/privacy-request.mjs',...args],{env:process.env,maxBuffer:2_000_000,timeout:30000});
    assert.ok(success,'Expected CLI refusal');
    return JSON.parse(r.stdout);
  }catch(e){if(success)throw e;assert.ok(e.code!==undefined);return String(e.stderr??'');}
};
const confirm=(id,mode,extra=[])=>[mode,'--user-id',id,'--execute','--confirm-user',id,'--verified-request','CI-TICKET-'+randomUUID(),...extra];
const erase=(id)=>confirm(id,'erase-unused',['--confirm-erase','ERASE-UNUSED','--policy-reviewed']);
const exists=async id=>Boolean((await db.query('SELECT id FROM users WHERE id=$1',[id])).rows[0]);
const browser=async(url,tag)=>{
  const profile=await mkdtemp(join(temp,'chrome-'+tag+'-'));
  const r=await exec('google-chrome',['--headless','--no-sandbox','--disable-dev-shm-usage','--user-data-dir='+profile,'--window-size=390,844','--virtual-time-budget=3000','--dump-dom',url],{timeout:30000,maxBuffer:2_000_000});
  return r.stdout;
};
try{
  const admin=await account('ADMIN'), subject=await account('CUSTOMER'), other=await account('CUSTOMER'), specialist=await account('SPECIALIST');
  await app.register(webRoutes,{db,getAuthUser:createGetAuthUser(db,secret),publicDir:'public',legalEnv:{PUBLIC_SIGNUP_APPROVED:'true'}});
  await app.register(coreRoutes,{db,secret,legalEnv:{PUBLIC_SIGNUP_APPROVED:'true'}});
  await app.listen({host:'127.0.0.1',port:0});
  await approved.register(coreRoutes,{db,secret});
  const noLaunchEnv={...process.env,PUBLIC_SIGNUP_APPROVED:'false'};
  await launchClosed.register(webRoutes,{db,getAuthUser:createGetAuthUser(db,secret),publicDir:'public',legalEnv:noLaunchEnv});
  await launchClosed.register(coreRoutes,{db,secret,legalEnv:noLaunchEnv});
  await launchClosed.listen({host:'127.0.0.1',port:0});
  const newEmail='registration-gate-ci-'+randomUUID()+'@example.org';
  const registration={email:newEmail,password,role:'CUSTOMER'};
  const rejected=await direct(app,'POST','/auth/register',registration,503);
  assert.equal(rejected.error,'LEGAL_NOTICES_REQUIRED');
  const launchDenied=await direct(launchClosed,'POST','/auth/register',registration,503);
  assert.equal(launchDenied.error,'PUBLIC_SIGNUP_CLOSED');
  assert.deepEqual((await launchClosed.inject('/legal/status')).json(),{imprintConfigured:true,privacyConfigured:true,publicSignupAllowed:false});
  assert.equal(readToken((await direct(launchClosed,'POST','/auth/login',{email:admin.email,password},200)).token,secret),admin.id);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM users WHERE email=$1',[newEmail])).rows[0].n,0);
  for(const a of [admin,subject,specialist]){
    const response=await direct(app,'POST','/auth/login',{email:a.email,password},200);
    assert.equal(readToken(response.token,secret),a.id);
    assert.equal((await createGetAuthUser(db,secret)({headers:{authorization:'Bearer '+response.token}})).role,a.role);
  }
  const registered=await direct(approved,'POST','/auth/register',registration,201);
  const emptyId=readToken(registered.token,secret);
  assert.ok(emptyId);
  const closedUi=await browser('http://127.0.0.1:'+app.server.address().port+'/','closed');
  assert.match(closedUi,/<button[^>]*disabled[^>]*>Konto anlegen<\/button>/);
  assert.match(closedUi,/<button type="submit"(?![^>]*\bdisabled\b)[^>]*>Anmelden<\/button>/);
  assert.ok(closedUi.includes('Neue Registrierungen sind bis zur vollständigen rechtlichen und öffentlichen Freigabe gesperrt.'));
  const closedLaunchUi=await browser('http://127.0.0.1:'+launchClosed.server.address().port+'/','launch-closed');
  assert.match(closedLaunchUi,/<button[^>]*disabled[^>]*>Konto anlegen<\/button>/);
  assert.match(closedLaunchUi,/<button type="submit"(?![^>]*\bdisabled\b)[^>]*>Anmelden<\/button>/);
  const openUi=await browser('http://localhost:3000/','open');
  assert.match(openUi,/<button type="submit"(?![^>]*\bdisabled\b)[^>]*>Konto anlegen<\/button>/);
  console.log('Reale Browser- und HTTP-Abnahme: unvollständige Rechtshinweise oder fehlende separate Launch-Freigabe sperren Registrierung, bestehende ADMIN/CUSTOMER/SPECIALIST-Anmeldung bleibt funktionsfähig.');
  const sp=(await db.query("INSERT INTO specialist_profiles (user_id,company_name,postal_code,city,latitude,longitude,service_radius_km) VALUES ($1,'CI-Privacy-Fachbetrieb','52525','Heinsberg',51.06,6.1,30) RETURNING id",[specialist.id])).rows[0].id;
  const inquiry=(await db.query("INSERT INTO inquiries (customer_id,niche_id,created_at,updated_at,status) VALUES ($1,$2,now()-interval '2 days',now()-interval '2 days','CANCELED') RETURNING id",[subject.id,niche])).rows[0].id;
  const otherInquiry=(await db.query("INSERT INTO inquiries (customer_id,niche_id) VALUES ($1,$2) RETURNING id",[other.id,niche])).rows[0].id;
  await db.query("INSERT INTO inquiry_details (inquiry_id,tags,region,description,contact_name,contact_email,contact_phone) VALUES ($1,ARRAY['mikrozement'],'heinsberg','Synthetic own inquiry','CI Subject Contact','subject-contact@example.org','00000000'),($2,ARRAY['mikrozement'],'heinsberg','OTHER_PRIVATE_INQUIRY','Other Contact','other-contact@example.org','00000001')",[inquiry,otherInquiry]);
  await db.query("INSERT INTO inquiry_matches (inquiry_id,specialist_id,status) VALUES ($1,$2,'DECLINED')",[inquiry,sp]);
  await db.query("INSERT INTO inquiry_messages (inquiry_id,specialist_id,sender_user_id,body,client_message_id) VALUES ($1,$2,$3,'OWN_SENT_SENTINEL',$4),($1,$2,$5,'OTHER_RECEIVED_PRIVATE_SENTINEL',$6)",[inquiry,sp,subject.id,randomUUID(),specialist.id,randomUUID()]);
  await db.query("INSERT INTO media_files (key,owner_user_id,mime,data,created_at) VALUES ($1,$2,'application/pdf',$3,now()-interval '3 days')",[randomUUID()+'.pdf',specialist.id,Buffer.from('MEDIA_BINARY_SENTINEL')]);
  const eventId='ci-privacy-event-'+randomUUID();
  await db.query("INSERT INTO billing_events (event_id,type,received_at) VALUES ($1,'checkout.session.completed',now()-interval '3 days')",[eventId]);
  await db.query("INSERT INTO credit_ledger (specialist_id,delta,reason,ref_key,created_at) VALUES ($1,10,'PURCHASE',$2,now()-interval '3 days')",[sp,'purchase:'+eventId]);
  const emptyReport=await cli(['--user-id',emptyId]);
  assert.equal(emptyReport.dryRun,true);
  assert.equal(emptyReport.eligibleForUnusedAccountRowErasure,true);
  assert.ok(await exists(emptyId));
  const subjectReport=await cli(['erase-unused','--user-id',subject.id]);
  assert.equal(subjectReport.eligibleForUnusedAccountRowErasure,false);
  assert.ok(subjectReport.blockers.includes('customerInquiries'));
  assert.ok(await exists(subject.id));
  const denied=await cli(['erase-unused','--user-id',emptyId,'--execute','--confirm-user',other.id,'--verified-request','CI-12345678','--confirm-erase','ERASE-UNUSED','--policy-reviewed'],false);
  assert.match(denied,/EXACT_ACCOUNT_CONFIRMATION_REQUIRED/);
  assert.ok(await exists(emptyId));
  assert.match(await cli(['erase-unused','--user-id',emptyId,'--execute','--confirm-user',emptyId,'--verified-request','CI-12345678'],false),/EXPLICIT_ERASURE_AND_POLICY_REVIEW_REQUIRED/);
  assert.ok(await exists(emptyId));
  for (const id of [subject.id,specialist.id,admin.id]) {
    assert.match(await cli(erase(id),false),/ERASURE_MANUAL_REVIEW_REQUIRED/);
    assert.ok(await exists(id));
  }
  const exportPath=join(temp,'subject-draft.json');
  const res=await cli(confirm(subject.id,'export',['--output',exportPath]));
  assert.equal(res.reviewRequired,true);
  assert.equal((await stat(exportPath)).mode&0o777,0o600);
  const raw=await readFile(exportPath,'utf8'), data=JSON.parse(raw);
  assert.equal(data.records.account[0].email,subject.email);
  assert.ok(raw.includes('OWN_SENT_SENTINEL'));
  assert.ok(raw.includes('subject-contact@example.org'));
  for (const x of ['password_hash',password,'OTHER_PRIVATE_INQUIRY','OTHER_RECEIVED_PRIVATE_SENTINEL',other.email,specialist.email,secret,'MEDIA_BINARY_SENTINEL']) assert.ok(!raw.includes(x),'Unexpected export field');
  assert.equal(data.records.involvedIncomingMessageMetadata.length,1);
  assert.equal(data.records.ownSentMessages.length,1);
  assert.match(await cli(confirm(subject.id,'export',['--output',exportPath]),false),/PRIVACY_OPERATION_FAILED/);
  assert.equal(await readFile(exportPath,'utf8'),raw);
  const linkPath=join(temp,'existing-symlink.json');await symlink(exportPath,linkPath);
  assert.match(await cli(confirm(subject.id,'export',['--output',linkPath]),false),/PRIVACY_OPERATION_FAILED/);
  assert.equal(await readFile(exportPath,'utf8'),raw);
  assert.match(await cli(confirm(subject.id,'export',['--output',resolve('privacy-review-fixture.json')]),false),/OUTPUT_MUST_BE_OUTSIDE_REPO/);
  const spExport=join(temp,'specialist-draft.json');await cli(confirm(specialist.id,'export',['--output',spExport]));
  const specialistRaw=await readFile(spExport,'utf8'), extracted=JSON.parse(specialistRaw);
  assert.equal(extracted.records.ownCredits.length,1);
  assert.equal(extracted.records.ownPaymentEventMetadata.length,1);
  assert.equal(extracted.records.ownMediaMetadata.length,1);
  assert.ok(!specialistRaw.includes('MEDIA_BINARY_SENTINEL'));
  assert.ok(!specialistRaw.includes('subject-contact@example.org'));
  assert.ok(!specialistRaw.includes('OWN_SENT_SENTINEL'));
  const report=await cli(['retention','--before',new Date().toISOString().slice(0,10)]);
  assert.equal(report.readOnly,true);
  assert.ok(report.counts.oldMedia>=1&&report.counts.oldClosedInquiries>=1&&report.counts.oldBillingEvents>=1);
  assert.ok(await exists(subject.id));
  assert.equal((await db.query('SELECT count(*)::int AS n FROM credit_ledger WHERE specialist_id=$1',[sp])).rows[0].n,1);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM billing_events WHERE event_id=$1',[eventId])).rows[0].n,1);
  // A new/unknown FK must never turn this restricted account-row deletion into a cascade.
  await db.query('CREATE TABLE privacy_ci_unknown_reference (user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE)');
  try {
    await db.query('INSERT INTO privacy_ci_unknown_reference VALUES ($1)',[emptyId]);
    assert.match(await cli(erase(emptyId),false),/ERASURE_MANUAL_REVIEW_REQUIRED/);
    assert.ok(await exists(emptyId));
    assert.equal((await db.query('SELECT count(*)::int AS n FROM privacy_ci_unknown_reference')).rows[0].n,1);
  } finally { await db.query('DROP TABLE privacy_ci_unknown_reference'); }
  assert.equal((await cli(erase(emptyId))).accountRowDeleted,true);
  assert.equal(await exists(emptyId),false);
  assert.equal(await createGetAuthUser(db,secret)({headers:{authorization:'Bearer '+registered.token}}),null);
  await direct(app,'POST','/auth/login',{email:newEmail,password},401);
  console.log('Private Privacy-CLI: echter DB-Dry-run, gezielter Review-Export 0600, kein Überschreiben/Repo-Export, Fremddaten-Minimierung, gesperrte komplexe Löschung/ADMIN und explizite leere Kontozeilenlöschung; Retention-Inventur read-only.');
} finally {
  await app.close();await approved.close();await launchClosed.close();await pool.end();await rm(temp,{recursive:true,force:true});
}
