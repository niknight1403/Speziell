// M03 real isolated database, private catalogue, exact revision inquiries,
// participant-specific voluntary contact release and synchronous revocation.
import {randomUUID} from 'node:crypto';
import {syntheticJpeg} from './synthetic-jpeg.mjs';
import {withInternalBrowser,waitFor,check} from './internal-browser.mjs';
import {collectReviewExport,retentionInventory} from '../dist/privacy/requests.js';
export async function testUnikateDiscovery({db,base,accounts,fakeAccount}){
  const seller=await fakeAccount('CUSTOMER'),seller2=await fakeAccount('SPECIALIST'),buyer=await fakeAccount('CUSTOMER'),outsider=await fakeAccount('CUSTOMER'),admin=accounts.find(a=>a.role==='ADMIN');
  async function response(method,path,token,body){return fetch(base+path,{method,headers:{...(token?{authorization:'Bearer '+token}:{}),...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});}
  async function call(method,path,token,body,status=200){const r=await response(method,path,token,body);check(r.status===status,'M03_HTTP_'+status+'_GOT_'+r.status);check(r.headers.get('cache-control')==='private, no-store','M03_CACHE');return r.json();}
  const login=async a=>{const r=await response('POST','/auth/login',null,{email:a.email,password:a.password});check(r.ok,'M03_LOGIN');return(await r.json()).token;};
  const [st,bt,ct,ft,at]=await Promise.all([seller,seller2,buyer,outsider,admin].map(login));
  const baseline=async()=>(await db.query("SELECT (SELECT count(*)::int FROM credit_ledger) AS credits,(SELECT count(*)::int FROM billing_events) AS billing,(SELECT count(*)::int FROM inquiry_contact_consents) AS grants,(SELECT count(*)::int FROM inquiries) AS inquiries")).rows[0];
  const before=await baseline(),root='/unikate/listings';
  const baseDraft={category:'tische',title:'M03 Eiche Tisch',description:'Rein synthetische Katalogprobe ohne realen Verkauf.',materials:'Eiche',dimensions:null,priceCents:12500,pieceKind:'unique',quantityTotal:1,quantityAvailable:1,pickup:true,shipping:false,rights:true};
  const profile=(await call('PUT','/unikate/sellers/me',st,{label:'M03 Atelier',region:'Heinsberg',confirmed:true})).profile;
  const profile2=(await call('PUT','/unikate/sellers/me',bt,{label:'M03 Lichtatelier',region:'Heinsberg',confirmed:true})).profile;
  await call('PUT','/unikate/sellers/me',ft,{label:'test@example.invalid',region:'Heinsberg',confirmed:true},400);
  const emptySeller=(await call('PUT','/unikate/sellers/me',ft,{label:'M03 Leerer Anbieter',region:'',confirmed:true})).profile;
  await call('GET','/unikate/sellers/'+emptySeller.id,ct,undefined,404);
  const create=async(token,changes,seed,approve=true)=>{
    let row=(await call('POST',root,token,{...baseDraft,...changes,clientRequestId:randomUUID()},201)).draft;
    if(!approve)return row;
    await call('POST',root+'/'+row.id+'/media',token,{revision:row.revision,rights:true,mime:'image/jpeg',base64:syntheticJpeg(seed).toString('base64')},201);
    row=(await call('GET',root+'/'+row.id,token)).draft;
    await call('POST',root+'/'+row.id+'/submit',token,{revision:row.revision,rights:true,safety:true,sellerKind:'private'});row=(await call('GET',root+'/'+row.id,token)).draft;
    await call('POST',root+'/'+row.id+'/review',at,{revision:row.revision,approved:true,reason:'reviewed'});return (await call('GET',root+'/'+row.id,token)).draft;
  };
  const a=await create(st,{title:'M03 Eiche Tisch A',priceCents:12500},180);
  const b=await create(st,{title:'M03 Eiche Tisch B',priceCents:18500},181);
  const c=await create(st,{title:'M03 Eiche Tisch C',quantityAvailable:0,priceCents:8500},182);
  const d=await create(bt,{category:'leuchten',title:'M03 Eiche Leuchte',priceCents:4500},183);
  const hidden=await create(st,{title:'M03 Geheim Eiche Tisch'},184,false);
  // Real microsecond timestamp ties; keyset pages neither skip nor duplicate.
  await db.query("UPDATE unikate_listings SET updated_at=statement_timestamp()-interval '10 minutes' WHERE id=ANY($1::uuid[])",[[a.id,b.id,c.id]]);
  const query='/unikate/catalog?q=M03%20Eiche%20Tisch&category=tische&limit=1';
  const expected=[a.id,b.id,c.id].sort(),seen=[];let cursor=null;
  for(let i=0;i<3;i++){const p=await call('GET',query+(cursor?'&cursor='+encodeURIComponent(cursor):''),ct);check(p.listings.length===1,'M03_KEYSET_PAGE');seen.push(p.listings[0].id);cursor=p.nextCursor;if(i===0){check(!!cursor,'M03_CURSOR_MISSING');await call('GET','/unikate/catalog?category=leuchten&cursor='+encodeURIComponent(cursor),ct,undefined,400);}}
  check(JSON.stringify(seen)===JSON.stringify(expected)&&cursor===null,'M03_TIED_CURSOR_DUPLICATE_OR_SKIP');
  const filtered=await call('GET','/unikate/catalog?q=M03%20Eiche&category=tische&min=10000&max=15000&available=1',ct);
  check(filtered.listings.length===1&&filtered.listings[0].id===a.id,'M03_PRICE_AND_AVAILABILITY_FILTER');
  check((await call('GET','/unikate/catalog?q=M03%20%25',ct)).listings.length===0,'M03_WILDCARD_NOT_LITERAL');
  const sellerView=await call('GET','/unikate/sellers/'+profile.id,ct);
  check(profile.id!==seller.id&&sellerView.seller.label==='M03 Atelier'&&sellerView.seller.count===3&&!('owner_user_id' in sellerView.seller),'M03_SELLER_SAFE_PROFILE');
  const bySeller=await call('GET','/unikate/catalog?seller='+profile2.id,ct);
  check(bySeller.listings.length===1&&bySeller.listings[0].id===d.id,'M03_SELLER_FILTER');
  const row=(await call('GET','/unikate/catalog/'+a.id,ct)).listing;
  check(row.seller.id===profile.id&&!('owner_user_id' in row)&&!('rightsConfirmedAt' in row)&&!row.mine,'M03_DETAIL_PRIVACY');
  await call('GET','/unikate/catalog/'+hidden.id,ct,undefined,404);
  await call('PUT','/unikate/favorites/'+hidden.id,ct,{saved:true},404);
  await call('POST','/unikate/inquiries',ct,{listingId:c.id,revision:c.revision,clientRequestId:randomUUID(),message:'Synthetische Anfrage für ein Stück.',confirmed:true},409);
  await call('POST','/unikate/inquiries',st,{listingId:a.id,revision:a.revision,clientRequestId:randomUUID(),message:'Synthetische eigene Anfrage für ein Stück.',confirmed:true},403);
  const title='M03 Eiche Tisch A',selector='[data-unikate-id="'+a.id+'"][data-unikate-mode=catalog]';
  let inquiryId;
  await withInternalBrowser(base,async browser=>{
    await browser.go('/');await browser.login(buyer);
    await waitFor(()=>browser.visible('[data-nav=unikate]'),'M03_NAV');
    await browser.evaluate("document.querySelector('[data-nav=unikate]').click()");
    await waitFor(()=>browser.visible('#unikate-filter'),'M03_FILTER_UI');
    await browser.evaluate("(()=>{const f=document.querySelector('#unikate-filter');f.elements.q.value='M03 Eiche';f.elements.category.value='tische';f.elements.min.value='100,00';f.elements.max.value='150,00';f.elements.available.checked=true;f.querySelector('button[type=submit]').click();return true})()");
    await waitFor(()=>browser.evaluate("document.querySelector('#unikate-filter')?.dataset.appliedQuery==='M03 Eiche'&&document.querySelectorAll('#unikate-catalog-grid [data-unikate-id]').length===1"),'M03_FILTERED_UI');
    check(await browser.evaluate("document.querySelector("+JSON.stringify(selector)+")?.innerText.includes('M03 Atelier')"),'M03_REAL_SELLER_LABEL');
    await browser.evaluate("Array.from(document.querySelector("+JSON.stringify(selector)+").querySelectorAll('button')).find(b=>b.textContent.trim()==='Anbieterprofil').click()");
    await waitFor(()=>browser.evaluate("document.querySelector('#unikate-catalog h2')?.textContent==='Unikate von M03 Atelier'&&document.querySelectorAll('#unikate-catalog-grid [data-unikate-id]').length===3"),'M03_ACTUAL_SELLER_PROFILE_UI');
    await browser.evaluate("Array.from(document.querySelector('#unikate-catalog').querySelectorAll('button')).find(b=>b.textContent.trim()==='Alle Anbieter').click()");
    await waitFor(()=>browser.evaluate("document.querySelector('#unikate-catalog h2')?.textContent==='Intern freigegebene Unikate'"),'M03_ALL_SELLERS_RETURN');
    await browser.evaluate("(()=>{const f=document.querySelector('#unikate-filter');f.elements.q.value='M03 Eiche';f.elements.category.value='tische';f.elements.min.value='100,00';f.elements.max.value='150,00';f.elements.available.checked=true;f.querySelector('button[type=submit]').click();return true})()");
    await waitFor(()=>browser.evaluate("document.querySelector('#unikate-filter')?.dataset.appliedQuery==='M03 Eiche'&&document.querySelectorAll('#unikate-catalog-grid [data-unikate-id]').length===1"),'M03_FILTER_RETURN');

    await browser.evaluate("document.querySelector("+JSON.stringify(selector+' [data-unikate-favorite]')+").click()");
    await waitFor(()=>browser.evaluate("document.querySelector("+JSON.stringify(selector+' [data-unikate-favorite]')+")?.getAttribute('aria-pressed')==='true'"),'M03_FAVORITE_UI');
    await browser.evaluate("Array.from(document.querySelector('#unikate-catalog').querySelectorAll('button')).find(b=>b.textContent.trim()==='Meine Merkliste').click()");
    await waitFor(()=>browser.evaluate("document.querySelector('#unikate-catalog h2')?.textContent==='Meine Unikate-Merkliste'&&document.querySelectorAll('#unikate-catalog-grid [data-unikate-id]').length===1"),'M03_BOOKMARK_UI');
    await browser.evaluate("Array.from(document.querySelector("+JSON.stringify(selector)+").querySelectorAll('button')).find(b=>b.textContent.trim()==='Unikat ansehen').click()");
    await waitFor(()=>browser.visible('#unikate-inquiry-form'),'M03_DETAIL_INQUIRY_FORM');
    check(await browser.evaluate("document.querySelector('#unikate-detail').innerText.includes('"+title+"')&&!document.querySelector('#unikate-inquiry-form [name=confirmed]').checked"),'M03_DETAIL_OR_EXPLICIT_INTENT');
    const message='Synthetische unverbindliche Frage zur Oberfläche. Kontakt test-m03@example.invalid.';
    await browser.evaluate("(()=>{const f=document.querySelector('#unikate-inquiry-form');f.elements.message.value="+JSON.stringify(message)+";f.querySelector('button[type=submit]').click();return true})()");
    check((await db.query('SELECT count(*)::int AS n FROM unikate_inquiries WHERE buyer_user_id=$1',[buyer.id])).rows[0].n===0,'M03_UNCONFIRMED_INQUIRY');
    await browser.evaluate("document.querySelector('#unikate-inquiry-form [name=confirmed]').checked=true;document.querySelector('#unikate-inquiry-form button[type=submit]').click()");
    await waitFor(()=>browser.visible('#unikate-inquiries [data-unikate-inquiry]'),'M03_CREATED_INQUIRY_UI');
    const r=(await db.query('SELECT id,message,contact_granted_at FROM unikate_inquiries WHERE buyer_user_id=$1',[buyer.id])).rows[0];
    check(r&&r.message.includes('[Kontakt verborgen]')&&!r.message.includes('example.invalid')&&r.contact_granted_at===null,'M03_MESSAGE_OR_IMPLICIT_CONTACT');
    inquiryId=r.id;const inquiry='[data-unikate-inquiry="'+inquiryId+'"]';
    await browser.evaluate("document.querySelector("+JSON.stringify(inquiry+' details')+").open=true");
    for(const size of [[320,844],[390,844],[844,390]]){await browser.reflow(...size,true);check(await browser.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),'M03_INQUIRY_MOBILE_REFLOW');}
    await browser.evaluate("(()=>{const f=document.querySelector("+JSON.stringify(inquiry+' .unikate-contact-form')+");f.elements.email.value='internal-contact@example.invalid';f.elements.name.value='Synthetischer Name';f.elements.confirmed.checked=true;f.querySelector('button[type=submit]').click();return true})()");
    await waitFor(()=>browser.evaluate("document.querySelector("+JSON.stringify(inquiry+' .unikate-contact-state')+")?.textContent.includes('erteilt')"),'M03_EXPLICIT_GRANT_UI');
    await browser.logout('token');
  });
  check((await call('GET','/unikate/favorites',ft)).listings.length===0,'M03_FOREIGN_FAVORITE_LEAK');
  const requestPath='/unikate/inquiries/'+inquiryId,granted=await call('GET',requestPath,st);
  check(granted.inquiry.direction==='seller'&&granted.inquiry.contact.email==='internal-contact@example.invalid','M03_SELLER_CONTACT_NOT_EXPLICIT');
  await call('GET',requestPath,ft,undefined,404);
  await call('GET',requestPath,at,undefined,403);
  await call('PUT',requestPath+'/contact',st,{granted:true,confirmed:true,name:'',email:'other@example.invalid',phone:''},403);
  check((await call('GET','/unikate/inquiries',ft)).inquiries.length===0,'M03_FOREIGN_INBOX');
  const receipt=(await db.query('SELECT client_request_id,message FROM unikate_inquiries WHERE id=$1',[inquiryId])).rows[0];
  const replay=await call('POST','/unikate/inquiries',ct,{listingId:a.id,revision:a.revision,clientRequestId:receipt.client_request_id,message:receipt.message,confirmed:true},200);
  check(replay.replayed&&replay.inquiry.id===inquiryId,'M03_INQUIRY_REPLAY');
  await withInternalBrowser(base,async browser=>{
    await browser.go('/');await browser.login(seller);
    await waitFor(()=>browser.visible('[data-nav=unikate]'),'M03_SELLER_NAV');
    await browser.evaluate("document.querySelector('[data-nav=unikate]').click()");
    const inquiry='[data-unikate-inquiry="'+inquiryId+'"]';
    await waitFor(()=>browser.evaluate("document.querySelector("+JSON.stringify(inquiry+' .unikate-contact')+")?.innerText.includes('internal-contact@example.invalid')"),'M03_SELLER_ACTUAL_PRIVATE_INBOX');
    await browser.logout('token');
  });
  // Actual buyer revoke in the UI, data cleared (not merely hidden).
  await withInternalBrowser(base,async browser=>{
    await browser.go('/');await browser.login(buyer);
    await waitFor(()=>browser.visible('[data-nav=unikate]'),'M03_REVOKE_NAV');
    await browser.evaluate("document.querySelector('[data-nav=unikate]').click()");
    const inquiry='[data-unikate-inquiry="'+inquiryId+'"]';
    await waitFor(()=>browser.evaluate("document.querySelector("+JSON.stringify(inquiry+' .unikate-contact-state')+")?.textContent.includes('erteilt')"),'M03_REVOKE_UI');
    await browser.evaluate("Array.from(document.querySelector("+JSON.stringify(inquiry)+").querySelectorAll('button')).find(b=>b.textContent.trim()==='Kontaktfreigabe widerrufen').click()");
    await waitFor(()=>browser.evaluate("document.querySelector("+JSON.stringify(inquiry+' .unikate-contact-state')+")?.textContent.includes('Keine Kontaktfreigabe')"),'M03_REVOKED_UI');
    await browser.logout('token');
  });
  const cleared=(await db.query('SELECT contact_name,contact_email,contact_phone,contact_revoked_at FROM unikate_inquiries WHERE id=$1',[inquiryId])).rows[0];
  check(cleared.contact_revoked_at&&!cleared.contact_email&&!cleared.contact_name&&!cleared.contact_phone,'M03_REVOKE_NOT_CLEARED');
  check((await call('GET',requestPath,st)).inquiry.contact===null,'M03_CONTACT_LEAK_AFTER_REVOKE');
  await call('PUT',requestPath+'/contact',ct,{granted:true,confirmed:true,name:'',email:'internal-contact@example.invalid',phone:''});
  // Actual concurrent owner withdrawal invalidates existing contact and
  // favorite before a waiting buyer can grant stale contact again.
  let pending,finished=false;await db.query('BEGIN');try{
    await db.query('SELECT pg_advisory_xact_lock($1)',[1851716090]);
    await db.query("UPDATE unikate_listings SET state='hidden',revision=revision+1,rights_withdrawn_at=now(),reviewed_at=now(),review_reason='owner_withdrawn' WHERE id=$1",[a.id]);
    pending=response('PUT',requestPath+'/contact',ct,{granted:true,confirmed:true,name:'',email:'new@example.invalid',phone:''}).then(r=>{finished=true;return r;});
    await waitFor(async()=>(await db.query("SELECT count(*)::int AS n FROM pg_locks WHERE locktype='advisory' AND database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND classid=0 AND objid=1851716090 AND NOT granted")).rows[0].n>0,'M03_REAL_ADVISORY_WAIT',7000);
    check(!finished,'M03_CONTACT_NOT_SERIALIZED');await db.query('COMMIT');
  }catch(error){await db.query('ROLLBACK');if(pending)await pending.catch(()=>{});throw error;}
  check((await pending).status===409,'M03_STALE_CONTACT_GRANTED');
  const historical=(await call('GET',requestPath,st)).inquiry;
  check(historical.contact===null&&historical.listingTitle===null&&!historical.listingAvailable&&historical.message.includes('[Kontakt verborgen]'),'M03_HISTORICAL_PRIVATE_LEAK');
  check(!(await call('GET','/unikate/favorites',ct)).listings.some(x=>x.id===a.id),'M03_WITHDRAWN_FAVORITE');
  await call('GET','/unikate/catalog/'+a.id,ct,undefined,404);
  await call('POST','/unikate/inquiries',ct,{listingId:a.id,revision:a.revision,clientRequestId:randomUUID(),message:'Neue synthetische Frage.',confirmed:true},409);
  let current=(await call('GET',root+'/'+a.id,st)).draft;
  await call('PUT',root+'/'+a.id,st,{...baseDraft,title:'M03 Eiche Tisch A erneut',revision:current.revision});
  current=(await call('GET',root+'/'+a.id,st)).draft;
  await call('POST',root+'/'+a.id+'/submit',st,{revision:current.revision,rights:true,safety:true,sellerKind:'private'});current=(await call('GET',root+'/'+a.id,st)).draft;
  await call('POST',root+'/'+a.id+'/review',at,{approved:true,reason:'reviewed',revision:current.revision});
  check(!(await call('GET','/unikate/favorites',ct)).listings.some(x=>x.id===a.id)&&(await call('GET',requestPath,st)).inquiry.contact===null,'M03_REAPPROVAL_RESURRECTED_INTEREST');
  await call('POST',requestPath+'/withdraw',ct,{});
  check((await call('GET',requestPath,st)).inquiry.state==='withdrawn','M03_INQUIRY_WITHDRAWAL');
  current=(await call('GET',root+'/'+a.id,st)).draft;
  await call('DELETE',root+'/'+a.id+'?revision='+current.revision,st);
  const historic=(await db.query('SELECT listing_id,original_listing_id,contact_email FROM unikate_inquiries WHERE id=$1',[inquiryId])).rows[0];
  check(historic.listing_id===null&&historic.original_listing_id===a.id&&historic.contact_email===null&&(await call('GET',requestPath,st)).inquiry.listingTitle===null,'M03_DELETE_RETAINED_PRIVATE_HISTORY');

  const exported=await collectReviewExport(db,buyer.id),sellerExport=await collectReviewExport(db,seller.id);
  check(exported.records.ownUnikateInquiries.length===1&&exported.records.ownUnikateInquiries[0].contact_email===null&&sellerExport.records.involvedUnikateInquiryMetadata.length===1&&!('message' in sellerExport.records.involvedUnikateInquiryMetadata[0])&&exported.inventory.unknownForeignKeys===0,'M03_PRIVACY_EXPORT');
  check((await retentionInventory(db,new Date(Date.now()+60000))).counts.oldUnikateInquiries>=1,'M03_RETENTION');
  check(JSON.stringify(before)===JSON.stringify(await baseline()),'M03_COMMERCE_OR_EXTERNAL_CONTACT_WRITES');
  console.log('PASS M03 actual PostgreSQL exact keyset filters, approved detail and safe seller profiles, real private Merkliste and nonbinding inquiry UI, explicit scoped contact grant/revoke, concurrent listing withdrawal and no resurrection, private export and no commerce writes.');
}
