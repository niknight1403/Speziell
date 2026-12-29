import {reviewSnapshot} from './internal-craft-review-requests.mjs';
// S37 genuine private favorites, race-safe withdrawal, browser and privacy proof.
import {syntheticJpeg} from './synthetic-jpeg.mjs';
import {withInternalBrowser,waitFor,check} from './internal-browser.mjs';
import {collectReviewExport,retentionInventory} from '../dist/privacy/requests.js';
export async function testCraftFavorites({db,base,accounts,fakeAccount}){
  const customer=accounts.find(a=>a.role==='CUSTOMER'),admin=accounts.find(a=>a.role==='ADMIN');
  const other=await fakeAccount('CUSTOMER'),owner=await fakeAccount('SPECIALIST');
  await db.query("INSERT INTO specialist_profiles(user_id,company_name,postal_code,city,latitude,longitude,service_radius_km) VALUES($1,'S37 Fiktiver Testbetrieb','52525','Fiktiver Testort',51.06,6.1,30)",[owner.id]);
  const login=async a=>{const r=await fetch(base+'/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:a.email,password:a.password})});check(r.status===200,'S37_LOGIN_FAILED');return(await r.json()).token;};
  const [ct,at,ot,pt]=await Promise.all([customer,admin,owner,other].map(login));
  async function response(method,path,token,body){body=await reviewSnapshot(db,path,body);return fetch(base+path,{method,headers:{...(token?{authorization:'Bearer '+token}:{}),...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});}
  async function call(method,path,token,body,status=200){const r=await response(method,path,token,body);check(r.status===status,'S37_HTTP_'+status+'_GOT_'+r.status);check(r.headers.get('cache-control')==='private, no-store','S37_CACHE_HEADER');return r.json();}
  const details={category:'led-licht',title:'S37 Favoritenprobe',description:'Rein synthetische Arbeitsprobe zur isolierten Merkliste.',materials:'Glas',technique:'S37 Verfahren',applications:'Innenraum',rights:true};
  const upload=(i,title)=>call('POST','/craft/cards',ot,{...details,title,mime:'image/jpeg',base64:syntheticJpeg(110+i).toString('base64')},201);
  const a=await upload(1,'S37 Favoritenprobe A'),b=await upload(2,'S37 Favoritenprobe B'),pending=await upload(3,'S37 Favoritenprobe verborgen');
  const review=(card,approved)=>call('POST','/craft/cards/'+card.id+'/review',at,{approved,revision:card.revision});
  const list='/craft/favorites',path=c=>list+'/'+c.id;
  await review(a,true);await review(b,true);
  const group=await call('POST','/craft/collections',ot,{title:'S37 Favoritengalerie',description:'Rein synthetisches zusammengehöriges Projekt für die Merkliste.',cardIds:[a.id,b.id],rights:true},201);
  await call('POST','/craft/collections/'+group.id+'/review',at,{approved:true});
  await call('GET',list,null,undefined,401);await call('PUT',path(a),null,{saved:true},401);
  await call('PUT',path(pending),ct,{saved:true},404);
  await call('PUT',path(a),ct,{saved:true,user_id:other.id},400);
  await call('PUT',path(b),pt,{saved:true});
  // Real customer search, duplicated gallery/card buttons reflect one private
  // favorite, then actual persisted bookmark view and toggle removal.
  await withInternalBrowser(base,async browser=>{
    await browser.go('/');await browser.login(customer);
    await waitFor(()=>browser.evaluate("Array.from(document.querySelectorAll('button')).some(x=>x.textContent.trim()==='Meisterstücke ansehen')"),'S37_ENTRY');
    await browser.evaluate("Array.from(document.querySelectorAll('button')).find(x=>x.textContent.trim()==='Meisterstücke ansehen').click()");
    await waitFor(()=>browser.visible('#craft-discovery-filter'),'S37_FILTER_FORM');
    await browser.evaluate("(()=>{const f=document.querySelector('#craft-discovery-filter');f.querySelector('[name=q]').value='S37 Favoritenprobe';f.querySelector('button[type=submit]').click();return true})()");
    await waitFor(()=>browser.evaluate("document.querySelector('#craft-discovery-filter').dataset.appliedQuery==='S37 Favoritenprobe'&&document.querySelectorAll('#craft-discovery-cards .craft-card').length===2"),'S37_FILTERED_CARDS');
    const selector='[data-favorite-card="'+a.id+'"]';
    await waitFor(()=>browser.evaluate('document.querySelectorAll('+JSON.stringify(selector)+').length===2'),'S37_DUPLICATE_CARD_CONTROLS_MISSING');
    await browser.evaluate('document.querySelector('+JSON.stringify('#craft-discovery-cards '+selector)+').click()');
    await waitFor(()=>browser.evaluate('Array.from(document.querySelectorAll('+JSON.stringify(selector)+')).every(b=>b.getAttribute("aria-pressed")==="true")'),'S37_BUTTON_SYNCHRONIZATION');
    check((await db.query('SELECT count(*)::int AS n FROM craft_favorites WHERE user_id=$1 AND card_id=$2',[customer.id,a.id])).rows[0].n===1,'S37_BROWSER_NOT_PERSISTED');
    await browser.evaluate("Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='Meine Merkliste').click()");
    await waitFor(()=>browser.visible('#craft-favorites-cards'),'S37_BOOKMARK_VIEW');
    check(await browser.evaluate("document.querySelectorAll('#craft-favorites-cards .craft-card').length===1&&document.getElementById('craft-favorites-cards').innerText.includes('S37 Favoritenprobe A')&&!document.getElementById('craft-favorites-cards').innerText.includes('S37 Favoritenprobe B')"),'S37_BROWSER_OTHER_ACCOUNT_LEAK');
    for(const size of [[320,844],[390,844],[844,390]]){await browser.reflow(...size,true);check(await browser.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),'S37_MOBILE_OVERFLOW');}
    await browser.evaluate('document.querySelector('+JSON.stringify('#craft-favorites-cards '+selector)+').click()');
    await waitFor(()=>browser.evaluate("!document.querySelector('#craft-favorites-cards .craft-card')&&document.getElementById('view').innerText.includes('Deine Merkliste ist leer')"),'S37_ACTUAL_UI_REMOVE');
    await browser.logout('token');
  });
  check((await call('GET',list+'?view=ids',ct)).ids.length===0,'S37_REMOVED_FAVORITE_VISIBLE');
  await call('PUT',path(a),ct,{saved:true});
  const before=(await db.query('SELECT saved_at FROM craft_favorites WHERE user_id=$1 AND card_id=$2',[customer.id,a.id])).rows[0].saved_at;
  await call('PUT',path(a),ct,{saved:true});
  const rows=(await db.query('SELECT saved_at FROM craft_favorites WHERE user_id=$1 AND card_id=$2',[customer.id,a.id])).rows;
  check(rows.length===1&&String(rows[0].saved_at)===String(before),'S37_IDEMPOTENT_SAVE_FAILED');
  await call('PUT',path(b),ct,{saved:false}); // cannot affect other account
  const own=await call('GET',list,ct),foreign=await call('GET',list,pt);
  check(own.cards.length===1&&own.cards[0].id===a.id&&!('user_id' in own.cards[0])&&!('data' in own.cards[0])&&foreign.cards.length===1&&foreign.cards[0].id===b.id,'S37_OWNER_SCOPE');
  const exported=await collectReviewExport(db,customer.id),otherExport=await collectReviewExport(db,other.id);
  check(exported.inventory.references.craftFavorites===1&&exported.inventory.blockers.includes('craftFavorites')&&exported.inventory.unknownForeignKeys===0&&exported.records.ownCraftFavorites.length===1&&exported.records.ownCraftFavorites[0].card_id===a.id&&!('data' in exported.records.ownCraftFavorites[0])&&otherExport.records.ownCraftFavorites[0].card_id===b.id,'S37_PRIVACY_EXPORT');
  check((await retentionInventory(db,new Date(Date.now()+60_000))).counts.oldCraftFavorites>=2,'S37_RETENTION_MISSING');
  // Actual concurrent save waits for the same advisory lock as withdrawal.
  let finished=false;let stale;
  await db.query('BEGIN');try{
    await db.query('SELECT pg_advisory_xact_lock($1)',[1851716080]);
    await db.query("UPDATE craft_cards SET status='hidden',reviewed_at=now() WHERE id=$1",[a.id]);
    stale=response('PUT',path(a),ct,{saved:true}).then(r=>{finished=true;return r;});
    await waitFor(async()=>{const r=await db.query("SELECT count(*)::int AS n FROM pg_locks WHERE locktype='advisory' AND database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND classid=0 AND objid=1851716080 AND NOT granted");return r.rows[0].n>0;},'S37_REAL_ADVISORY_WAIT_NOT_OBSERVED',7000);
    check(!finished,'S37_STALE_SAVE_NOT_SERIALIZED');
    await db.query('COMMIT');
  }catch(e){await db.query('ROLLBACK');if(stale)await stale.catch(()=>{});throw e;}
  check((await stale).status===404&&(await call('GET',list+'?view=ids',ct)).ids.length===0,'S37_WITHDRAW_RACE_OR_LEAK');
  await review(a,true);check((await call('GET',list+'?view=ids',ct)).ids.length===0,'S37_FAVORITE_RESURRECTED');
  await call('DELETE','/craft/cards/'+b.id,ot);check((await call('GET',list+'?view=ids',pt)).ids.length===0,'S37_DELETE_CASCADE');
  await call('PUT',path(a),ct,{saved:true});
  await call('PUT','/craft/cards/'+a.id,ot,{...details,title:'S37 Favoritenprobe A geändert',revision:a.revision});
  check((await call('GET',list+'?view=ids',ct)).ids.length===0,'S37_EDIT_INVALIDATION');
  // Leave approved one genuine private bookmark in synthetic DB for S29.
  const revised=(await db.query('SELECT revision FROM craft_cards WHERE id=$1',[a.id])).rows[0].revision;
  await call('POST','/craft/cards/'+a.id+'/review',at,{approved:true,revision:revised});
  await call('PUT',path(a),pt,{saved:true});
  console.log('PASS S37 actual PostgreSQL authenticated private favorites, real customer save/synchronized controls/list/remove and 200% mobile, idempotency, privacy export/retention/FK guard, actual concurrent withdrawal, edit/delete invalidation and no resurrection.');
}
