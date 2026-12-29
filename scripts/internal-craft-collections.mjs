import {reviewSnapshot} from './internal-craft-review-requests.mjs';
// S32: actual owner-bound collection relationships and private browser flow.
import {syntheticJpeg} from './synthetic-jpeg.mjs';
import {withInternalBrowser,waitFor,check} from './internal-browser.mjs';
import {collectReviewExport,retentionInventory} from '../dist/privacy/requests.js';
export async function testCraftCollections({db,base,accounts,fakeAccount}){
  const specialist=accounts.find(a=>a.role==='SPECIALIST'),customer=accounts.find(a=>a.role==='CUSTOMER'),admin=accounts.find(a=>a.role==='ADMIN');
  const other=await fakeAccount('SPECIALIST');
  await db.query("INSERT INTO specialist_profiles(user_id,company_name,postal_code,city,latitude,longitude,service_radius_km) VALUES($1,'S32 Fiktiver Fremdbetrieb','52525','Fiktiver Testort',51.06,6.1,30)",[other.id]);
  const login=async a=>{const r=await fetch(base+'/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:a.email,password:a.password})});check(r.status===200,'S32_LOGIN_FAILED');return(await r.json()).token;};
  const [st,ct,at,ot]=await Promise.all([specialist,customer,admin,other].map(login));
  async function call(method,path,token,body,status=200){body=await reviewSnapshot(db,path,body);const r=await fetch(base+path,{method,headers:{...(token?{authorization:'Bearer '+token}:{}),...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});check(r.status===status,'S32_HTTP_'+status+'_GOT_'+r.status);check(r.headers.get('cache-control')==='private, no-store','S32_CACHE_HEADER');return r.json();}
  const upload=(t,seed,title)=>call('POST','/craft/cards',t,{category:'besondere-boeden',title,description:'Synthetische Arbeitsprobe zur isolierten Galerieprüfung, keine Kundendaten.',mime:'image/jpeg',base64:syntheticJpeg(seed).toString('base64'),rights:true},201);
  const first=await upload(st,32,'S32 Vorher'),second=await upload(st,33,'S32 Nachher'),foreign=await upload(ot,34,'S32 Fremd');
  const collection={title:'S32 Bodenprojekt',description:'Rein synthetische gemeinsame Vorher- und Nachher-Galerie für die technische Prüfung.',cardIds:[first.id,second.id],rights:true};
  await call('GET','/craft/collections',null,undefined,401);
  await call('GET','/craft/collections?scope=own',ct,undefined,403);
  await call('GET','/craft/collections?scope=review',ot,undefined,403);
  await call('POST','/craft/collections',ct,collection,403);
  await call('POST','/craft/collections',st,{...collection,cardIds:[first.id,first.id]},400);
  await call('POST','/craft/collections',st,{...collection,cardIds:[first.id,foreign.id]},404);
  await call('POST','/craft/collections',st,{...collection,rights:false},400);
  // Actual owner browser form selects only existing cards and confirms internal rights.
  await withInternalBrowser(base,async b=>{
    await b.go('/studio');await b.login(specialist);
    await waitFor(()=>b.visible('#craft-collection-form'),'S32_COLLECTION_FORM_NOT_VISIBLE');
    await b.evaluate("(()=>{const f=document.querySelector('#craft-collection-form');f.querySelector('input:not([type=checkbox])').value='S32 Bodenprojekt';f.querySelector('textarea').value='Rein synthetische gemeinsame Vorher- und Nachher-Galerie für die technische Prüfung.';const ids="+JSON.stringify(collection.cardIds)+";for(const c of f.querySelectorAll('fieldset input'))c.checked=ids.includes(c.value);f.querySelector('label > input[required][type=checkbox]').checked=true;f.querySelector('button').click();return true;})()");
    await waitFor(()=>b.evaluate("document.getElementById('message').textContent.includes('Projektgalerie angelegt')"),'S32_ACTUAL_COLLECTION_CREATE_FAILED');
    await b.logout('studio-token');
  });
  const group=(await call('GET','/craft/collections?scope=own',st)).collections.find(g=>g.title===collection.title);
  check(group?.status==='pending'&&group.members.length===2&&!group.members_ready,'S32_PENDING_STATE');
  check((await call('GET','/craft/collections?scope=own',ot)).collections.length===0,'S32_FOREIGN_COLLECTION_LEAK');
  check((await call('GET','/craft/collections?scope=feed',ct)).collections.length===0,'S32_PENDING_COLLECTION_VISIBLE');
  await call('POST','/craft/collections/'+group.id+'/review',st,{approved:true},403);
  await call('POST','/craft/collections/'+group.id+'/review',at,{approved:true},409);
  // DB composite owner FK rejects cross-owner joins even outside service.
  let blocked=false;await db.query('BEGIN');try{const p=(await db.query('SELECT specialist_id FROM craft_collections WHERE id=$1',[group.id])).rows[0];await db.query('INSERT INTO craft_collection_items(collection_id,specialist_id,card_id,position) VALUES($1,$2,$3,3)',[group.id,p.specialist_id,foreign.id]);}catch(e){blocked=e.code==='23503';}finally{await db.query('ROLLBACK');}check(blocked,'S32_COMPOSITE_OWNER_FK_FAILED');
  await call('POST','/craft/cards/'+first.id+'/review',at,{approved:true,revision:first.revision});
  await call('POST','/craft/collections/'+group.id+'/review',at,{approved:true},409);
  await call('POST','/craft/cards/'+second.id+'/review',at,{approved:true,revision:second.revision});
  // Actual admin UI approves independently after the two member reviews.
  await withInternalBrowser(base,async b=>{
    await b.go('/studio');await b.login(admin);
    await waitFor(()=>b.evaluate("Array.from(document.querySelectorAll('.craft-collection button')).some(x=>x.textContent.trim()==='Galerie intern freigeben'&&!x.disabled)"),'S32_ADMIN_COLLECTION_NOT_READY');
    await b.evaluate("window.confirm=()=>true;Array.from(document.querySelectorAll('.craft-collection button')).find(x=>x.textContent.trim()==='Galerie intern freigeben').click()");
    await waitFor(()=>b.evaluate("document.getElementById('message').textContent.includes('Galerieprüfung gespeichert')"),'S32_ACTUAL_ADMIN_APPROVAL_FAILED');
    await b.logout('studio-token');
  });
  const feed=await call('GET','/craft/collections?scope=feed',ct);
  check(feed.collections.length===1&&feed.collections[0].members.length===2&&!feed.collections[0].members.some(m=>'data' in m),'S32_APPROVED_COLLECTION_NOT_SAFE');
  await withInternalBrowser(base,async b=>{
    await b.go('/');await b.login(customer);
    await waitFor(()=>b.evaluate("Array.from(document.querySelectorAll('button')).some(x=>x.textContent.trim()==='Meisterstücke ansehen')"),'S32_GALLERY_ENTRY_MISSING');
    await b.evaluate("Array.from(document.querySelectorAll('button')).find(x=>x.textContent.trim()==='Meisterstücke ansehen').click()");
    await waitFor(()=>b.visible('.craft-collection'),'S32_CUSTOMER_COLLECTION_NOT_VISIBLE');
    await b.evaluate("document.querySelector('.craft-collection summary').click();document.querySelector('.craft-collection .craft-card button').click()");
    await waitFor(()=>b.evaluate("document.querySelector('.craft-collection img')?.naturalWidth>0"),'S32_NESTED_IMAGE_DECODE_FAILED');
    for(const size of [[320,844],[390,844],[844,390]]){await b.reflow(...size);check(await b.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),'S32_MOBILE_OVERFLOW');}
    await b.logout('token');
  });
  await call('POST','/craft/cards/'+first.id+'/review',at,{approved:false,revision:first.revision});
  check((await call('GET','/craft/collections?scope=feed',ct)).collections.length===0,'S32_WITHDRAW_COLLECTION_LEAK');
  await call('POST','/craft/cards/'+first.id+'/review',at,{approved:true,revision:first.revision});
  check((await call('GET','/craft/collections?scope=feed',ct)).collections.length===0,'S32_UNAPPROVED_RESURRECTION');
  await call('POST','/craft/collections/'+group.id+'/review',at,{approved:true});
  await call('DELETE','/craft/collections/'+group.id,ot,undefined,404);
  await call('DELETE','/craft/cards/'+second.id,st);
  check((await call('GET','/craft/collections?scope=feed',ct)).collections.length===0,'S32_DELETED_MEMBER_COLLECTION_LEAK');
  await call('POST','/craft/collections/'+group.id+'/review',at,{approved:true},409);
  const exportRows=(await collectReviewExport(db,specialist.id)).records.ownCraftCollections;
  check(exportRows.length===1&&exportRows[0].id===group.id&&exportRows[0].card_ids.length===1,'S32_EXPORT_MISSING');
  const retention=await retentionInventory(db,new Date(Date.now()+60_000));check(retention.counts.oldCraftCollections===1,'S32_RETENTION_MISSING');
  await call('DELETE','/craft/collections/'+group.id,st);
  check((await db.query('SELECT count(*)::int AS n FROM craft_cards WHERE id=$1',[first.id])).rows[0].n===1,'S32_COLLECTION_DELETE_REMOVED_MEDIA');
  console.log('PASS S32 actual PG owner-bound multi-item collections, real Studio creation/admin review/customer image, foreign and duplicate denial, explicit revocation/no resurrection, owner delete preserves media, retention/export, responsive view.');
}
