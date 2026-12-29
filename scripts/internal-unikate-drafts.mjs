// M01: actual private draft lifecycle for both allowed roles, no public feed,
// payment, booking, checkout or seller contact.
import {randomUUID} from 'node:crypto';
import {withInternalBrowser,waitFor,check} from './internal-browser.mjs';
import {collectReviewExport,retentionInventory} from '../dist/privacy/requests.js';
export async function testUnikateDrafts({db,base,accounts,fakeAccount}){
  const customer=await fakeAccount('CUSTOMER'),other=await fakeAccount('CUSTOMER'),quotaOwner=await fakeAccount('CUSTOMER');
  const specialist=accounts.find(a=>a.role==='SPECIALIST'),admin=accounts.find(a=>a.role==='ADMIN');
  async function response(method,path,token,body){
    return fetch(base+path,{method,headers:{...(token?{authorization:'Bearer '+token}:{}),...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
  }
  async function call(method,path,token,body,status=200){
    const r=await response(method,path,token,body);check(r.status===status,'M01_HTTP_'+status+'_GOT_'+r.status);check(r.headers.get('cache-control')==='private, no-store','M01_PRIVATE_CACHE');return r.json();
  }
  const login=async a=>{const r=await response('POST','/auth/login',null,{email:a.email,password:a.password});check(r.ok,'M01_LOGIN');return(await r.json()).token;};
  const [ct,ft,qt,st,at]=await Promise.all([customer,other,quotaOwner,specialist,admin].map(login));
  const path='/unikate/listings';
  const baseDraft={category:'tische',title:'M01 Synthetischer Tisch',description:'Rein synthetischer Testentwurf ohne realen Verkauf. Kontakt test-m01@example.invalid.',materials:'Eiche',dimensions:{widthMm:1200,heightMm:750,depthMm:600},priceCents:12990,pieceKind:'unique',quantityTotal:1,quantityAvailable:1,pickup:true,shipping:false,rights:true};
  const counters=async()=> (await db.query("SELECT (SELECT count(*)::int FROM credit_ledger) AS credits,(SELECT count(*)::int FROM billing_events) AS billing,(SELECT count(*)::int FROM inquiry_contact_consents) AS grants,(SELECT count(*)::int FROM inquiries) AS inquiries")).rows[0];
  const initial=await counters();
  await call('GET',path,null,undefined,401);
  await call('POST',path,null,{},401);
  await call('GET',path,at,undefined,403);
  await call('POST',path,at,{...baseDraft,clientRequestId:randomUUID()},403);
  await call('GET',path+'?scope=feed',ct,undefined,400);
  for(const payload of [{...baseDraft,priceCents:12.9},{...baseDraft,quantityTotal:2},{...baseDraft,quantityAvailable:2},{...baseDraft,pickup:false},{...baseDraft,rights:false},{...baseDraft,dimensions:{widthMm:1200,heightMm:750}},{...baseDraft,state:'approved'},{...baseDraft,ownerUserId:other.id}]){
    await call('POST',path,ft,{...payload,clientRequestId:randomUUID()},400);
  }
  check((await call('GET',path,ft)).drafts.length===0,'M01_INVALID_CREATED_DRAFT');
  await withInternalBrowser(base,async browser=>{
    await browser.go('/');await browser.login(customer);
    await waitFor(()=>browser.visible('[data-nav=unikate]'),'M01_NAV_MISSING');
    await browser.evaluate("document.querySelector('[data-nav=unikate]').click()");
    await waitFor(()=>browser.visible('#unikate-create'),'M01_EMPTY_EDITOR');
    check(await browser.evaluate("document.querySelector('[data-nav=unikate]').getAttribute('aria-current')==='page'&&document.getElementById('view').innerText.includes('Noch keine veröffentlichten Verkaufsangebote')&&!document.querySelector('.unikate-card')&&!document.querySelector('#unikate-create [name=rights]').checked"),'M01_EMPTY_OR_RIGHTS_STATE');
    const data={category:baseDraft.category,title:baseDraft.title,description:baseDraft.description,materials:baseDraft.materials,widthMm:1200,heightMm:750,depthMm:600,price:'129,90'};
    await browser.evaluate("(()=>{const f=document.querySelector('#unikate-create'),d="+JSON.stringify(data)+";for(const [k,v] of Object.entries(d)){f.elements[k].value=v;f.elements[k].dispatchEvent(new Event('input',{bubbles:true}));}f.elements.pickup.checked=true;f.querySelector('button').click();return true})()");
    check((await db.query('SELECT count(*)::int AS n FROM unikate_listings WHERE owner_user_id=$1',[customer.id])).rows[0].n===0,'M01_UNCONFIRMED_RIGHTS_CREATED');
    await browser.evaluate("document.querySelector('#unikate-create [name=rights]').checked=true;document.querySelector('#unikate-create button').click()");
    await waitFor(()=>browser.evaluate("document.querySelector('.unikate-card h3')?.textContent==='M01 Synthetischer Tisch'&&document.getElementById('msg').textContent.includes('Nichts veröffentlicht')"),'M01_ACTUAL_DRAFT_CREATE');
    check(await browser.evaluate("document.querySelector('.unikate-card').innerText.includes('129,90')&&document.querySelector('.unikate-card').innerText.includes('1 von 1')&&!document.querySelector('.unikate-card').innerText.includes('example.invalid')"),'M01_CARD_PRICE_QUANTITY_OR_CONTACT');
    const card="document.querySelector('.unikate-card')";
    await browser.evaluate(card+".querySelector('details').open=true");
    for(const size of [[320,844],[390,844],[844,390]]){
      await browser.reflow(...size,true);await browser.evaluate(card+".querySelector('[name=price]').focus()");
      check(await browser.evaluate("document.documentElement.scrollWidth<=innerWidth+1&&document.activeElement.name==='price'"),'M01_EDIT_REFLOW');
    }
    await browser.evaluate("(()=>{const f=document.querySelector('.unikate-card form');f.elements.price.value='135,25';f.elements.title.value='M01 Bearbeiteter Tisch';f.elements.rights.checked=true;f.querySelector('button').click();return true})()");
    await waitFor(()=>browser.evaluate("document.querySelector('.unikate-card h3')?.textContent==='M01 Bearbeiteter Tisch'&&document.querySelector('.unikate-card').innerText.includes('135,25')"),'M01_ACTUAL_EDIT');
    await browser.logout('token');
  });
  const mine=(await call('GET',path,ct)).drafts[0];
  check(mine?.state==='draft'&&mine.priceCents===13525&&mine.revision===2&&mine.dimensions.widthMm===1200&&!('owner_user_id' in mine)&&!mine.description.includes('example.invalid'),'M01_PERSISTED_PRICE_REVISION_OR_PRIVACY');
  check((await call('GET',path,ft)).drafts.length===0&&(await call('GET',path,st)).drafts.length===0,'M01_FOREIGN_LIST_LEAK');
  await call('GET',path+'/'+mine.id,ft,undefined,404);
  await call('PUT',path+'/'+mine.id,ft,{...baseDraft,revision:2},404);
  await call('DELETE',path+'/'+mine.id+'?revision=2',ft,undefined,404);
  await call('PUT',path+'/'+mine.id,ct,{...baseDraft,revision:1},409);
  await call('DELETE',path+'/'+mine.id+'?revision=1',ct,undefined,409);
  const key=randomUUID(),series={...baseDraft,category:'leuchten',title:'M01 Kleine Lichtserie',materials:'Holz und Glas',pieceKind:'series',quantityTotal:3,quantityAvailable:2,priceCents:4599,pickup:false,shipping:true,dimensions:null,clientRequestId:key};
  const raced=await Promise.all([response('POST',path,st,series),response('POST',path,st,series)]);
  check(raced.map(r=>r.status).sort().join(',')==='200,201','M01_IDEMPOTENCY_RACE');
  const [r1,r2]=await Promise.all(raced.map(r=>r.json()));
  check(r1.draft.id===r2.draft.id&&r1.replayed!==r2.replayed,'M01_DUPLICATE_DRAFT');
  const lamp=r1.draft;
  await call('POST',path,st,{...series,title:'Abweichender Entwurf'},409);
  const foreign=await call('POST',path,ft,series,201);check(foreign.draft.id!==lamp.id,'M01_REQUEST_SCOPE_LEAK');
  const {clientRequestId,...edit}=series;
  const changes=await Promise.all([response('PUT',path+'/'+lamp.id,st,{...edit,priceCents:4600,revision:1}),response('PUT',path+'/'+lamp.id,st,{...edit,priceCents:4700,revision:1})]);
  check(changes.map(r=>r.status).sort().join(',')==='200,409','M01_STALE_EDIT_RACE');
  const current=(await call('GET',path+'/'+lamp.id,st)).draft;
  check(current.revision===2&&[4600,4700].includes(current.priceCents)&&current.quantityTotal===3&&current.quantityAvailable===2,'M01_EDIT_NOT_PERSISTED');
  for(const sql of ["UPDATE unikate_listings SET state='approved' WHERE id=$1","UPDATE unikate_listings SET quantity_available=11 WHERE id=$1","UPDATE unikate_listings SET width_mm=100 WHERE id=$1"]){
    let rejected=false;await db.query('BEGIN');try{await db.query(sql,[lamp.id]);}catch(e){rejected=e.code==='23514';}finally{await db.query('ROLLBACK');}check(rejected,'M01_DB_CONSTRAINT_FAILED');
  }
  await withInternalBrowser(base,async browser=>{
    await browser.go('/');await browser.login(specialist);
    await waitFor(()=>browser.visible('[data-nav=unikate]'),'M01_SPECIALIST_NAV');
    await browser.evaluate("document.querySelector('[data-nav=unikate]').click()");
    await waitFor(()=>browser.evaluate("document.querySelector('.unikate-card h3')?.textContent==='M01 Kleine Lichtserie'"),'M01_SPECIALIST_DRAFT');
    check(await browser.evaluate("document.querySelector('.unikate-card').innerText.includes('2 von 3')&&!document.getElementById('view').innerText.includes('M01 Bearbeiteter Tisch')"),'M01_SPECIALIST_FOREIGN_DRAFT');
    await browser.evaluate("window.confirm=()=>true;Array.from(document.querySelector('.unikate-card').querySelectorAll('button')).find(b=>b.textContent.trim()==='Privaten Entwurf löschen').click()");
    await waitFor(()=>browser.evaluate("!document.querySelector('.unikate-card')&&document.getElementById('msg').textContent.includes('Entwurf gelöscht')"),'M01_ACTUAL_DELETE');
    await browser.logout('token');
  });
  await call('GET',path+'/'+lamp.id,st,undefined,404);
  await call('POST',path,st,series,409);
  check((await db.query('SELECT count(*)::int AS n FROM unikate_create_receipts WHERE owner_user_id=$1 AND request_id=$2',[specialist.id,key])).rows[0].n===1,'M01_RECEIPT_LOST');
  for(let i=0;i<12;i++)await call('POST',path,qt,{...baseDraft,title:'M01 Limitprobe '+i,clientRequestId:randomUUID()},201);
  await call('POST',path,qt,{...baseDraft,title:'M01 Über Limit',clientRequestId:randomUUID()},409);
  check((await call('GET',path,qt)).drafts.length===12,'M01_OWNER_LIMIT');
  const own=await collectReviewExport(db,customer.id),otherExport=await collectReviewExport(db,other.id),seller=await collectReviewExport(db,specialist.id);
  check(own.inventory.references.unikateDrafts===1&&own.inventory.references.unikateCreateReceipts===1&&own.inventory.unknownForeignKeys===0&&own.records.ownUnikateDrafts[0].id===mine.id&&otherExport.records.ownUnikateDrafts[0].id===foreign.draft.id&&seller.records.ownUnikateDrafts.length===0&&seller.records.ownUnikateCreateReceipts.some(x=>x.listing_id===lamp.id),'M01_PRIVATE_EXPORT_AND_RECEIPTS');
  const retention=await retentionInventory(db,new Date(Date.now()+60000));
  check(retention.counts.oldUnikateDrafts>=14&&retention.counts.oldUnikateCreateReceipts>=15,'M01_RETENTION_INVENTORY');
  check(JSON.stringify(initial)===JSON.stringify(await counters()),'M01_COMMERCE_OR_CONTACT_MUTATION');
  console.log('PASS M01 actual PostgreSQL authenticated private Unikate drafts, real customer/specialist mobile creation/edit/delete, exact integer cents/dimensions, owner isolation, strict draft-only state, quota and replay/edit races, deletion receipt, privacy/retention and no commerce/contact writes.');
}
