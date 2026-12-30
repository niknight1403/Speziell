// S22 runs only inside the S21 verified ephemeral schema and loopback server.
import {syntheticJpeg} from './synthetic-jpeg.mjs';
import {syntheticFixtureLocation} from './synthetic-fixture.mjs';
import {randomUUID} from 'node:crypto';
import {withInternalBrowser,waitFor,check} from './internal-browser.mjs';
export async function testCustomerJourney({db,base,accounts,profile,fakeAccount}){
  const customer=accounts.find(a=>a.role==='CUSTOMER'),specialist=accounts.find(a=>a.role==='SPECIALIST'),admin=accounts.find(a=>a.role==='ADMIN');
  const other=await fakeAccount('CUSTOMER'),b=await fakeAccount('SPECIALIST');
  async function call(method,path,token,body,status=200){
    const res=await fetch(base+path,{method,headers:{...(token?{authorization:'Bearer '+token}:{}),...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
    check(res.status===status,'S22_HTTP_'+method+'_'+status+'_GOT_'+res.status);
    return res.json();
  }
  async function login(a){return (await call('POST','/auth/login',null,{email:a.email,password:a.password})).token;}
  const [ct,st,at,ot,bt]=await Promise.all([customer,specialist,admin,other,b].map(login));
  const niche=(await db.query("SELECT id FROM niches WHERE slug='mikrozement'")).rows[0].id;
  const second=(await db.query("INSERT INTO specialist_profiles (user_id,company_name,postal_code,city,latitude,longitude,service_radius_km) VALUES ($1,'Fiktiver Zweitbetrieb',$2,$3,$4,$5,30) RETURNING id",[b.id,syntheticFixtureLocation.postalCode,syntheticFixtureLocation.city,syntheticFixtureLocation.latitude,syntheticFixtureLocation.longitude])).rows[0].id;
  await db.query("INSERT INTO specialist_niches (specialist_id,niche_id,method_summary_de) VALUES ($1,$2,'Synthetische Prüfung')",[second,niche]);
  // Use actual uploaded image payload through Studio before matching; never a fake production reference.
  const jpeg=syntheticJpeg();
  for(const [sid,token] of [[profile,st],[second,bt]]){
    const upload=await fetch(base+'/media',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'image/jpeg'},body:jpeg});
    check(upload.status===201,'S22_MEDIA_UPLOAD_FAILED');
    const key=(await upload.json()).fileKey;
    await call('PUT','/studio/portfolio',token,{nicheId:niche,title:'Synthetische Testreferenz',fileKey:key});
    await call('PUT','/showcase/profile',token,{tags:['mikrozement'],freeKm:20,eurPerKm:0});
  }
  const details={tags:['mikrozement'],region:syntheticFixtureLocation.region,description:'Rein synthetische Kundenanfrage für eine Oberflächenprüfung. Keine tatsächlichen Personen oder Aufträge.',contactName:'Synthetischer Name',contactEmail:'synthetisch@example.invalid',contactPhone:'00000000'};
  const edit={...details,description:details.description+' Geänderte Fassung.'};
  let inquiryId;
  await withInternalBrowser(base,async browser=>{
    const {evaluate,go,login,logout,visible}=browser;
    await go('/');await login(customer);
    await waitFor(()=>visible('.project-start button'),'S22_NEW_INQUIRY_MISSING');
    await evaluate("document.querySelector('.project-start input[value="+JSON.stringify(niche)+"]').click();document.querySelector('.project-start button[type=submit]').click()");
    await waitFor(()=>visible('#inquiry-details'),'S22_DETAILS_FORM_MISSING');
    inquiryId=(await db.query('SELECT id FROM inquiries WHERE customer_id=$1',[customer.id])).rows[0].id;
    const path='/inquiries/'+inquiryId;
    check(await evaluate("!document.querySelector('#project-location')"),'S22_MATCH_VISIBLE_WITHOUT_DETAILS');
    check((await call('POST',path+'/match',ct,{customerLat:syntheticFixtureLocation.latitude,customerLon:syntheticFixtureLocation.longitude},409)).error==='DETAILS_REQUIRED','S22_MATCH_GATE_MISSING');
    await call('GET',path+'/details',ot,undefined,403);
    await call('POST',path+'/details',ot,details,403);
    await call('POST',path+'/details',ct,{...details,description:'kurz'},400);
    await call('POST',path+'/details',ct,{...details,granted:true},400);
    async function save(d){
      await evaluate("(()=>{const f=document.querySelector('#inquiry-details');const d="+JSON.stringify({...d,tags:d.tags.join(',')})+";for(const [k,v] of Object.entries(d)){f.elements[k].value=v;f.elements[k].dispatchEvent(new Event('input',{bubbles:true}));}f.querySelector('button').click();return true;})()");
      await waitFor(()=>evaluate("document.querySelector('#details-status')?.textContent.includes('Gespeichert')&&document.querySelector('#inquiry-details textarea')?.value==="+JSON.stringify(d.description)+"&&document.getElementById('msg').textContent.includes('Projektdetails gespeichert')"),'S22_DETAIL_SAVE_FAILED');
    }
    await save(details);await save(edit);
    const saved=await call('GET',path+'/details',ct);
    check(saved.details.description===edit.description&&saved.recipients.length===0,'S22_DETAILS_NOT_PERSISTED');
    check((await db.query('SELECT count(*)::int AS n FROM inquiry_details WHERE inquiry_id=$1',[inquiryId])).rows[0].n===1,'S22_EDIT_DUPLICATES');
    await evaluate("document.querySelector('#project-location input[name=lat]').value="+JSON.stringify(String(syntheticFixtureLocation.latitude))+";document.querySelector('#project-location input[name=lon]').value="+JSON.stringify(String(syntheticFixtureLocation.longitude))+";document.querySelector('#project-location button[type=submit]').click()");
    await waitFor(()=>evaluate("document.querySelectorAll('.contact-permission').length===2"),'S22_TWO_MATCHES_MISSING');
    check(await evaluate("Array.from(document.querySelectorAll('.contact-permission')).every(x=>x.textContent.includes('Keine Kontaktfreigabe'))"),'S22_IMPLICIT_CONSENT');
    await call('POST',path+'/details',ct,details,409);
    await call('PUT',path+'/contact-consent/'+profile,ot,{granted:true},403);
    await call('PUT',path+'/contact-consent/'+profile,at,{granted:true},403);
    await call('PUT',path+'/contact-consent/'+profile,ct,{granted:'true'},400);
    await call('PUT',path+'/contact-consent/'+randomUUID(),ct,{granted:true},404);
    await call('POST','/admin/inquiries/'+inquiryId+'/qualify',at);
    for(const tok of [st,bt]){
      await call('GET','/leads/'+inquiryId+'/contact',tok,undefined,403);
      check((await call('POST','/leads/'+inquiryId+'/unlock',tok,undefined,409)).error==='CONTACT_CONSENT_REQUIRED','S22_UNLOCK_NO_CONSENT');
    }
    const card="Array.from(document.querySelectorAll('#view section')).find(x=>x.querySelector('h2')?.textContent.includes('Fiktiver interner Testbetrieb'))";
    await evaluate(card+".querySelectorAll('button')[0].click()");
    await waitFor(()=>evaluate(card+".querySelector('.contact-permission')?.textContent.includes('erteilt')"),'S22_GRANT_FORM_FAILED');
    await logout('token');
  });
  console.log('PASS S22 actual browser create, validate, save, edit, match, explicit recipient grant; wrong-owner and no implicit consent blocked.');
  const path='/inquiries/'+inquiryId,lead='/leads/'+inquiryId;
  const consent=(sid,granted)=>call('PUT',path+'/contact-consent/'+sid,ct,{granted});
  const msgPath=sid=>path+'/matches/'+sid+'/messages';
  async function grantCount(){return (await db.query('SELECT count(*)::int AS n FROM inquiry_contact_consents WHERE inquiry_id=$1 AND revoked_at IS NULL',[inquiryId])).rows[0].n;}
  check(await grantCount()===1,'S22_GRANT_SCOPE_FAILED');
  const grantTime=(await db.query('SELECT granted_at::text AS t FROM inquiry_contact_consents WHERE inquiry_id=$1 AND specialist_id=$2',[inquiryId,profile])).rows[0].t;
  await consent(profile,true);
  check((await db.query('SELECT granted_at::text AS t FROM inquiry_contact_consents WHERE inquiry_id=$1 AND specialist_id=$2',[inquiryId,profile])).rows[0].t===grantTime,'S22_GRANT_REPEAT_MUTATED');
  await call('GET',lead+'/contact',st,undefined,403);
  await call('POST',lead+'/unlock',st,undefined,402);
  // Deterministic real PostgreSQL race: transaction holding the same advisory
  // lock revokes; the simultaneous unlock must observe the committed revocation.
  await db.query('BEGIN');
  try {
    await db.query('SELECT pg_advisory_xact_lock(hashtext($1::text))',[inquiryId]);
    await db.query('UPDATE inquiry_contact_consents SET revoked_at=NOW() WHERE inquiry_id=$1 AND specialist_id=$2',[inquiryId,profile]);
    let finished=false;
    const pending=call('POST',lead+'/unlock',st,undefined,409).then(r=>{finished=true;return r;},e=>{finished=true;return {error:'UNEXPECTED_HTTP_RESULT'};});
    await new Promise(r=>setTimeout(r,200));
    check(!finished,'S22_UNLOCK_DID_NOT_WAIT_FOR_REVOCATION');
    await db.query('COMMIT');
    check((await pending).error==='CONTACT_CONSENT_REQUIRED','S22_RACE_OBSERVED_STALE_GRANT');
  }catch(e){await db.query('ROLLBACK');throw e;}
  await consent(profile,true);
  console.log('PASS S22 unlock waits for real PostgreSQL revocation transaction and rejects stale grant.');
  await db.query("INSERT INTO credit_ledger (specialist_id,delta,reason,ref_key) VALUES ($1,10,'PURCHASE',$2)",[profile,'synthetic-only:'+randomUUID()]);
  await call('POST',lead+'/unlock',st);
  await call('POST',lead+'/unlock',st);
  check((await db.query("SELECT count(*)::int AS n,sum(delta)::int AS total FROM credit_ledger WHERE specialist_id=$1 AND reason='UNLOCK'",[profile])).rows[0].n===1,'S22_DUPLICATE_CHARGE');
  const contact=await call('GET',lead+'/contact',st);check(contact.contact_name===details.contactName&&contact.contact_email===details.contactEmail,'S22_CONTACT_GRANT_FAILED');
  await call('GET',lead+'/contact',bt,undefined,403);
  const pii=details.contactName+' '+details.contactEmail+' '+details.contactPhone;
  await call('POST',msgPath(profile),ct,{body:pii,clientMessageId:randomUUID()});
  // Revocation through actual browser action.
  await withInternalBrowser(base,async browser=>{
    const {go,login,evaluate,logout}=browser;await go('/');await login(customer);
    await waitFor(()=>evaluate("!!document.querySelector('.inquiry-list .row')"),'S22_REOPEN_MISSING');
    await evaluate("document.querySelector('.inquiry-list .row').click()");
    await waitFor(()=>evaluate("Array.from(document.querySelectorAll('button')).some(b=>b.textContent==='Kontaktfreigabe widerrufen')"),'S22_REVOKE_MISSING');
    await evaluate("Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Kontaktfreigabe widerrufen').click()");
    await waitFor(()=>evaluate("document.getElementById('msg').textContent.includes('widerrufen')"),'S22_REVOKE_FORM_FAILED');
    await logout('token');
  });
  await consent(profile,false);
  await call('GET',lead+'/contact',st,undefined,403);
  await call('POST',lead+'/unlock',st,undefined,409);
  const masked=await call('GET',msgPath(profile),st);
  check(masked.messages.every(m=>!m.body.includes(details.contactName)&&!m.body.includes(details.contactEmail)&&!m.body.includes(details.contactPhone)),'S22_REVOKED_MESSAGE_LEAK');
  const normal=await call('POST',msgPath(profile),ct,{body:'Allgemeine Projektfrage',clientMessageId:randomUUID()});
  check(normal.body==='Allgemeine Projektfrage','S22_GENERAL_MESSAGE_BROKEN');
  // Simulate legacy paid unlock (pre-migration), no grant; then accept offered price, still no contact access.
  await db.query('INSERT INTO lead_unlocks (inquiry_id,specialist_id,credits) VALUES ($1,$2,2)',[inquiryId,second]);
  await call('GET',lead+'/contact',bt,undefined,403);
  await call('POST',lead+'/unlock',bt,undefined,409);
  await call('POST',path+'/transition',bt,{targetStatus:'QUOTED',specialistId:second,quotedAmountEur:1200});
  const offer=(await call('GET',path,ct)).matches.find(m=>m.specialistId===second);
  await call('POST',path+'/transition',ct,{targetStatus:'BOOKED',specialistId:second,quoteRevision:offer.quoteRevision,acceptedAmountEur:offer.quotedAmountEur});
  await call('GET',lead+'/contact',bt,undefined,403);
  await consent(second,true);
  check((await call('GET',lead+'/contact',bt)).contact_email===details.contactEmail,'S22_BOOKED_EXPLICIT_GRANT_FAILED');
  await consent(second,false);
  await call('GET',lead+'/contact',bt,undefined,403);
  check(await grantCount()===0,'S22_REVOKE_SCOPE_FAILED');
  // A grant is not inferred from prior financial or booking records; no additional charge/refund on revocation.
  const ledger=(await db.query("SELECT count(*)::int AS n, sum(delta)::int AS balance FROM credit_ledger WHERE specialist_id=$1",[profile])).rows[0];
  check(ledger.n===2&&ledger.balance===8,'S22_LEDGER_CHANGED_BY_REVOCATION');
  console.log('PASS S22 explicit grant/repeat, paid unlock exactly once, actual browser revocation, legacy unlock/accepted quote fail closed, previous chat contact masked, normal chat retained, ledger unchanged by revocation.');
}
