// S28: real keyboard, DOM/AX and text/reflow checks inside S21's loopback fixture only.
import {withInternalBrowser,waitFor,check} from './internal-browser.mjs';
export async function testAccessibility({db,base,accounts,profile,fakeAccount}){
  const customer=await fakeAccount('CUSTOMER'),specialist=accounts.find(a=>a.role==='SPECIALIST'),admin=accounts.find(a=>a.role==='ADMIN');
  let phase='PRECHECK';
  const legal=()=>fetch(base+'/legal/status').then(r=>r.json());
  const counters=async()=> (await db.query("SELECT (SELECT count(*)::int FROM credit_ledger) AS credits,(SELECT count(*)::int FROM inquiry_contact_consents WHERE revoked_at IS NULL) AS grants,(SELECT count(*)::int FROM pilot_candidates) AS candidates,(SELECT state FROM speziell_pilot WHERE id=1) AS pilot_state")).rows[0];
  const initial=await counters();
  const niche=(await db.query("SELECT id FROM niches WHERE slug='mikrozement'")).rows[0].id;
  let inquiryId;
  async function tabTo(b,predicate,maximum=160){
    for(let i=0;i<maximum;i++){
      if(await b.evaluate(predicate)){
        check(await b.evaluate("(()=>{const e=document.activeElement,s=getComputedStyle(e);const r=e.getBoundingClientRect();return e.matches(':focus-visible')&&parseFloat(s.outlineWidth)>=2&&s.outlineStyle!=='none'&&r.width>0&&r.left>=-1&&r.right<=innerWidth+1;})()"),'S28_FOCUS_NOT_VISIBLE');
        return;
      }
      await b.keyboard('Tab');
    }
    throw new Error('S28_KEYBOARD_TARGET_NOT_REACHED');
  }
  const focusSelector=selector=>"document.activeElement.matches("+JSON.stringify(selector)+")";
  const focusText=(text,exact=true)=>"document.activeElement.matches('button,a') && document.activeElement.textContent.trim()."+(exact?'localeCompare('+JSON.stringify(text)+')===0':'includes('+JSON.stringify(text)+')');
  async function press(b,selector){await tabTo(b,focusSelector(selector));await b.keyboard('Enter');}
  async function pressText(b,text,exact=true){await tabTo(b,focusText(text,exact));await b.keyboard('Enter');}
  async function setFields(b,selector,values){
    await b.evaluate("(()=>{const form=Array.from(document.querySelectorAll("+JSON.stringify(selector)+")).find(f=>f.querySelector('input:not(:disabled), textarea:not(:disabled), select:not(:disabled)'));if(!form)throw Error('form');const values="+JSON.stringify(values)+";for(const [name,value] of Object.entries(values)){const input=form.elements.namedItem(name)||Array.from(form.querySelectorAll('input,textarea,select')).find(e=>e.type===name);if(!input)throw Error('field');input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));}return true})()");
  }
  async function layout(b,label){
    for(const [w,h,big] of [[320,844,false],[390,844,false],[844,390,false],[320,844,true]]){
      await b.reflow(w,h,big);
      const issues=await b.evaluate("(()=>{const root=document.documentElement;const controls=Array.from(document.querySelectorAll('button,a,input,select,textarea,summary')).filter(e=>e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden'&&!e.classList.contains('skip-link'));return {overflow:root.scrollWidth>root.clientWidth+1,clipped:controls.filter(e=>{const r=e.getBoundingClientRect();return r.left< -2||r.right>root.clientWidth+2||(e.tagName==='BUTTON'&&(e.scrollWidth>e.clientWidth+2||e.scrollHeight>e.clientHeight+2));}).map(e=>e.tagName).slice(0,5),unlabelled:controls.filter(e=>e.matches('input:not([type=hidden]),select,textarea')&&!e.labels?.length&&!e.getAttribute('aria-label')&&!e.getAttribute('aria-labelledby')).length}})()");
      check(!issues.overflow,'S28_'+label+'_DOCUMENT_OVERFLOW_'+w);
      check(!issues.clipped.length,'S28_'+label+'_CLIPPED_CONTROL_'+w+'_'+issues.clipped.join('_'));
      check(issues.unlabelled===0,'S28_'+label+'_MISSING_LABEL');
    }
    await b.reflow(390,844);
  }
  async function keyboardLogin(b,account,studio=false,probe=false){
    const status=studio?'message':'msg',root=studio?'main':'view';
    await waitFor(()=>b.visible('input[type=email]:not(:disabled)'),'S28_LOGIN_MISSING');
    check(await b.evaluate("document.getElementById("+JSON.stringify(status)+").getAttribute('role')==='status'&&document.getElementById("+JSON.stringify(status)+").getAttribute('aria-atomic')==='true'&&getComputedStyle(document.getElementById("+JSON.stringify(status)+")).display!=='none'"),'S28_LIVE_REGION_HIDDEN');
    check(await b.axNamed('textbox','E-Mail'),'S28_AX_EMAIL_LABEL_MISSING');
    await layout(b,studio?'STUDIO_LOGIN':'APP_LOGIN');
    // Native first keyboard target: the skip link jumps to the actual landmark.
    await b.evaluate("document.activeElement.blur()");
    await tabTo(b,focusSelector('.skip-link'));
    await b.keyboard('Enter');
    await waitFor(()=>b.evaluate("document.activeElement.id==="+JSON.stringify(root)),'S28_SKIP_TARGET_FAILED');
    if(probe){
      await pressText(b,'Anmelden');
      try{await waitFor(()=>b.evaluate("document.activeElement.matches('input[type=email]')&&document.activeElement.getAttribute('aria-invalid')==='true'"),'S28_NATIVE_INVALID_NOT_FOCUSED',3000);}
      catch(err){console.log('S28 native invalid diagnostic '+JSON.stringify(await b.evaluate("(()=>{const e=document.activeElement,field=document.querySelector('input[type=email]:not(:disabled)');return {active:e.tagName,activeType:e.type||null,activeInvalid:e.getAttribute('aria-invalid'),emailRequired:field?.required,emailValueLength:field?.value.length,emailMissing:field?.validity.valueMissing,emailInvalid:field?.getAttribute('aria-invalid'),errors:document.querySelectorAll('.field-error').length,invalids:document.querySelectorAll('[aria-invalid=true]').length}})()")));throw err;}
      check(await b.evaluate("(()=>{const e=document.activeElement;const id=e.dataset.a11yError;return !!id&&e.getAttribute('aria-describedby').split(' ').includes(id)&&document.getElementById(id)?.textContent.includes('Bitte');})()"),'S28_FIELD_ERROR_NOT_LINKED');
    }
    const sel=studio?'#main form':'#view form';
    await setFields(b,sel,studio?{email:account.email,password:account.password}:{email:account.email,password:account.password});
    if(probe)check(await b.evaluate("!document.querySelector('input[type=email]:not(:disabled)').hasAttribute('aria-invalid')"),'S28_FIELD_ERROR_NOT_CLEARED');
    if(probe){
      await b.offline(true);await pressText(b,'Anmelden');
      await waitFor(()=>b.evaluate("document.getElementById("+JSON.stringify(status)+").textContent.includes('Keine Verbindung zum Server')&&document.activeElement.id==="+JSON.stringify(status)),'S28_OFFLINE_LOGIN_ERROR_NOT_ANNOUNCED');
      check(await b.evaluate("!document.querySelector('input[type=email]:not(:disabled)').hasAttribute('aria-invalid')&&document.querySelector('input[type=email]:not(:disabled)').value.length>0"),'S28_OFFLINE_FORM_VALUE_LOST');
      await b.offline(false);
    }
    await pressText(b,'Anmelden');
    await waitFor(()=>b.evaluate("!document.getElementById('logout').hidden"),'S28_KEYBOARD_LOGIN_FAILED');
    await waitFor(async()=>await b.role()===account.role,'S28_LOGIN_ROLE_WRONG');
  }
  async function keyboardLogout(b,studio=false){
    await press(b,'#logout');
    await waitFor(()=>b.evaluate("document.getElementById("+JSON.stringify(studio?'message':'msg')+").dataset.logoutStatus==='confirmed'"),'S28_KEYBOARD_LOGOUT_FAILED');
    check(await b.evaluate((studio?'sessionStorage':'localStorage')+'.getItem('+JSON.stringify(studio?'studio-token':'token')+')===null'),'S28_LOGOUT_TOKEN_RETAINED');
    check(await b.evaluate("document.activeElement.matches('h1,h2')"),'S28_LOGOUT_FOCUS_LOST');
  }
  async function rowFor(b,id){
    await tabTo(b,"document.activeElement.matches('button.row')&&document.activeElement.textContent.includes("+JSON.stringify(id.slice(0,8))+")");
    await b.keyboard('Enter');
    await waitFor(()=>b.evaluate("document.getElementById('view').innerText.includes("+JSON.stringify('Anfrage '+id.slice(0,8)) +")"),'S28_ROW_NAVIGATION_FAILED');
  }
  try{
    check(!(await legal()).publicSignupAllowed,'S28_PUBLIC_GATE_OPEN');
    phase='CUSTOMER_CREATE';
    await withInternalBrowser(base,async b=>{
      await b.go('/');await keyboardLogin(b,customer,false,true);
      await waitFor(()=>b.visible('.atelier-hero'),'S28_CUSTOMER_HOME_MISSING');
      check(await b.evaluate("document.activeElement.matches('.hero-title')"),'S28_HOME_FOCUS_LOST');
      check(await b.axNamed('radio','Mikrozement'),'S28_AX_NICHE_LABEL_MISSING');
      await layout(b,'CUSTOMER_HOME');
      await tabTo(b,focusSelector('input[name=nicheId]:checked'));
      const before=await b.evaluate("document.activeElement.value");
      await b.keyboard('ArrowRight');
      check(await b.evaluate("document.activeElement.matches('input[name=nicheId]:checked')&&document.activeElement.value!=="+JSON.stringify(before)),'S28_RADIO_ARROW_FAILED');
      await b.keyboard('ArrowLeft');
      check(await b.evaluate("document.activeElement.matches('input[name=nicheId]:checked')&&document.activeElement.value==="+JSON.stringify(niche)),'S28_RADIO_ARROW_BACK_FAILED');
      await press(b,'.niche-submit');
      await waitFor(()=>b.visible('#inquiry-details'),'S28_KEYBOARD_CREATE_FAILED');
      check(await b.evaluate("document.activeElement.matches('#view h2')"),'S28_INQUIRY_FOCUS_LOST');
      inquiryId=(await db.query('SELECT id FROM inquiries WHERE customer_id=$1',[customer.id])).rows[0]?.id;
      check(!!inquiryId&&(await db.query('SELECT count(*)::int AS n FROM inquiries WHERE customer_id=$1',[customer.id])).rows[0].n===1,'S28_DUPLICATE_OR_MISSING_INQUIRY');
      await layout(b,'DETAIL_FORM');
      await press(b,'#inquiry-details button[type=submit]');
      await waitFor(()=>b.evaluate("document.activeElement.matches('#inquiry-details input[name=tags]')&&document.activeElement.getAttribute('aria-invalid')==='true'"),'S28_DETAILS_INVALID_FOCUS');
      await setFields(b,'#inquiry-details',{tags:'mikrozement',region:'heinsberg',description:'Rein synthetische S28-Prüfung mit ausreichend Beschreibung für die echte interne Formular- und Barrierefreiheitsabnahme.',contactName:'Synthetische Testperson',contactEmail:'synthetisch@example.invalid',contactPhone:'00000000'});
      await press(b,'#inquiry-details button[type=submit]');
      await waitFor(()=>b.visible('#project-location'),'S28_DETAILS_KEYBOARD_SAVE_FAILED');
      check(await b.evaluate("document.getElementById('msg').textContent.includes('Projektdetails gespeichert.')"),'S28_DETAILS_STATUS_MISSING');
      check(await b.evaluate("!document.querySelector('#inquiry-details [aria-invalid=true]')"),'S28_DETAILS_INLINE_ERROR_STALE');
      await setFields(b,'#project-location',{lat:'51.06',lon:'6.1'});
      await press(b,'#project-location button[type=submit]');
      await waitFor(()=>b.visible('section[data-thread="'+profile+'"]'),'S28_MATCHED_CARD_MISSING');
      await layout(b,'MATCHED_DETAILS');
      check(await b.evaluate("Array.from(document.querySelectorAll('.contact-permission')).every(x=>x.textContent==='Keine Kontaktfreigabe.')"),'S28_CONTACT_DEFAULT_NOT_CLOSED');
      await keyboardLogout(b);
    });
    phase='SPECIALIST_OFFER_MESSAGE';
    await withInternalBrowser(base,async b=>{
      await b.go('/');await keyboardLogin(b,specialist);
      await waitFor(()=>b.visible('#specialist-readiness'),'S28_SPECIALIST_HOME_MISSING');
      await layout(b,'SPECIALIST_HOME');
      await rowFor(b,inquiryId);
      await waitFor(()=>b.visible('input[name=amount]'),'S28_QUOTE_FORM_MISSING');
      await layout(b,'OFFER_FORM');
      await setFields(b,'section[data-thread] form',{amount:'1234.50'});
      await pressText(b,'Angebot senden');
      await waitFor(()=>b.evaluate("document.getElementById('view').innerText.includes('1.234,50')"),'S28_QUOTE_KEYBOARD_FAILED');
      await setFields(b,'.message-thread form',{body:'Rein synthetische S28-Nachricht ohne persönliche Angaben.'});
      await b.offline(true);await pressText(b,'Senden');
      await waitFor(()=>b.evaluate("document.activeElement.id==='msg'&&document.getElementById('msg').textContent.includes('Keine Verbindung zum Server')"),'S28_MESSAGE_NETWORK_ERROR_FOCUS');
      check(await b.evaluate("document.querySelector('.message-thread textarea').value.includes('S28-Nachricht')"),'S28_MESSAGE_DRAFT_LOST');
      await b.offline(false);await pressText(b,'Senden');
      await waitFor(()=>b.evaluate("document.querySelector('.message-list').textContent.includes('S28-Nachricht')"),'S28_MESSAGE_RETRY_FAILED');
      check(await b.evaluate("document.getElementById('msg').textContent==='Nachricht gesendet.'"),'S28_MESSAGE_STATUS_MISSING');
      check((await db.query("SELECT count(*)::int AS n FROM inquiry_messages WHERE inquiry_id=$1 AND sender_user_id=$2",[inquiryId,specialist.id])).rows[0].n===1,'S28_MESSAGE_RETRY_DUPLICATE');
      await layout(b,'SPECIALIST_THREAD');
      await press(b,'#section-nav a[href="/studio"]');
      await waitFor(()=>b.evaluate("location.pathname==='/studio'"),'S28_SPECIALIST_STUDIO_NAV_FAILED');
      await keyboardLogin(b,specialist,true);
      await waitFor(()=>b.evaluate("document.getElementById('main').innerText.includes('Vorstellungsfoto')"),'S28_SPECIALIST_STUDIO_MISSING');
      await layout(b,'SPECIALIST_STUDIO');
      await keyboardLogout(b,true);
      await b.go('/');await waitFor(()=>b.visible('#specialist-readiness'),'S28_SPECIALIST_RETURN_FAILED');await keyboardLogout(b);
    });
    phase='CUSTOMER_INBOX_OFFER_CONSENT';
    await withInternalBrowser(base,async b=>{
      await b.go('/');await keyboardLogin(b,customer);
      await waitFor(()=>b.visible('.atelier-hero'),'S28_CUSTOMER_RETURN_FAILED');
      await press(b,'[data-nav=messages]');
      await waitFor(()=>b.visible('#message-inbox .row'),'S28_INBOX_MISSING');
      check(await b.evaluate("document.activeElement.matches('#message-inbox h2')"),'S28_INBOX_HEADING_FOCUS');
      await layout(b,'CUSTOMER_INBOX');
      await press(b,"#message-inbox [data-thread="+JSON.stringify(inquiryId+':'+profile)+"]");
      await waitFor(()=>b.evaluate("document.querySelector("+JSON.stringify('section[data-thread="'+profile+'"] .message-list')+")?.textContent.includes('S28-Nachricht')"),'S28_INBOX_THREAD_MISSING');
      check(await b.evaluate("document.activeElement.matches('.message-thread h3')"),'S28_THREAD_HEADING_FOCUS');
      await layout(b,'CUSTOMER_THREAD_QUOTE');
      await pressText(b,'Bis hier gelesen markieren');
      await waitFor(()=>b.evaluate("document.activeElement.matches('.message-state')&&document.activeElement.textContent==='0 ungelesen'"),'S28_READ_FOCUS_STATUS_FAILED');
      await press(b,'[data-action=accept-quote][data-specialist-id="'+profile+'"]');
      await waitFor(()=>b.evaluate("document.getElementById('view').innerText.includes('Status: Gebucht')"),'S28_QUOTE_ACCEPT_FAILED');
      check(await b.evaluate("document.activeElement.matches('#view h2')"),'S28_OFFER_FOCUS_LOST');
      check(await b.evaluate("Array.from(document.querySelectorAll('.contact-permission')).every(x=>x.textContent==='Keine Kontaktfreigabe.')"),'S28_BOOKING_OPENED_CONTACT');
      // Consent controls remain scoped to this synthetic fixture. No external
      // contact or unlock action; explicitly revoke before finishing.
      await tabTo(b,"document.activeElement.closest('section')?.dataset.thread==="+JSON.stringify(profile)+"&&document.activeElement.textContent.trim()==='Kontakt für diesen Betrieb freigeben'");
      await b.keyboard('Enter');
      await waitFor(()=>b.evaluate("document.getElementById('msg').textContent==='Kontaktfreigabe erteilt.'"),'S28_CONTACT_KEYBOARD_GRANT_FAILED');
      await tabTo(b,"document.activeElement.closest('section')?.dataset.thread==="+JSON.stringify(profile)+"&&document.activeElement.textContent.trim()==='Kontaktfreigabe widerrufen'");
      await b.keyboard('Enter');
      await waitFor(()=>b.evaluate("document.getElementById('msg').textContent==='Kontaktfreigabe widerrufen.'"),'S28_CONTACT_KEYBOARD_REVOKE_FAILED');
      await press(b,'#section-nav a[href="/studio"]');
      await waitFor(()=>b.evaluate("location.pathname==='/studio'"),'S28_CUSTOMER_STUDIO_NAV_FAILED');
      await keyboardLogin(b,customer,true);
      await waitFor(()=>b.evaluate("document.getElementById('main').innerText.includes('Projekte freigeben')"),'S28_CUSTOMER_STUDIO_MISSING');
      await layout(b,'CUSTOMER_STUDIO');
      await keyboardLogout(b,true);
      await b.go('/');await waitFor(()=>b.visible('.atelier-hero'),'S28_CUSTOMER_RETURN_FAILED');await keyboardLogout(b);
    });
    phase='ADMIN_STUDIO_PILOT';
    await withInternalBrowser(base,async b=>{
      await b.go('/');await keyboardLogin(b,admin);
      await waitFor(()=>b.visible('.inquiry-list'),'S28_ADMIN_HOME_MISSING');
      check(await b.evaluate("document.querySelector('[data-nav=messages]').hidden"),'S28_ADMIN_INBOX_VISIBLE');
      await layout(b,'ADMIN_HOME');
      await rowFor(b,inquiryId);
      await layout(b,'ADMIN_DETAILS');
      check(await b.evaluate("!document.querySelector('.message-thread textarea')"),'S28_ADMIN_MESSAGE_WRITE_VISIBLE');
      await press(b,'#section-nav a[href="/studio"]');
      await waitFor(()=>b.evaluate("location.pathname==='/studio'"),'S28_ADMIN_STUDIO_NAV_FAILED');
      await keyboardLogin(b,admin,true,true);
      await waitFor(()=>b.evaluate("Array.from(document.querySelectorAll('button')).some(x=>x.textContent==='Pilot öffnen')"),'S28_ADMIN_STUDIO_MISSING');
      await layout(b,'ADMIN_STUDIO');
      await pressText(b,'Pilot öffnen');
      await waitFor(()=>b.visible('.pilot-grid'),'S28_PILOT_MISSING');
      check(await b.evaluate("document.activeElement.matches('#main h2')"),'S28_PILOT_FOCUS_LOST');
      await layout(b,'PILOT');
      check(await b.evaluate("!Array.from(document.querySelectorAll('button')).some(x=>x.textContent==='Rechtliche Prüfung bestätigen')"),'S28_PILOT_LEGAL_GATE_OPEN');
      await pressText(b,'Aggregierten Pilotnachweis laden');
      await waitFor(()=>b.visible('#pilot-evidence-digest'),'S28_PILOT_EVIDENCE_MISSING');
      await layout(b,'PILOT_EVIDENCE');
      await keyboardLogout(b,true);
      await b.go('/');await waitFor(()=>b.visible('.inquiry-list'),'S28_ADMIN_RETURN_FAILED');await keyboardLogout(b);
    });
    phase='INVARIANTS';
    check(JSON.stringify(initial)===JSON.stringify(await counters()),'S28_CONTACT_CREDIT_PILOT_STATE_CHANGED');
    const status=await legal();check(!status.imprintConfigured&&!status.privacyConfigured&&!status.publicSignupAllowed,'S28_LEGAL_GATES_CHANGED');
    check((await db.query("SELECT status FROM inquiries WHERE id=$1",[inquiryId])).rows[0].status==='BOOKED','S28_BOOKING_NOT_PERSISTED');
    console.log('PASS S28 real Chromium Tab/Enter/radio arrows, visible focus, native skip/main, AX labels and validation errors, offline login and retained message retry, consent/quote/inbox/Studio/Pilot/logout; 320/390 px, 844 landscape, 200% text; actual PG inquiry/offer/book/message, contact grants revoked, credit and Pilot state unchanged, closed gates.');
  }catch(e){const code=/^[A-Z0-9_]+$/.test(e?.message??'')?e.message:'FAILURE';throw new Error('S28_'+phase+'_'+code);}
}
