// I05: one synthetic workshop proof-to-content-to-demand workflow, no commercial activity.
import {randomUUID} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {syntheticJpeg} from './synthetic-jpeg.mjs';
import {reviewSnapshot} from './internal-craft-review-requests.mjs';
import {withInternalBrowser,waitFor,check} from './internal-browser.mjs';
import {collectReviewExport} from '../dist/privacy/requests.js';
export async function testIntegratedSystem({db,base,accounts,profile,fakeAccount}){
 const specialist=accounts.find(a=>a.role==='SPECIALIST'),admin=accounts.find(a=>a.role==='ADMIN'),buyer=await fakeAccount('CUSTOMER'),other=await fakeAccount('ADMIN');
 const begun=performance.now();
 const call=async(method,path,token,body,status=200)=>{body=await reviewSnapshot(db,path,body);const r=await fetch(base+path,{method,headers:{...(token?{authorization:'Bearer '+token}:{}),...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});check(r.status===status,'I05_'+method+'_'+path.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi,':id').replace(/\?.*$/,'')+'_'+status+'_GOT_'+r.status);return r.json();};
 const login=async a=>(await call('POST','/auth/login',null,{email:a.email,password:a.password})).token;
 const [st,at,bt,xt]=await Promise.all([specialist,admin,buyer,other].map(login));
 const snapshot=async()=>(await db.query("SELECT (SELECT count(*)::int FROM credit_ledger) AS credits,(SELECT count(*)::int FROM billing_events) AS billing,(SELECT count(*)::int FROM inquiry_messages) AS messages,(SELECT count(*)::int FROM inquiry_contact_consents) AS grants,(SELECT count(*)::int FROM pilot_audit) AS pilot")).rows[0];
 const before=await snapshot(),centerBefore=await call('GET','/studio/control-center',at),businessBefore=await call('GET','/studio/control-business',at);
 const title='I05 Werkstatt Oberflächenarbeit',card=await call('POST','/craft/cards',st,{category:'fugenlos-stein-marmor',title,description:'Synthetische Arbeitsprobe zur gemeinsamen Systemabnahme, ohne tatsächliche Kunden.',materials:'Mineral',technique:'Fiktive Oberflächentechnik',applications:'Innenraum',mime:'image/jpeg',base64:syntheticJpeg(233).toString('base64'),rights:true},201);
 const uniqueTitle='I05 Werkstatt Lichtobjekt',piece=(await call('POST','/unikate/listings',st,{clientRequestId:randomUUID(),category:'leuchten',title:uniqueTitle,description:'Synthetisches handgefertigtes Lichtobjekt zur internen gemeinsamen Abnahme.',materials:'Glas',dimensions:null,priceCents:18500,pieceKind:'unique',quantityTotal:1,quantityAvailable:1,pickup:true,shipping:false,rights:true},201)).draft;
 const piecePath='/unikate/listings/'+piece.id;let listing=piece;
 await call('POST',piecePath+'/media',st,{revision:listing.revision,rights:true,mime:'image/jpeg',base64:syntheticJpeg(234).toString('base64')},201);listing=(await call('GET',piecePath,st)).draft;
 await call('POST',piecePath+'/submit',st,{revision:listing.revision,rights:true,safety:true,sellerKind:'private'});listing=(await call('GET',piecePath,st)).draft;
 check(!(await call('GET','/craft/cards?scope=feed',bt)).cards.some(x=>x.id===card.id)&&!(await call('GET','/unikate/catalog?q=I05',bt)).listings.some(x=>x.id===piece.id),'I05_PENDING_NOT_VISIBLE');
 await call('POST','/craft/cards/'+card.id+'/review',at,{approved:true,revision:card.revision});await call('POST',piecePath+'/review',at,{revision:listing.revision,approved:true,reason:'reviewed'});listing=(await call('GET',piecePath,st)).draft;
 const sources=(await call('GET','/studio/control-work/sources',at)).sources,craftSource=sources.find(x=>x.kind==='craft'&&x.id===card.id),uniqueSource=sources.find(x=>x.kind==='unikate'&&x.id===piece.id);check(craftSource&&uniqueSource,'I05_BOTH_APPROVED_SOURCES');
 const afterReview=await call('GET','/studio/control-center',at);check(afterReview.metrics.craftApproved===centerBefore.metrics.craftApproved+1&&afterReview.metrics.unikateApproved===centerBefore.metrics.unikateApproved+1,'I05_REAL_CENTER_DELTA');
 let task;
 await withInternalBrowser(base,async browser=>{
  await browser.go('/studio');await browser.login(admin);await waitFor(()=>browser.visible('#center-workflow'),'I05_WORKFLOW_BOARD');
  await browser.evaluate("Array.from(document.querySelector('#center-workflow').querySelectorAll('button')).find(b=>b.textContent.trim()==='Interne Aufgaben öffnen').click()");await waitFor(()=>browser.evaluate("document.activeElement===document.querySelector('#control-work-section h2')"),'I05_ACTUAL_TASK_NAV');
  await browser.evaluate("(()=>{const f=document.querySelector('#control-work-create');f.elements.source.value=Array.from(f.elements.source.options).find(x=>x.textContent.includes("+JSON.stringify(title)+")).value;f.elements.source.dispatchEvent(new Event('change',{bubbles:true}));f.elements.brief.value='Interne Präsentation prüfen.';f.elements.confirmed.checked=true;f.querySelector('button[type=submit]').click()})()");
  task=await waitFor(async()=>(await db.query('SELECT id,request_id FROM control_work_items WHERE owner_user_id=$1 AND source_id=$2',[admin.id,card.id])).rows[0],'I05_TASK_PERSISTED');
  const work='[data-control-work="'+task.id+'"]';await waitFor(()=>browser.visible(work),'I05_TASK_CARD');
  const click=label=>browser.evaluate('Array.from(document.querySelector('+JSON.stringify(work)+').querySelectorAll("button")).find(b=>b.textContent.trim()==='+JSON.stringify(label)+').click()');
  check(await browser.evaluate('!Array.from(document.querySelector('+JSON.stringify(work)+').querySelectorAll("button")).some(b=>b.textContent.includes("lokalen Dienst"))'),'I05_SOURCE_NO_SERVICE_HANDOFF');
  await click('Lokal vorbereiten');await waitFor(()=>browser.evaluate('document.querySelector('+JSON.stringify(work)+')?.dataset.controlWorkState==="draft_ready"'),'I05_CONTENT_DRAFT');
  check(await browser.evaluate('document.querySelector('+JSON.stringify(work+' pre')+')?.textContent.includes('+JSON.stringify(title)+')'),'I05_EXACT_CONTENT_SOURCE');
  await browser.evaluate('window.confirm=()=>true');await click('Intern als geprüft bestätigen');await waitFor(()=>browser.evaluate('document.querySelector('+JSON.stringify(work)+')?.dataset.controlWorkState==="reviewed"'),'I05_REVIEW_CONTENT');
  await browser.evaluate("Array.from(document.querySelector('#center-workflow').querySelectorAll('button')).find(b=>b.textContent.trim()==='Geschäftszentrale öffnen').click()");await waitFor(()=>browser.evaluate("document.activeElement===document.querySelector('#control-business-section h2')"),'I05_BUSINESS_NAV');
  await browser.logout('studio-token');
 });
 await call('GET','/studio/control-work/'+task.id,xt,undefined,404);
 const uniqueRef={kind:uniqueSource.kind,id:uniqueSource.id,revision:uniqueSource.revision,reviewRevision:null};
 const uniqueTask=(await call('POST','/studio/control-work',at,{requestId:randomUUID(),capability:'content',brief:'Interne Präsentation des Lichtobjekts prüfen.',source:uniqueRef,confirmed:true},201)).item;
 const uniqueDraft=(await call('POST','/studio/control-work/'+uniqueTask.id+'/action',at,{revision:uniqueTask.revision,action:'prepare'})).item;check(uniqueDraft.result.text.includes(uniqueTitle),'I05_UNIKATE_CONTENT_TEMPLATE');
 const niche=(await db.query("SELECT id FROM niches WHERE slug='mikrozement' AND is_active=TRUE")).rows[0].id;
 const inquiry=(await call('POST','/inquiries',bt,{nicheId:niche,inspiration:{cardId:card.id,revision:craftSource.revision,clientRequestId:randomUUID(),intent:'Synthetische Anfrage für eine ähnliche mineralische Oberfläche als interner Test.',confirmed:true}},201)).inquiryId;
 const path='/inquiries/'+inquiry;
 await call('POST',path+'/details',bt,{tags:['mikrozement'],region:'heinsberg',description:'Rein synthetische I05 Anfrage zur integrierten Prüfung einer mineralischen Oberfläche; kein tatsächlicher Kundenauftrag und kein Verkauf.',contactName:'Synthetischer Name',contactEmail:'i05-test@example.invalid',contactPhone:'00000000'});
 await call('POST','/admin/inquiries/'+inquiry+'/qualify',at,{});
 const match=await call('POST',path+'/match',bt,{customerLat:51.06,customerLon:6.1,limit:50});check(match.matches.some(x=>x.specialist_id===profile),'I05_ACTUAL_MATCH');
 await call('POST',path+'/transition',st,{targetStatus:'QUOTED',specialistId:profile,quotedAmountEur:820.50});
 const quote=(await call('GET',path,bt)).matches.find(x=>x.specialistId===profile);check(quote.quoteRevision&&quote.quotedAmountEur===820.5,'I05_EXACT_OFFER');
 const uiq=(await call('POST','/unikate/inquiries',bt,{listingId:piece.id,revision:listing.revision,message:'Interne unverbindliche Testfrage zum Lichtobjekt.',confirmed:true,clientRequestId:randomUUID()},201)).inquiry;
 check(uiq.referencePriceCents===18500&&uiq.contact===null,'I05_UNIKATE_NO_CONTACT');
 const active=await call('GET','/studio/control-business',at),source=active.sources.find(r=>r.id===inquiry);check(source.status==='QUOTED'&&source.quoteCount===1&&source.qualified,'I05_REAL_QUOTE_FOR_FOLLOWUP');
 const f=(await call('POST','/studio/control-business/followups',at,{requestId:randomUUID(),inquiryId:inquiry,sourceVersion:source.sourceVersion,confirmed:true},201)).item;
 const reviewed=(await call('POST','/studio/control-business/followups/'+f.id+'/action',at,{revision:f.revision,action:'review',confirmed:true})).item;check(reviewed.state==='reviewed'&&reviewed.template.includes('keine Freigabe zur Kontaktaufnahme'),'I05_INTERNAL_FOLLOWUP');
 const currentCenter=await call('GET','/studio/control-center',at);check(currentCenter.metrics.unikateInquiriesCurrent===centerBefore.metrics.unikateInquiriesCurrent+1,'I05_BOTH_DEMAND_PATHS');
 const scenario=await call('POST','/studio/control-business/scenario',at,{activeClients:1,newClients:1,monthlyPriceCents:39900,setupPriceCents:29900,monthlyVariableCents:3000,setupVariableCents:0,fixedMonthlyCents:10000,monthlyMinutesPerClient:240,setupMinutesPerNew:180,availableMinutes:9600,targetContributionCents:500000});check(scenario.scope==='scenario_only'&&scenario.turnoverCents===69800&&scenario.workMinutes===420,'I05_SCENARIO_NOT_REAL_REVENUE');
 await call('GET','/leads/'+inquiry+'/contact',st,undefined,403);await call('GET','/unikate/inquiries/'+uiq.id,at,undefined,403);
 await call('POST',path+'/transition',bt,{targetStatus:'BOOKED',specialistId:profile,quoteRevision:quote.quoteRevision,acceptedAmountEur:820.5});
 const booked=await call('GET','/studio/control-business',at);check(booked.followups.find(x=>x.id===f.id).state==='stale'&&booked.followups.find(x=>x.id===f.id).template===null&&BigInt(booked.snapshot.acceptedOrderValueCents)===BigInt(businessBefore.snapshot.acceptedOrderValueCents)+82050n&&booked.actualPlatformRevenueCents===null,'I05_BOOKING_INVALIDATES_FOLLOWUP_WITHOUT_REVENUE');
 const ownCard=(await call('GET','/craft/cards?scope=own',st)).cards.find(x=>x.id===card.id);
 await call('POST','/craft/cards/'+card.id+'/withdraw',st,{moderationRevision:ownCard.moderation_revision});await call('POST',piecePath+'/withdraw',st,{revision:listing.revision});
 for(const id of [task.id,uniqueTask.id]){const r=(await call('GET','/studio/control-work/'+id,at)).item;check(r.state==='blocked'&&r.brief===null&&r.result===null,'I05_SOURCE_REVOKES_CONTENT');}
 check((await call('GET','/inquiries/'+inquiry+'/inspiration',bt)).inspiration.available===false&&(await call('GET','/unikate/inquiries/'+uiq.id,st)).inquiry.contact===null,'I05_NO_HIDDEN_CONTENT_OR_CONTACT');
 check((await call('GET',path,bt)).status==='BOOKED','I05_NO_BOOKING_MUTATION_ON_WITHDRAW');
 // Only the two newly owned synthetic sources are cleaned up after withdrawal;
 // historical requests and blocked derivations must remain safe.
 await call('DELETE','/craft/cards/'+card.id,st);const hiddenListing=(await call('GET',piecePath,st)).draft;await call('DELETE',piecePath+'?revision='+hiddenListing.revision,st);
 check((await call('GET',path,bt)).status==='BOOKED'&&(await call('GET','/unikate/inquiries/'+uiq.id,st)).inquiry.listingId===null&&(await call('GET','/studio/control-work/'+task.id,at)).item.state==='blocked','I05_CLEANUP_NO_RESURRECTION');
 const operator=await collectReviewExport(db,admin.id);check(operator.inventory.unknownForeignKeys===0&&operator.records.ownControlWork.some(x=>x.id===task.id)&&operator.records.ownControlFollowups.some(x=>x.id===f.id),'I05_PRIVACY_RESTORE_INVENTORY');
 const legal=await (await fetch(base+'/legal/status')).json();check(!legal.publicSignupAllowed&&!legal.imprintConfigured&&!legal.privacyConfigured&&JSON.stringify(await snapshot())===JSON.stringify(before),'I05_GLOBAL_GUARDS');
 // This is elapsed machine test time, not measured human labour or a pricing promise.
 console.log('PASS I05 actual integrated workshop proof, reviewed content, two demand paths, exact offer and internal follow-up, private scope, withdrawal and genuine KPI; synthetic automated elapsed seconds '+Math.round((performance.now()-begun)/1000)+', no real revenue or external action.');
}
