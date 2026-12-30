// M04 genuine isolated DB/browser: owner safety, reports and revision-bound moderation.
import {randomUUID} from 'node:crypto';
import {syntheticJpeg} from './synthetic-jpeg.mjs';
import {withInternalBrowser,waitFor,check} from './internal-browser.mjs';
import {collectReviewExport,retentionInventory} from '../dist/privacy/requests.js';
export async function testUnikateModeration({db,base,accounts,fakeAccount}){
  const seller=await fakeAccount('SPECIALIST'),buyer=await fakeAccount('CUSTOMER'),other=await fakeAccount('CUSTOMER'),admin=accounts.find(a=>a.role==='ADMIN');
  async function response(method,path,token,body){return fetch(base+path,{method,headers:{...(token?{authorization:'Bearer '+token}:{}),...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});}
  async function call(method,path,token,body,status=200){const r=await response(method,path,token,body);check(r.status===status,'M04_HTTP_'+status+'_GOT_'+r.status);check(r.headers.get('cache-control')==='private, no-store','M04_CACHE');return r.json();}
  const login=async a=>{const r=await response('POST','/auth/login',null,{email:a.email,password:a.password});check(r.ok,'M04_LOGIN');return(await r.json()).token;};
  const [st,bt,ot,at]=await Promise.all([seller,buyer,other,admin].map(login));
  const baseline=async()=>(await db.query("SELECT (SELECT count(*)::int FROM credit_ledger) AS credits,(SELECT count(*)::int FROM billing_events) AS billing,(SELECT count(*)::int FROM inquiry_contact_consents) AS grants,(SELECT count(*)::int FROM inquiries) AS inquiries")).rows[0];
  const before=await baseline(),draft={category:'leuchten',title:'M04 Einzelne Leuchte',description:'Rein synthetische Sicherheitsprüfung ohne reales Produkt oder Verkauf.',materials:'Holz und Glas',dimensions:null,priceCents:16000,pieceKind:'unique',quantityTotal:1,quantityAvailable:1,pickup:true,shipping:false,rights:true};
  const made=(await call('POST','/unikate/listings',st,{...draft,clientRequestId:randomUUID()},201)).draft,path='/unikate/listings/'+made.id;
  const get=async()=>(await call('GET',path,st)).draft;
  await call('POST',path+'/media',st,{revision:made.revision,rights:true,mime:'image/jpeg',base64:syntheticJpeg(193).toString('base64')},201);
  let row=await get();
  await call('POST',path+'/submit',st,{revision:row.revision,rights:true},400);
  await call('POST',path+'/submit',st,{revision:row.revision,rights:true,safety:false,sellerKind:'business'},400);
  // The actual owner form cannot submit until both confirmations and type are chosen.
  await withInternalBrowser(base,async browser=>{
    await browser.go('/');await browser.login(seller);await waitFor(()=>browser.visible('[data-nav=unikate]'),'M04_OWNER_NAV');
    await browser.evaluate("document.querySelector('[data-nav=unikate]').click()");
    const selector='#unikate-drafts [data-unikate-id="'+made.id+'"] .unikate-submit-review';
    await waitFor(()=>browser.visible(selector),'M04_OWNER_SAFETY_FORM');
    check(await browser.evaluate("(()=>{const f=document.querySelector("+JSON.stringify(selector)+");return !f.elements.safety.checked&&!f.elements.submitRights.checked&&f.elements.sellerKind.value===''})()"),'M04_IMPLICIT_SAFETY');
    await browser.evaluate("(()=>{const f=document.querySelector("+JSON.stringify(selector)+");f.elements.submitRights.checked=true;f.elements.sellerKind.value='private';f.querySelector('button').click();return true})()");
    check((await get()).state==='draft','M04_MISSING_SAFETY_UI');
    await browser.evaluate("(()=>{const f=document.querySelector("+JSON.stringify(selector)+");f.elements.safety.checked=true;f.querySelector('button').click();return true})()");
    await waitFor(async()=>{const r=await get();return r.state==='pending'&&r.safetyRevision===r.revision},'M04_SAFETY_UI_SUBMIT');
    await browser.logout('token');
  });
  row=await get();check(row.sellerKind==='private'&&row.safetyConfirmedAt,'M04_SAFETY_PERSISTENCE');
  await call('POST',path+'/review',at,{revision:row.revision,approved:true,reason:'reviewed'});row=await get();
  check(row.state==='approved'&&row.safetyRevision===row.revision,'M04_APPROVAL_SAFETY');
  const old=row,oldVersion=row.revision;
  const view=(await call('GET','/unikate/catalog/'+row.id,bt)).listing;
  check(!('safetyConfirmedAt' in view)&&!('sellerKind' in view),'M04_PRIVATE_DECLARATION_LEAK');
  await call('POST','/unikate/reports',st,{listingId:row.id,revision:row.revision,reason:'safety',confirmed:true},403);
  // Actual buyer reports only with explicit confirmation; no external sends.
  let reportId;
  await withInternalBrowser(base,async browser=>{
    await browser.go('/');await browser.login(buyer);await waitFor(()=>browser.visible('[data-nav=unikate]'),'M04_BUYER_NAV');
    await browser.evaluate("document.querySelector('[data-nav=unikate]').click()");
    const selector='#unikate-catalog-grid [data-unikate-id="'+made.id+'"]';
    await waitFor(()=>browser.visible(selector),'M04_BUYER_CATALOG');
    await browser.evaluate("Array.from(document.querySelector("+JSON.stringify(selector)+").querySelectorAll('button')).find(b=>b.textContent.trim()==='Unikat ansehen').click()");
    await waitFor(()=>browser.visible('#unikate-report-form'),'M04_REPORT_FORM');
    await browser.evaluate("(()=>{const f=document.querySelector('#unikate-report-form');f.elements.reason.value='safety';f.querySelector('button').click();return true})()");
    check((await db.query('SELECT count(*)::int AS n FROM unikate_reports WHERE reporter_user_id=$1',[buyer.id])).rows[0].n===0,'M04_IMPLICIT_REPORT');
    await browser.evaluate("(()=>{const f=document.querySelector('#unikate-report-form');f.elements.confirmed.checked=true;f.querySelector('button').click();return true})()");
    await waitFor(()=>browser.visible('#unikate-reports [data-unikate-report]'),'M04_REPORT_UI');
    reportId=(await db.query('SELECT id FROM unikate_reports WHERE reporter_user_id=$1',[buyer.id])).rows[0].id;
    await browser.logout('token');
  });
  const replay=await call('POST','/unikate/reports',bt,{listingId:row.id,revision:row.revision,reason:'safety',confirmed:true});
  check(replay.replayed&&replay.report.id===reportId&&(await get()).state==='approved','M04_REPORT_REPLAY_OR_AUTO_HIDE');
  await call('POST','/unikate/reports',bt,{listingId:row.id,revision:row.revision,reason:'privacy',confirmed:true},409);
  check((await call('GET','/unikate/reports',st)).reports.length===0&&(await call('GET','/unikate/reports',ot)).reports.length===0,'M04_REPORTER_LEAK');
  await call('POST','/unikate/reports/'+reportId+'/resolve',bt,{action:'hide'},403);
  // Price changes require new declarations and cannot revive old inquiry/contact.
  await call('PUT','/unikate/favorites/'+row.id,bt,{saved:true});
  const inquiry=(await call('POST','/unikate/inquiries',bt,{listingId:row.id,revision:row.revision,clientRequestId:randomUUID(),message:'Synthetische unverbindliche Frage zur Leuchte.',confirmed:true},201)).inquiry;
  const inquiryPath='/unikate/inquiries/'+inquiry.id;
  await call('PUT',inquiryPath+'/contact',bt,{granted:true,confirmed:true,name:'',email:'m04-contact@example.invalid',phone:''});
  let denied=false;try{await db.query('UPDATE unikate_listings SET price_cents=price_cents+1 WHERE id=$1',[row.id]);}catch(e){denied=e.code==='23514';}check(denied,'M04_DIRECT_PRICE_NOT_GATED');
  row=(await call('PUT',path,st,{...draft,priceCents:19900,revision:row.revision})).draft;
  check(row.state==='draft'&&row.safetyRevision===null&&row.priceCents===19900,'M04_PRICE_NEW_DRAFT');
  await call('POST',path+'/review',at,{revision:oldVersion,approved:true,reason:'reviewed'},404);
  await call('POST','/unikate/reports/'+reportId+'/resolve',at,{action:'hide'},409);
  const historical=(await call('GET',inquiryPath,st)).inquiry;
  check(historical.contact===null&&historical.referencePriceCents===16000&&historical.listingTitle===null,'M04_PRICE_HISTORICAL_INQUIRY');
  check(!(await call('GET','/unikate/favorites',bt)).listings.some(x=>x.id===row.id),'M04_PRICE_REVOKES_FAVORITE');
  await call('POST','/unikate/reports/'+reportId+'/resolve',at,{action:'reviewed'});
  check((await call('GET','/unikate/reports',bt)).reports[0].listingTitle===null,'M04_REPORT_HIDDEN_TITLE');
  await call('POST',path+'/submit',st,{revision:row.revision,rights:true,safety:true,sellerKind:'private'});row=await get();
  await call('POST',path+'/review',at,{revision:row.revision,approved:true,reason:'reviewed'});row=await get();
  check((await call('GET','/unikate/catalog/'+row.id,bt)).listing.priceCents===19900,'M04_NEW_APPROVED_PRICE');
  const second=(await call('POST','/unikate/reports',bt,{listingId:row.id,revision:row.revision,reason:'safety',confirmed:true},201)).report;
  const queued=(await call('GET','/unikate/reports',at)).reports.find(x=>x.id===second.id);
  check(queued&&queued.listingTitle===row.title&&!('reporter_user_id' in queued)&&!('reporterId' in queued),'M04_ADMIN_REPORT_PRIVACY');
  await call('PUT','/unikate/favorites/'+row.id,bt,{saved:true});
  const currentInquiry=(await call('POST','/unikate/inquiries',bt,{listingId:row.id,revision:row.revision,clientRequestId:randomUUID(),message:'Synthetische Frage zur neuen Fassung.',confirmed:true},201)).inquiry;
  await call('PUT','/unikate/inquiries/'+currentInquiry.id+'/contact',bt,{granted:true,confirmed:true,name:'',email:'m04-contact@example.invalid',phone:''});
  // Actual admin resolves the current report with explicit hide; no automatic takedown.
  await withInternalBrowser(base,async browser=>{
    await browser.go('/studio');await browser.login(admin);
    const selector='#unikate-reports [data-unikate-report="'+second.id+'"]';
    await waitFor(()=>browser.visible(selector),'M04_ADMIN_REPORT_QUEUE');
    await browser.evaluate("window.confirm=()=>true;Array.from(document.querySelector("+JSON.stringify(selector)+").querySelectorAll('button')).find(b=>b.textContent.trim()==='Gemeldete Fassung ausblenden').click()");
    await waitFor(()=>browser.evaluate("document.querySelector("+JSON.stringify(selector+' .unikate-report-status')+")?.textContent==='Unikat ausgeblendet'"),'M04_ADMIN_RESOLUTION_UI');
    for(const size of [[320,844],[390,844],[844,390]]){await browser.reflow(...size,true);check(await browser.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),'M04_MODERATION_REFLOW');}
    await browser.logout('studio-token');
  });
  await call('POST','/unikate/reports/'+second.id+'/resolve',at,{action:'hide'},409);
  row=await get();check(row.state==='hidden'&&row.reviewReason==='safety'&&row.safetyRevision===null,'M04_REPORT_HIDE_STATE');
  await call('GET','/unikate/catalog/'+row.id,bt,undefined,404);
  await call('GET','/unikate/media/'+row.media[0].id+'?revision='+oldVersion,bt,undefined,404);
  check(!(await call('GET','/unikate/favorites',bt)).listings.some(x=>x.id===row.id)&&(await call('GET','/unikate/inquiries/'+currentInquiry.id,st)).inquiry.contact===null,'M04_HIDE_REVOKED_INTEREST');
  const audit=(await call('GET','/unikate/history',st)).events;
  check(['created','media_changed','submitted','approved','price_changed','hidden'].every(event=>audit.some(x=>x.event===event))&&audit.some(x=>x.event==='hidden'&&x.actorRole==='ADMIN'&&x.reason==='safety')&&audit.every(x=>!('owner_user_id' in x)&&!('price_cents' in x)),'M04_ACTUAL_AUDIT');
  check((await call('GET','/unikate/history',ot)).events.length===0,'M04_AUDIT_ISOLATION');
  await call('DELETE',path+'?revision='+row.revision,st);
  const deleted=(await call('GET','/unikate/history',st)).events;check(deleted.some(x=>x.event==='deleted'&&x.listingId===row.id),'M04_DELETED_AUDIT');
  const exportBuyer=await collectReviewExport(db,buyer.id),exportSeller=await collectReviewExport(db,seller.id);
  check(exportBuyer.records.ownUnikateReports.length===2&&exportBuyer.records.ownUnikateAudit.length===0&&exportSeller.records.ownUnikateReports.length===0&&exportSeller.records.ownUnikateAudit.length>=8&&exportSeller.inventory.unknownForeignKeys===0,'M04_PRIVACY_EXPORT');
  const counts=(await retentionInventory(db,new Date(Date.now()+60000))).counts;check(counts.oldUnikateAudit>=8&&counts.oldUnikateReports>=2,'M04_RETENTION');
  check(JSON.stringify(before)===JSON.stringify(await baseline()),'M04_COMMERCE_OR_EXTERNAL_CONTACT_WRITES');
  console.log('PASS M04 actual PostgreSQL exact safety declarations, price reapproval and audit, real buyer report and admin resolution, scoped identity, contact and favorite revocation, privacy and restore.');
}
