import {reviewSnapshot} from './internal-craft-review-requests.mjs';
// S35 actual approved-only literal search and stable keyset pagination.
import {syntheticJpeg} from './synthetic-jpeg.mjs';
import {withInternalBrowser,waitFor,check} from './internal-browser.mjs';
export async function testCraftDiscovery({db,base,accounts,fakeAccount}){
  const customer=accounts.find(a=>a.role==='CUSTOMER'),admin=accounts.find(a=>a.role==='ADMIN');
  const [owner,other,secondAdmin]=await Promise.all([fakeAccount('SPECIALIST'),fakeAccount('SPECIALIST'),fakeAccount('ADMIN')]);
  for(const a of [owner,other])await db.query("INSERT INTO specialist_profiles(user_id,company_name,postal_code,city,latitude,longitude,service_radius_km) VALUES($1,'S35 Fiktiver Testbetrieb','52525','Fiktiver Testort',51.06,6.1,30)",[a.id]);
  const login=async a=>{const r=await fetch(base+'/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:a.email,password:a.password})});check(r.status===200,'S35_LOGIN_FAILED');return(await r.json()).token;};
  const [ct,at,ot,pt,bt]=await Promise.all([customer,admin,owner,other,secondAdmin].map(login));
  async function call(method,path,token,body,status=200){body=await reviewSnapshot(db,path,body);const r=await fetch(base+path,{method,headers:{...(token?{authorization:'Bearer '+token}:{}),...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});check(r.status===status,'S35_HTTP_'+status+'_GOT_'+r.status);check(r.headers.get('cache-control')==='private, no-store','S35_CACHE_HEADER');return r.json();}
  const query=(kind,values={})=>'/craft/'+kind+'?'+new URLSearchParams({scope:'feed',...values}).toString();
  const upload=(token,i)=>call('POST','/craft/cards',token,{category:'wasser-glas',title:'S35 Synthetisches Objekt '+i,description:'Rein synthetische Arbeitsprobe zur isolierten Suchprüfung.',materials:'S35-Kristall Glas',technique:i===1?'100% optische Probe':'Synthetische Lichtbrechung',applications:'Innenraum',mime:'image/jpeg',base64:syntheticJpeg(70+i).toString('base64'),rights:true},201);
  const approve=(token,row,approved=true)=>call('POST','/craft/cards/'+row.id+'/review',token,{approved,revision:row.revision});
  const cards=[];for(let i=1;i<=7;i++){const c=await upload(ot,i);cards.push(c);await approve(at,c);}
  // Give existing fixtures one exact shared PostgreSQL timestamp (including
  // microseconds). Stable id tie-breaker, not lossy JS millisecond conversion.
  await db.query("UPDATE craft_cards SET submitted_at=statement_timestamp()-interval '10 minutes' WHERE id=ANY($1::uuid[])",[cards.map(c=>c.id)]);
  const groups=[];for(const [i,pair] of [[1,cards.slice(0,2)],[2,cards.slice(2,4)]]){const g=await call('POST','/craft/collections',ot,{title:'S35 Projekt '+i,description:'Nur synthetisches zusammengehöriges Projekt für die Suche.',cardIds:pair.map(c=>c.id),rights:true},201);groups.push(g);await call('POST','/craft/collections/'+g.id+'/review',at,{approved:true});}
  const params={q:'GLAS S35-KRISTALL',category:'wasser-glas',limit:'2'};
  await call('GET',query('cards',params),null,undefined,401);
  await call('GET',query('collections',params),null,undefined,401);
  await call('GET','/craft/cards?scope=own&q=S35',ot,undefined,400);
  await call('GET','/craft/collections?scope=review&limit=2',at,undefined,400);
  const first=await call('GET',query('cards',params),ct);
  check(first.cards.length===2&&!!first.nextCursor&&first.cards.every(c=>!('data' in c)&&!('cursor_at' in c)),'S35_FIRST_PAGE');
  const newest=await upload(pt,8);await approve(bt,newest);const pending=await upload(pt,9);
  const seen=[...first.cards.map(c=>c.id)];let cursor=first.nextCursor;
  for(let i=0;cursor&&i<6;i++){
    const next=await call('GET',query('cards',{...params,cursor}),ct);
    seen.push(...next.cards.map(c=>c.id));cursor=next.nextCursor;
  }
  const expected=cards.map(c=>c.id).sort();
  check(!cursor&&JSON.stringify(seen)===JSON.stringify(expected)&&!seen.includes(newest.id)&&!seen.includes(pending.id),'S35_KEYSET_CONCURRENT_INSERT_OR_TIE');
  await call('GET',query('cards',{...params,cursor:first.nextCursor,q:'andere suche'}),ct,undefined,400);
  await call('GET',query('cards',{...params,cursor:'bogus'}),ct,undefined,400);
  await call('GET',query('collections',{...params,cursor:first.nextCursor}),ct,undefined,400);
  const literal=await call('GET',query('cards',{q:'100% S35-Kristall'}),ct);
  check(literal.cards.length===1&&literal.cards[0].id===cards[0].id,'S35_LITERAL_PERCENT_WILDCARD');
  check((await call('GET',query('cards',{q:"' OR 1=1 --"}),ct)).cards.length===0,'S35_LITERAL_SQL_TEXT');
  check((await call('GET',query('cards',{q:'S35-Kristall',category:'led-licht'}),ct)).cards.length===0,'S35_CATEGORY_FILTER');
  const g1=await call('GET',query('collections',{...params,limit:'1'}),ct);
  check(g1.collections.length===1&&!!g1.nextCursor&&g1.collections[0].members.every(m=>m.status==='approved'),'S35_COLLECTION_SEARCH');
  const g2=await call('GET',query('collections',{...params,limit:'1',cursor:g1.nextCursor}),ct);
  check(g2.collections.length===1&&!g2.nextCursor&&g1.collections[0].id!==g2.collections[0].id,'S35_COLLECTION_CURSOR');
  // Real customer search form and independent load-more, not DOM simulation.
  await withInternalBrowser(base,async b=>{
    await b.go('/');await b.login(customer);
    await waitFor(()=>b.evaluate("Array.from(document.querySelectorAll('button')).some(x=>x.textContent.trim()==='Meisterstücke ansehen')"),'S35_FEED_ENTRY');
    await b.evaluate("Array.from(document.querySelectorAll('button')).find(x=>x.textContent.trim()==='Meisterstücke ansehen').click()");
    await waitFor(()=>b.visible('#craft-discovery-filter'),'S35_SEARCH_FORM');
    await b.evaluate("(()=>{const f=document.querySelector('#craft-discovery-filter');f.querySelector('[name=q]').value='GLAS S35-KRISTALL';f.querySelector('[name=category]').value='wasser-glas';f.querySelector('button[type=submit]').click();return true})()");
    await waitFor(()=>b.evaluate("document.querySelector('#craft-discovery-filter').dataset.appliedQuery==='GLAS S35-KRISTALL'&&document.querySelectorAll('#craft-discovery-cards .craft-card').length===6"),'S35_BROWSER_FIRST_PAGE');
    await b.evaluate("Array.from(document.querySelectorAll('button')).find(x=>x.textContent.trim()==='Mehr Meisterstücke').click()");
    await waitFor(()=>b.evaluate("document.querySelectorAll('#craft-discovery-cards .craft-card').length===8"),'S35_BROWSER_SECOND_PAGE');
    check(await b.evaluate("(()=>{const rows=Array.from(document.querySelectorAll('#craft-discovery-cards .craft-card h3')).map(x=>x.textContent);return new Set(rows).size===8&&!rows.includes('S35 Synthetisches Objekt 9')&&document.querySelectorAll('#craft-discovery-collections .craft-collection').length===2})()"),'S35_BROWSER_DUPLICATE_OR_PENDING');
    for(const size of [[320,844],[390,844],[844,390]]){await b.reflow(...size,true);check(await b.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),'S35_MOBILE_OVERFLOW');}
    await b.logout('token');
  });
  await approve(bt,cards[0],false);
  const after=await call('GET',query('cards',{...params,limit:'24'}),ct);
  check(after.cards.length===7&&!after.cards.some(c=>c.id===cards[0].id||c.id===pending.id),'S35_WITHDRAWN_VISIBLE');
  check(!(await call('GET',query('collections',{...params,limit:'24'}),ct)).collections.some(c=>c.id===groups[0].id),'S35_WITHDRAWN_GROUP_LEAK');
  const denied=await fetch(base+'/craft/cards/'+cards[0].id+'/media?revision='+cards[0].revision,{headers:{authorization:'Bearer '+ct}});check(denied.status===404,'S35_WITHDRAWN_MEDIA_LEAK');
  console.log('PASS S35 actual PostgreSQL literal multi-word/category search and microsecond keyset ties with concurrent insert, independent collection cursor, real customer mobile search/load-more, hidden and pending content/media denied.');
}
