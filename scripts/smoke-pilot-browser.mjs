// CDP, no extra dependencies: use the CI runner's installed browser.
import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function waitFor(fn,timeout=20000){
  const end=Date.now()+timeout;
  do{try{const value=await fn();if(value)return value;}catch{}await sleep(250);}while(Date.now()<end);
  throw new Error('Pilot-Browser: Wartezeit abgelaufen');
}
export async function verifyPilotBrowser(token,expected,candidate) {
  const chrome=process.env.CHROME_BIN||execFileSync('which',['google-chrome'],{encoding:'utf8'}).trim();
  const profile=await mkdtemp(join(tmpdir(),'speziell-pilot-ci-'));
  const child=spawn(chrome,['--headless','--no-sandbox','--disable-dev-shm-usage','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:['ignore','ignore','pipe']});
  let ws, port;
  let errorLog='';
  child.stderr.on('data',x=>{errorLog=(errorLog+x).slice(-6000)});
  try{
    await waitFor(async()=>{
      const {readFile}=await import('node:fs/promises');
      port=Number((await readFile(join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0]);return port>0;
    });
    const target=await waitFor(async()=> (await (await fetch('http://127.0.0.1:'+port+'/json/list')).json()).find(x=>x.type==='page'));
    ws=new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve,reject)=>{ws.addEventListener('open',resolve,{once:true});ws.addEventListener('error',reject,{once:true});});
    let id=0; const pending=new Map();
    ws.addEventListener('message',e=>{
      const msg=JSON.parse(e.data);
      const entry=pending.get(msg.id);
      if(entry){pending.delete(msg.id);msg.error?entry.reject(new Error(msg.error.message)):entry.resolve(msg.result);}
    });
    const cdp=(method,params={})=>new Promise((resolve,reject)=>{
      const key=++id;
      pending.set(key,{resolve,reject});
      ws.send(JSON.stringify({id:key,method,params}));
      setTimeout(()=>{if(pending.delete(key))reject(new Error('CDP timeout '+method));},15000).unref();
    });
    const val=async expression=>{
      const r=await cdp('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
      if(r.exceptionDetails)throw new Error('Runtime-Ausnahme');
      return r.result.value;
    };
    await cdp('Page.enable');
    await cdp('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
    await cdp('Page.navigate',{url:'http://localhost:3000/studio'});
    await waitFor(()=>val("document.querySelector('input[type=email]') !== null"));
    await val('sessionStorage.setItem("studio-token",'+JSON.stringify(token)+')');
    await cdp('Page.reload',{ignoreCache:true});
    await waitFor(()=>val("Array.from(document.querySelectorAll('button')).some(b=>b.textContent==='Pilot öffnen')"));
    await val("Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Pilot öffnen').click()");
    await waitFor(()=>val('document.body.innerText.includes('+JSON.stringify(expected)+')'));
    for(const width of [320,390]) {
      await cdp('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:true});
      await sleep(250);
      assert.equal(await val("document.documentElement.scrollWidth <= document.documentElement.clientWidth"),true,'Pilot UI overflow at '+width);
    }
    assert.equal(await val("document.body.innerText.includes('Zusatzbudget 0 €')"),true);
    assert.equal(await val("document.body.innerText.includes('Gesperrt')"),true);
    await val("document.querySelector('textarea').value="+JSON.stringify(JSON.stringify([candidate])));
    await val("Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Kandidaten privat importieren').click()");
    await waitFor(()=>val("document.getElementById('message').textContent.includes('0 neu, 1 Duplikate')"));
    await waitFor(()=>val("document.getElementById('legal-warning').hidden===true"));
    await val("document.querySelector('.legal-nav a[href=\"/impressum\"]').click()");
    await waitFor(()=>val("document.title.startsWith('Impressum') && document.body.innerText.includes('Fiktiver CI-Prüfbetrieb')"));
    assert.equal(await val("document.documentElement.scrollWidth <= document.documentElement.clientWidth"),true);
    await val("document.querySelector('.legal-nav a[href=\"/datenschutz\"]').click()");
    await waitFor(()=>val("document.title.startsWith('Datenschutzhinweise') && document.body.innerText.includes('Pilotbetrieb und öffentliche Unternehmensquellen')"));
    assert.equal(await val("document.documentElement.scrollWidth <= document.documentElement.clientWidth"),true);
    console.log('Pilot: echter Chromium Studio-Login, Pilot-Dashboard 320/390px, Rechtstext-Navigation und freigegebene synthetische Hinweise geprüft.');
  }catch(e){console.error(errorLog);throw e;}
  finally{
    ws?.close();
    child.kill('SIGTERM');
    await Promise.race([new Promise(r=>child.once('exit',r)),sleep(2500)]);
    await rm(profile,{recursive:true,force:true}).catch(()=>{});
  }
}
