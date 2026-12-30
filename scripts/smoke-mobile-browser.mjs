// Real Chrome against the isolated PostgreSQL/HTTP CI fixture only.
// No production target, no outbound communication, no external browser dependency.
import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createDb} from '../dist/db/pool.js';
import {hashPassword} from '../dist/auth/auth.js';
const dbUrl=new URL(process.env.DATABASE_URL??'');
assert.equal(process.env.CI,'true');
assert.equal(process.env.SPEZIELL_MOBILE_TEST,'1');
assert.ok(['localhost','127.0.0.1'].includes(dbUrl.hostname)&&dbUrl.pathname==='/speziell');
const base='http://localhost:3000';
const password='synthetic-mobile-ci-password';
const {db,pool}=createDb(dbUrl.href);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function waitFor(fn,label,timeout=20000){
  const end=Date.now()+timeout;
  do{try{const result=await fn();if(result)return result;}catch{}await sleep(200);}while(Date.now()<end);
  throw new Error('Mobile Browser: '+label);
}
async function account(role){
  const email='mobile-ci-'+randomUUID()+'@example.org';
  if(role==='ADMIN'){
    const id=(await db.query('INSERT INTO users (email,password_hash,role) VALUES ($1,$2,$3) RETURNING id',[email,await hashPassword(password),role])).rows[0].id;
    return {email,id};
  }
  const res=await fetch(base+'/auth/register',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email,password,role})});
  assert.equal(res.status,201);
  const id=(await db.query('SELECT id FROM users WHERE email=$1',[email])).rows[0].id;
  return {email,id};
}
const chrome=process.env.CHROME_BIN||execFileSync('which',['google-chrome'],{encoding:'utf8'}).trim();
const profile=await mkdtemp(join(tmpdir(),'speziell-mobile-ci-'));
const child=spawn(chrome,['--headless','--no-sandbox','--disable-dev-shm-usage','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:['ignore','ignore','pipe']});
let ws,errorLog='';
child.stderr.on('data',x=>{errorLog=(errorLog+x).slice(-6000)});
try{
  const c=await account('CUSTOMER'),s=await account('SPECIALIST'),a=await account('ADMIN');
  const port=await waitFor(async()=>Number((await readFile(join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0]),'Browser-Port');
  const target=await waitFor(async()=> (await (await fetch('http://127.0.0.1:'+port+'/json/list')).json()).find(x=>x.type==='page'),'Browser-Tab');
  ws=new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{ws.addEventListener('open',resolve,{once:true});ws.addEventListener('error',reject,{once:true});});
  let id=0;const pending=new Map(),errors=[];
  ws.addEventListener('message',e=>{
    const msg=JSON.parse(e.data);
    if(msg.method==='Runtime.exceptionThrown')errors.push('Runtime exception');
    const entry=pending.get(msg.id);
    if(entry){pending.delete(msg.id);msg.error?entry.reject(new Error(msg.error.message)):entry.resolve(msg.result);}
  });
  const cdp=(method,params={})=>new Promise((resolve,reject)=>{
    const key=++id;pending.set(key,{resolve,reject});ws.send(JSON.stringify({id:key,method,params}));
    setTimeout(()=>{if(pending.delete(key))reject(new Error('CDP timeout '+method));},15000).unref();
  });
  const val=async expression=>{
    const r=await cdp('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
    if(r.exceptionDetails)throw new Error('Runtime-Ausnahme: '+r.exceptionDetails.text);
    return r.result.value;
  };
  const button=label=>val("Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==="+JSON.stringify(label)+").click()");
  const visible=selector=>val("!!document.querySelector("+JSON.stringify(selector)+") && document.querySelector("+JSON.stringify(selector)+").getBoundingClientRect().width>0");
  const layout=async(label,width,height=844,big=false)=>{
    await cdp('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:true});
    await val("document.documentElement.style.fontSize="+JSON.stringify(big?'32px':'')+"; true");
    await sleep(100);
    const dimensions=await val("({scroll:document.documentElement.scrollWidth,client:document.documentElement.clientWidth,font:getComputedStyle(document.documentElement).fontSize})");
    assert.ok(dimensions.scroll<=dimensions.client+1,label+' horizontal overflow '+width+': '+JSON.stringify(dimensions));
    if(big)assert.equal(dimensions.font,'32px');
  };
  const login=async(email,studio=false)=>{
    await waitFor(()=>visible('input[type=email]'),'Login-Formular');
    await val("(()=>{const form=document.querySelector('input[type=email]').closest('form');form.querySelector('input[type=email]').value="+JSON.stringify(email)+";form.querySelector('input[type=password]').value="+JSON.stringify(password)+";form.querySelector('button[type=submit]').click();return true;})()");
    await waitFor(()=>val("!document.getElementById('logout').hidden"),'Login');
    if(studio)await waitFor(()=>val("document.getElementById('main').children.length>0"),'Studio geladen');
  };
  const logout=async()=>{
    await val("document.getElementById('logout').click()");
    await waitFor(()=>visible('input[type=email]'),'Abmeldung');
    await waitFor(()=>val("document.getElementById('msg').dataset.logoutStatus==='confirmed'"),'Server-Abmeldung App');
    assert.equal(await val("document.getElementById('section-nav')?.hidden ?? true"),true);
  };
  await cdp('Runtime.enable');
  await cdp('Page.enable');
  await cdp('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  await cdp('Page.navigate',{url:base});
  await waitFor(()=>visible('input[type=email]'),'Startseite geladen');
  for(const [w,h,big] of [[320,844,false],[390,844,false],[844,390,false],[320,844,true]])await layout('Login',w,h,big);
  await layout('Login normal',390);
  await login(c.email);
  await waitFor(()=>visible('.atelier-hero'),'Kundenstart');
  assert.equal(await val("document.querySelector('.hero-title').textContent.trim()==='Handwerk, das nicht jeder kann.'"),true);
  assert.equal(await val("document.querySelector('.inquiry-list').textContent.includes('Noch keine Anfragen.')"),true);
  const niches=(await (await fetch(base+'/niches')).json()).niches;
  assert.equal(await val("document.querySelectorAll('.niche-chip input[type=radio]').length"),niches.length);
  assert.ok(niches.length>=2);
  assert.equal(await val("Array.from(document.querySelectorAll('.niche-chip')).every(e=>e.getBoundingClientRect().height>=44)"),true);
  for(const [w,h,big] of [[320,844,false],[390,844,false],[844,390,false],[320,844,true]])await layout('Kundenstart',w,h,big);
  await layout('Kundenstart normal',390);
  // Real form click: select an actual distinct backend niche then submit the actual request.
  const selected=niches.find(x=>x.slug==='sonderanfertigung')??niches[1];
  await val("Array.from(document.querySelectorAll('.niche-chip')).find(l=>l.querySelector('input').value==="+JSON.stringify(selected.id)+").click()");
  assert.equal(await val("document.querySelector('input[name=nicheId]:checked').value"),selected.id);
  await val("document.querySelector('.hero-action').click()");
  await waitFor(()=>visible('#inquiry-details'),'Anfrage geöffnet: Details vor Matching');
  assert.equal(await val("!document.querySelector('#project-location')"),true,'Matching erst nach gespeicherten Details');
  const persisted=(await db.query('SELECT niche_id FROM inquiries WHERE customer_id=$1',[c.id])).rows;
  assert.deepEqual(persisted.map(r=>r.niche_id),[selected.id]);
  for(const [w,h,big] of [[320,844,false],[390,844,false],[844,390,false],[320,844,true]])await layout('Anfragedetails',w,h,big);
  await layout('Details normal',390);
  await button('Zurück');
  await waitFor(()=>visible('.inquiry-list .row'),'Echte Anfrage in Liste');
  assert.equal(await val("document.querySelector('.inquiry-list .row').innerText.includes("+JSON.stringify(selected.name_de)+")"),true);
  await val("document.querySelector('[data-nav=inquiries]').click()");
  await waitFor(()=>val("document.querySelector('[data-nav=inquiries]').getAttribute('aria-current')==='page'"),'Anfragen Navigation');
  await val("document.querySelector('[data-nav=home]').click()");
  await waitFor(()=>val("document.querySelector('[data-nav=home]').getAttribute('aria-current')==='page'"),'Start Navigation');
  assert.equal(await val("document.querySelector('#section-nav a').getAttribute('href')"),'/studio');
  await val("document.querySelector('#section-nav a').click()");
  await waitFor(()=>val("location.pathname==='/studio' && !!document.querySelector('input[type=email]')"),'Kunden Studio Navigation');
  await login(c.email,true);
  await waitFor(()=>val("document.getElementById('main').innerText.includes('Projekte freigeben')"),'Kunden Studio');
  for(const [w,h,big] of [[320,844,false],[390,844,false],[844,390,false],[320,844,true]])await layout('Kunden Studio',w,h,big);
  await val("document.getElementById('logout').click()");
  await waitFor(()=>visible('input[type=email]'),'Studio Abmeldung Kunde');
  await waitFor(()=>val("document.getElementById('message').dataset.logoutStatus==='confirmed'"),'Server-Abmeldung Studio Kunde');
  await cdp('Page.navigate',{url:base});
  await waitFor(()=>visible('.atelier-hero'),'Kunde zurück in App');
  await logout();
  await login(s.email);
  await waitFor(()=>val("document.getElementById('view').innerText.includes('Betriebsprofil')"),'Fachbetriebsansicht');
  for(const [w,h,big] of [[320,844,false],[390,844,false],[844,390,false],[320,844,true]])await layout('Fachbetrieb',w,h,big);
  await layout('Fachbetrieb normal',390);
  await val("(()=>{const form=document.querySelector('#view form');const fields=Array.from(form.querySelectorAll('input,select,textarea'));const values=['Fiktiver CI-Prüfbetrieb','52525','Fiktiver Testort','51.06','6.1','50',"+JSON.stringify(selected.id)+",'Synthetische CI-Probe'];fields.forEach((f,i)=>{f.value=values[i]});form.querySelector('button[type=submit]').click();return true;})()");
  await waitFor(()=>val("document.getElementById('msg').textContent.includes('Profil gespeichert.')"),'Fachbetriebsprofil gespeichert');
  const profileRows=(await db.query('SELECT company_name FROM specialist_profiles WHERE user_id=$1',[s.id])).rows;
  assert.equal(profileRows[0]?.company_name,'Fiktiver CI-Prüfbetrieb');
  await val("document.querySelector('#section-nav a').click()");
  await waitFor(()=>val("location.pathname==='/studio' && !!document.querySelector('input[type=email]')"),'Fachbetriebsstudio Navigation');
  await login(s.email,true);
  await waitFor(()=>val("document.getElementById('main').innerText.includes('Vorstellungsfoto')"),'Fachbetriebsstudio');
  for(const [w,h,big] of [[320,844,false],[390,844,false],[844,390,false],[320,844,true]])await layout('Fachbetriebsstudio',w,h,big);
  await val("document.getElementById('logout').click()");
  await waitFor(()=>visible('input[type=email]'),'Studio Abmeldung Fachbetrieb');
  await waitFor(()=>val("document.getElementById('message').dataset.logoutStatus==='confirmed'"),'Server-Abmeldung Studio Fachbetrieb');
  await cdp('Page.navigate',{url:base});
  await waitFor(()=>val("document.getElementById('view').innerText.includes('Betriebsprofil')"),'Fachbetrieb zurück in App');
  await logout();
  await login(a.email);
  await waitFor(()=>visible('.inquiry-list'),'Admin-Anfragen');
  for(const [w,h,big] of [[320,844,false],[390,844,false],[844,390,false],[320,844,true]])await layout('Admin',w,h,big);
  await layout('Admin normal',390);
  await val("document.querySelector('#section-nav a').click()");
  await waitFor(()=>val("location.pathname==='/studio' && !!document.querySelector('input[type=email]')"),'Studio Navigation');
  await login(a.email,true);
  await waitFor(()=>val("Array.from(document.querySelectorAll('button')).some(b=>b.textContent==='Pilot öffnen')"),'Admin Studio');
  for(const [w,h,big] of [[320,844,false],[390,844,false],[844,390,false],[320,844,true]])await layout('Studio Admin',w,h,big);
  await layout('Studio normal',390);
  await button('Pilot öffnen');
  await waitFor(()=>visible('.pilot-grid'),'Pilot UI');
  for(const [w,h,big] of [[320,844,false],[390,844,false],[844,390,false],[320,844,true]])await layout('Pilot',w,h,big);
  assert.equal(errors.length,0,'Browser errors');
  console.log('Atelier Signal: realer Chromium Login aller Rollen, Fachbereichsauswahl mit exakt einer gespeicherten Anfrage, Anfragen/Start/Studio-Navigation, Pilot; 320/390 px, 844 px Querformat und 200 % Schrift ohne horizontalen Überlauf.');
}catch(e){console.error(errorLog);throw e;}
finally{
  ws?.close();child.kill('SIGTERM');
  await Promise.race([new Promise(r=>child.once('exit',r)),sleep(2500)]);
  await rm(profile,{recursive:true,force:true}).catch(()=>{});
  await pool.end();
}
