// Real browser, fresh private profile, loopback-only page network.
// Reusable helper for subsequent internal S21–30 tests; no external credentials.
import {spawn,execFileSync} from 'node:child_process';
import {access,mkdir,mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
export const check=(test,label)=>{if(!test)throw new Error(label);};
export async function waitFor(fn,label,timeout=20000){
  const end=Date.now()+timeout;
  do{try{const result=await fn();if(result)return result;}catch{}await sleep(200);}while(Date.now()<end);
  throw new Error(label);
}
const browserEnv=(env=process.env)=>Object.fromEntries(['PATH','HOME','TMPDIR','LANG','LC_ALL','XDG_RUNTIME_DIR','SYSTEMROOT'].filter(k=>env[k]).map(k=>[k,env[k]]));
export function chromePath(env=process.env,run=execFileSync){
  if(typeof env.CHROME_BIN==='string'&&env.CHROME_BIN)return env.CHROME_BIN;
  for(const candidate of ['google-chrome','chromium','chromium-browser']){
    try{const found=run('which',[candidate],{encoding:'utf8',env:browserEnv(env)}).trim();if(found)return found;}catch{}
  }
  throw new Error('CHROME_NOT_FOUND');
}
export async function withInternalBrowser(base,work) {
  const origin=new URL(base);
  if(origin.protocol!=='http:'||origin.hostname!=='127.0.0.1'||!origin.port||origin.pathname!=='/'||origin.search||origin.hash||origin.username||origin.password) throw new Error('BROWSER_NOT_LOOPBACK');
  const chrome=chromePath();
  const profile=await mkdtemp(join(tmpdir(),'speziell-internal-browser-'));
  const child=spawn(chrome,['--headless','--no-sandbox','--disable-dev-shm-usage','--remote-debugging-address=127.0.0.1','--remote-debugging-port=0','--user-data-dir='+profile,
    '--no-first-run','--disable-background-networking','--disable-sync','--disable-component-update','--disable-default-apps','about:blank'],{stdio:['ignore','ignore','ignore'],env:browserEnv(),detached:true});
  let ws,spawnFailed=false,externalRequests=0,runtimeErrors=0,interceptErrors=0,failLogoutOnce=false,proxyLogoutOnce=false,holdLogoutOnce=false,holdProtectedPath=null,failControlFollowupResponseOnce=false;
  const heldSessionRequests=new Map(),sessionNetworkIds=new Map(),heldSessionResponses=new Map();
  // Only status codes and request ids, never the request body/credentials.
  const loginRequests=[],unikateMediaRequests=[],controlFollowupRequests=[];
  let craftPosts=0,craftMediaGets=0,craftMediaChecks=0;
  child.on('error',()=>{spawnFailed=true;});
  let id=0;const pending=new Map();
  try{
    const port=await waitFor(async()=>{
      if(spawnFailed||child.exitCode!==null)throw new Error('BROWSER_START_FAILED');
      return Number((await readFile(join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0]);
    },'BROWSER_DEBUG_PORT_MISSING');
    const page=await waitFor(async()=> (await (await fetch('http://127.0.0.1:'+port+'/json/list')).json()).find(x=>x.type==='page'&&typeof x.webSocketDebuggerUrl==='string'),'BROWSER_TAB_MISSING');
    const wsUrl=new URL(page.webSocketDebuggerUrl);
    check(wsUrl.protocol==='ws:'&&wsUrl.hostname==='127.0.0.1'&&Number(wsUrl.port)===port,'BROWSER_DEBUG_ENDPOINT_NOT_LOOPBACK');
    ws=new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(new Error('BROWSER_SOCKET_TIMEOUT')),10000);
      ws.addEventListener('open',()=>{clearTimeout(timer);resolve();},{once:true});
      ws.addEventListener('error',()=>{clearTimeout(timer);reject(new Error('BROWSER_SOCKET_FAILED'));},{once:true});
    });
    const cdp=(method,params={})=>new Promise((resolve,reject)=>{
      const key=++id;
      pending.set(key,{resolve,reject});
      try{ws.send(JSON.stringify({id:key,method,params}));}catch{pending.delete(key);reject(new Error('CDP_SEND_FAILED'));return;}
      setTimeout(()=>{if(pending.delete(key))reject(new Error('CDP_TIMEOUT_'+method));},15000).unref();
    });
    ws.addEventListener('message',e=>{
      const msg=JSON.parse(e.data);
      if(msg.method==='Runtime.exceptionThrown')runtimeErrors++;
      if(msg.method==='Network.requestWillBeSent'){const request=msg.params.request;if(request.url===origin.origin+'/craft/cards'&&request.method==='POST')craftPosts++;if(request.url.startsWith(origin.origin+'/craft/cards/')&&new URL(request.url).pathname.endsWith('/media')){if(request.method==='GET')craftMediaGets++;if(request.method==='HEAD')craftMediaChecks++;}}
      if(msg.method==='Network.requestWillBeSent'&&msg.params.request.method==='POST'&&msg.params.request.url.startsWith(origin.origin+'/unikate/listings/')&&/^\/unikate\/listings\/[0-9a-f-]{36}\/media$/.test(new URL(msg.params.request.url).pathname))unikateMediaRequests.push({id:msg.params.requestId,status:null});
      if(msg.method==='Network.requestWillBeSent'&&msg.params.request.method==='POST'&&msg.params.request.url===origin.origin+'/studio/control-business/followups')controlFollowupRequests.push({id:msg.params.requestId,status:null,failed:false});
      if(msg.method==='Network.responseReceived'){const entry=unikateMediaRequests.find(x=>x.id===msg.params.requestId);if(entry)entry.status=msg.params.response.status;}
      if(msg.method==='Network.responseReceived'){const entry=controlFollowupRequests.find(x=>x.id===msg.params.requestId);if(entry)entry.status=msg.params.response.status;}
      if(msg.method==='Network.loadingFailed'){const entry=controlFollowupRequests.find(x=>x.id===msg.params.requestId);if(entry)entry.failed=true;}
      if(msg.method==='Network.requestWillBeSent'&&msg.params.request.url===origin.origin+'/auth/login'&&msg.params.request.method==='POST')loginRequests.push({id:msg.params.requestId,status:null});
      if(msg.method==='Network.responseReceived'){const entry=loginRequests.find(x=>x.id===msg.params.requestId);if(entry)entry.status=msg.params.response.status;}
      if(msg.method==='Network.responseReceived'&&sessionNetworkIds.has(msg.params.requestId))heldSessionResponses.set(sessionNetworkIds.get(msg.params.requestId),msg.params.response.status);
      if(msg.method==='Fetch.requestPaused'){
        const request=msg.params.request, url=request.url;
        if(msg.params.responseStatusCode!==undefined){
          const intentionalFailure=failControlFollowupResponseOnce&&url===origin.origin+'/studio/control-business/followups'&&request.method==='POST';
          if(intentionalFailure)failControlFollowupResponseOnce=false;
          void cdp(intentionalFailure?'Fetch.failRequest':'Fetch.continueRequest',intentionalFailure?{requestId:msg.params.requestId,errorReason:'ConnectionClosed'}:{requestId:msg.params.requestId}).catch(()=>interceptErrors++);
          return;
        }
        let allowed=url.startsWith('data:')||url==='about:blank';
        try { allowed ||= new URL(url).origin===origin.origin; } catch {}
        if(!allowed)externalRequests++;
        const isLogout=request.url===origin.origin+'/auth/logout'&&request.method==='POST';
        if(holdLogoutOnce&&isLogout){holdLogoutOnce=false;heldSessionRequests.set('logout',msg.params.requestId);if(msg.params.networkId)sessionNetworkIds.set(msg.params.networkId,'logout');return;}
        if(holdProtectedPath&&request.url===origin.origin+holdProtectedPath&&request.method==='GET'){holdProtectedPath=null;heldSessionRequests.set('protected',msg.params.requestId);if(msg.params.networkId)sessionNetworkIds.set(msg.params.networkId,'protected');return;}
        if(proxyLogoutOnce&&isLogout){proxyLogoutOnce=false;void cdp('Fetch.fulfillRequest',{requestId:msg.params.requestId,responseCode:401,responseHeaders:[{name:'Content-Type',value:'text/html'}],body:Buffer.from('<html>Test gateway denial</html>').toString('base64')}).catch(()=>interceptErrors++);return;}
        const intentionalFailure=failLogoutOnce&&isLogout;
        if(intentionalFailure)failLogoutOnce=false;
        const permit=allowed&&!intentionalFailure;
        void cdp(permit?'Fetch.continueRequest':'Fetch.failRequest',permit?{requestId:msg.params.requestId}:{requestId:msg.params.requestId,errorReason:'BlockedByClient'}).catch(()=>interceptErrors++);
      }
      const entry=pending.get(msg.id);
      if(entry){pending.delete(msg.id);msg.error?entry.reject(new Error('CDP_COMMAND_FAILED')):entry.resolve(msg.result);}
    });
    const evaluate=async expression=>{
      const r=await cdp('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
      // Never print the expression or protocol error, which may contain a
      // generated test password or token.
      if(r.exceptionDetails){const type=r.exceptionDetails.exception?.className;throw new Error('BROWSER_EVALUATION_FAILED'+(['TypeError','ReferenceError','SyntaxError','DOMException','Error'].includes(type)?'_'+type.toUpperCase():''));}
      return r.result.value;
    };
    const visible=selector=>evaluate("!!document.querySelector("+JSON.stringify(selector)+") && document.querySelector("+JSON.stringify(selector)+").getBoundingClientRect().width>0");
    const go=async path=>{
      if(!['/','/studio'].includes(path))throw new Error('BROWSER_ROUTE_NOT_APPROVED');
      await cdp('Page.navigate',{url:origin.origin+path});
      await waitFor(()=>evaluate("location.origin==="+JSON.stringify(origin.origin)+" && location.pathname==="+JSON.stringify(path)),'BROWSER_NAVIGATION_FAILED');
    };
    const login=async account=>{
      await waitFor(()=>evaluate("Array.from(document.querySelectorAll('form')).some(f=>{const e=f.querySelector('input[type=email]:not(:disabled)'),p=f.querySelector('input[type=password]:not(:disabled)'),b=f.querySelector('button[type=submit]:not(:disabled)');return !!(e&&p&&b&&e.getBoundingClientRect().width>0&&p.getBoundingClientRect().width>0&&b.getBoundingClientRect().width>0)})"),'LOGIN_FORM_NOT_READY');
      const baseline=loginRequests.length;
      // Real rendered form; no direct token injection, no public registration.
      await evaluate("(()=>{const form=Array.from(document.querySelectorAll('form')).find(f=>f.querySelector('input[type=email]:not(:disabled)')&&f.querySelector('input[type=password]:not(:disabled)'));if(!form)throw Error('login');form.querySelector('input[type=email]').value="+JSON.stringify(account.email)+";form.querySelector('input[type=password]').value="+JSON.stringify(account.password)+";form.querySelector('button[type=submit]').click();return true;})()");
      try{
        const status=await waitFor(()=>loginRequests[baseline]?.status,'LOGIN_HTTP_RESPONSE_MISSING');
        check(loginRequests.length===baseline+1,'LOGIN_HTTP_REQUEST_COUNT_WRONG');
        check(status===200,'LOGIN_HTTP_STATUS_'+status);
        await waitFor(()=>evaluate("!document.getElementById('logout').hidden"),'ACTUAL_LOGIN_FAILED');
        check(await role()===account.role,'ACTUAL_LOGIN_ROLE_WRONG');
      }
      catch(err){
        const flags=await evaluate("(()=>{const s=(document.getElementById('msg')||document.getElementById('message'))?.textContent||'';return {rate:s.includes('Zu viele'),credentials:s.includes('Passwort')&&s.includes('falsch'),network:s.includes('Keine Verbindung'),invalid:!!document.querySelector('[aria-invalid=true]'),disabled:!!Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='Anmelden'&&b.disabled),token:!!(sessionStorage.getItem('token')||sessionStorage.getItem('studio-token'))}})()");
        console.log('Fixture login diagnostic '+JSON.stringify({...flags,requests:loginRequests.length-baseline,httpStatus:loginRequests[baseline]?.status??null}));
        throw err;
      }
    };
    const logout=async (storageKey,expected='confirmed')=>{
      const storage='sessionStorage';
      await evaluate("document.getElementById('logout').click()");
      await waitFor(()=>visible('input[type=email]'),'LOGOUT_FORM_MISSING');
      check(await evaluate(storage+'.getItem('+JSON.stringify(storageKey)+')===null'),'LOCAL_SESSION_NOT_CLEARED');
      const statusId=storageKey==='studio-token'?'message':'msg';
      await waitFor(()=>evaluate('document.getElementById('+JSON.stringify(statusId)+').dataset.logoutStatus==='+JSON.stringify(expected)),'SERVER_LOGOUT_STATUS_NOT_CONFIRMED');
    };
    // Only role/status booleans leave the browser. The token stays in JS.
    const role=()=>evaluate("(async()=>{const studio=location.pathname==='/studio';const t=sessionStorage.getItem(studio?'studio-token':'token');if(!t)return null;const r=await fetch(studio?'/studio/me':'/me',{headers:{authorization:'Bearer '+t}});return r.ok?(await r.json()).role:null;})()");
    const pilotStatus=()=>evaluate("(async()=>{const t=sessionStorage.getItem(location.pathname==='/studio'?'studio-token':'token');const r=await fetch('/studio/pilot',{headers:t?{authorization:'Bearer '+t}:{}});return r.status;})()");
    const loginStatus=()=>loginRequests.at(-1)?.status??null;
    await cdp('Runtime.enable');
    await cdp('Page.enable');
    await cdp('Network.enable');
    await cdp('Fetch.enable',{patterns:[{urlPattern:'*',requestStage:'Request'},{urlPattern:origin.origin+'/studio/control-business/followups',requestStage:'Response'}]});
    await cdp('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
    const setFixtureFile=async(selector,path)=>{
      // Only an exact synthetic JPEG/MP4 fixture generated by the harness.
      const photo=selector==='#reference-form input[type=file]'&&path.startsWith(tmpdir()+'/speziell-s23-')&&path.endsWith('/synthetic.jpg');
      const craft=selector==='#craft-submit input[type=file]'&&path.startsWith(tmpdir()+'/speziell-s31-')&&/\/(synthetic|oversize|overlength)\.mp4$|\/preview\.jpg$/.test(path);
      const techniques=selector==='#craft-submit input[type=file]'&&path.startsWith(tmpdir()+'/speziell-s34-')&&path.endsWith('/synthetic.jpg');
      const unikate=/^form\[data-unikate-upload="[0-9a-f-]{36}"\] input\[type=file\]$/.test(selector)&&(path.startsWith(tmpdir()+'/speziell-m02-')&&/\/(photo\.jpg|clip\.mp4|large\.mp4)$/.test(path)||path.startsWith(tmpdir()+'/speziell-m05-')&&path.endsWith('/photo.jpg'));
      if(!photo&&!craft&&!techniques&&!unikate)throw new Error('BROWSER_FILE_FIXTURE_NOT_APPROVED');
      const doc=await cdp('DOM.getDocument');
      const target=await cdp('DOM.querySelector',{nodeId:doc.root.nodeId,selector});
      check(target.nodeId>0,'BROWSER_FILE_INPUT_MISSING');
      await cdp('DOM.setFileInputFiles',{nodeId:target.nodeId,files:[path]});
    };
    const downloadPath=join(profile,'s26-evidence-download');
    const prepareEvidenceDownload=async()=>{
      await mkdir(downloadPath,{mode:0o700});
      await cdp('Page.setDownloadBehavior',{behavior:'allow',downloadPath});
    };
    const readEvidenceDownload=async()=>waitFor(async()=>{
      const raw=await readFile(join(downloadPath,'Speziell-Pilotnachweis.json'),'utf8');
      if(!raw||raw.length>100000)return false;
      try{JSON.parse(raw);return raw;}catch{return false;}
    },'S26_DOWNLOAD_MISSING');
    const simulateLogoutNetworkFailure=()=>{failLogoutOnce=true;};
    const simulateLogoutProxyFailure=()=>{proxyLogoutOnce=true;};
    const simulateControlFollowupResponseFailure=()=>{check(!failControlFollowupResponseOnce,'S99_RESPONSE_FAILURE_ALREADY_ARMED');failControlFollowupResponseOnce=true;};
    const controlFollowupTraffic=()=>controlFollowupRequests.map(({status,failed})=>({status,failed}));
    const holdSessionRequests=path=>{
      if(!['/me','/studio/me','/studio/pilot'].includes(path))throw new Error('S27_HOLD_PATH_NOT_APPROVED');
      holdLogoutOnce=true;holdProtectedPath=path;
    };
    const waitHeldSessionRequest=kind=>waitFor(()=>heldSessionRequests.has(kind),'S27_HELD_REQUEST_MISSING');
    const releaseHeldSessionRequest=async kind=>{
      const requestId=heldSessionRequests.get(kind);check(requestId,'S27_HELD_REQUEST_MISSING');
      heldSessionRequests.delete(kind);await cdp('Fetch.continueRequest',{requestId});
    };
    const waitHeldSessionResponse=(kind,status)=>waitFor(()=>heldSessionResponses.get(kind)===status,'S27_HELD_RESPONSE_NOT_OBSERVED');
    // S28: real keyboard events, safe viewport/text reflow and actual
    // offline transport. No alternate origin, injected page response or UI mock.
    const keyboard=async(key,shift=false)=>{
      const keys={Tab:['Tab','Tab',9],Enter:['Enter','Enter',13],Space:[' ','Space',32],ArrowRight:['ArrowRight','ArrowRight',39],ArrowLeft:['ArrowLeft','ArrowLeft',37],ArrowDown:['ArrowDown','ArrowDown',40],ArrowUp:['ArrowUp','ArrowUp',38]};
      const spec=keys[key];if(!spec||typeof shift!=='boolean'||(shift&&key!=='Tab'))throw new Error('S28_KEY_NOT_APPROVED');
      const [value,code,vk]=spec;
      const opts={key:value,code,windowsVirtualKeyCode:vk,nativeVirtualKeyCode:vk,modifiers:shift?8:0};
      await cdp('Input.dispatchKeyEvent',{type:'keyDown',...opts,...(key==='Enter'?{text:'\r',unmodifiedText:'\r'}:key==='Space'?{text:' ',unmodifiedText:' '}: {})});
      await cdp('Input.dispatchKeyEvent',{type:'keyUp',...opts});
    };
    const reflow=async(width,height,big=false)=>{
      if(![[320,844],[390,844],[844,390]].some(pair=>pair[0]===width&&pair[1]===height)||typeof big!=='boolean')throw new Error('S28_VIEWPORT_NOT_APPROVED');
      await cdp('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:true});
      await evaluate("document.documentElement.style.fontSize="+JSON.stringify(big?'32px':'')+"; true");
      await sleep(100);
      return check(await evaluate("document.documentElement.clientWidth>0 && "+(big?"getComputedStyle(document.documentElement).fontSize==='32px'":"true")),'S28_TEXT_SCALE_NOT_APPLIED');
    };
    const offline=async(value)=>{
      if(typeof value!=='boolean')throw new Error('S28_OFFLINE_MODE_INVALID');
      await cdp('Network.emulateNetworkConditions',{offline:value,latency:0,downloadThroughput:value?0:-1,uploadThroughput:value?0:-1});
      await waitFor(()=>evaluate("navigator.onLine==="+String(!value)),'S28_OFFLINE_STATE_NOT_OBSERVED');
    };
    const setReducedMotion=async(value)=>{
      if(typeof value!=='boolean')throw new Error('S107_REDUCED_MOTION_INVALID');
      await cdp('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:value?'reduce':'no-preference'}]});
      await waitFor(()=>evaluate("matchMedia('(prefers-reduced-motion: reduce)').matches==="+String(value)),'S107_REDUCED_MOTION_NOT_OBSERVED');
    };
    const axNamed=async(role,name)=>{
      if(!['button','textbox','radio','link','form','heading','image'].includes(role)||typeof name!=='string'||name.length>200)throw new Error('S28_AX_QUERY_INVALID');
      const {nodes}=await cdp('Accessibility.getFullAXTree');
      return nodes.some(x=>!x.ignored&&x.role?.value===role&&x.name?.value===name);
    };
    const axState=async(role,name,state,value)=>{
      if(!['button','checkbox','radio','link'].includes(role)||typeof name!=='string'||name.length>200||!['pressed','current','checked','expanded','disabled'].includes(state)||!(typeof value==='boolean'||typeof value==='string')||typeof value==='string'&&value.length>32)throw new Error('AX_STATE_QUERY_INVALID');
      const {nodes}=await cdp('Accessibility.getFullAXTree');
      return nodes.some(node=>!node.ignored&&node.role?.value===role&&node.name?.value===name&&node.properties?.some(property=>property.name===state&&String(property.value?.value)===String(value)));
    };
    const axStatusContains=async text=>{
      if(typeof text!=='string'||!text.length||text.length>200)throw new Error('AX_STATUS_QUERY_INVALID');
      const {nodes}=await cdp('Accessibility.getFullAXTree');
      for(const status of nodes.filter(node=>!node.ignored&&node.role?.value==='status')){
        const descendants=new Set([status.nodeId]);let changed=true;
        while(changed){changed=false;for(const node of nodes)if(node.parentId&&descendants.has(node.parentId)&&!descendants.has(node.nodeId)){descendants.add(node.nodeId);changed=true;}}
        const value=nodes.filter(node=>descendants.has(node.nodeId)).map(node=>node.name?.value??node.value?.value??'').join(' ');
        if(value.includes(text))return true;
      }
      return false;
    };
    const result=await work({craftTraffic:()=>({posts:craftPosts,mediaGets:craftMediaGets,mediaChecks:craftMediaChecks,unikateMediaPosts:unikateMediaRequests.length,unikateMediaStatuses:unikateMediaRequests.map(r=>r.status)}),keyboard,reflow,offline,setReducedMotion,axNamed,axState,axStatusContains,evaluate,visible,go,login,loginStatus,logout,role,pilotStatus,setFixtureFile,prepareEvidenceDownload,readEvidenceDownload,simulateLogoutNetworkFailure,simulateLogoutProxyFailure,simulateControlFollowupResponseFailure,controlFollowupTraffic,holdSessionRequests,waitHeldSessionRequest,releaseHeldSessionRequest,waitHeldSessionResponse});
    check(externalRequests===0&&interceptErrors===0,'NON_LOOPBACK_REQUEST_OR_INTERCEPTION_FAILURE');
    check(runtimeErrors===0,'BROWSER_RUNTIME_ERRORS');
    return result;
  }finally{
    try{ws?.close();}catch{}
    // Chromium can leave child processes writing its fresh profile after the
    // main process exits. This spawn owns a separate POSIX process group;
    // terminate only that group, never other browser sessions.
    const running=()=>child.exitCode===null&&child.signalCode===null;
    const killGroup=signal=>{
      if(!child.pid)return;
      try{process.kill(-child.pid,signal);}catch(e){if(e.code!=='ESRCH')throw new Error('BROWSER_GROUP_STOP_FAILED');}
    };
    killGroup('SIGTERM');
    if(running())await Promise.race([new Promise(r=>child.once('exit',r)),sleep(2500)]);
    killGroup('SIGKILL');
    if(running())await Promise.race([new Promise(r=>child.once('exit',r)),sleep(1000)]);
    check(!child.pid||!running(),'BROWSER_PROCESS_STOP_UNVERIFIED');
    try{
      await rm(profile,{recursive:true,force:true,maxRetries:8,retryDelay:100});
      let absent=false;try{await access(profile);}catch(e){absent=e.code==='ENOENT';}
      check(absent,'BROWSER_PROFILE_CLEANUP_UNVERIFIED');
    }catch{throw new Error('BROWSER_PROFILE_CLEANUP_UNVERIFIED');}
  }
}
