// S26: ONLY verified S21 ephemeral schema/loopback, no real candidate or production activity.
import {createHash,randomUUID} from 'node:crypto';
import {canonicalJson} from '../dist/pilot/evidence.js';
import {withInternalBrowser,waitFor,check} from './internal-browser.mjs';
export async function testPilotEvidence({db,base,accounts}){
  const admin=accounts.find(a=>a.role==='ADMIN'),customer=accounts.find(a=>a.role==='CUSTOMER'),specialist=accounts.find(a=>a.role==='SPECIALIST');
  async function raw(method,path,token,body){
    const res=await fetch(base+path,{method,headers:{...(token?{authorization:'Bearer '+token}:{}),...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
    const text=await res.text();return {status:res.status,json:JSON.parse(text),text,cache:res.headers.get('cache-control')};
  }
  async function call(method,path,token,body,status=200){
    const r=await raw(method,path,token,body);check(r.status===status,'S26_HTTP_'+method+'_'+status+'_GOT_'+r.status);return r.json;
  }
  async function auth(a){return (await call('POST','/auth/login',null,{email:a.email,password:a.password})).token;}
  const [at,ct,st]=await Promise.all([admin,customer,specialist].map(auth));
  const path='/studio/pilot',evidencePath=path+'/evidence';
  const snapshot=async()=> (await db.query("SELECT to_jsonb(p)::text AS pilot,(SELECT count(*)::int FROM pilot_audit) AS audit,(SELECT count(*)::int FROM pilot_candidates) AS candidates FROM speziell_pilot p WHERE id=1")).rows[0];
  const baseline=async()=> (await db.query("SELECT (SELECT count(*)::int FROM users) AS users,(SELECT count(*)::int FROM inquiries) AS inquiries,(SELECT count(*)::int FROM inquiry_messages) AS messages,(SELECT count(*)::int FROM credit_ledger) AS credits,(SELECT count(*)::int FROM billing_events) AS billing,(SELECT count(*)::int FROM showcase_projects) AS projects,(SELECT count(*)::int FROM pilot_inquiries) AS links")).rows[0];
  const baseCounts=await baseline();
  const sentinel='S26_PRIVATE_'+randomUUID();
  const candidate={name:'Synthetischer Betrieb '+sentinel,city:'Heinsberg',niche:'mikrozement',sourceUrl:'https://example.invalid/'+sentinel,evidence:'Nur synthetischer Testnotiz '+sentinel+' testperson@example.invalid',status:'candidate'};
  const second={...candidate,name:'Zweiter synthetischer Betrieb '+sentinel,sourceUrl:'https://example.invalid/zweiter-'+sentinel};
  const verify=envelope=>{
    const report=envelope.report;
    check(envelope.canonicalization==='sorted-keys-utf8-compact-json-v1'&&envelope.sha256===createHash('sha256').update(canonicalJson(report),'utf8').digest('hex'),'S26_DIGEST_INVALID');
    check(report.consistency==='postgresql-repeatable-read-read-only','S26_READ_ONLY_SOURCE_MISSING');
    check(!JSON.stringify(envelope).includes(sentinel)&&!JSON.stringify(envelope).includes('testperson@example.invalid')&&!JSON.stringify(envelope).includes('example.invalid'),'S26_RAW_PRIVATE_DATA_EXPOSED');
    check(report.safeguards.budgetCents===0&&!report.safeguards.automatedOutreachImplemented&&!report.safeguards.automatedPaymentsImplemented&&report.safeguards.externalManualActivity==='not_tracked','S26_FALSE_ACTIVITY_CLAIM');
    check(!report.gate.currentLegal&&!report.gate.canApproveOutreach&&!report.gate.noticesConfigured,'S26_GATE_OPEN');
    for(const k of ['optedIn','approved','feedback','profiles','inquiries','offers'])check(report.metrics[k]===0,'S26_FALSE_ACTIVITY_METRIC');
    return report;
  };
  async function evidence(){
    const before=await snapshot(),r=await raw('GET',evidencePath,at),after=await snapshot();
    check(r.status===200&&r.cache==='private, no-store','S26_EVIDENCE_CACHE_OR_STATUS');
    check(JSON.stringify(before)===JSON.stringify(after),'S26_READ_ONLY_ENDPOINT_MUTATED_STATE');
    return verify(r.json);
  }
  for(const [token,status] of [[null,401],[ct,403],[st,403]])await call('GET',evidencePath,token,undefined,status);
  const initial=await evidence();
  check(initial.status.stored==='ready'&&initial.status.day===0&&initial.metrics.candidates===0,'S26_INITIAL_PILOT_NOT_READY_ZERO');
  // Real browser private import; no outreach, consent or profile updates.
  await withInternalBrowser(base,async browser=>{
    const {go,login,evaluate,logout,visible}=browser;
    await go('/studio');await login(admin);
    await waitFor(()=>evaluate("Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='Pilot öffnen')"),'S26_PILOT_OPEN_MISSING');
    await evaluate("Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='Pilot öffnen').click()");
    await waitFor(()=>visible('.pilot-grid'),'S26_DASHBOARD_MISSING');
    await evaluate("(()=>{const form=Array.from(document.querySelectorAll('form')).find(f=>f.querySelector('button')?.textContent==='Kandidaten privat importieren');form.querySelector('textarea').value="+JSON.stringify(JSON.stringify([candidate,second,candidate]))+";form.querySelector('button').click();return true;})()");
    await waitFor(()=>evaluate("document.getElementById('message').textContent.includes('2 neu, 1 Duplikate')"),'S26_BROWSER_IMPORT_FAILED');
    await logout('studio-token');
  });
  const imported=await evidence();check(imported.metrics.candidates===2&&imported.currentCandidateStages.candidate===2,'S26_IMPORTED_CANDIDATE_COUNT_WRONG');
  await call('POST',path+'/control',at,{action:'start'});
  const running=await evidence();check(running.status.stored==='running'&&running.status.day===1,'S26_START_NOT_RUNNING');
  await call('POST',path+'/legal',at,{verified:true,evidence:'Synthetische Prüfung ohne Freigabe',confirmed:true},409);
  const candidateId=(await db.query('SELECT id FROM pilot_candidates ORDER BY id LIMIT 1')).rows[0].id;
  await call('POST',path+'/candidates/'+candidateId,at,{action:'approve',evidence:'Keine tatsächliche Einwilligung',confirmed:true},409);
  check((await db.query("SELECT count(*)::int AS n FROM pilot_candidates WHERE consent_at IS NOT NULL OR approved_at IS NOT NULL OR feedback_at IS NOT NULL OR profile_id IS NOT NULL")).rows[0].n===0,'S26_FALSE_CONSENT_OR_PROFILE');
  await call('POST',path+'/control',at,{action:'pause'});
  const paused=await evidence();check(paused.status.stored==='paused'&&paused.status.effective==='paused','S26_PAUSE_FAILED');
  // Controlled test-only deadline boundary in the already verified schema.
  await db.query("UPDATE speziell_pilot SET started_at=now()-interval '336 hours 1 second',ends_at=now()-interval '1 second' WHERE id=1");
  const pending=await evidence();
  check(pending.status.stored==='paused'&&pending.status.effective==='finished'&&pending.status.reconciliation==='expiry_pending'&&pending.status.day===14,'S26_READ_ONLY_EXPIRY_PROJECTION_WRONG');
  const reconciled=await call('GET',path,at);
  check(reconciled.plan.state==='finished','S26_ACTUAL_EXPIRY_NOT_RECONCILED');
  let final=await evidence();
  check(final.status.reconciliation==='frozen_final'&&final.measurement.basis==='frozen_final_snapshot'&&final.status.stored==='finished'&&final.metrics.candidates===2,'S26_FROZEN_FINAL_MISSING');
  check(final.tasks.every(t=>t.status==='missed'),'S26_FINAL_MISSED_STATES_WRONG');
  const frozen=JSON.stringify((await db.query('SELECT snapshot FROM speziell_pilot WHERE id=1')).rows[0].snapshot);
  await call('POST',path+'/decision',at,{decision:'revise',evidence:'Synthetische Entscheidung '+sentinel,confirmed:true});
  await call('POST',path+'/candidates/'+candidateId,at,{action:'withdraw',evidence:'Synthetischer Ausschluss '+sentinel,confirmed:true});
  final=await evidence();
  check(final.status.decision==='revise'&&final.currentCandidateStages.withdrawn===1&&final.metrics.candidates===2,'S26_FROZEN_HISTORICAL_OR_CURRENT_STAGE_WRONG');
  check(JSON.stringify((await db.query('SELECT snapshot FROM speziell_pilot WHERE id=1')).rows[0].snapshot)===frozen,'S26_FROZEN_SNAPSHOT_REWRITTEN');
  console.log('PASS S26 read-only repeatable-read evidence, actual browser private deduplicated import, locked start/pause/expiry projection and actual final reconcile, frozen snapshot unchanged, redacted current audit/state, no fabricated consent or activity.');
  // Actual Chromium export of exactly the already displayed, locally verified
  // report; downloaded bytes read from this owned temporary browser directory.
  await withInternalBrowser(base,async browser=>{
    const {go,login,evaluate,logout,visible,prepareEvidenceDownload,readEvidenceDownload}=browser;
    await go('/studio');await login(admin);
    await waitFor(()=>evaluate("Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='Pilot öffnen')"),'S26_FINAL_PILOT_OPEN_MISSING');
    await evaluate("Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='Pilot öffnen').click()");
    await waitFor(()=>visible('.pilot-grid'),'S26_FINAL_DASHBOARD_MISSING');
    const before=await snapshot();
    await evaluate("Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Aggregierten Pilotnachweis laden').click()");
    await waitFor(()=>visible('#pilot-evidence-digest'),'S26_REPORT_UI_MISSING');
    check(await evaluate("!document.getElementById('main').textContent.includes("+JSON.stringify(sentinel)+")"),'S26_PRIVATE_TEXT_VISIBLE_IN_REPORT');
    const digest=await evaluate("document.getElementById('pilot-evidence-digest').textContent");
    await prepareEvidenceDownload();
    await evaluate("Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='JSON-Bericht speichern').click()");
    const download=JSON.parse(await readEvidenceDownload());
    const report=verify(download);
    check(download.sha256===digest&&report.status.stored==='finished'&&report.metrics.candidates===2,'S26_DOWNLOAD_NOT_EXACT_DISPLAYED_SNAPSHOT');
    check(JSON.stringify(before)===JSON.stringify(await snapshot()),'S26_BROWSER_REPORT_OR_EXPORT_MUTATED_PILOT');
    await logout('studio-token');
  });
  check(JSON.stringify(baseCounts)===JSON.stringify(await baseline()),'S26_REHEARSAL_MUTATED_MARKETPLACE_OR_BILLING');
  const legal=await call('GET','/legal/status');check(!legal.imprintConfigured&&!legal.privacyConfigured&&!legal.publicSignupAllowed,'S26_PRODUCTION_LAUNCH_GATE_CHANGED');
  console.log('PASS S26 Chromium admin aggregate report and exact locally SHA-256 verified JSON download, non-admin denied, unchanged pilot snapshot/audit on export, unchanged users/inquiries/messages/credits/billing/project/link totals and all public/legal gates closed.');
}
