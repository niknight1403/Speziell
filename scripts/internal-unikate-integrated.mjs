// M05: one real item, all roles, persisted actions, no external commerce.
import {randomUUID} from 'node:crypto';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {syntheticJpeg,attachFixtureMetadata} from './synthetic-jpeg.mjs';
import {withInternalBrowser,waitFor,check} from './internal-browser.mjs';
import {collectReviewExport} from '../dist/privacy/requests.js';
export async function testUnikateIntegrated({db,base,accounts,fakeAccount}){
  const owner=await fakeAccount('CUSTOMER'),buyer=await fakeAccount('CUSTOMER'),outsider=await fakeAccount('SPECIALIST'),admin=accounts.find(a=>a.role==='ADMIN');
  async function response(method,path,token,body){return fetch(base+path,{method,headers:{...(token?{authorization:'Bearer '+token}:{}),...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});}
  async function call(method,path,token,body,status=200){const r=await response(method,path,token,body);check(r.status===status,'M05_HTTP_'+status+'_GOT_'+r.status);check(r.headers.get('cache-control')==='private, no-store','M05_CACHE');return method==='HEAD'?r.text():r.json();}
  const login=async a=>{const r=await response('POST','/auth/login',null,{email:a.email,password:a.password});check(r.ok,'M05_LOGIN');return(await r.json()).token;};
  const [ot,bt,ft,at]=await Promise.all([owner,buyer,outsider,admin].map(login));
  const snapshot=async()=>(await db.query("SELECT (SELECT count(*)::int FROM credit_ledger) AS credits,(SELECT count(*)::int FROM billing_events) AS billing,(SELECT count(*)::int FROM inquiry_contact_consents) AS grants,(SELECT count(*)::int FROM inquiries) AS inquiries,(SELECT count(*)::int FROM pilot_audit) AS pilot")).rows[0];
  const baseline=await snapshot(),title='M05 Atelier Einzelstück',details={category:'tische',title,description:'Synthetische Einzelstück-Prüfung mit Eiche und Glas, kein reales Angebot.',materials:'Eiche und Glas',dimensions:{widthMm:1200,heightMm:700,depthMm:600},priceCents:27500,pieceKind:'unique',quantityTotal:1,quantityAvailable:1,pickup:true,shipping:false,rights:true};
  const folder=await mkdtemp(join(tmpdir(),'speziell-m05-')),photo=join(folder,'photo.jpg');
  let id,mediaId,inquiryId,reportId,approvedRevision;
  const nav=async(browser,account)=>{await browser.go('/');await browser.login(account);await waitFor(()=>browser.visible('[data-nav=unikate]'),'M05_NAV');await browser.evaluate("document.querySelector('[data-nav=unikate]').click()");await waitFor(()=>browser.visible('#unikate-owner-summary'),'M05_OWNER_SUMMARY');};
  const card=(mode)=>'[data-unikate-id="'+id+'"][data-unikate-mode='+mode+']';
  const click=async(browser,selector,label)=>browser.evaluate('Array.from(document.querySelector('+JSON.stringify(selector)+').querySelectorAll("button")).find(b=>b.textContent.trim()==='+JSON.stringify(label)+').click()');
  const ownerRow=async()=>(await call('GET','/unikate/listings/'+id,ot)).draft;
  const query=async(browser)=>{await browser.evaluate("(()=>{const f=document.querySelector('#unikate-filter');f.elements.q.value='M05 Atelier';f.elements.category.value='tische';f.elements.available.checked=true;f.querySelector('button').click();return true})()");await waitFor(()=>browser.evaluate("document.querySelector('#unikate-filter')?.dataset.appliedQuery==='M05 Atelier'"),'M05_FILTER_UI');};
  try{
    await writeFile(photo,attachFixtureMetadata(syntheticJpeg(201)),{mode:0o600});
    await withInternalBrowser(base,async browser=>{
      await nav(browser,owner);
      await waitFor(()=>browser.visible('#unikate-create'),'M05_CREATE_FORM');
      const data={category:details.category,title:details.title,description:details.description,materials:details.materials,widthMm:1200,heightMm:700,depthMm:600,price:'275,00'};
      await browser.evaluate("(()=>{const f=document.querySelector('#unikate-create'),d="+JSON.stringify(data)+";for(const [k,v] of Object.entries(d)){f.elements[k].value=v;f.elements[k].dispatchEvent(new Event('input',{bubbles:true}));}f.elements.pickup.checked=true;f.elements.rights.checked=true;f.querySelector('button').click();return true})()");
      await waitFor(()=>browser.evaluate("document.querySelector('#unikate-drafts .unikate-card h3')?.textContent==='M05 Atelier Einzelstück'"),'M05_OWNER_CREATE');
      id=(await call('GET','/unikate/listings',ot)).drafts[0].id;
      check(!(await call('GET','/unikate/catalog?q=M05',bt)).listings.length,'M05_DRAFT_VISIBLE');
      await browser.evaluate('document.querySelector('+JSON.stringify(card('own')+' .unikate-upload-details')+').open=true');
      await browser.setFixtureFile('form[data-unikate-upload="'+id+'"] input[type=file]',photo);
      await waitFor(()=>browser.evaluate('document.getElementById('+JSON.stringify('unikate-media-status-'+id)+').dataset.phase==="ready"'),'M05_PHOTO_PREVIEW');
      await browser.evaluate("(()=>{const f=document.querySelector("+JSON.stringify('form[data-unikate-upload="'+id+'"]')+");f.elements.mediaRights.checked=true;f.querySelector('button[type=submit]').click();return true})()");
      await waitFor(()=>browser.evaluate('document.querySelectorAll('+JSON.stringify(card('own')+' [data-unikate-media]')+').length===1'),'M05_OWNER_UPLOAD');
      check(browser.craftTraffic().unikateMediaPosts===1&&browser.craftTraffic().unikateMediaStatuses[0]===201,'M05_REAL_UPLOAD');
      await browser.evaluate("(()=>{const f=document.querySelector("+JSON.stringify(card('own')+' .unikate-submit-review')+");f.elements.submitRights.checked=true;f.elements.safety.checked=true;f.elements.sellerKind.value='private';f.querySelector('button[type=submit]').click();return true})()");
      await waitFor(()=>browser.evaluate('document.querySelector('+JSON.stringify(card('own'))+')?.innerText.includes("Interne Prüfung ausstehend")'),'M05_OWNER_SUBMISSION');
      await browser.logout('token');
    });
    let row=await ownerRow();mediaId=row.media[0].id;check(row.state==='pending'&&row.safetyRevision===row.revision,'M05_PENDING_SAFETY');
    await call('GET','/unikate/listings/'+id,ft,undefined,404);
    await call('HEAD','/unikate/media/'+mediaId+'?revision='+row.revision,bt,undefined,404);
    await withInternalBrowser(base,async browser=>{
      await browser.go('/studio');await browser.login(admin);const selector='#unikate-review-section '+card('review');
      await waitFor(()=>browser.visible(selector),'M05_ADMIN_REVIEW');await browser.evaluate('document.querySelector('+JSON.stringify(selector+' [data-unikate-media] button')+').click()');
      await waitFor(()=>browser.evaluate('document.querySelector('+JSON.stringify(selector+' img')+')?.naturalWidth>0'),'M05_ADMIN_DECODE');
      await browser.evaluate('window.confirm=()=>true');await click(browser,selector,'Unikat intern freigeben');
      await waitFor(()=>browser.evaluate('document.getElementById("message").textContent.includes("Unikat-Prüfung gespeichert")'),'M05_ADMIN_APPROVAL');await browser.logout('studio-token');
    });
    row=await ownerRow();approvedRevision=row.revision;check(row.state==='approved'&&row.priceCents===27500&&row.quantityAvailable===1,'M05_APPROVED');
    // Buyer search, actual image decode, private bookmark, explicit nonbinding inquiry and contact grant.
    await withInternalBrowser(base,async browser=>{
      await nav(browser,buyer);await query(browser);const selector='#unikate-catalog-grid '+card('catalog');
      await waitFor(()=>browser.visible(selector),'M05_SEARCH_CARD');
      await browser.evaluate('document.querySelector('+JSON.stringify(selector+' [data-unikate-media] button')+').click()');
      await waitFor(()=>browser.evaluate('document.querySelector('+JSON.stringify(selector+' img')+')?.naturalWidth>0'),'M05_VIEWER_DECODE');
      await click(browser,selector,'Merken');await waitFor(()=>browser.evaluate('document.querySelector('+JSON.stringify(selector+' [data-unikate-favorite]')+')?.getAttribute("aria-pressed")==="true"'),'M05_PRIVATE_FAVORITE');
      await click(browser,selector,'Unikat ansehen');await waitFor(()=>browser.visible('#unikate-inquiry-form'),'M05_DETAIL_FORM');
      await browser.evaluate("(()=>{const f=document.querySelector('#unikate-inquiry-form');f.elements.message.value='Rein synthetische unverbindliche Frage zum Tisch.';f.elements.confirmed.checked=true;f.querySelector('button[type=submit]').click();return true})()");
      await waitFor(()=>browser.visible('#unikate-inquiries [data-unikate-inquiry]'),'M05_BROWSER_INQUIRY');
      inquiryId=(await db.query('SELECT id FROM unikate_inquiries WHERE buyer_user_id=$1 AND original_listing_id=$2',[buyer.id,id])).rows[0].id;
      const selector2='[data-unikate-inquiry="'+inquiryId+'"]';
      check((await call('GET','/unikate/inquiries/'+inquiryId,ot)).inquiry.contact===null,'M05_IMPLICIT_CONTACT');
      await browser.evaluate('document.querySelector('+JSON.stringify(selector2+' details')+').open=true');
      await browser.evaluate("(()=>{const f=document.querySelector("+JSON.stringify(selector2+' .unikate-contact-form')+");f.elements.email.value='m05-contact@example.invalid';f.elements.confirmed.checked=true;f.querySelector('button[type=submit]').click();return true})()");
      await waitFor(()=>browser.evaluate('document.querySelector('+JSON.stringify(selector2+' .unikate-contact-state')+')?.textContent.includes("erteilt")'),'M05_BROWSER_GRANT');
      for(const size of [[320,844],[390,844],[844,390]]){await browser.reflow(...size,true);check(await browser.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),'M05_MOBILE_REFLOW');}
      await browser.logout('token');
    });
    const requestPath='/unikate/inquiries/'+inquiryId;const mine=(await call('GET',requestPath,ot)).inquiry;
    check(mine.contact.email==='m05-contact@example.invalid'&&mine.referencePriceCents===27500,'M05_OWNER_SCOPED_CONTACT');
    await call('GET',requestPath,ft,undefined,404);await call('GET',requestPath,at,undefined,403);
    // Seller uses explicit no-new-inquiries control, not a fictional sale.
    await withInternalBrowser(base,async browser=>{
      await nav(browser,owner);const selector='#unikate-drafts '+card('own');await waitFor(()=>browser.visible(selector),'M05_OWNER_APPROVED');
      await browser.evaluate('window.confirm=()=>true');await click(browser,selector,'Anfragen für dieses Stück stoppen');
      await waitFor(()=>browser.evaluate('document.getElementById("msg").textContent.includes("Anfragen gestoppt")'),'M05_PAUSE_UI');
      check(await browser.evaluate('document.querySelector('+JSON.stringify(selector)+')?.innerText.includes("0 von 1")'),'M05_OWNER_AVAILABILITY');await browser.logout('token');
    });
    row=await ownerRow();check(row.state==='draft'&&row.quantityAvailable===0&&row.safetyRevision===null,'M05_PAUSE_NOT_PRIVATE');
    const historic=(await call('GET',requestPath,ot)).inquiry;check(historic.contact===null&&historic.listingTitle===null&&historic.referencePriceCents===27500,'M05_PAUSE_CONTACT_REVOKE');
    check(!(await call('GET','/unikate/favorites',bt)).listings.some(x=>x.id===id),'M05_PAUSE_FAVORITE_REVOKE');
    await call('HEAD','/unikate/media/'+mediaId+'?revision='+approvedRevision,bt,undefined,404);
    await call('GET','/unikate/catalog/'+id,bt,undefined,404);
    await call('POST','/unikate/inquiries',bt,{listingId:id,revision:approvedRevision,message:'Synthetische veraltete Anfrage.',confirmed:true,clientRequestId:randomUUID()},409);
    // Owner explicitly restores availability and declares the new revision. Old data stays dead.
    const path='/unikate/listings/'+id;row=(await call('PUT',path,ot,{...details,revision:row.revision})).draft;
    await call('POST',path+'/submit',ot,{revision:row.revision,rights:true,safety:true,sellerKind:'private'});row=await ownerRow();await call('POST',path+'/review',at,{revision:row.revision,approved:true,reason:'reviewed'});row=await ownerRow();
    check((await call('GET',requestPath,ot)).inquiry.contact===null&&!(await call('GET','/unikate/favorites',bt)).listings.some(x=>x.id===id),'M05_REAPPROVAL_RESURRECTED');
    await withInternalBrowser(base,async browser=>{
      await nav(browser,buyer);await query(browser);const selector='#unikate-catalog-grid '+card('catalog');await waitFor(()=>browser.visible(selector),'M05_REAPPROVED');await click(browser,selector,'Unikat ansehen');await waitFor(()=>browser.visible('#unikate-report-form'),'M05_REPORT_FORM');
      await browser.evaluate("(()=>{const f=document.querySelector('#unikate-report-form');f.elements.reason.value='misleading';f.elements.confirmed.checked=true;f.querySelector('button').click();return true})()");
      await waitFor(()=>browser.visible('#unikate-reports [data-unikate-report]'),'M05_END_TO_END_REPORT');reportId=(await db.query('SELECT id FROM unikate_reports WHERE reporter_user_id=$1 AND listing_id=$2',[buyer.id,id])).rows[0].id;await browser.logout('token');
    });
    await withInternalBrowser(base,async browser=>{
      await browser.go('/studio');await browser.login(admin);const selector='#unikate-reports [data-unikate-report="'+reportId+'"]';await waitFor(()=>browser.visible(selector),'M05_ADMIN_REPORT');await browser.evaluate('window.confirm=()=>true');await click(browser,selector,'Gemeldete Fassung ausblenden');await waitFor(()=>browser.evaluate('document.querySelector('+JSON.stringify(selector+' .unikate-report-status')+')?.textContent==="Unikat ausgeblendet"'),'M05_ADMIN_HIDE');await browser.logout('studio-token');
    });
    row=await ownerRow();check(row.state==='hidden'&&row.reviewReason==='misleading','M05_REPORT_HIDE');
    await call('GET','/unikate/catalog/'+id,bt,undefined,404);
    await call('HEAD','/unikate/media/'+mediaId+'?revision='+row.revision,bt,undefined,404);
    const ownerExport=await collectReviewExport(db,owner.id),buyerExport=await collectReviewExport(db,buyer.id),foreignExport=await collectReviewExport(db,outsider.id);
    check(ownerExport.records.ownUnikateAudit.some(x=>x.event==='hidden')&&buyerExport.records.ownUnikateReports.some(x=>x.id===reportId)&&buyerExport.records.ownUnikateInquiries[0].contact_email===null&&foreignExport.records.ownUnikateDrafts.length===0&&foreignExport.records.ownUnikateReports.length===0,'M05_PRIVACY');
    check(JSON.stringify(baseline)===JSON.stringify(await snapshot()),'M05_COMMERCE_OR_EXTERNAL_WRITES');
    // Retain genuine synthetic hidden media and historical records in S29 exact restore.
    console.log('PASS M05 actual integrated owner-admin-buyer Unikate lifecycle, real upload and decode, private favorite and inquiry, explicit contact, owner pause and reapproval without resurrection, report and exact hide, privacy and no commerce.');
  }finally{await rm(folder,{recursive:true,force:true});}
}
