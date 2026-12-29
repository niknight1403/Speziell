import {randomUUID} from 'node:crypto';
import {withInternalBrowser,waitFor,check} from './internal-browser.mjs';
import {collectReviewExport,retentionInventory} from '../dist/privacy/requests.js';
const example={activeClients:13,newClients:3,monthlyPriceCents:39900,setupPriceCents:29900,monthlyVariableCents:3000,setupVariableCents:0,fixedMonthlyCents:10000,monthlyMinutesPerClient:240,setupMinutesPerNew:180,availableMinutes:9600,targetContributionCents:500000};
export async function testControlBusiness({db,base,accounts,profile,fakeAccount}){
 const admin=accounts.find(a=>a.role==='ADMIN'),specialist=accounts.find(a=>a.role==='SPECIALIST'),customer=await fakeAccount('CUSTOMER'),other=await fakeAccount('ADMIN');
 const root='/studio/control-business';
 const request=(method,path,token,body)=>fetch(base+path,{method,headers:{...(token?{authorization:'Bearer '+token}:{}),...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
 const call=async(method,path,token,body,status=200)=>{const r=await request(method,path,token,body);check(r.status===status,'I04_'+method+'_'+path.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi,':id').replace(/\?.*$/,'')+'_'+status+'_GOT_'+r.status);if(path.startsWith(root))check(r.headers.get('cache-control')==='private, no-store','I04_CACHE');return r.json();};
 const login=async a=>(await call('POST','/auth/login',null,{email:a.email,password:a.password})).token;
 const [at,st,ct,xt]=await Promise.all([admin,specialist,customer,other].map(login));
 const get=token=>call('GET',root,token),create=(source,requestId=randomUUID(),status=201)=>call('POST',root+'/followups',at,{requestId,inquiryId:source.id,sourceVersion:source.sourceVersion,confirmed:true},status),action=(item,act,token=at,status=200)=>call('POST',root+'/followups/'+item.id+'/action',token,{revision:item.revision,action:act,confirmed:true},status);
 const invariants=async()=>(await db.query("SELECT (SELECT count(*)::int FROM credit_ledger) AS credits,(SELECT count(*)::int FROM billing_events) AS billing,(SELECT count(*)::int FROM inquiry_messages) AS messages,(SELECT count(*)::int FROM inquiry_contact_consents) AS grants,(SELECT count(*)::int FROM pilot_audit) AS pilot")).rows[0];
 const baseline=await invariants(),initial=await get(at);
 await call('GET',root,null,undefined,401);await call('GET',root,ct,undefined,403);await call('POST',root+'/scenario',st,example,403);await call('GET',root+'?ownerId='+customer.id,at,undefined,400);
 check(initial.actualPlatformRevenueCents===null&&initial.livePaymentsVerified===false&&initial.scope==='internal_database_snapshot','I04_NO_FAKE_REVENUE');
 const stored=(await db.query("SELECT count(*)::int AS total FROM inquiries")).rows[0];check(initial.snapshot.inquiriesTotal===stored.total,'I04_REAL_COUNT');
 const amounts=(await db.query("SELECT COALESCE(sum(m.quoted_amount_eur*100),0)::numeric(24,0)::text AS cents,count(*)::int AS n FROM inquiry_matches m JOIN inquiries i ON i.id=m.inquiry_id WHERE i.status IN ('BOOKED','COMPLETED') AND m.status='ACCEPTED' AND m.quoted_amount_eur>0")).rows[0];check(initial.snapshot.acceptedOrderValueCents===amounts.cents&&initial.snapshot.acceptedPricedOrders===amounts.n,'I04_ACTUAL_EXACT_ORDER_VALUES');
 const scenario=await call('POST',root+'/scenario',at,example);check(scenario.scope==='scenario_only'&&scenario.turnoverCents===608400&&scenario.contributionCents===559400&&scenario.requiredRecurringClients===14&&scenario.workMinutes===3660,'I04_ACTUAL_SCENARIO');
 await call('POST',root+'/scenario',at,{...example,newClients:14},400);
 const niche=(await db.query("SELECT id FROM niches WHERE slug='mikrozement'")).rows[0].id;
 const id=(await call('POST','/inquiries',ct,{nicheId:niche},201)).inquiryId,path='/inquiries/'+id;
 const details={tags:['mikrozement'],region:'heinsberg',description:'Rein synthetische I04 interne Prüfung einer besonderen Bodenoberfläche; diese Anfrage dient ausschließlich der Testabnahme ohne tatsächlichen Auftrag.',contactName:'I04 Nicht-Übertragen',contactEmail:'i04-private@example.invalid',contactPhone:'00000000'};
 await call('POST',path+'/details',ct,details);
 const source=async()=> (await get(at)).sources.find(s=>s.id===id);
 const submitted=await source();check(submitted?.status==='SUBMITTED'&&submitted.quoteCount===0&&!submitted.qualified,'I04_LIVE_SOURCE');
 check(!(JSON.stringify(await get(at))).includes(details.contactEmail)&&!(JSON.stringify(await get(at))).includes(details.description),'I04_SOURCE_PRIVACY');
 let first;
 await withInternalBrowser(base,async browser=>{
  await browser.go('/studio');await browser.login(admin);await waitFor(()=>browser.visible('#control-business-section'),'I04_REAL_STUDIO');
  check(await browser.evaluate("document.querySelector('[data-business-metric=inquiriesTotal] strong').textContent==="+JSON.stringify(String(initial.snapshot.inquiriesTotal+1))),'I04_BROWSER_COUNT');
  await browser.evaluate("document.querySelector('#control-business-scenario button[type=submit]').click()");await waitFor(()=>browser.visible('[data-scenario-metric=contributionCents]'),'I04_REAL_SCENARIO');
  check(await browser.evaluate("document.querySelector('[data-scenario-metric=contributionCents] strong').textContent==='5.594,00 €'&&document.querySelector('[data-scenario-metric=requiredRecurringClients] strong').textContent==='14'"),'I04_BROWSER_SCENARIO');
  await browser.evaluate("(()=>{const f=document.querySelector('#control-followup-create');f.elements.inquiry.value=Array.from(f.elements.inquiry.options).find(x=>x.textContent.includes("+JSON.stringify(id.slice(0,8))+")).value;f.elements.confirmed.checked=true;f.querySelector('button[type=submit]').click()})()");
  await waitFor(()=>browser.visible('[data-business-state=draft]'),'I04_UI_CREATED');
  first=(await db.query('SELECT id,request_id FROM control_followups WHERE inquiry_id=$1 AND owner_user_id=$2',[id,admin.id])).rows[0];
  const card='[data-business-followup="'+first.id+'"]';await browser.evaluate('window.confirm=()=>true');await browser.evaluate('Array.from(document.querySelector('+JSON.stringify(card)+').querySelectorAll("button")).find(x=>x.textContent==="Folgeentwurf intern prüfen").click()');
  await waitFor(()=>browser.evaluate('document.querySelector('+JSON.stringify(card)+')?.dataset.businessState==="reviewed"'),'I04_UI_REVIEW');
  for(const dimensions of [[320,844],[390,844],[844,390]]){await browser.reflow(...dimensions,true);check(await browser.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),'I04_MOBILE_REFLOW');}
  await browser.logout('studio-token');
 });
 const owned=(await get(at)).followups.find(r=>r.id===first.id);check(owned.state==='reviewed'&&owned.revision===2&&owned.template.includes('keine Freigabe zur Kontaktaufnahme'),'I04_PERSISTED_REVIEW');
 check((await get(xt)).followups.length===0,'I04_OTHER_ADMIN_ISOLATION');await action(owned,'stop',xt,404);
 const replay=await create(submitted,first.request_id,200);check(replay.replayed&&replay.item.id===first.id,'I04_SAME_REQUEST_REPLAY');await create(submitted,randomUUID(),409);
 await call('POST','/admin/inquiries/'+id+'/qualify',at,{});
 const old=(await get(at)).followups.find(r=>r.id===first.id);check(old.state==='stale'&&old.template===null,'I04_QUALIFICATION_INVALIDATES');await action(owned,'stop',at,409);await create(submitted,randomUUID(),409);
 const m=await call('POST',path+'/match',ct,{customerLat:51.06,customerLon:6.1,limit:50});check(m.matches.some(r=>r.specialist_id===profile),'I04_ACTUAL_MATCH');
 const quote=amount=>call('POST',path+'/transition',st,{targetStatus:'QUOTED',specialistId:profile,quotedAmountEur:amount});await quote(1234.56);
 const quoted=await source();check(quoted.status==='QUOTED'&&quoted.quoteCount>=1,'I04_QUOTE_SOURCE');
 const made=(await create(quoted)).item;check(made.template.includes('Aktuelle Angebotsfassungen')&&made.template.includes('keine Nachricht'),'I04_QUOTE_TEMPLATE');
 const pid=(await db.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;let waiting,finished=false;
 await db.query('BEGIN');try{
  // Same-price new revision; actual trigger invalidates the review before the waiting action resumes.
  await db.query('UPDATE inquiry_matches SET quote_revision=gen_random_uuid() WHERE inquiry_id=$1 AND specialist_id=$2',[id,profile]);
  waiting=request('POST',root+'/followups/'+made.id+'/action',at,{revision:1,action:'review',confirmed:true}).then(r=>{finished=true;return r;});
  await waitFor(async()=>{await db.query('SELECT pg_stat_clear_snapshot()');return (await db.query('SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND $1=ANY(pg_blocking_pids(pid))) AS waiting',[pid])).rows[0].waiting;},'I04_ACTUAL_QUOTE_LOCK_WAIT',7000);
  check(!finished,'I04_REVIEW_NOT_SERIALIZED');await db.query('COMMIT');
 }catch(error){await db.query('ROLLBACK');if(waiting)await waiting.catch(()=>{});throw error;}
 check((await waiting).status===409,'I04_STALE_QUOTE_REVIEW');const stale=(await get(at)).followups.find(r=>r.id===made.id);check(stale.state==='stale'&&stale.template===null,'I04_STALE_QUOTE_CLEARED');
 await quote(1300.25);const current=await source();check(current.sourceVersion!==quoted.sourceVersion,'I04_REAL_QUOTE_CHANGED');
 const rid=randomUUID(),race=await Promise.all([request('POST',root+'/followups',at,{requestId:rid,inquiryId:id,sourceVersion:current.sourceVersion,confirmed:true}),request('POST',root+'/followups',at,{requestId:rid,inquiryId:id,sourceVersion:current.sourceVersion,confirmed:true})]);check(race.map(r=>r.status).sort().join(',')==='200,201','I04_CREATE_RACE');
 const third=(await get(at)).followups.find(r=>r.sourceVersion===current.sourceVersion);const reviewed=(await action(third,'review')).item;const stopped=(await action(reviewed,'stop')).item;check(stopped.state==='stopped'&&stopped.template===null,'I04_STOP');await action(stopped,'review',at,409);check((await create(current,rid,200)).item.state==='stopped','I04_STOP_NO_RESURRECTION');
 // Actual owner accepts exact synthetic offer; actual business KPI changes, not platform revenue.
 const actual=(await call('GET',path,ct)).matches.find(r=>r.specialistId===profile);await call('POST',path+'/transition',ct,{targetStatus:'BOOKED',specialistId:profile,quoteRevision:actual.quoteRevision,acceptedAmountEur:actual.quotedAmountEur});
 const ending=await get(at);check(!ending.sources.some(r=>r.id===id)&&ending.snapshot.booked===initial.snapshot.booked+1&&ending.snapshot.acceptedPricedOrders===initial.snapshot.acceptedPricedOrders+1&&BigInt(ending.snapshot.acceptedOrderValueCents)===BigInt(initial.snapshot.acceptedOrderValueCents)+130025n&&ending.actualPlatformRevenueCents===null,'I04_ACTUAL_BOOKING_KPI');
 const exported=await collectReviewExport(db,admin.id),otherExport=await collectReviewExport(db,other.id),customerExport=await collectReviewExport(db,customer.id);check(exported.records.ownControlFollowups.length===3&&otherExport.records.ownControlFollowups.length===0&&customerExport.records.relatedControlFollowupMetadata.length===3&&exported.inventory.unknownForeignKeys===0&&exported.records.ownControlFollowups.every(r=>!('template' in r)),'I04_PRIVACY_EXPORT');
 check((await retentionInventory(db,new Date(Date.now()+60000))).counts.oldControlFollowups===3,'I04_RETENTION');
 check(JSON.stringify(baseline)===JSON.stringify(await invariants()),'I04_EXTERNAL_MESSAGE_CREDIT_OR_PILOT_MUTATION');
 console.log('PASS I04 actual private inquiry and business KPI snapshots, real Studio scenario and reviewed follow-up, qualification and exact quote revision invalidation, race/idempotency/stop, actual synthetic booking KPI, private export, no contact/message/commerce effects.');
}
