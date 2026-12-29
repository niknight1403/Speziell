// S41 integrated actual journey across all three roles. Only synthetic
// accounts/loopback DB, no production login, public signup or external trade.
import {syntheticJpeg} from './synthetic-jpeg.mjs';
import {reviewSnapshot} from './internal-craft-review-requests.mjs';
import {withInternalBrowser,waitFor,check} from './internal-browser.mjs';
export async function testCraftIntegrated({db,base,accounts,profile,fakeAccount}){
  const specialist=accounts.find(a=>a.role==='SPECIALIST'),admin=accounts.find(a=>a.role==='ADMIN');
  const customer=await fakeAccount('CUSTOMER'),other=await fakeAccount('CUSTOMER');
  async function call(method,path,token,body,status=200){
    body=await reviewSnapshot(db,path,body);
    const r=await fetch(base+path,{method,headers:{...(token?{authorization:'Bearer '+token}:{}),...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
    check(r.status===status,'S41_HTTP_'+status+'_GOT_'+r.status);return r.json();
  }
  const login=async a=>(await call('POST','/auth/login',null,{email:a.email,password:a.password})).token;
  const [ct,st,at,ft]=await Promise.all([customer,specialist,admin,other].map(login));
  const niche=(await db.query("SELECT id FROM niches WHERE slug='mikrozement' AND is_active=TRUE")).rows[0].id;
  // S22/S23 already uploaded and verified actual owned references. Never
  // fabricate readiness for the originating specialist.
  const baseline=(await db.query("SELECT (SELECT count(*)::int FROM credit_ledger) AS credits,(SELECT count(*)::int FROM billing_events) AS billing,(SELECT count(*)::int FROM inquiry_contact_consents) AS grants,(SELECT count(*)::int FROM pilot_candidates) AS candidates")).rows[0];
  const title='S41 Integriertes Meisterstück';
  const card=await call('POST','/craft/cards',st,{category:'fugenlos-stein-marmor',title,description:'Rein synthetische Arbeitsprobe zur isolierten vollständigen Kundenreise.',materials:'Mineral',technique:'S41 Fiktive Spezialtechnik',applications:'Innenraum',mime:'image/jpeg',base64:syntheticJpeg(160).toString('base64'),rights:true},201);
  check(!(await call('GET','/craft/cards?scope=feed',ct)).cards.some(x=>x.id===card.id),'S41_PENDING_CARD_VISIBLE');
  // Genuine admin approval from the rendered review queue.
  await withInternalBrowser(base,async browser=>{
    await browser.go('/studio');await browser.login(admin);
    const choice="Array.from(document.querySelectorAll('.craft-card')).find(x=>!x.closest('.craft-collection')&&x.querySelector('h3')?.textContent==="+JSON.stringify(title)+")";
    await waitFor(()=>browser.evaluate('!!('+choice+')'),'S41_ADMIN_CARD_MISSING');
    await browser.evaluate("window.confirm=()=>true;Array.from(("+choice+").querySelectorAll('button')).find(b=>b.textContent.trim()==='Intern freigeben').click()");
    await waitFor(()=>browser.evaluate("document.getElementById('message').textContent.includes('Prüfung gespeichert')"),'S41_ADMIN_APPROVAL');
    await browser.logout('studio-token');
  });
  const intent='Synthetische Anfrage für eine ähnliche mineralische Oberfläche im internen Test.';
  let inquiryId;
  await withInternalBrowser(base,async browser=>{
    await browser.go('/');await browser.login(customer);
    await waitFor(()=>browser.evaluate("Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='Meisterstücke ansehen')"),'S41_GALLERY_ENTRY');
    await browser.evaluate("Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='Meisterstücke ansehen').click()");
    await waitFor(()=>browser.visible('#craft-discovery-filter'),'S41_FILTER');
    await browser.evaluate("(()=>{const f=document.querySelector('#craft-discovery-filter');f.querySelector('[name=q]').value='S41 Integriertes Meisterstück';f.querySelector('button[type=submit]').click();return true})()");
    await waitFor(()=>browser.evaluate("document.querySelector('#craft-discovery-filter').dataset.appliedQuery==='S41 Integriertes Meisterstück'&&document.querySelectorAll('#craft-discovery-cards .craft-card').length===1"),'S41_APPROVED_CARD_MISSING');
    const selector='#craft-discovery-cards .craft-card';
    await browser.evaluate("document.querySelector("+JSON.stringify(selector)+"+' button').click()");
    await waitFor(()=>browser.evaluate("document.querySelector("+JSON.stringify(selector)+"+' img')?.naturalWidth>0"),'S41_ACTUAL_MEDIA');
    await browser.evaluate("document.querySelector("+JSON.stringify(selector)+"+' [data-favorite-card]').click()");
    await waitFor(()=>browser.evaluate("document.querySelector("+JSON.stringify(selector)+"+' [data-favorite-card]').getAttribute('aria-pressed')==='true'"),'S41_REAL_FAVORITE');
    await browser.evaluate("Array.from(document.querySelector("+JSON.stringify(selector)+").querySelectorAll('button')).find(b=>b.textContent.trim()==='Projekt anfragen').click()");
    await waitFor(()=>browser.visible('#craft-inspiration-form'),'S41_INSPIRATION_FORM');
    await browser.evaluate("(()=>{const f=document.querySelector('#craft-inspiration-form');f.elements.nicheId.value="+JSON.stringify(niche)+";f.elements.intent.value="+JSON.stringify(intent)+";document.querySelector('#craft-inspiration-confirm').checked=true;f.querySelector('button[type=submit]').click();return true})()");
    await waitFor(()=>browser.visible('#inquiry-inspiration'),'S41_PROVENANCE_UI');
    const origin=(await db.query("SELECT o.inquiry_id,o.source_revision,i.status,i.niche_id FROM inquiry_craft_origins o JOIN inquiries i ON i.id=o.inquiry_id WHERE o.customer_id=$1 AND o.original_card_id=$2",[customer.id,card.id])).rows[0];
    check(origin?.status==='SUBMITTED'&&origin.source_revision===1&&origin.niche_id===niche,'S41_PROVENANCE_PERSISTENCE');inquiryId=origin.inquiry_id;
    check(await browser.evaluate("!document.querySelector('#project-location')&&!document.querySelector('#inquiry-details [name=contactEmail]').value"),'S41_DETAILS_OR_CONTACT_BYPASS');
    const data={tags:'mikrozement',region:'heinsberg',description:intent+' Weitere synthetische Projektdetails.',contactName:'Synthetischer Name',contactEmail:'synthetisch@example.invalid',contactPhone:'00000000'};
    await browser.evaluate("(()=>{const f=document.querySelector('#inquiry-details'),d="+JSON.stringify(data)+";for(const [k,v] of Object.entries(d)){f.elements[k].value=v;f.elements[k].dispatchEvent(new Event('input',{bubbles:true}));}f.querySelector('button').click();return true})()");
    await waitFor(()=>browser.evaluate("document.querySelector('#details-status')?.textContent.includes('Gespeichert')&&!!document.querySelector('#project-location')"),'S41_DETAIL_SAVE');
    await browser.evaluate("document.querySelector('#project-location [name=lat]').value='51.06';document.querySelector('#project-location [name=lon]').value='6.1';document.querySelector('#project-location button[type=submit]').click()");
    await waitFor(()=>browser.evaluate("document.getElementById('view').innerText.includes('Betriebe gefunden')"),'S41_ACTUAL_MATCH');
    await browser.logout('token');
  });
  const path='/inquiries/'+inquiryId;
  const matched=await call('GET',path,ct);
  check(matched.matches.some(m=>m.specialistId===profile),'S41_READY_SPECIALIST_NOT_MATCHED');
  await call('GET',path,ft,undefined,403);
  await call('GET','/leads/'+inquiryId+'/contact',st,undefined,403);
  const openRow="Array.from(document.querySelectorAll('.inquiry-list .row')).find(b=>b.textContent.includes("+JSON.stringify(inquiryId.slice(0,8))+"))";
  await withInternalBrowser(base,async browser=>{
    await browser.go('/');await browser.login(specialist);
    await waitFor(()=>browser.evaluate('!!('+openRow+')'),'S41_SPECIALIST_INBOX');
    await browser.evaluate(openRow+'.click()');
    await waitFor(()=>browser.visible('input[name=amount]'),'S41_SPECIALIST_QUOTE_FORM');
    await browser.evaluate("document.querySelector('input[name=amount]').value='789.50';document.querySelector('input[name=amount]').form.querySelector('button').click()");
    await waitFor(()=>browser.evaluate("document.querySelector('#view').textContent.includes('789,50')"),'S41_ACTUAL_QUOTE');
    await browser.logout('token');
  });
  const quote=(await call('GET',path,ct)).matches.find(r=>r.specialistId===profile);
  check(quote.quoteRevision&&quote.quotedAmountEur===789.50,'S41_EXACT_QUOTE');
  await call('POST',path+'/transition',ct,{targetStatus:'BOOKED',specialistId:profile,quoteRevision:quote.quoteRevision,acceptedAmountEur:789.49},409);
  await withInternalBrowser(base,async browser=>{
    await browser.go('/');await browser.login(customer);
    await waitFor(()=>browser.evaluate('!!('+openRow+')'),'S41_CUSTOMER_INBOX');
    await browser.evaluate(openRow+'.click()');
    const accept='[data-action=accept-quote][data-specialist-id="'+profile+'"]';
    await waitFor(()=>browser.visible(accept),'S41_BOOKING_ACTION');
    check(await browser.evaluate("document.querySelector("+JSON.stringify(accept)+").textContent.includes('789,50')"),'S41_DISPLAYED_PRICE');
    await browser.evaluate("document.querySelector("+JSON.stringify(accept)+").click()");
    await waitFor(()=>browser.evaluate("document.getElementById('view').innerText.includes('Status: Gebucht')"),'S41_BOOKING_UI');
    await browser.logout('token');
  });
  const booked=await call('GET',path,ct),accepted=booked.matches.find(r=>r.specialistId===profile);
  check(booked.status==='BOOKED'&&accepted.status==='ACCEPTED'&&accepted.quoteRevision===quote.quoteRevision&&accepted.quotedAmountEur===789.50,'S41_BOOKED_EXACT_REVISION');
  await call('GET','/leads/'+inquiryId+'/contact',st,undefined,403);
  // Withdrawal invalidates the source and favorite without changing an
  // existing inquiry, offer or contact consent.
  await call('POST','/craft/cards/'+card.id+'/review',at,{approved:false,revision:card.revision});
  check(!(await call('GET','/craft/favorites?view=ids',ct)).ids.includes(card.id),'S41_FAVORITE_WITHDRAWAL');
  const hidden=(await call('GET',path+'/inspiration',ct)).inspiration;
  check(!hidden.available&&hidden.title===null&&hidden.intent===intent,'S41_HIDDEN_PROVENANCE');
  const after=await call('GET',path,ct);
  check(after.status==='BOOKED'&&after.matches.some(m=>m.specialistId===profile&&m.quoteRevision===quote.quoteRevision&&m.status==='ACCEPTED'),'S41_WITHDRAWAL_CHANGED_BOOKING');
  await call('GET','/leads/'+inquiryId+'/contact',st,undefined,403);
  const final=(await db.query("SELECT (SELECT count(*)::int FROM credit_ledger) AS credits,(SELECT count(*)::int FROM billing_events) AS billing,(SELECT count(*)::int FROM inquiry_contact_consents) AS grants,(SELECT count(*)::int FROM pilot_candidates) AS candidates")).rows[0];
  check(JSON.stringify(final)===JSON.stringify(baseline),'S41_CREDIT_PAYMENT_CONTACT_OR_PILOT_MUTATION');
  const legal=await (await fetch(base+'/legal/status')).json();
  check(!legal.imprintConfigured&&!legal.privacyConfigured&&!legal.publicSignupAllowed,'S41_PUBLIC_GATE_CHANGED');
  console.log('PASS S41 actual integrated customer-specialist-admin journey: real review, media, favorite, revision-bound inspiration, qualified matching, actual quote/form acceptance, withdrawn source hidden, synthetic booking retained, no credit/payment/contact/pilot writes.');
}
