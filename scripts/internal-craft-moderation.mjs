// S39: exact review tokens, explicit rights withdrawal and actual persisted
// private audit history; no copied media, free-form reasons or actor IDs.
import {syntheticJpeg} from './synthetic-jpeg.mjs';
import {withInternalBrowser,waitFor,check} from './internal-browser.mjs';
import {collectReviewExport,retentionInventory} from '../dist/privacy/requests.js';
export async function testCraftModeration({db,base,accounts,fakeAccount}){
  const customer=accounts.find(a=>a.role==='CUSTOMER'),admin=accounts.find(a=>a.role==='ADMIN');
  const owner=await fakeAccount('SPECIALIST'),other=await fakeAccount('SPECIALIST'),secondAdmin=await fakeAccount('ADMIN');
  for(const a of [owner,other])await db.query("INSERT INTO specialist_profiles(user_id,company_name,postal_code,city,latitude,longitude,service_radius_km) VALUES($1,'S39 Fiktive Werkstatt','52525','Fiktiver Testort',51.06,6.1,30)",[a.id]);
  const login=async a=>{const r=await fetch(base+'/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:a.email,password:a.password})});check(r.ok,'S39_LOGIN');return(await r.json()).token;};
  const [ct,at,ot,ft,bt]=await Promise.all([customer,admin,owner,other,secondAdmin].map(login));
  async function response(method,path,token,body){
    return fetch(base+path,{method,headers:{...(token?{authorization:'Bearer '+token}:{}),...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
  }
  async function call(method,path,token,body,status=200){
    const r=await response(method,path,token,body);check(r.status===status,'S39_HTTP_'+status+'_GOT_'+r.status);check(r.headers.get('cache-control')==='private, no-store','S39_CACHE');
    return r.headers.get('content-type')?.includes('application/json')?r.json():Buffer.from(await r.arrayBuffer());
  }
  const details={category:'led-licht',title:'S39 Rechteprobe',description:'Rein synthetische Arbeitsprobe zur isolierten Moderationsprüfung.',materials:'Glas',technique:'S39 Testmethode',applications:'Innenraum',rights:true};
  const upload=(i,title)=>call('POST','/craft/cards',ot,{...details,title,mime:'image/jpeg',base64:syntheticJpeg(135+i).toString('base64')},201);
  const a=await upload(1,'S39 Rechteprobe A'),b=await upload(2,'S39 Rechteprobe B');
  const card=id=>'/craft/cards/'+id,groupPath=id=>'/craft/collections/'+id;
  const group=await call('POST','/craft/collections',ot,{title:'S39 Rechtegalerie',description:'Rein synthetisches zusammengehöriges Projekt für die Moderationsprüfung.',cardIds:[a.id,b.id],rights:true},201);
  const cardRow=async(id,t=at)=>(await call('GET','/craft/cards?scope=review',t)).cards.find(x=>x.id===id);
  const groupRow=async(id,t=at)=>(await call('GET','/craft/collections?scope=review',t)).collections.find(x=>x.id===id);
  const reviewBody=(r,approved=true,reason=approved?'reviewed':'privacy')=>({approved,revision:r.revision,moderationRevision:r.moderation_revision,reason});
  const groupBody=(r,approved=true,reason=approved?'reviewed':'privacy')=>({approved,revision:r.revision,reason});
  const initialA=await cardRow(a.id),initialB=await cardRow(b.id),initialG=await groupRow(group.id);
  check(initialA.moderation_revision===1&&initialG.revision===1&&!initialG.members_ready,'S39_INITIAL_VERSION');
  await call('GET',card(a.id)+'/history',null,undefined,401);
  await call('GET',card(a.id)+'/history',ct,undefined,403);
  await call('GET',card(a.id)+'/history',ft,undefined,404);
  await call('GET','/craft/history?scope=review',ft,undefined,403);
  await call('POST',card(a.id)+'/withdraw',ft,{moderationRevision:1},404);
  await call('POST',card(a.id)+'/review',at,reviewBody(initialA));
  await call('POST',card(b.id)+'/review',at,reviewBody(initialB));
  // Same content revision, new moderation revision: old contradictory admin
  // request must not withdraw a card that was approved by another reviewer.
  await call('POST',card(a.id)+'/review',at,reviewBody(initialA,false),409);
  await call('POST',groupPath(group.id)+'/review',at,groupBody(initialG),409);
  const readyG=await groupRow(group.id);
  check(readyG.members_ready&&readyG.revision>initialG.revision,'S39_MEMBER_VERSION_NOT_ADVANCED');
  await call('POST',groupPath(group.id)+'/review',at,groupBody(readyG));
  await call('PUT','/craft/favorites/'+a.id,ct,{saved:true});
  // Actual admin UI chooses a bounded reason and reviews the displayed token.
  await withInternalBrowser(base,async browser=>{
    await browser.go('/studio');await browser.login(admin);
    const selector="Array.from(document.querySelectorAll('.craft-card')).find(c=>!c.closest('.craft-collection')&&c.querySelector('h3')?.textContent==='S39 Rechteprobe A')";
    await waitFor(()=>browser.evaluate('!!('+selector+')?.querySelector(".craft-review-reason")'),'S39_ADMIN_REASON_UI');
    await browser.evaluate("(()=>{window.confirm=()=>true;const c="+selector+";c.querySelector('.craft-review-reason').value='privacy';Array.from(c.querySelectorAll('button')).find(b=>b.textContent.trim()==='Interne Freigabe zurückziehen').click();return true})()");
    await waitFor(()=>browser.evaluate("document.getElementById('message').textContent.includes('Prüfung gespeichert')"),'S39_ADMIN_WITHDRAW_UI');
    await browser.evaluate("(()=>{const c="+selector+";c.querySelector('.craft-history').open=true;c.querySelector('.craft-history button').click();return true})()");
    await waitFor(()=>browser.evaluate("("+selector+").querySelector('.craft-history-results').innerText.includes('Datenschutz')"),'S39_ADMIN_HISTORY_UI');
    check(await browser.evaluate("("+selector+").querySelector('.craft-history-results').innerText.includes('Freigegeben')&&!document.querySelector('.craft-history-results').innerText.includes('example.invalid')"),'S39_ADMIN_HISTORY_UNSAFE');
    for(const size of [[320,844],[390,844],[844,390]]){await browser.reflow(...size,true);check(await browser.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),'S39_ADMIN_MOBILE_OVERFLOW');}
    await browser.logout('studio-token');
  });
  const aHistory=(await call('GET',card(a.id)+'/history',ot)).events;
  check(aHistory.some(x=>x.event==='hidden'&&x.actor_role==='ADMIN'&&x.reason==='privacy')&&aHistory.some(x=>x.event==='submitted'&&x.actor_role==='SPECIALIST'),'S39_DURABLE_BOUNDED_REASON');
  check(!(await call('GET','/craft/collections?scope=feed',ct)).collections.some(x=>x.id===group.id)&&!(await call('GET','/craft/favorites?view=ids',ct)).ids.includes(a.id),'S39_REVOCATION_LEAK');
  await call('POST',card(a.id)+'/review',at,reviewBody(await cardRow(a.id)));
  const staleGroup=await groupRow(group.id);
  check(staleGroup.status==='hidden'&&staleGroup.members_ready,'S39_REAPPROVAL_RESURRECTED_GROUP');
  // Prove a real concurrent approval waits for the same PG lock, and then
  // cannot approve a stale collection even when a member later reappears.
  let finished=false,pending;
  await db.query('BEGIN');try{
    await db.query('SELECT pg_advisory_xact_lock($1)',[1851716080]);
    await db.query("UPDATE craft_cards SET status='hidden',reviewed_at=now() WHERE id=$1",[b.id]);
    pending=response('POST',groupPath(group.id)+'/review',at,groupBody(staleGroup)).then(r=>{finished=true;return r;});
    await waitFor(async()=>{const r=await db.query("SELECT count(*)::int AS n FROM pg_locks WHERE locktype='advisory' AND database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND classid=0 AND objid=1851716080 AND NOT granted");return r.rows[0].n>0;},'S39_REAL_ADVISORY_WAIT',7000);
    check(!finished,'S39_STALE_APPROVAL_NOT_SERIALIZED');await db.query('COMMIT');
  }catch(e){await db.query('ROLLBACK');if(pending)await pending.catch(()=>{});throw e;}
  check((await pending).status===409,'S39_CONCURRENT_STALE_APPROVAL');
  await call('POST',card(b.id)+'/review',bt,reviewBody(await cardRow(b.id,bt)));
  await call('POST',groupPath(group.id)+'/review',bt,groupBody(staleGroup),409);
  await call('POST',groupPath(group.id)+'/review',bt,groupBody(await groupRow(group.id,bt)));
  // Genuine owner rights withdrawal; admin cannot simply republish it.
  await withInternalBrowser(base,async browser=>{
    await browser.go('/studio');await browser.login(owner);
    const selector="Array.from(document.querySelectorAll('.craft-card')).find(c=>!c.closest('.craft-collection')&&c.querySelector('h3')?.textContent==='S39 Rechteprobe A')";
    await waitFor(()=>browser.evaluate('!!('+selector+')'),'S39_OWNER_CARD');
    await browser.evaluate("window.confirm=()=>true;Array.from(("+selector+").querySelectorAll('button')).find(x=>x.textContent.trim()==='Darstellungsrechte zurückziehen').click()");
    await waitFor(()=>browser.evaluate("document.getElementById('message').textContent.includes('Darstellungsrechte zurückgezogen')"),'S39_OWNER_WITHDRAW_UI');
    check(await browser.evaluate("("+selector+").innerText.includes('Rechte zurückgezogen')"),'S39_OWNER_WITHDRAW_STATE');
    await browser.evaluate("document.getElementById('craft-recent-history').open=true;document.querySelector('#craft-recent-history button').click()");
    await waitFor(()=>browser.evaluate("document.querySelector('#craft-recent-history .craft-history-results').innerText.includes('Betrieb hat Rechte zurückgezogen')"),'S39_OWNER_HISTORY_UI');
    for(const size of [[320,844],[390,844],[844,390]]){await browser.reflow(...size,true);check(await browser.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),'S39_OWNER_MOBILE_OVERFLOW');}
    await browser.logout('studio-token');
  });
  const withdrawn=await cardRow(a.id,bt);
  check(withdrawn.status==='hidden'&&withdrawn.rights_withdrawn_at,'S39_RIGHTS_WITHDRAWAL_NOT_PERSISTED');
  await call('POST',card(a.id)+'/review',bt,reviewBody(withdrawn),409);
  await call('GET',card(a.id)+'/media?revision='+withdrawn.revision,ct,undefined,404);
  await call('PUT',card(a.id),ot,{...details,title:'S39 Veraltete Rechteprobe A',revision:withdrawn.revision,moderationRevision:withdrawn.moderation_revision-1},409);
  await call('PUT',card(a.id),ot,{...details,title:'S39 Neue Rechteprobe A',revision:withdrawn.revision,moderationRevision:withdrawn.moderation_revision});
  const edited=await cardRow(a.id,bt);check(edited.status==='pending'&&edited.rights_withdrawn_at===null&&edited.revision===withdrawn.revision+1,'S39_RIGHTS_RECONFIRMATION_FAILED');
  await call('POST',card(a.id)+'/review',bt,reviewBody(edited));
  const recovered=await groupRow(group.id,bt);
  await call('POST',groupPath(group.id)+'/review',bt,groupBody(recovered));
  // Collection owner can also withdraw independently; individual approved
  // cards remain visible, collection cannot be republished by admin.
  await call('POST',groupPath(group.id)+'/withdraw',ot,{revision:(await groupRow(group.id,bt)).revision});
  const withdrawnG=await groupRow(group.id,bt);
  await call('POST',groupPath(group.id)+'/review',bt,groupBody(withdrawnG),409);
  check(!(await call('GET','/craft/collections?scope=feed',ct)).collections.some(x=>x.id===group.id)&&(await call('GET',card(a.id)+'/media?revision='+edited.revision,ct)).length>0,'S39_GROUP_OWNER_WITHDRAWAL');
  await call('DELETE',groupPath(group.id),ot);await call('DELETE',card(b.id),ot);
  const deleted=(await call('GET',card(b.id)+'/history',ot)).events;
  const groupHistory=(await call('GET',groupPath(group.id)+'/history',ot)).events;
  check(deleted[0].event==='deleted'&&groupHistory[0].event==='deleted'&&groupHistory.some(x=>x.event==='rights_withdrawn')&&groupHistory.some(x=>x.event==='member_changed'&&x.actor_role==='SYSTEM'),'S39_HISTORY_LOST_ON_DELETE_OR_MEMBER_CHANGE');
  await call('GET',card(b.id)+'/history',ft,undefined,404);
  const own=(await call('GET','/craft/history?scope=own',ot)).events,foreign=(await call('GET','/craft/history?scope=own',ft)).events;
  const expected=['actor_role','created_at','entity_id','entity_type','event','reason','revision','status'].sort().join(',');
  check(own.some(x=>x.entity_id===b.id&&x.event==='deleted')&&!foreign.length&&own.every(x=>Object.keys(x).sort().join(',')===expected),'S39_HISTORY_PRIVACY');
  const exported=await collectReviewExport(db,owner.id),otherExport=await collectReviewExport(db,other.id);
  check(exported.records.ownCraftModeration.length===own.length&&!otherExport.records.ownCraftModeration.length&&exported.inventory.unknownForeignKeys===0,'S39_PRIVACY_EXPORT');
  check((await retentionInventory(db,new Date(Date.now()+60_000))).counts.oldCraftModeration>=own.length,'S39_RETENTION_INVENTORY');
  console.log('PASS S39 actual PostgreSQL exact card and member-bound collection review tokens, real concurrent stale review rejection, admin bounded reason and owner rights withdrawal UI, explicit re-confirmation, private deleted-item history, export and responsive views.');
}
