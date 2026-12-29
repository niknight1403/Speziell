import {createServer} from 'node:http';
import {randomUUID,randomBytes} from 'node:crypto';
import {withInternalBrowser,waitFor,check} from './internal-browser.mjs';
import {collectReviewExport,retentionInventory} from '../dist/privacy/requests.js';
export async function testControlAdapter({db,base,accounts,fakeAccount,startSibling}){
  const admin=accounts.find(a=>a.role==='ADMIN'),customer=accounts.find(a=>a.role==='CUSTOMER'),other=await fakeAccount('ADMIN');
  const token=randomBytes(24).toString('hex'),requests=[];let mode='ok',sibling;
  // Real independent loopback HTTP service implementing the draft-only protocol, not a real AI/build provider.
  const server=createServer(async(req,res)=>{
    const chunks=[];for await(const chunk of req)chunks.push(chunk);const v=JSON.parse(Buffer.concat(chunks).toString());
    if(req.url!=='/capability/v1'||req.method!=='POST'||req.headers.authorization!=='Bearer '+token){res.writeHead(401).end();return;}
    requests.push(v);
    if(mode==='timeout'){setTimeout(()=>{if(!res.destroyed)res.end();},3000);return;}
    if(mode==='redirect'){res.writeHead(302,{location:'/unexpected'}).end();return;}
    if(mode==='large'){res.writeHead(200,{'content-type':'application/json'}).end('x'.repeat(9000));return;}
    const result={protocol:'speziell-capability-v1',nonce:v.nonce,capability:v.capability,costCents:mode==='paid'?1:0,sideEffects:false,privateLocal:true,operation:'prepare_only',status:v.operation==='health'?'ready':'draft_ready'};
    if(v.operation==='prepare_only')Object.assign(result,{requestId:v.requestId,draft:mode==='secret'?'Verbotene Antwort '+token:'Lokaler Prüfentwurf: '+v.brief+'\nReale Testergebnisse erst nach separater Abnahme bestätigen.'});
    if(mode==='wrong')result.nonce=randomUUID();
    res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(result));
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  const address=server.address(),endpoint='http://127.0.0.1:'+address.port+'/capability/v1';
  const prefix='SPEZIELL_CAPABILITY_ENGINEERING_',env=Object.fromEntries(Object.entries({ENABLED:'true',ENDPOINT:endpoint,TOKEN:token,COST_POLICY:'strict-free',LOCAL_APPROVED:'true'}).map(([k,v])=>[prefix+k,v]));
  const root='/studio/control-work';
  const before=(await db.query('SELECT (SELECT count(*)::int FROM credit_ledger) AS credits,(SELECT count(*)::int FROM billing_events) AS billing,(SELECT count(*)::int FROM inquiries) AS inquiries,(SELECT count(*)::int FROM pilot_audit) AS pilot')).rows[0];
  try{
    sibling=await startSibling(env);const origin=sibling.base;
    const login=async a=>{const r=await fetch(origin+'/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:a.email,password:a.password})});check(r.ok,'I03_LOGIN');return(await r.json()).token;};
    const [at,ct,xt]=await Promise.all([admin,customer,other].map(login));
    const req=(method,path,auth,body)=>fetch(origin+path,{method,headers:{...(auth?{authorization:'Bearer '+auth}:{}),...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
    const call=async(method,path,auth,body,status=200)=>{const r=await req(method,path,auth,body);check(r.status===status,'I03_HTTP_'+status+'_GOT_'+r.status);check(r.headers.get('cache-control')==='private, no-store','I03_CACHE');const value=await r.json();check(!JSON.stringify(value).includes(token)&&!JSON.stringify(value).includes(endpoint),'I03_SECRET_LEAK');return value;};
    const make=async(capability='engineering',source=null)=> (await call('POST',root,at,{requestId:randomUUID(),capability,brief:'Synthetische Schnittstellenprüfung für die interne Abnahme.',source,confirmed:true},201)).item;
    const run=(item,t=at,status=200)=>call('POST',root+'/'+item.id+'/service-prepare',t,{revision:item.revision,confirmed:true},status);
    const first=await make();check((await call('GET',root,at)).localAdapters.join(',')==='engineering'&&requests.length===0,'I03_NO_IMPLICIT_NETWORK');
    await run(first,ct,403);await run(first,xt,404);await run(first,null,401);await call('POST',root+'/'+first.id+'/service-prepare',at,{revision:1,confirmed:false},400);check(requests.length===0,'I03_NO_UNAUTHORIZED_NETWORK');
    await withInternalBrowser(origin,async browser=>{
      await browser.go('/studio');await browser.login(admin);const card='[data-control-work="'+first.id+'"]';await waitFor(()=>browser.visible(card),'I03_REAL_WORK_CARD');
      await browser.evaluate('window.confirm=()=>true');await browser.evaluate('Array.from(document.querySelector('+JSON.stringify(card)+').querySelectorAll("button")).find(b=>b.textContent.trim()==="An lokalen Dienst übergeben").click()');
      await waitFor(()=>browser.evaluate('document.querySelector('+JSON.stringify(card)+')?.dataset.controlWorkState==="draft_ready"'),'I03_REAL_STUDIO_RESPONSE');
      check(await browser.evaluate('document.querySelector('+JSON.stringify(card+' pre')+')?.textContent.includes("Lokaler Prüfentwurf")'),'I03_ACTUAL_DRAFT');
      check(await browser.evaluate('document.querySelector('+JSON.stringify(card)+').innerText.includes("nicht ausgeführt, ungeprüft")'),'I03_HONEST_RESULT');
      await browser.logout('studio-token');
    });
    check(requests.length===2&&requests[0].operation==='health'&&!('brief' in requests[0])&&requests[1].operation==='prepare_only'&&requests[1].brief===first.brief&&requests.every(v=>v.maxCostCents===0&&v.privateLocal&&!v.sideEffects&&!('ownerId' in v)&&!('source' in v)&&!('workId' in v)),'I03_ACTUAL_WIRE_CONTRACT');
    const completed=(await call('GET',root+'/'+first.id,at)).item;check(completed.state==='draft_ready'&&completed.result.kind==='local_service_draft'&&completed.serviceAttempt.outcome==='draft_received','I03_PERSISTED_RESULT');
    await run(first,at,409);check(requests.length===2,'I03_REPLAY_NETWORK');
    const reviewed=(await call('POST',root+'/'+first.id+'/action',at,{revision:completed.revision,action:'review'})).item;check(reviewed.result.text===completed.result.text,'I03_REVIEW');await call('POST',root+'/'+first.id+'/action',at,{revision:reviewed.revision,action:'stop'});check((await call('GET',root+'/'+first.id,at)).item.result===null,'I03_STOP_SCRUB');
    const unconfigured=await make('routing');const refused=await run(unconfigured);check(!refused.received&&refused.item.serviceAttempt.reason==='NOT_CONFIGURED'&&requests.length===2,'I03_UNCONFIGURED_NO_NETWORK');
    const src=(await call('GET',root+'/sources',at)).sources.find(x=>x.kind==='unikate');check(src,'I03_APPROVED_SOURCE_FIXTURE');const sourced=await make('content',{kind:src.kind,id:src.id,revision:src.revision,reviewRevision:null});await run(sourced,at,409);check(requests.length===2,'I03_SOURCE_NO_NETWORK');
    for(const [failure,reason] of [['paid','INVALID_CONTRACT'],['wrong','INVALID_CONTRACT'],['redirect','INVALID_CONTRACT'],['large','RESPONSE_LIMIT'],['timeout','TIMEOUT'],['secret','PRIVATE_RESPONSE']]){
      mode=failure;const task=await make();const prior=requests.length;const result=await run(task);check(!result.received&&result.item.state==='queued'&&result.item.result===null&&result.item.serviceAttempt.reason===reason,'I03_FAILURE_'+failure);check(requests.length===prior+(failure==='secret'?2:1),'I03_FAIL_CLOSED_'+failure);await run(task,at,409);check(requests.length===prior+(failure==='secret'?2:1),'I03_FAILED_REPLAY');
    }
    mode='ok';const race=await make();const prior=requests.length;const both=await Promise.all([req('POST',root+'/'+race.id+'/service-prepare',at,{revision:1,confirmed:true}),req('POST',root+'/'+race.id+'/service-prepare',at,{revision:1,confirmed:true})]);check(both.map(r=>r.status).sort().join(',')==='200,409'&&requests.length===prior+2,'I03_SUCCESS_RACE');
    mode='paid';const badRace=await make();const n=requests.length;const failures=await Promise.all([req('POST',root+'/'+badRace.id+'/service-prepare',at,{revision:1,confirmed:true}),req('POST',root+'/'+badRace.id+'/service-prepare',at,{revision:1,confirmed:true})]);check(failures.map(r=>r.status).sort().join(',')==='200,409'&&requests.length===n+1,'I03_FAILED_RACE');
    const own=await collectReviewExport(db,admin.id),foreign=await collectReviewExport(db,other.id);check(own.records.ownControlServiceRuns.length===10&&foreign.records.ownControlServiceRuns.length===0&&own.inventory.unknownForeignKeys===0&&!JSON.stringify(own.records.ownControlServiceRuns).includes(token),'I03_PRIVACY');check((await retentionInventory(db,new Date(Date.now()+60000))).counts.oldControlServiceRuns===10,'I03_RETENTION');
    const after=(await db.query('SELECT (SELECT count(*)::int FROM credit_ledger) AS credits,(SELECT count(*)::int FROM billing_events) AS billing,(SELECT count(*)::int FROM inquiries) AS inquiries,(SELECT count(*)::int FROM pilot_audit) AS pilot')).rows[0];check(JSON.stringify(before)===JSON.stringify(after),'I03_COMMERCE_OR_PILOT_MUTATION');
  }finally{if(sibling)await sibling.stop();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
  console.log('PASS I03 actual authenticated local service HTTP, actual Studio and durable PostgreSQL draft, strict-free handshake, rejected paid/invalid/oversize/redirect/timeout/private responses, owner/source/race guards, no external execution.');
}
