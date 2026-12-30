import {reviewSnapshot} from './internal-craft-review-requests.mjs';
// S34 genuine owner edits, revision-bound moderation and data-safe rendering.
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {syntheticJpeg} from './synthetic-jpeg.mjs';
import {withInternalBrowser,waitFor,check} from './internal-browser.mjs';
import {collectReviewExport} from '../dist/privacy/requests.js';
export async function testCraftTechniques({db,base,accounts,fakeAccount}){
  const specialist=accounts.find(a=>a.role==='SPECIALIST'),customer=accounts.find(a=>a.role==='CUSTOMER'),admin=accounts.find(a=>a.role==='ADMIN');
  const other=await fakeAccount('SPECIALIST');
  await db.query("INSERT INTO specialist_profiles(user_id,company_name,postal_code,city,latitude,longitude,service_radius_km) VALUES($1,'S34 Fiktiver Fremdbetrieb','52525','Fiktiver Testort',51.06,6.1,30)",[other.id]);
  // Deliberately separate specialist owner. No real account or lead.
  const login=async a=>{const r=await fetch(base+'/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:a.email,password:a.password})});check(r.status===200,'S34_LOGIN_FAILED');return(await r.json()).token;};
  const [st,ct,at,ot]=await Promise.all([specialist,customer,admin,other].map(login));
  async function call(method,path,token,body,status=200){body=await reviewSnapshot(db,path,body);const r=await fetch(base+path,{method,headers:{...(token?{authorization:'Bearer '+token}:{}),...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});check(r.status===status,'S34_HTTP_'+status+'_GOT_'+r.status);check(r.headers.get('cache-control')==='private, no-store','S34_CACHE_HEADER');return r.json();}
  const dir=await mkdtemp(join(tmpdir(),'speziell-s34-')),file=join(dir,'synthetic.jpg');
  const original={category:'led-licht',title:'S34 Synthetisches Lichtobjekt',description:'Rein synthetische Arbeitsprobe zur isolierten Technikprüfung.',materials:'Recyceltes Glas und Metall',technique:'Individuelle Lichtbrechung',applications:'Innenraum und Wandgestaltung',rights:true};
  try{
    await writeFile(file,syntheticJpeg(53),{mode:0o600});
    // Real Studio authoring including actual local device JPEG preview.
    await withInternalBrowser(base,async b=>{
      await b.go('/studio');await b.login(specialist);await waitFor(()=>b.visible('#craft-submit'),'S34_CREATE_FORM_MISSING');
      await b.evaluate("(()=>{const f=document.querySelector('#craft-submit'),v="+JSON.stringify(original)+";f.querySelector('select').value=v.category;f.querySelector('input:not([type=file]):not([type=checkbox])').value=v.title;f.querySelector('textarea').value=v.description;for(const k of ['materials','technique','applications'])f.querySelector('[name='+k+']').value=v[k];f.querySelector('input[type=checkbox]').checked=true;return true})()");
      await b.setFixtureFile('#craft-submit input[type=file]',file);
      await waitFor(()=>b.evaluate("document.querySelector('#craft-media-status').dataset.phase==='ready'"),'S34_JPEG_PREVIEW_MISSING');
      await b.evaluate("document.querySelector('#craft-submit button[type=submit]').click()");
      await waitFor(()=>b.evaluate("document.getElementById('message').textContent.includes('Meisterstück eingereicht')"),'S34_CREATE_UI_FAILED');
      await b.logout('studio-token');
    });
    const row=(await db.query('SELECT id,revision,status,materials,technique,applications,digest,octet_length(data) AS bytes FROM craft_cards WHERE title=$1',[original.title])).rows[0];
    check(row?.revision===1&&row.status==='pending'&&row.materials===original.materials&&row.technique===original.technique&&row.applications===original.applications,'S34_STRUCTURED_FIELDS_NOT_PERSISTED');
    const second=await call('POST','/craft/cards',st,{category:'led-licht',title:'S34 Zweite Probe',description:'Noch eine synthetische Arbeitsprobe für die isolierte Projektgalerie.',mime:'image/jpeg',base64:syntheticJpeg(54).toString('base64'),rights:true},201);
    const legacy=(await call('GET','/craft/cards?scope=own',st)).cards.find(c=>c.id===second.id);
    check(legacy.materials===''&&legacy.technique===''&&legacy.applications===''&&legacy.revision===1,'S34_LEGACY_DEFAULT_WRONG');
    const path='/craft/cards/'+row.id;
    await call('PUT',path,ct,{...original,revision:1},403);
    await call('PUT',path,at,{...original,revision:1},403);
    await call('PUT',path,ot,{...original,revision:1},404);
    await call('PUT',path,st,{...original,revision:1,materials:'x'.repeat(201)},400);
    await call('PUT',path,st,{...original,revision:1,technique:'not valid\u0000'},400);
    await call('GET',path+'/media?revision=1',ct,undefined,404);
    await call('POST',path+'/review',at,{approved:true},400); // revision required
    await call('POST',path+'/review',at,{approved:true,revision:1});
    await call('POST','/craft/cards/'+second.id+'/review',at,{approved:true,revision:1});
    const group=await call('POST','/craft/collections',st,{title:'S34 Licht-Galerie',description:'Nur synthetisches zusammengehöriges Lichtprojekt für die Prüfung.',cardIds:[row.id,second.id],rights:true},201);
    await call('POST','/craft/collections/'+group.id+'/review',at,{approved:true});
    const before=(await call('GET','/craft/collections?scope=feed',ct)).collections.find(g=>g.id===group.id);
    check(before?.members.find(x=>x.id===row.id).technique===original.technique,'S34_COLLECTION_METADATA_MISSING');
    // Genuine owner edit with real sensitive-contact masking, no new upload.
    const revised={...original,technique:'Überarbeitete Lichtbrechung',applications:'Wandgestaltung <b>nur Text</b>, Kontakt test-s34@example.invalid'};
    await withInternalBrowser(base,async b=>{
      await b.go('/studio');await b.login(specialist);
      const selector='form[data-craft-edit="'+row.id+'"]';
      await waitFor(()=>b.evaluate('!!document.querySelector('+JSON.stringify(selector)+')'),'S34_EDIT_FORM_MISSING');
      await b.evaluate("(()=>{const f=document.querySelector("+JSON.stringify(selector)+"),v="+JSON.stringify(revised)+";f.closest('details').open=true;f.querySelector('[name=technique]').value=v.technique;f.querySelector('[name=applications]').value=v.applications;f.querySelector('input[type=checkbox]').checked=true;f.querySelector('button[type=submit]').click();return true})()");
      await waitFor(()=>b.evaluate("document.getElementById('message').textContent.includes('Details gespeichert')"),'S34_EDIT_UI_FAILED');
      await b.logout('studio-token');
    });
    const after=(await db.query('SELECT revision,status,reviewed_at,technique,applications,digest,octet_length(data) AS bytes FROM craft_cards WHERE id=$1',[row.id])).rows[0];
    check(after.revision===2&&after.status==='pending'&&after.reviewed_at===null&&after.digest===row.digest&&after.bytes===row.bytes&&after.technique===revised.technique&&after.applications.includes('[Kontakt verborgen]')&&!after.applications.includes('example.invalid'),'S34_EDIT_INVARIANTS_FAILED');
    await call('PUT',path,st,{...original,revision:1},409);
    await call('POST',path+'/review',at,{approved:true,revision:1},409);
    await call('GET',path+'/media?revision=1',ct,undefined,404);
    check(!(await call('GET','/craft/cards?scope=feed',ct)).cards.some(c=>c.id===row.id)&&!(await call('GET','/craft/collections?scope=feed',ct)).collections.some(c=>c.id===group.id),'S34_UNREVIEWED_EDIT_VISIBLE');
    // Existing admin review uses the displayed revision, not a stale request.
    await withInternalBrowser(base,async b=>{
      await b.go('/studio');await b.login(admin);
      const card="Array.from(document.querySelectorAll('.craft-card')).find(c=>!c.closest('.craft-collection')&&c.querySelector('h3')?.textContent==="+JSON.stringify(original.title)+")";
      await waitFor(()=>b.evaluate('!!('+card+')'),'S34_ADMIN_CARD_MISSING');
      check(await b.evaluate('('+card+').textContent.includes('+JSON.stringify(revised.technique)+')&&('+card+").textContent.includes('Fassung 2')"),'S34_ADMIN_REVISION_NOT_SHOWN');
      await b.evaluate("window.confirm=()=>true;Array.from(("+card+").querySelectorAll('button')).find(b=>b.textContent.trim()==='Intern freigeben').click()");
      await waitFor(()=>b.evaluate("document.getElementById('message').textContent.includes('Prüfung gespeichert')"),'S34_ADMIN_REVIEW_UI_FAILED');
      await b.logout('studio-token');
    });
    check(!(await call('GET','/craft/collections?scope=feed',ct)).collections.some(c=>c.id===group.id),'S34_COLLECTION_RESURRECTED');
    await call('POST','/craft/collections/'+group.id+'/review',at,{approved:true});
    await withInternalBrowser(base,async b=>{
      await b.go('/');await b.login(customer);
      await waitFor(()=>b.evaluate("Array.from(document.querySelectorAll('button')).some(x=>x.textContent.trim()==='Meisterstücke ansehen')"),'S34_FEED_ENTRY_MISSING');
      await b.evaluate("Array.from(document.querySelectorAll('button')).find(x=>x.textContent.trim()==='Meisterstücke ansehen').click()");
      const card="Array.from(document.querySelectorAll('.craft-card')).find(c=>!c.closest('.craft-collection')&&c.querySelector('h3')?.textContent==="+JSON.stringify(original.title)+")";
      await waitFor(()=>b.evaluate('!!('+card+')?.querySelector(".craft-facts")'),'S34_CUSTOMER_FACTS_MISSING');
      check(await b.evaluate('(()=>{const c='+card+";return c.innerText.includes('Materialien')&&c.innerText.includes('Überarbeitete Lichtbrechung')&&c.innerText.includes('Angaben des Betriebs')&&c.innerText.includes('<b>nur Text</b>')&&!c.querySelector('.craft-facts b')&&!c.innerText.includes('example.invalid')})()"),'S34_CUSTOMER_FACTS_OR_PRIVACY_INVALID');
      for(const size of [[320,844],[390,844],[844,390]]){await b.reflow(...size,true);check(await b.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),'S34_FACTS_MOBILE_OVERFLOW');}
      await b.logout('token');
    });
    const exported=(await collectReviewExport(db,specialist.id)).records.ownCraftCards.find(c=>c.id===row.id);
    check(exported?.revision===2&&exported.technique===revised.technique&&!('data' in exported)&&!exported.applications.includes('example.invalid'),'S34_PRIVACY_EXPORT');
    let rejected=false;await db.query('BEGIN');try{await db.query('UPDATE craft_cards SET technique=$2 WHERE id=$1',[row.id,'x'.repeat(241)]);}catch(e){rejected=e.code==='23514';}finally{await db.query('ROLLBACK');}check(rejected,'S34_DB_LENGTH_GUARD');
    // Leave genuinely reviewed synthetic structured cards/collection for S29.
    console.log('PASS S34 actual PostgreSQL and Chromium techniques/materials/applications, owner edit with immutable media, revision-bound review and collection invalidation, masked contacts/private export, responsive customer facts and legacy defaults.');
  }finally{await rm(dir,{recursive:true,force:true});}
}
