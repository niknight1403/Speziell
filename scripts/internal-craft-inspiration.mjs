import {reviewSnapshot} from './internal-craft-review-requests.mjs';
// S38 actual customer inquiry provenance, existing match and consent gates.
import {randomUUID} from 'node:crypto';
import {syntheticJpeg} from './synthetic-jpeg.mjs';
import {withInternalBrowser,waitFor,check} from './internal-browser.mjs';
import {collectReviewExport,retentionInventory} from '../dist/privacy/requests.js';
export async function testCraftInspiration({db,base,accounts,fakeAccount}){
  const customer=accounts.find(a=>a.role==='CUSTOMER'),admin=accounts.find(a=>a.role==='ADMIN');
  const other=await fakeAccount('CUSTOMER'),owner=await fakeAccount('SPECIALIST');
  // The inspiration owner intentionally has no specialist_niches or verified
  // reference, only these approved craft media. It must not bypass readiness.
  const profile=(await db.query("INSERT INTO specialist_profiles(user_id,company_name,postal_code,city,latitude,longitude,service_radius_km) VALUES($1,'S38 Fiktiver Testbetrieb','52525','Fiktiver Testort',51.06,6.1,30) RETURNING id",[owner.id])).rows[0].id;
  const login=async a=>{const r=await fetch(base+'/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:a.email,password:a.password})});check(r.status===200,'S38_LOGIN_FAILED');return(await r.json()).token;};
  const [ct,at,ot,pt]=await Promise.all([customer,admin,owner,other].map(login));
  async function response(method,path,token,body){body=await reviewSnapshot(db,path,body);return fetch(base+path,{method,headers:{...(token?{authorization:'Bearer '+token}:{}),...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});}
  async function call(method,path,token,body,status=200){const r=await response(method,path,token,body);check(r.status===status,'S38_HTTP_'+status+'_GOT_'+r.status);return r.json();}
  const niche=(await db.query("SELECT id FROM niches WHERE slug='mikrozement' AND is_active=TRUE")).rows[0].id;
  const details={category:'fugenlos-stein-marmor',title:'S38 Inspirationsprobe A',description:'Rein synthetische Arbeitsprobe zur isolierten Herkunftsprüfung.',materials:'Stein',technique:'S38 Eigenes Verfahren',applications:'Innenraum',rights:true};
  const upload=(i,title)=>call('POST','/craft/cards',ot,{...details,title,mime:'image/jpeg',base64:syntheticJpeg(120+i).toString('base64')},201);
  const source=await upload(1,details.title),pending=await upload(2,'S38 Verborgene Inspirationsprobe');
  const review=(revision,approved=true)=>call('POST','/craft/cards/'+source.id+'/review',at,{approved,revision});
  await review(source.revision);
  const intent='Ich möchte eine ähnlich strukturierte Oberfläche für ein fiktives internes Testprojekt, ohne echten Auftrag. Kontakt test-s38@example.invalid';
  const masked=intent.replace('test-s38@example.invalid','[Kontakt verborgen]');
  const payload=async(card=source,opts={})=>{
    const current=(await db.query('SELECT moderation_revision FROM craft_cards WHERE id=$1',[card.id])).rows[0];
    return {nicheId:niche,inspiration:{cardId:card.id,revision:card.revision,moderationRevision:current?.moderation_revision??card.moderationRevision??1,clientRequestId:randomUUID(),intent,confirmed:true,...opts}};
  };
  const count=async()=>Number((await db.query('SELECT count(*)::int AS n FROM inquiries WHERE customer_id=$1',[customer.id])).rows[0].n);
  const before=await count();
  await call('POST','/inquiries',null,await payload(),401);await call('POST','/inquiries',ot,await payload(),403);
  await call('POST','/inquiries',ct,await payload(pending),409);await call('POST','/inquiries',ct,await payload(source,{revision:2}),409);
  await call('POST','/inquiries',ct,await payload(source,{confirmed:false}),400);
  await call('POST','/inquiries',ct,{...await payload(),nicheId:randomUUID()},404);
  check(await count()===before,'S38_INVALID_ORIGIN_CREATED_INQUIRY');
  const ledgerBefore=(await db.query('SELECT count(*)::int AS n FROM credit_ledger')).rows[0].n;
  let first;
  await withInternalBrowser(base,async browser=>{
    await browser.go('/');await browser.login(customer);
    await waitFor(()=>browser.evaluate("Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='Meisterstücke ansehen')"),'S38_ENTRY');
    await browser.evaluate("Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='Meisterstücke ansehen').click()");
    await waitFor(()=>browser.visible('#craft-discovery-filter'),'S38_SEARCH_FORM');
    await browser.evaluate("(()=>{const f=document.querySelector('#craft-discovery-filter');f.querySelector('[name=q]').value='S38 Inspirationsprobe';f.querySelector('button[type=submit]').click();return true})()");
    await waitFor(()=>browser.evaluate("document.querySelector('#craft-discovery-filter').dataset.appliedQuery==='S38 Inspirationsprobe'&&document.querySelectorAll('#craft-discovery-cards .craft-card').length===1"),'S38_SOURCE_VISIBLE');
    await browser.evaluate("Array.from(document.querySelector('#craft-discovery-cards .craft-card').querySelectorAll('button')).find(b=>b.textContent.trim()==='Projekt anfragen').click()");
    await waitFor(()=>browser.visible('#craft-inspiration-form'),'S38_FORM_MISSING');
    check(await browser.evaluate("document.getElementById('view').innerText.includes('nicht automatisch bevorzugt')&&!document.querySelector('#craft-inspiration-confirm').checked"),'S38_EXPLICIT_INTENT_MISSING');
    await browser.evaluate("(()=>{const f=document.querySelector('#craft-inspiration-form');f.elements.nicheId.value="+JSON.stringify(niche)+";f.elements.intent.value="+JSON.stringify(intent)+";f.querySelector('button[type=submit]').click();return true})()");
    check(await count()===before,'S38_UNCONFIRMED_CREATED_INQUIRY');
    await browser.evaluate("document.querySelector('#craft-inspiration-confirm').click();document.querySelector('#craft-inspiration-form button[type=submit]').click()");
    await waitFor(()=>browser.visible('#inquiry-inspiration'),'S38_INQUIRY_PROVENANCE_UI');
    check(await browser.evaluate("(()=>{const p=document.querySelector('#inquiry-inspiration'),f=document.querySelector('#inquiry-details');return p.innerText.includes('S38 Inspirationsprobe A')&&p.innerText.includes('[Kontakt verborgen]')&&!p.innerText.includes('example.invalid')&&f.elements.description.value==="+JSON.stringify(masked)+"&&!f.elements.contactName.value&&!f.elements.contactEmail.value&&!f.elements.contactPhone.value&&!document.querySelector('#project-location')})()"),'S38_PREFILL_OR_CONTACT_GATE');
    for(const size of [[320,844],[390,844],[844,390]]){await browser.reflow(...size,true);check(await browser.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),'S38_MOBILE_OVERFLOW');}
    first=(await db.query(`SELECT o.*,i.status,i.niche_id FROM inquiry_craft_origins o JOIN inquiries i ON i.id=o.inquiry_id WHERE o.customer_id=$1 AND o.original_card_id=$2`,[customer.id,source.id])).rows[0];
    check(first?.status==='SUBMITTED'&&first.niche_id===niche&&first.source_revision===1&&first.card_id===source.id&&first.source_intent===masked&&await count()===before+1,'S38_ATOMIC_PROVENANCE');
    const path='/inquiries/'+first.inquiry_id;
    await call('POST',path+'/match',ct,{customerLat:51.06,customerLon:6.1},409);
    const data={tags:'mikrozement',region:'heinsberg',description:masked+' Weitere Details der synthetischen Testfläche.',contactName:'Synthetischer Name',contactEmail:'synthetisch@example.invalid',contactPhone:'00000000'};
    await browser.evaluate("(()=>{const f=document.querySelector('#inquiry-details'),d="+JSON.stringify(data)+";for(const [k,v] of Object.entries(d)){f.elements[k].value=v;f.elements[k].dispatchEvent(new Event('input',{bubbles:true}));}f.querySelector('button').click();return true})()");
    await waitFor(()=>browser.evaluate("document.querySelector('#details-status')?.textContent.includes('Gespeichert')&&!!document.querySelector('#project-location')"),'S38_DETAILS_NOT_SAVED');
    await browser.evaluate("document.querySelector('#project-location input[name=lat]').value='51.06';document.querySelector('#project-location input[name=lon]').value='6.1';document.querySelector('#project-location button[type=submit]').click()");
    await waitFor(()=>browser.evaluate("document.getElementById('view').innerText.includes('Betriebe gefunden')"),'S38_MATCH_UI_FAILED');
    await browser.logout('token');
  });
  const path='/inquiries/'+first.inquiry_id,origin=path+'/inspiration';
  check((await db.query('SELECT count(*)::int AS n FROM inquiry_matches WHERE inquiry_id=$1 AND specialist_id=$2',[first.inquiry_id,profile])).rows[0].n===0,'S38_INSPIRATION_BYPASSED_READINESS');
  check((await db.query('SELECT count(*)::int AS n FROM inquiry_contact_consents WHERE inquiry_id=$1',[first.inquiry_id])).rows[0].n===0,'S38_IMPLICIT_CONTACT_GRANT');
  check((await db.query('SELECT count(*)::int AS n FROM credit_ledger')).rows[0].n===ledgerBefore,'S38_UNEXPECTED_CREDITS');
  const retry=await payload(source,{clientRequestId:first.client_request_id,moderationRevision:first.source_moderation_revision});
  const replay=await call('POST','/inquiries',ct,retry,200);check(replay.replayed&&replay.inquiryId===first.inquiry_id&&await count()===before+1,'S38_RETRY_DUPLICATE');
  await call('POST','/inquiries',ct,{...retry,inspiration:{...retry.inspiration,intent:'Neue abweichende Beschreibung für einen Test.'}},409);
  await call('GET',origin,pt,undefined,404);await call('DELETE',origin,pt,undefined,404);await call('GET',origin,ot,undefined,403);await call('GET',origin,at,undefined,403);
  const current=(await call('GET',origin,ct)).inspiration;
  check(current.available&&current.title===details.title&&current.intent===masked&&!('specialist_id' in current)&&!('card_id' in current),'S38_CURRENT_PROVENANCE_LEAK');
  await call('PUT','/craft/cards/'+source.id,ot,{...details,title:'S38 Neue Fassung A',revision:1});
  const edited=(await call('GET',origin,ct)).inspiration;check(!edited.available&&edited.title===null&&edited.intent===masked&&edited.revision===1,'S38_EDITED_SOURCE_LEAK');
  await call('GET','/craft/cards/'+source.id+'/media?revision='+source.revision,ct,undefined,404);
  await call('POST','/inquiries',ct,await payload(source),409);
  await review(2);
  check(!(await call('GET',origin,ct)).inspiration.available,'S38_NEW_REVISION_RESURRECTED_OLD');
  // Real creation waits on identical approval/withdrawal lock and sees the
  // committed withdrawal, not the previously visible revision.
  let waiting;await db.query('BEGIN');try{
    await db.query('SELECT pg_advisory_xact_lock($1)',[1851716080]);
    await db.query("UPDATE craft_cards SET status='hidden',reviewed_at=now() WHERE id=$1",[source.id]);
    waiting=response('POST','/inquiries',ct,payload({...source,revision:2}));
    await waitFor(async()=>{const r=await db.query("SELECT count(*)::int AS n FROM pg_locks WHERE locktype='advisory' AND database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND classid=0 AND objid=1851716080 AND NOT granted");return r.rows[0].n>0;},'S38_REAL_ADVISORY_WAIT_NOT_OBSERVED',7000);
    await db.query('COMMIT');
  }catch(e){await db.query('ROLLBACK');if(waiting)await waiting.catch(()=>{});throw e;}
  check((await waiting).status===409&&await count()===before+1,'S38_CONCURRENT_STALE_ORIGIN_CREATED');
  await review(2);
  const second=await call('POST','/inquiries',ct,await payload({...source,revision:2}),201);
  const sameRevision=await upload(4,'S89 Same-revision moderation probe');
  await call('POST','/craft/cards/'+sameRevision.id+'/review',at,{approved:true,revision:sameRevision.revision});
  const sameOrigin=await call('POST','/inquiries',ct,await payload(sameRevision),201);
  await call('PUT','/craft/favorites/'+sameRevision.id,ct,{saved:true});
  const sameApproved=(await db.query('SELECT moderation_revision FROM craft_cards WHERE id=$1',[sameRevision.id])).rows[0].moderation_revision;
  await call('POST','/craft/cards/'+sameRevision.id+'/review',at,{approved:false,revision:sameRevision.revision,moderationRevision:sameApproved,reason:'quality'});
  check(!(await call('GET','/inquiries/'+sameOrigin.inquiryId+'/inspiration',ct)).inspiration.available,'S89_REVOKED_ORIGIN_STILL_AVAILABLE');
  check(!(await call('GET','/craft/favorites?view=ids',ct)).ids.includes(sameRevision.id),'S89_REVIEW_REVOKE_LEFT_FAVORITE');
  const sameHidden=(await db.query('SELECT moderation_revision FROM craft_cards WHERE id=$1',[sameRevision.id])).rows[0].moderation_revision;
  await call('POST','/craft/cards/'+sameRevision.id+'/review',at,{approved:true,revision:sameRevision.revision,moderationRevision:sameHidden,reason:'reviewed'});
  check(!(await call('GET','/inquiries/'+sameOrigin.inquiryId+'/inspiration',ct)).inspiration.available,'S89_SAME_REVISION_REREVIEW_RESURRECTED_ORIGIN');
  check(!(await call('GET','/craft/favorites?view=ids',ct)).ids.includes(sameRevision.id),'S89_REREVIEW_RESURRECTED_FAVORITE');
  await call('DELETE','/craft/cards/'+source.id,ot);
  const retained=(await db.query('SELECT original_card_id,card_id,source_revision FROM inquiry_craft_origins WHERE inquiry_id=$1',[second.inquiryId])).rows[0];
  check(retained.original_card_id===source.id&&retained.card_id===null&&retained.source_revision===2&&!(await call('GET','/inquiries/'+second.inquiryId+'/inspiration',ct)).inspiration.available,'S38_DELETED_CARD_PROVENANCE_LOST');
  const priorDetails=(await call('GET',path+'/details',ct)).details;
  // Explicit in-app detach does not remove previously saved project text or
  // change contact consent/quote/match. No hidden media can be re-accessed.
  await withInternalBrowser(base,async browser=>{
    await browser.go('/');await browser.login(customer);
    await waitFor(()=>browser.evaluate("Array.from(document.querySelectorAll('.inquiry-list .row')).some(x=>x.textContent.includes("+JSON.stringify(first.inquiry_id.slice(0,8))+"))"),'S38_REOPEN_INQUIRY');
    await browser.evaluate("Array.from(document.querySelectorAll('.inquiry-list .row')).find(x=>x.textContent.includes("+JSON.stringify(first.inquiry_id.slice(0,8))+")).click()");
    await waitFor(()=>browser.visible('#inquiry-inspiration'),'S38_HISTORICAL_ORIGIN_MISSING');
    check(await browser.evaluate("document.getElementById('inquiry-inspiration').innerText.includes('nicht mehr sichtbar')"),'S38_HISTORY_DISPLAY');
    await browser.evaluate("window.confirm=()=>true;document.querySelector('#inquiry-inspiration button').click()");
    await waitFor(()=>browser.evaluate("!document.getElementById('inquiry-inspiration')&&document.getElementById('msg').textContent.includes('Inspiration entfernt')"),'S38_UI_REMOVE_FAILED');
    await browser.logout('token');
  });
  check((await call('GET',origin,ct)).inspiration===null&&JSON.stringify((await call('GET',path+'/details',ct)).details)===JSON.stringify(priorDetails),'S38_REMOVE_CHANGED_PROJECT');
  const removed=(await db.query('SELECT revoked_at,source_intent,card_id FROM inquiry_craft_origins WHERE inquiry_id=$1',[first.inquiry_id])).rows[0];check(removed.revoked_at&&removed.source_intent===''&&removed.card_id===null,'S38_REVOKED_INTENT_RETENTION');
  const exported=await collectReviewExport(db,customer.id),otherExport=await collectReviewExport(db,other.id);
  const mine=exported.records.ownInquiryCraftOrigins;
  check(mine.length===2&&mine.some(x=>x.inquiry_id===first.inquiry_id&&x.source_intent==='')&&mine.some(x=>x.inquiry_id===second.inquiryId&&x.original_card_id===source.id&&!('title' in x)&&!('data' in x))&&otherExport.records.ownInquiryCraftOrigins.length===0,'S38_PRIVACY_EXPORT');
  check((await retentionInventory(db,new Date(Date.now()+60_000))).counts.oldCraftInquiryOrigins>=2,'S38_RETENTION');
  check((await db.query('SELECT count(*)::int AS n FROM credit_ledger')).rows[0].n===ledgerBefore,'S38_UNEXPECTED_REVENUE_OR_CREDITS');
  console.log('PASS S38 actual PostgreSQL exact approved revision inspiration with atomic owner inquiry and idempotent retry, genuine mobile customer form/detail/match/detach, no contact/credit/readiness bypass, stale and concurrent withdrawal denied, delete-safe private provenance and export.');
}
