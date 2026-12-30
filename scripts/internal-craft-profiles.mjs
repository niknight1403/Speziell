import {reviewSnapshot} from './internal-craft-review-requests.mjs';
// S36 actual approved-only individual workshop profiles; no precise or contact data.
import {syntheticJpeg} from './synthetic-jpeg.mjs';
import {withInternalBrowser,waitFor,check} from './internal-browser.mjs';
export async function testCraftProfiles({db,base,accounts,fakeAccount}){
  const customer=accounts.find(a=>a.role==='CUSTOMER'),admin=accounts.find(a=>a.role==='ADMIN');
  const owner=await fakeAccount('SPECIALIST'),other=await fakeAccount('SPECIALIST');
  const make=async(a,name,city)=>(await db.query("INSERT INTO specialist_profiles(user_id,company_name,postal_code,city,latitude,longitude,service_radius_km) VALUES($1,$2,'52525',$3,51.064321,6.123456,30) RETURNING id",[a.id,name,city])).rows[0].id;
  const profile=await make(owner,'S36 Werkstatt test-s36@example.invalid','Fiktiver Beispielort'),pendingProfile=await make(other,'S36 Verborgene Werkstatt','Fiktiver Testort');
  const login=async a=>{const r=await fetch(base+'/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:a.email,password:a.password})});check(r.status===200,'S36_LOGIN_FAILED');return(await r.json()).token;};
  const [ct,at,ot,pt]=await Promise.all([customer,admin,owner,other].map(login));
  async function call(method,path,token,body,status=200){body=await reviewSnapshot(db,path,body);const r=await fetch(base+path,{method,headers:{...(token?{authorization:'Bearer '+token}:{}),...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});check(r.status===status,'S36_HTTP_'+status+'_GOT_'+r.status);check(r.headers.get('cache-control')==='private, no-store','S36_CACHE_HEADER');return r.json();}
  const upload=(token,i,category,title)=>call('POST','/craft/cards',token,{category,title,description:'Rein synthetische Arbeitsprobe zur Werkstattprofilprüfung.',materials:'Glas',technique:'S36 Eigenes Verfahren '+i,applications:'Innenraum',mime:'image/jpeg',base64:syntheticJpeg(90+i).toString('base64'),rights:true},201);
  const a=await upload(ot,1,'led-licht','S36 Werkstattobjekt A'),b=await upload(ot,2,'wasser-glas','S36 Werkstattobjekt B'),hidden=await upload(ot,3,'bewegliche-boeden','S36 Werkstattobjekt nicht freigegeben'),pending=await upload(pt,4,'eigene-innovation','S36 Verborgene Werkstattprobe');
  const review=(c,approved)=>call('POST','/craft/cards/'+c.id+'/review',at,{approved,revision:c.revision});
  const path='/craft/specialists/'+profile,otherPath='/craft/specialists/'+pendingProfile;
  await call('GET',path,null,undefined,401);await call('GET','/craft/specialists/not-a-uuid',ct,undefined,400);
  await call('GET',path,ct,undefined,404);await call('GET',otherPath,ct,undefined,404);
  await review(a,true);await review(b,true);
  const group=await call('POST','/craft/collections',ot,{title:'S36 Werkstattgalerie',description:'Rein synthetische zusammengehörige Darstellung zur Prüfung.',cardIds:[a.id,b.id],rights:true},201);
  await call('POST','/craft/collections/'+group.id+'/review',at,{approved:true});
  const result=(await call('GET',path,ct)).profile;
  check(result.id===profile&&result.card_count===2&&result.collection_count===1&&JSON.stringify(result.categories)===JSON.stringify(['led-licht','wasser-glas']),'S36_APPROVED_COUNTS_OR_CATEGORIES_WRONG');
  const safe=Object.keys(result).sort().join(',');
  check(safe==='card_count,categories,collection_count,company_name,id,region'&&result.region==='Fiktiver Beispielort'&&result.company_name.includes('[Kontakt verborgen]')&&!JSON.stringify(result).includes('example.invalid')&&!JSON.stringify(result).includes('51.064321'),'S36_PROFILE_CONTACT_OR_COORDINATE_LEAK');
  const query=(kind,id,extra={})=>'/craft/'+kind+'?'+new URLSearchParams({scope:'feed',specialist:id,...extra}).toString();
  const first=await call('GET',query('cards',profile,{limit:'1'}),ct);
  check(first.cards.length===1&&first.nextCursor&&first.cards[0].profile_id===profile&&!first.cards[0].company_name.includes('example.invalid'),'S36_FILTER_OR_PROFILE_ID');
  const second=await call('GET',query('cards',profile,{limit:'1',cursor:first.nextCursor}),ct);
  check(second.cards.length===1&&!second.nextCursor&&first.cards[0].id!==second.cards[0].id&&second.cards[0].profile_id===profile,'S36_PROFILE_CURSOR');
  await call('GET',query('cards',pendingProfile,{limit:'1',cursor:first.nextCursor}),ct,undefined,400);
  check((await call('GET',query('cards',pendingProfile),ct)).cards.length===0,'S36_PENDING_PROFILE_LEAK');
  await call('GET','/craft/cards/'+hidden.id+'/media?revision='+hidden.revision,ct,undefined,404);await call('GET','/craft/cards/'+pending.id+'/media?revision='+pending.revision,ct,undefined,404);
  check((await call('GET','/craft/cards?scope=feed&q=test-s36%40example.invalid',ct)).cards.length===0,'S36_MASKED_CONTACT_SEARCH_LEAK');
  const collection=(await call('GET',query('collections',profile),ct)).collections;
  check(collection.length===1&&collection[0].profile_id===profile&&collection[0].members.every(m=>m.profile_id===profile&&!m.company_name.includes('example.invalid')),'S36_COLLECTION_PROFILE_LINK');
  await withInternalBrowser(base,async browser=>{
    await browser.go('/');await browser.login(customer);
    await waitFor(()=>browser.evaluate("Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='Meisterstücke ansehen')"),'S36_ENTRY');
    await browser.evaluate("Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='Meisterstücke ansehen').click()");
    await waitFor(()=>browser.visible('#craft-discovery-filter'),'S36_SEARCH_FORM');
    await browser.evaluate("(()=>{const f=document.querySelector('#craft-discovery-filter');f.querySelector('[name=q]').value='S36 Werkstattobjekt';f.querySelector('button[type=submit]').click();return true})()");
    await waitFor(()=>browser.evaluate("document.querySelector('#craft-discovery-filter').dataset.appliedQuery==='S36 Werkstattobjekt'&&document.querySelectorAll('#craft-discovery-cards .craft-card').length===2"),'S36_FILTERED_CARDS');
    await browser.evaluate("Array.from(document.querySelector('#craft-discovery-cards .craft-card').querySelectorAll('button')).find(b=>b.textContent.trim()==='Werkstatt ansehen').click()");
    await waitFor(()=>browser.visible('#craft-profile-hero'),'S36_REAL_PROFILE_NAVIGATION');
    check(await browser.evaluate("(()=>{const h=document.querySelector('#craft-profile-hero');return h.innerText.includes('Fiktiver Beispielort')&&h.innerText.includes('Freigegebene Meisterstücke')&&h.innerText.includes('LED & Lichtkunst')&&h.innerText.includes('Wasser & Glas')&&!h.innerText.includes('example.invalid')&&document.querySelectorAll('#craft-discovery-cards .craft-card').length===2&&document.querySelectorAll('#craft-discovery-collections .craft-collection').length===1&&!document.getElementById('view').innerText.includes('nicht freigegeben')})()"),'S36_PROFILE_RENDER_OR_PRIVACY');
    for(const size of [[320,844],[390,844],[844,390]]){await browser.reflow(...size,true);check(await browser.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),'S36_MOBILE_OVERFLOW');}
    await browser.evaluate("Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='Alle Meisterstücke').click()");
    await waitFor(()=>browser.evaluate("!document.querySelector('#craft-profile-hero')&&!!document.querySelector('#craft-discovery-filter')"),'S36_BACK_TO_DISCOVERY');
    await browser.logout('token');
  });
  await review(a,false);const after=(await call('GET',path,ct)).profile;
  check(after.card_count===1&&after.collection_count===0&&JSON.stringify(after.categories)===JSON.stringify(['wasser-glas']),'S36_WITHDRAW_PROFILE_COUNTS');
  await review(b,false);await call('GET',path,ct,undefined,404);
  check((await call('GET',query('cards',profile),ct)).cards.length===0,'S36_LAST_CARD_WITHDRAWAL_LEAK');
  await review(b,true);const reopened=(await call('GET',path,ct)).profile;
  check(reopened.card_count===1&&reopened.collection_count===0,'S36_PROFILE_REOPEN_GROUP_WRONG');
  console.log('PASS S36 actual PostgreSQL approved-only workshop profiles and counts, cursor-bound specialist filter, contact/coordinate safeguards, real customer profile navigation and mobile reflow, full withdrawal and non-resurrection.');
}
