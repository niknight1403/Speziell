// I02 real isolated role-bound queue, local preparation, review and source invalidation.
import {randomUUID} from 'node:crypto';
import {syntheticJpeg} from './synthetic-jpeg.mjs';
import {withInternalBrowser,waitFor,check} from './internal-browser.mjs';
import {collectReviewExport,retentionInventory} from '../dist/privacy/requests.js';
export async function testControlWork({db,base,accounts,fakeAccount}){
  const admin=accounts.find(a=>a.role==='ADMIN'),otherAdmin=await fakeAccount('ADMIN'),owner=await fakeAccount('CUSTOMER'),craftOwner=await fakeAccount('SPECIALIST');
  await db.query("INSERT INTO specialist_profiles(user_id,company_name,postal_code,city,latitude,longitude,service_radius_km) VALUES($1,'I02 Fiktive Werkstatt','52525','Fiktiver Testort',51.06,6.1,30)",[craftOwner.id]);
  const login=async a=>{const r=await fetch(base+'/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:a.email,password:a.password})});check(r.ok,'I02_LOGIN');return(await r.json()).token;};
  const [at,xt,ot,st]=await Promise.all([admin,otherAdmin,owner,craftOwner].map(login));
  async function response(method,path,token,body){return fetch(base+path,{method,headers:{...(token?{authorization:'Bearer '+token}:{}),...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});}
  async function call(method,path,token,body,status=200){const r=await response(method,path,token,body);check(r.status===status,'I02_HTTP_'+status+'_GOT_'+r.status);check(r.headers.get('cache-control')==='private, no-store','I02_CACHE');return r.json();}
  const root='/studio/control-work',sourcesPath=root+'/sources';
  await call('GET',root,null,undefined,401);await call('GET',root,ot,undefined,403);await call('GET',sourcesPath,st,undefined,403);
  const baseline=async()=>(await db.query("SELECT (SELECT count(*)::int FROM credit_ledger) AS credits,(SELECT count(*)::int FROM billing_events) AS billing,(SELECT count(*)::int FROM inquiry_contact_consents) AS grants,(SELECT count(*)::int FROM inquiries) AS inquiries,(SELECT count(*)::int FROM pilot_audit) AS pilot")).rows[0];const before=await baseline();
  // Create genuine owned content and approve the precise revision; draft is not a source.
  const details={category:'tische',title:'I02 Eigener Tisch',description:'Rein synthetische Vorlage für die interne Präsentationsprüfung.',materials:'Eiche und Glas',dimensions:null,priceCents:18500,pieceKind:'unique',quantityTotal:1,quantityAvailable:1,pickup:true,shipping:false,rights:true};
  const made=(await call('POST','/unikate/listings',ot,{...details,clientRequestId:randomUUID()},201)).draft,path='/unikate/listings/'+made.id;let row=made;
  check(!(await call('GET',sourcesPath,at)).sources.some(x=>x.id===row.id),'I02_UNAPPROVED_SOURCE');
  await call('POST',path+'/media',ot,{revision:row.revision,rights:true,mime:'image/jpeg',base64:syntheticJpeg(211).toString('base64')},201);row=(await call('GET',path,ot)).draft;
  await call('POST',path+'/submit',ot,{revision:row.revision,rights:true,safety:true,sellerKind:'private'});row=(await call('GET',path,ot)).draft;
  await call('POST',path+'/review',at,{approved:true,reason:'reviewed',revision:row.revision});row=(await call('GET',path,ot)).draft;
  const source={kind:'unikate',id:row.id,revision:row.revision,reviewRevision:null};
  const sourceRow=(await call('GET',sourcesPath,at)).sources.find(x=>x.id===row.id);check(sourceRow?.title===details.title&&!('owner_user_id' in sourceRow)&&!('description' in sourceRow),'I02_SOURCE_SAFE_SUMMARY');
  const brief='Interne Präsentation nur sachlich prüfen.';let workId,requestId;
  const get=async id=>(await call('GET',root+'/'+id,at)).item;
  const action=(id,revision,act,token=at,status=200)=>call('POST',root+'/'+id+'/action',token,{revision,action:act},status);
  await withInternalBrowser(base,async browser=>{
    await browser.go('/studio');await browser.login(admin);await waitFor(()=>browser.visible('#control-work-create'),'I02_ADMIN_WORK_FORM');
    check(await browser.evaluate("!document.querySelector('#control-work-create [name=confirmed]').checked"),'I02_IMPLICIT_CONFIRM');
    await browser.evaluate("(()=>{const f=document.querySelector('#control-work-create');f.elements.source.value=Array.from(f.elements.source.options).find(x=>x.textContent.includes('I02 Eigener Tisch')).value;f.elements.source.dispatchEvent(new Event('change',{bubbles:true}));f.elements.brief.value="+JSON.stringify(brief)+";f.elements.confirmed.checked=true;f.querySelector('button[type=submit]').click();return true})()");
    await waitFor(()=>browser.visible('[data-control-work-state=queued]'),'I02_ACTUAL_CREATE');
    const stored=(await db.query('SELECT id,request_id FROM control_work_items WHERE owner_user_id=$1 AND source_id=$2',[admin.id,row.id])).rows[0];workId=stored.id;requestId=stored.request_id;
    const card='[data-control-work="'+workId+'"]',click=label=>browser.evaluate('Array.from(document.querySelector('+JSON.stringify(card)+').querySelectorAll("button")).find(b=>b.textContent.trim()==='+JSON.stringify(label)+').click()');
    await click('Lokal vorbereiten');await waitFor(()=>browser.evaluate('document.querySelector('+JSON.stringify(card)+')?.dataset.controlWorkState==="draft_ready"'),'I02_ACTUAL_PREPARE');
    check(await browser.evaluate('document.querySelector('+JSON.stringify(card+' pre')+')?.textContent.includes("I02 Eigener Tisch")&&document.querySelector('+JSON.stringify(card+' pre')+')?.textContent.includes("keine KI-Ausführung")'),'I02_REAL_SOURCE_TEMPLATE');
    await click('Pausieren');await waitFor(()=>browser.evaluate('document.querySelector('+JSON.stringify(card)+')?.dataset.controlWorkState==="paused"'),'I02_ACTUAL_PAUSE');
    await click('Fortsetzen');await waitFor(()=>browser.evaluate('document.querySelector('+JSON.stringify(card)+')?.dataset.controlWorkState==="draft_ready"'),'I02_ACTUAL_RESUME');
    await browser.evaluate('window.confirm=()=>true');await click('Intern als geprüft bestätigen');await waitFor(()=>browser.evaluate('document.querySelector('+JSON.stringify(card)+')?.dataset.controlWorkState==="reviewed"'),'I02_ACTUAL_REVIEW');
    for(const size of [[320,844],[390,844],[844,390]]){await browser.reflow(...size,true);check(await browser.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),'I02_MOBILE_REFLOW');}
    await browser.logout('studio-token');
  });
  const prepared=await get(workId);check(prepared.revision===5&&prepared.state==='reviewed'&&prepared.result.kind==='local_template'&&prepared.events.length===5&&prepared.events.some(x=>x.event==='reviewed'&&x.actorRole==='ADMIN'),'I02_DURABLE_STATE');
  await call('GET',root+'/'+workId,xt,undefined,404);await action(workId,prepared.revision,'stop',xt,404);check((await call('GET',root,xt)).items.length===0,'I02_OTHER_ADMIN_LEAK');
  await action(workId,1,'stop',at,409);
  const replay=await call('POST',root,at,{requestId,capability:'content',brief,source,confirmed:true});check(replay.replayed&&replay.item.id===workId,'I02_REPLAY');
  await call('POST',root,at,{requestId,capability:'content',brief:'Anderer Arbeitsauftrag.',source,confirmed:true},409);
  const queued=(await call('POST',root,at,{requestId:randomUUID(),capability:'content',brief:'Weitere interne Vorbereitung.',source,confirmed:true},201)).item;
  const pid=(await db.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;let waiting,finished=false;
  await db.query('BEGIN');try{
    // Real transaction modifies the source and trigger updates both derived tasks.
    await db.query("UPDATE unikate_listings SET state='hidden',revision=revision+1,rights_withdrawn_at=now(),reviewed_at=now(),review_reason='owner_withdrawn' WHERE id=$1",[row.id]);
    waiting=response('POST',root+'/'+queued.id+'/action',at,{revision:queued.revision,action:'prepare'}).then(r=>{finished=true;return r;});
    await waitFor(async()=>{await db.query('SELECT pg_stat_clear_snapshot()');return (await db.query('SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND $1=ANY(pg_blocking_pids(pid))) AS waiting',[pid])).rows[0].waiting;},'I02_REAL_SOURCE_LOCK_WAIT',7000);
    check(!finished,'I02_NOT_SERIALIZED');await db.query('COMMIT');
  }catch(error){await db.query('ROLLBACK');if(waiting)await waiting.catch(()=>{});throw error;}
  check((await waiting).status===409,'I02_STALE_SOURCE_TASK_EXECUTED');
  for(const id of [workId,queued.id]){const r=await get(id);check(r.state==='blocked'&&r.brief===null&&r.result===null&&r.events[0].event==='source_invalidated'&&r.events[0].actorRole==='SYSTEM','I02_INVALIDATION_CLEARS_DERIVED_DATA');}
  check(!(await call('GET',sourcesPath,at)).sources.some(x=>x.id===row.id),'I02_WITHDRAWN_SOURCE_VISIBLE');
  await call('POST',root,at,{requestId:randomUUID(),capability:'content',brief,source,confirmed:true},409);
  row=(await call('GET',path,ot)).draft;row=(await call('PUT',path,ot,{...details,revision:row.revision})).draft;await call('POST',path+'/submit',ot,{revision:row.revision,rights:true,safety:true,sellerKind:'private'});row=(await call('GET',path,ot)).draft;await call('POST',path+'/review',at,{approved:true,reason:'reviewed',revision:row.revision});
  check((await get(workId)).state==='blocked'&&(await get(workId)).result===null,'I02_REAPPROVAL_RESURRECTED_TASK');
  const blockedReplay=await call('POST',root,at,{requestId,capability:'content',brief,source,confirmed:true});check(blockedReplay.replayed&&blockedReplay.item.state==='blocked','I02_BLOCKED_REPLAY');
  // Separate actual craft source binds both content and moderation revision.
  const cardMade=await call('POST','/craft/cards',st,{category:'led-licht',title:'I02 Fiktive Lichtarbeit',description:'Rein synthetische Arbeitsprobe zur Quellenprüfung.',materials:'Glas',technique:'Prüfmethode',applications:'Innenraum',rights:true,mime:'image/jpeg',base64:syntheticJpeg(212).toString('base64')},201);
  let craft=(await call('GET','/craft/cards?scope=review',at)).cards.find(x=>x.id===cardMade.id);
  await call('POST','/craft/cards/'+craft.id+'/review',at,{approved:true,revision:craft.revision,moderationRevision:craft.moderation_revision,reason:'reviewed'});craft=(await call('GET','/craft/cards?scope=review',at)).cards.find(x=>x.id===cardMade.id);
  const craftSource={kind:'craft',id:craft.id,revision:craft.revision,reviewRevision:craft.moderation_revision};
  const craftWork=(await call('POST',root,at,{requestId:randomUUID(),capability:'content',brief:'',source:craftSource,confirmed:true},201)).item;
  const draft=(await action(craftWork.id,craftWork.revision,'prepare')).item;check(draft.result.text.includes(craft.title),'I02_CRAFT_SOURCE_TEMPLATE');
  await call('POST','/craft/cards/'+craft.id+'/withdraw',st,{moderationRevision:craft.moderation_revision});check((await get(craftWork.id)).state==='blocked'&&(await get(craftWork.id)).result===null,'I02_CRAFT_WITHDRAWN_DERIVATION');
  // No-source checklist, concurrent exact revision and explicit stop.
  const checkInput={requestId:randomUUID(),capability:'engineering',brief:'Interne Testabnahme ohne Veröffentlichung prüfen.',source:null,confirmed:true};const job=(await call('POST',root,at,checkInput,201)).item;
  let directDenied=false;try{await db.query("UPDATE control_work_items SET state='reviewed',revision=revision+1 WHERE id=$1",[job.id]);}catch(e){directDenied=e.code==='23514';}check(directDenied,'I02_DB_TRANSITION_GUARD');
  const results=await Promise.all([response('POST',root+'/'+job.id+'/action',at,{revision:1,action:'pause'}),response('POST',root+'/'+job.id+'/action',at,{revision:1,action:'pause'})]);check(results.map(r=>r.status).sort().join(',')==='200,409','I02_PAUSE_RACE');
  let j=await get(job.id);j=(await action(j.id,j.revision,'resume')).item;j=(await action(j.id,j.revision,'prepare')).item;check(j.result.kind==='local_checklist'&&j.result.text.includes('nicht ausgeführte Aufgaben'),'I02_HONEST_CHECKLIST');
  j=(await action(j.id,j.revision,'stop')).item;check(j.state==='stopped'&&j.result===null&&j.brief===null,'I02_STOP_CLEARS_RESULT');await action(j.id,j.revision,'resume',at,409);
  const stoppedReplay=await call('POST',root,at,checkInput);check(stoppedReplay.replayed&&stoppedReplay.item.state==='stopped','I02_STOP_NO_RESURRECTION');
  const exported=await collectReviewExport(db,admin.id),otherExport=await collectReviewExport(db,otherAdmin.id);check(exported.records.ownControlWork.length===4&&exported.records.ownControlWorkEvents.length>=10&&exported.records.ownControlWork.every(x=>!('result_text' in x))&&otherExport.records.ownControlWork.length===0&&exported.inventory.unknownForeignKeys===0,'I02_PRIVACY_EXPORT');
  const counts=(await retentionInventory(db,new Date(Date.now()+60000))).counts;check(counts.oldControlWork>=4&&counts.oldControlWorkEvents>=10,'I02_RETENTION');
  check(JSON.stringify(before)===JSON.stringify(await baseline()),'I02_COMMERCE_OR_PILOT_MUTATION');
  console.log('PASS I02 actual owner-bound PostgreSQL queue, real Studio local preparation/pause/resume/review, concurrent exact revision and source withdrawal, stopped replay and privacy, no external execution.');
}
