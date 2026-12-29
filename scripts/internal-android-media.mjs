import {reviewSnapshot} from './internal-craft-review-requests.mjs';
import {androidFocus,pickerTree} from './internal-android-focus.mjs';
import {withFreshAndroidGuest} from './internal-android-guest.mjs';
// Real Android WebView + system document picker + actual isolated PG/API.
// This helper may only run on the dedicated GitHub CI emulator with a
// throwaway package pinned to the adb-reversed localhost fixture origin.
import {execFileSync} from 'node:child_process';
import {mkdtemp,stat,rm,readFile} from 'node:fs/promises';
import {randomBytes,createHash,randomUUID} from 'node:crypto';
import {cleanCraftMedia} from '../dist/craft/media.js';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {check,waitFor} from './internal-browser.mjs';
const origin='http://127.0.0.1:18765',pkg='de.niknight1403.speziell.fixture.s33';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function exec(cmd,args,timeout=20000){return execFileSync(cmd,args,{encoding:'utf8',timeout,stdio:['ignore','pipe','pipe']}).trim();}
export async function testAndroidMediaFixture(context){
  const runner=process.env.RUNNER_TEMP,u=new URL(context.base);
  check(process.env.SPEZIELL_INTERNAL_TEST==='1'&&process.env.CI==='true'&&!!runner&&process.env.SPEZIELL_ANDROID_MEDIA_FIXTURE_APK===join(runner,'speziell-media-fixture.apk')&&u.hostname==='127.0.0.1'&&u.protocol==='http:'&&!!u.port&&!u.username&&!u.password&&u.pathname==='/'&&!u.search&&!u.hash,'S33_ANDROID_FIXTURE_GUARD');
  return withFreshAndroidGuest(serial=>runAndroidMediaFixture(context,serial));
}
async function runAndroidMediaFixture({db,base,accounts},expectedSerial){
  const apk=process.env.SPEZIELL_ANDROID_MEDIA_FIXTURE_APK,runner=process.env.RUNNER_TEMP;
  const u=new URL(base);
  check(process.env.SPEZIELL_INTERNAL_TEST==='1'&&process.env.CI==='true'&&!!runner&&apk===join(runner,'speziell-media-fixture.apk')&&u.hostname==='127.0.0.1'&&u.protocol==='http:'&&!!u.port&&!u.username&&!u.password&&u.pathname==='/'&&!u.search&&!u.hash,'S33_ANDROID_FIXTURE_GUARD');
  const devices=exec('adb',['devices']).split('\n').slice(1).filter(Boolean);
  check(devices.length===1&&/^emulator-\d+\s+device$/.test(devices[0]),'S33_ANDROID_NOT_DEDICATED_EMULATOR');
  const serial=devices[0].split(/\s/)[0];check(serial===expectedSerial,'S33_ANDROID_GUEST_SERIAL_MISMATCH');const adb=(...args)=>exec('adb',['-s',serial,...args]);
  const folder=await mkdtemp(join(tmpdir(),'speziell-s33-android-'));
  const key=randomBytes(6).toString('hex'),good=`S33-${key}-portrait.mp4`,large=`S33-${key}-large.mp4`;
  const paths=[good,large].map(n=>`/sdcard/Download/${n}`);
  let ws,port,pid,launcherRecoveries=0,reverse=false,installed=false,cardId=null,adminToken=null,specialistToken=null,networkPosts=0,postStatus=null,unikateId=null,unikatePosts=0,unikatePostStatus=null;const postIds=new Set(),unikatePostIds=new Set();
  const specialist=accounts.find(a=>a.role==='SPECIALIST'),customer=accounts.find(a=>a.role==='CUSTOMER'),admin=accounts.find(a=>a.role==='ADMIN');
  const title='S33 Android Portrait '+key;
  async function call(path,method='GET',token,body){
    body=await reviewSnapshot(db,path,body);
    const r=await fetch(base+path,{method,headers:{...(token?{authorization:'Bearer '+token}:{}),...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
    check(r.ok,'S33_ANDROID_FIXTURE_HTTP_'+r.status);return r.json();
  }
  const ui=()=>{adb('shell','rm','-f','/sdcard/speziell-s33-ui.xml');adb('shell','uiautomator','dump','/sdcard/speziell-s33-ui.xml');return adb('shell','cat','/sdcard/speziell-s33-ui.xml');};
  const focus=()=>androidFocus(adb('shell','dumpsys','window'),pkg);
  const locate=(xml,text)=>{
    const nodes=xml.match(/<node\b[^>]*>/g)||[];
    for(const n of nodes){if(!pickerTree(n))continue;if(!n.includes(`text="${text}"`)&&!n.includes(`content-desc="${text}"`))continue;
      const b=n.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);if(!b)continue;const [,x1,y1,x2,y2]=b.map(Number);if(x2>x1&&y2>y1)return [Math.round((x1+x2)/2),Math.round((y1+y2)/2)];}
    return null;
  };
  const tap=point=>adb('shell','input','tap',String(point[0]),String(point[1]));
  let seq=0;const pending=new Map();
  const cdp=(method,params={})=>new Promise((resolve,reject)=>{
    const id=++seq;const timer=setTimeout(()=>{pending.delete(id);reject(new Error('S33_ANDROID_CDP_TIMEOUT'));},15000);
    pending.set(id,{resolve,reject,timer});ws.send(JSON.stringify({id,method,params}));
  });
  const evaluate=async(expression,userGesture=false)=>{
    const r=await cdp('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true,userGesture});check(!r.exceptionDetails,'S33_ANDROID_SCRIPT_FAILED');return r.result.value;
  };
  const login=async account=>{
    await waitFor(()=>evaluate("!!document.querySelector('input[type=email]')&&!!document.querySelector('input[type=password]')"),'S33_ANDROID_LOGIN_FORM',25000);
    await evaluate("(()=>{const f=document.querySelector('input[type=email]').closest('form');f.querySelector('input[type=email]').value="+JSON.stringify(account.email)+";f.querySelector('input[type=password]').value="+JSON.stringify(account.password)+";f.querySelector('button[type=submit]').click();return true})()",true);
    await waitFor(()=>evaluate("!document.getElementById('logout').hidden"),'S33_ANDROID_LOGIN_FAILED',25000);
  };
  async function recoverLauncher(state){
    check(state.anr==='launcher'&&launcherRecoveries<2&&adb('shell','pidof',pkg)===pid,'S33_ANDROID_LAUNCHER_RECOVERY_UNSAFE');
    launcherRecoveries++;
    // Only the positively identified launcher, on the verified throwaway
    // guest. Never dismiss or force-stop a product or unrelated ANR.
    adb('shell','am','force-stop','com.google.android.apps.nexuslauncher');
    check(adb('shell','am','start','-W','-n',pkg+'/de.niknight1403.speziell.MainActivity').includes('Status: ok'),'S33_ANDROID_FIXTURE_REFOCUS_FAILED');
    console.log('S33 exact system launcher ANR recovered; real fixture focus and picker still required.');
    await sleep(600);
  }
  async function foreground(){
    // The launcher may own the current focus even when mFocusedApp is null.
    // Re-focus the exact already-running fixture; do not act on unknown ANRs.
    for(let i=0;i<20;i++){
      const state=focus();
      if(state.anr==='fixture'||state.anr==='other')throw new Error('S33_ANDROID_UNEXPECTED_ANR_'+state.anr.toUpperCase());
      if(state.anr==='launcher'){await recoverLauncher(state);continue;}
      if(state.fixture&&adb('shell','pidof',pkg)===pid)return state;
      if(state.picker)throw new Error('S33_ANDROID_UNEXPECTED_OPEN_PICKER');
      await sleep(300);
    }
    throw new Error('S33_ANDROID_FIXTURE_FOCUS_UNVERIFIED');
  }
  async function pickerWithin(timeout){
    const until=Date.now()+timeout;
    do{
      const state=focus();
      if(state.anr==='fixture'||state.anr==='other')throw new Error('S33_ANDROID_UNEXPECTED_ANR_'+state.anr.toUpperCase());
      if(state.anr==='launcher'){await recoverLauncher(state);return false;}
      if(state.picker){try{if(pickerTree(ui()))return true;}catch{/* wait for a fresh actual tree */}}
      await sleep(250);
    }while(Date.now()<until);
    return false;
  }
  function pickerUi(){
    const state=focus();check(state.picker&&state.anr==='none','S33_ANDROID_PICKER_FOCUS_LOST');
    const xml=ui();check(pickerTree(xml),'S33_ANDROID_PICKER_TREE_UNVERIFIED');return xml;
  }
  async function selectFile(name,selector='#craft-submit input[type=file]'){
    check(selector==='#craft-submit input[type=file]'||/^form\[data-unikate-upload="[0-9a-f-]{36}"\] input\[type=file\]$/.test(selector),'M02_ANDROID_SELECTOR_GUARD');
    const target=JSON.stringify(selector);
    const geometry=async()=>{
      await evaluate("document.querySelector("+target+").scrollIntoView({block:'center'})");await sleep(250);
      return evaluate("(()=>{const i=document.querySelector("+target+"),r=i.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2,hit=document.elementFromPoint(x,y);return {x,y,w:innerWidth,h:innerHeight,visible:document.visibilityState==='visible'&&!i.disabled&&r.width>0&&r.height>0&&x>0&&x<innerWidth&&y>0&&y<innerHeight&&(hit===i||i.contains(hit))}})()");
    };
    await foreground();
    const position=await geometry();check(position?.visible&&focus().fixture,'S33_ANDROID_FILE_INPUT_NOT_IN_VIEW');
    // Real WebView touch events, never JS click or injected file.
    await cdp('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:position.x,y:position.y}]});
    await sleep(70);await cdp('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    let picker=await pickerWithin(12000);
    if(!picker){
      // A late picker may have appeared while retrieving focus; do not tap
      // any obscured WebView or another app.
      const current=focus();
      if(current.picker)picker=pickerTree(pickerUi());
      if(!picker){
        await foreground();
        const again=await geometry();const xml=ui();const state=focus();
        console.log('S33 picker safe diagnostic '+JSON.stringify({fixtureFocused:state.fixture,anr:state.anr,inputVisible:!!again?.visible,pickerVisible:state.picker,launcherRecoveries,viewport:again?[again.w,again.h]:null}));
        check(state.fixture&&state.anr==='none'&&again?.visible,'S33_ANDROID_PICKER_FALLBACK_UNSAFE');
        const bounds=(xml.match(/<node\b[^>]*>/g)||[]).filter(n=>n.includes('class="android.webkit.WebView"')&&n.includes('package="'+pkg+'"')).map(n=>n.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/)).filter(Boolean).map(b=>b.slice(1).map(Number)).filter(([x1,y1,x2,y2])=>x2>x1&&y2>y1).sort((a,b)=>(b[2]-b[0])*(b[3]-b[1])-(a[2]-a[0])*(a[3]-a[1]));
        check(bounds.length>0&&again.w>0&&again.h>0,'S33_ANDROID_WEBVIEW_BOUNDS_MISSING');
        const [x1,y1,x2,y2]=bounds[0],x=Math.round(x1+again.x/again.w*(x2-x1)),y=Math.round(y1+again.y/again.h*(y2-y1));
        check(x>x1&&x<x2&&y>y1&&y<y2&&focus().fixture,'S33_ANDROID_FALLBACK_TAP_OUTSIDE');tap([x,y]);
        picker=await pickerWithin(25000);
      }
    }
    check(picker,'S33_ANDROID_SYSTEM_PICKER_NOT_LAUNCHED');
    const location=text=>locate(pickerUi(),text);
    let point=location(name);
    if(!point){
      const nav=location('Show roots')||location('Open from')||location('Show navigation drawer');
      if(nav){check(focus().picker,'S33_ANDROID_PICKER_FOCUS_LOST');tap(nav);}
      let downloads;try{downloads=await waitFor(()=>location('Downloads'),'S33_ANDROID_DOWNLOADS_NOT_FOUND',8000);}catch{}
      if(downloads){check(focus().picker,'S33_ANDROID_PICKER_FOCUS_LOST');tap(downloads);}
      point=await waitFor(()=>location(name),'S33_ANDROID_FIXTURE_FILE_NOT_VISIBLE',18000);
    }
    check(focus().picker,'S33_ANDROID_PICKER_FOCUS_LOST');tap(point);
    await waitFor(()=>evaluate("document.querySelector("+target+")?.files[0]?.name==="+JSON.stringify(name)),'S33_ANDROID_REAL_PICKER_RESULT_MISSING',25000);
    await foreground();
  }
  try{
    // Fixed synthetic sources only. A truly oversized portrait file, not padding.
    const encode=(name,size,t,crf,filter=[])=>exec('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=size='+size+':rate=30','-t',t,'-c:v','libx264','-preset','ultrafast','-crf',crf,'-threads','1',...filter,join(folder,name)],30000);
    // S31's earlier synthetic portrait is still present (hidden) in this DB.
    // A different filename/comment alone disappears in the sanitizer: use
    // actually different moving pixels, then prove no cleaned digest collision.
    encode(good,'360x640','2.5','25',['-vf','hue=h=90']);encode(large,'720x1280','5','0');
    const digest=createHash('sha256').update(await cleanCraftMedia(await readFile(join(folder,good)),'video/mp4')).digest('hex');
    check((await db.query('SELECT count(*)::int AS n FROM craft_cards WHERE digest=$1',[digest])).rows[0].n===0,'S33_ANDROID_FIXTURE_DIGEST_COLLISION');
    check((await stat(join(folder,large))).size>4*1024*1024&&(await stat(join(folder,good))).size<4*1024*1024,'S33_ANDROID_FIXTURE_SIZES');
    adb('shell','mkdir','-p','/sdcard/Download');for(const name of [good,large]){adb('push',join(folder,name),'/sdcard/Download/'+name);try{adb('shell','am','broadcast','-a','android.intent.action.MEDIA_SCANNER_SCAN_FILE','-d','file:///sdcard/Download/'+name);}catch{/* Some API levels disallow the deprecated scanner broadcast; actual DocumentsUI must still show the file. */}}
    check(!adb('shell','pm','list','packages',pkg).includes(pkg),'S33_ANDROID_FIXTURE_PACKAGE_EXISTS');
    check(adb('install',apk).includes('Success'),'S33_ANDROID_FIXTURE_INSTALL');installed=true;
    check(!adb('reverse','--list').includes('tcp:18765'),'S33_ANDROID_REVERSE_PORT_BUSY');adb('reverse','tcp:18765','tcp:'+u.port);reverse=true;
    adb('shell','input','keyevent','KEYCODE_WAKEUP');adb('shell','wm','dismiss-keyguard');adb('shell','am','start','-W','-n',pkg+'/de.niknight1403.speziell.MainActivity');
    pid=await waitFor(()=>adb('shell','pidof',pkg),'S33_ANDROID_FIXTURE_PROCESS');check(/^\d+$/.test(pid),'S33_ANDROID_FIXTURE_PID');await foreground();
    port=Number(adb('forward','tcp:0','localabstract:webview_devtools_remote_'+pid));check(port>0&&port<65536,'S33_ANDROID_DEBUG_PORT');
    const target=await waitFor(async()=> (await (await fetch('http://127.0.0.1:'+port+'/json/list')).json()).find(x=>x.type==='page'&&x.url.startsWith(origin+'/')&&x.webSocketDebuggerUrl),'S33_ANDROID_FIXTURE_WEBVIEW',25000);
    const endpoint=new URL(target.webSocketDebuggerUrl);check(endpoint.protocol==='ws:'&&/^\/devtools\/page\/[A-Za-z0-9._-]+$/.test(endpoint.pathname),'S33_ANDROID_DEBUG_TARGET');
    ws=new WebSocket('ws://127.0.0.1:'+port+endpoint.pathname);
    await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('S33_ANDROID_SOCKET_TIMEOUT')),10000);ws.addEventListener('open',()=>{clearTimeout(timer);resolve();},{once:true});ws.addEventListener('error',()=>{clearTimeout(timer);reject(new Error('S33_ANDROID_SOCKET_ERROR'));},{once:true});});
    ws.addEventListener('message',ev=>{const m=JSON.parse(ev.data);if(m.method==='Network.requestWillBeSent'&&m.params.request.url===origin+'/craft/cards'&&m.params.request.method==='POST'){networkPosts++;postIds.add(m.params.requestId);}if(m.method==='Network.requestWillBeSent'&&unikateId&&m.params.request.url===origin+'/unikate/listings/'+unikateId+'/media'&&m.params.request.method==='POST'){unikatePosts++;unikatePostIds.add(m.params.requestId);}if(m.method==='Network.responseReceived'&&postIds.has(m.params.requestId))postStatus=m.params.response.status;if(m.method==='Network.responseReceived'&&unikatePostIds.has(m.params.requestId))unikatePostStatus=m.params.response.status;const p=pending.get(m.id);if(p){clearTimeout(p.timer);pending.delete(m.id);m.error?p.reject(new Error('S33_ANDROID_CDP_ERROR')):p.resolve(m.result);}});
    await cdp('Network.enable');await cdp('Page.navigate',{url:origin+'/studio'});
    await login(specialist);await waitFor(()=>evaluate("!!document.querySelector('#craft-submit')"),'S33_ANDROID_STUDIO_MISSING',25000);
    await evaluate("(()=>{const f=document.querySelector('#craft-submit');f.querySelector('select').value='bewegliche-boeden';f.querySelector('input:not([type=file]):not([type=checkbox])').value="+JSON.stringify(title)+";f.querySelector('textarea').value='Rein synthetische Android-Prüfaufnahme ohne Kunden oder Aufträge.';f.querySelector('input[type=checkbox]').checked=true;return true})()");
    await selectFile(large);await waitFor(()=>evaluate("document.querySelector('#craft-media-status').dataset.phase==='error'&&document.querySelector('#craft-media-status').textContent.includes('4 MB')"),'S33_ANDROID_SIZE_GUIDANCE');
    await evaluate("document.querySelector('#craft-submit button[type=submit]').click()",true);await sleep(300);
    check(networkPosts===0&&await evaluate("document.querySelector('#craft-submit input:not([type=file]):not([type=checkbox])').value==="+JSON.stringify(title)),'S33_ANDROID_OVERSIZE_UPLOADED_OR_DRAFT_LOST');
    await selectFile(good);await waitFor(()=>evaluate("document.querySelector('#craft-media-status').dataset.phase==='ready'&&document.querySelector('.craft-draft-preview video').videoHeight>document.querySelector('.craft-draft-preview video').videoWidth"),'S33_ANDROID_PORTRAIT_PREVIEW',25000);
    check(networkPosts===0,'S33_ANDROID_PREVIEW_UPLOADED');
    await evaluate("document.querySelector('#craft-submit button[type=submit]').click()",true);
    try{
      await waitFor(()=>evaluate("document.getElementById('message').textContent.includes('Meisterstück eingereicht')"),'S33_ANDROID_UPLOAD_FAILED',35000);
      check(postStatus===201,'S33_ANDROID_UPLOAD_HTTP_NOT_CREATED');
    }catch(error){
      // Synthetic diagnostics only: never print messages, URLs, credentials,
      // file content, request bodies or tokens; only status and known flags.
      const flags=await evaluate("(()=>{const f=document.querySelector('#craft-submit'),s=document.querySelector('#craft-media-status'),m=document.getElementById('message')?.textContent||'';return {phase:['idle','checking','ready','preparing','sending','complete','error'].find(x=>x===s?.dataset.phase)||null,duplicate:m.includes('bereits eingereicht'),quota:m.includes('Galerie-Limit'),media:m.includes('Foto oder kurzes MP4'),network:m.includes('Keine Verbindung'),invalid:!!f?.querySelector(':invalid'),busy:!!f?.querySelector('button[type=submit]:disabled'),visible:!!f?.isConnected}})()").catch(()=>null);
      console.log('S33 Android fixture safe upload diagnostic '+JSON.stringify({networkPosts,postStatus,flags}));
      // Do not turn a host process crash into an apparent UI success.
      try{console.log('S33 fixture adb state '+adb('get-state'));}catch{console.log('S33 fixture adb unavailable');}
      throw error;
    }
    const row=(await db.query('SELECT id,status,mime,revision FROM craft_cards WHERE title=$1',[title])).rows[0];check(row?.status==='pending'&&row?.mime==='video/mp4'&&networkPosts===1,'S33_ANDROID_UPLOAD_ROW');cardId=row.id;
    adminToken=(await call('/auth/login','POST',null,{email:admin.email,password:admin.password})).token;
    specialistToken=(await call('/auth/login','POST',null,{email:specialist.email,password:specialist.password})).token;
    await call('/craft/cards/'+cardId+'/review','POST',adminToken,{approved:true,revision:row.revision});
    await evaluate("document.getElementById('logout').click()",true);await waitFor(()=>evaluate("document.getElementById('message').dataset.logoutStatus==='confirmed'"),'S33_ANDROID_STUDIO_LOGOUT');
    await cdp('Page.navigate',{url:origin+'/'});await login(customer);
    await waitFor(()=>evaluate("Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='Meisterstücke ansehen')"),'S33_ANDROID_FEED_ENTRY');
    await evaluate("Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='Meisterstücke ansehen').click()",true);
    const selector="Array.from(document.querySelectorAll('.craft-card')).find(c=>c.querySelector('h3')?.textContent==="+JSON.stringify(title)+")";
    await waitFor(()=>evaluate('!!('+selector+')'),'S33_ANDROID_APPROVED_CARD_MISSING');
    await evaluate('('+selector+").querySelector('button').click()",true);
    await waitFor(()=>evaluate('('+selector+").querySelector('video')?.videoWidth>0"),'S33_ANDROID_VIDEO_DECODE',25000);
    const video='('+selector+").querySelector('video')";
    check(await evaluate('(()=>{const v='+video+';return v.muted&&v.playsInline&&v.videoHeight>v.videoWidth})()'),'S33_ANDROID_PORTRAIT_MUTED');
    const sample='(()=>{const v='+video+";const c=document.createElement('canvas');c.width=32;c.height=32;const x=c.getContext('2d');x.drawImage(v,0,0,32,32);return Array.from(x.getImageData(0,0,32,32).data)})()";
    await evaluate(video+'.play()',true);const first=await evaluate(sample);
    await waitFor(()=>evaluate(video+'.currentTime>0.6'),'S33_ANDROID_PLAYBACK_NOT_ADVANCING');const second=await evaluate(sample);await evaluate(video+'.pause()');
    check(first.some((v,i)=>Math.abs(v-second[i])>20),'S33_ANDROID_PIXELS_NOT_MOVING');
    await evaluate("document.getElementById('logout').click()",true);await waitFor(()=>evaluate("document.getElementById('msg').dataset.logoutStatus==='confirmed'"),'S33_ANDROID_CUSTOMER_LOGOUT');
    await call('/craft/cards/'+cardId+'/review','POST',adminToken,{approved:false,revision:row.revision});await call('/craft/cards/'+cardId,'DELETE',specialistToken);cardId=null;
    console.log('PASS S33 real Android system picker, large portrait rejection without upload, real valid portrait upload and admin approval, muted customer playback with changed decoded pixels.');
    // M02 uses the same real dedicated guest and genuine document picker, but
    // exercises the distinct Unikate owner upload, review and catalogue.
    const unikateTitle='M02 Android Unikat '+key;
    const created=await call('/unikate/listings','POST',specialistToken,{clientRequestId:randomUUID(),category:'leuchten',title:unikateTitle,description:'Rein synthetische Android-Prüfaufnahme ohne Kunden oder Verkauf.',materials:'Glas',dimensions:null,priceCents:12990,pieceKind:'unique',quantityTotal:1,quantityAvailable:1,pickup:true,shipping:false,rights:true});
    unikateId=created.draft.id;
    await login(specialist);
    await waitFor(()=>evaluate("!!document.querySelector('#inquiry-list')&&!document.getElementById('section-nav').hidden&&!document.querySelector('[data-nav=unikate]').hidden"),'M02_ANDROID_NAV');
    await evaluate("document.querySelector('[data-nav=unikate]').click()",true);
    const item='[data-unikate-id="'+unikateId+'"][data-unikate-mode="own"]';
    const fileSelector='form[data-unikate-upload="'+unikateId+'"] input[type=file]';
    await waitFor(()=>evaluate("!!document.querySelector("+JSON.stringify(item+' .unikate-upload-details')+")"),'M02_ANDROID_OWNER_CARD');
    await evaluate("document.querySelector("+JSON.stringify(item+' .unikate-upload-details')+").open=true");
    await selectFile(large,fileSelector);
    const status='unikate-media-status-'+unikateId;
    await waitFor(()=>evaluate("document.getElementById("+JSON.stringify(status)+").dataset.phase==='error'"),'M02_ANDROID_OVERSIZE');
    check(unikatePosts===0,'M02_ANDROID_OVERSIZE_NETWORK');
    await selectFile(good,fileSelector);
    await waitFor(()=>evaluate("document.getElementById("+JSON.stringify(status)+").dataset.phase==='ready'&&document.querySelector("+JSON.stringify(item+' .craft-draft-preview video')+")?.videoHeight>0"),'M02_ANDROID_PREVIEW',25000);
    await evaluate("(()=>{const f=document.querySelector("+JSON.stringify('form[data-unikate-upload="'+unikateId+'"]')+");f.elements.mediaRights.checked=true;f.querySelector('button[type=submit]').click();return true})()",true);
    try{await waitFor(()=>evaluate("document.querySelectorAll("+JSON.stringify(item+' [data-unikate-media]')+").length===1"),'M02_ANDROID_UPLOAD',35000);}
    catch(error){const flags=await evaluate("(()=>{const f=document.querySelector("+JSON.stringify('form[data-unikate-upload="'+unikateId+'"]')+"),s=document.getElementById("+JSON.stringify(status)+");return {phase:s?.dataset.phase??null,fileSelected:!!f?.elements.media?.files?.length,rights:!!f?.elements.mediaRights?.checked,invalid:!!f?.querySelector(':invalid')}})()").catch(()=>null);console.log('M02 safe native upload diagnostic '+JSON.stringify({unikatePosts,unikatePostStatus,flags}));throw error;}

    check(unikatePosts===1&&unikatePostStatus===201,'M02_ANDROID_REAL_UPLOAD_STATUS');
    let urow=(await call('/unikate/listings/'+unikateId,'GET',specialistToken)).draft;
    check(urow.media.length===1&&urow.media[0].mime==='video/mp4'&&urow.state==='draft','M02_ANDROID_DB_MEDIA');
    await evaluate("(()=>{const f=document.querySelector("+JSON.stringify(item+' .unikate-submit-review')+");f.elements.submitRights.checked=true;f.elements.safety.checked=true;f.elements.sellerKind.value='private';f.querySelector('button').click();return true})()",true);
    await waitFor(()=>evaluate("document.querySelector("+JSON.stringify(item)+")?.innerText.includes('Interne Prüfung ausstehend')"),'M02_ANDROID_SUBMIT');
    urow=(await call('/unikate/listings/'+unikateId,'GET',specialistToken)).draft;
    await call('/unikate/listings/'+unikateId+'/review','POST',adminToken,{revision:urow.revision,approved:true,reason:'reviewed'});
    await evaluate("document.getElementById('logout').click()",true);await waitFor(()=>evaluate("document.getElementById('msg').dataset.logoutStatus==='confirmed'"),'M02_ANDROID_OWNER_LOGOUT');
    await login(customer);await waitFor(()=>evaluate("!!document.querySelector('#inquiry-list')&&!document.getElementById('section-nav').hidden&&!document.querySelector('[data-nav=unikate]').hidden"),'M02_ANDROID_VIEWER_NAV');
    await evaluate("document.querySelector('[data-nav=unikate]').click()",true);
    const catalog='#unikate-catalog [data-unikate-id="'+unikateId+'"]';
    await waitFor(()=>evaluate("!!document.querySelector("+JSON.stringify(catalog+' [data-unikate-media] button')+")"),'M02_ANDROID_CATALOG');
    await evaluate("document.querySelector("+JSON.stringify(catalog+' [data-unikate-media] button')+").click()",true);
    const uvideo="document.querySelector("+JSON.stringify(catalog+' video')+")";
    await waitFor(()=>evaluate(uvideo+"?.videoWidth>0"),'M02_ANDROID_CATALOG_DECODE',25000);
    check(await evaluate(uvideo+'.muted'),'M02_ANDROID_MUTED');
    const usample='(()=>{const v='+uvideo+";const c=document.createElement('canvas');c.width=32;c.height=32;const x=c.getContext('2d');x.drawImage(v,0,0,32,32);return Array.from(x.getImageData(0,0,32,32).data)})()";
    await evaluate(uvideo+'.play()',true);const ufirst=await evaluate(usample);
    await waitFor(()=>evaluate(uvideo+'.currentTime>0.6'),'M02_ANDROID_CATALOG_PLAYBACK');const usecond=await evaluate(usample);await evaluate(uvideo+'.pause()');
    check(ufirst.some((v,i)=>Math.abs(v-usecond[i])>20),'M02_ANDROID_PIXELS_NOT_MOVING');
    console.log('PASS M02 real Android Unikate system picker, oversized rejection without upload, valid owner upload HTTP 201, owner submission, admin approval, customer muted playback with changing pixels.');
    // M05: the same physically selected and approved clip now goes through
    // real WebView bookmarking, buyer inquiry, voluntary contact, and report.
    const clickLabel=(selector,label)=>evaluate('Array.from(document.querySelector('+JSON.stringify(selector)+').querySelectorAll("button")).find(b=>b.textContent.trim()==='+JSON.stringify(label)+').click()',true);
    await clickLabel(catalog,'Merken');
    await waitFor(()=>evaluate('document.querySelector('+JSON.stringify(catalog+' [data-unikate-favorite]')+')?.getAttribute("aria-pressed")==="true"'),'M05_ANDROID_FAVORITE');
    await clickLabel(catalog,'Unikat ansehen');await waitFor(()=>evaluate('!!document.querySelector("#unikate-inquiry-form")'),'M05_ANDROID_DETAIL');
    await evaluate("(()=>{const f=document.querySelector('#unikate-inquiry-form');f.elements.message.value='Rein synthetische Android-Anfrage ohne echten Verkauf.';f.elements.confirmed.checked=true;f.querySelector('button[type=submit]').click();return true})()",true);
    const getRequest=async()=>(await db.query('SELECT id FROM unikate_inquiries WHERE original_listing_id=$1 AND buyer_user_id=$2',[unikateId,customer.id])).rows[0];
    const stored=await waitFor(getRequest,'M05_ANDROID_REAL_INQUIRY');const iq='[data-unikate-inquiry="'+stored.id+'"]';
    await waitFor(()=>evaluate('!!document.querySelector('+JSON.stringify(iq+' details')+')'),'M05_ANDROID_CONTACT_FORM');
    const path='/unikate/inquiries/'+stored.id;
    check((await call(path,'GET',specialistToken)).inquiry.contact===null,'M05_ANDROID_NO_IMPLICIT_CONTACT');
    const grant=async()=>{
      await evaluate('document.querySelector('+JSON.stringify(iq+' details')+').open=true');
      await evaluate("(()=>{const f=document.querySelector("+JSON.stringify(iq+' .unikate-contact-form')+");f.elements.email.value='m05-android@example.invalid';f.elements.confirmed.checked=true;f.querySelector('button[type=submit]').click();return true})()",true);
      await waitFor(()=>evaluate('document.querySelector('+JSON.stringify(iq+' .unikate-contact-state')+')?.textContent.includes("erteilt")'),'M05_ANDROID_EXPLICIT_CONTACT');
    };
    await grant();check((await call(path,'GET',specialistToken)).inquiry.contact.email==='m05-android@example.invalid','M05_ANDROID_REAL_CONTACT');
    await clickLabel(iq,'Kontaktfreigabe widerrufen');await waitFor(()=>evaluate('document.querySelector('+JSON.stringify(iq+' .unikate-contact-state')+')?.textContent.includes("Keine Kontaktfreigabe")'),'M05_ANDROID_REVOKE');
    check((await call(path,'GET',specialistToken)).inquiry.contact===null,'M05_ANDROID_CONTACT_CLEARED');
    await grant();
    await waitFor(()=>evaluate('!!document.querySelector('+JSON.stringify(catalog)+')'),'M05_ANDROID_RETURN_CATALOG');
    await clickLabel(catalog,'Unikat ansehen');await waitFor(()=>evaluate('!!document.querySelector("#unikate-report-form")'),'M05_ANDROID_REPORT_FORM');
    await evaluate("(()=>{const f=document.querySelector('#unikate-report-form');f.elements.reason.value='safety';f.elements.confirmed.checked=true;f.querySelector('button[type=submit]').click();return true})()",true);
    const report=await waitFor(async()=>(await db.query('SELECT id FROM unikate_reports WHERE listing_id=$1 AND reporter_user_id=$2',[unikateId,customer.id])).rows[0],'M05_ANDROID_REPORT_PERSISTED');
    await waitFor(()=>evaluate('!!document.querySelector('+JSON.stringify('[data-unikate-report="'+report.id+'"]')+')'),'M05_ANDROID_REPORT_UI');
    await call('/unikate/reports/'+report.id+'/resolve','POST',adminToken,{action:'hide'});
    await evaluate('document.querySelector("[data-nav=unikate]").click()',true);
    await waitFor(()=>evaluate('!document.querySelector('+JSON.stringify(catalog)+')&&document.querySelector('+JSON.stringify(iq+' .unikate-contact-state')+')?.textContent.includes("Keine Kontaktfreigabe")'),'M05_ANDROID_HIDE_REVOKE_UI');
    check((await call(path,'GET',specialistToken)).inquiry.contact===null,'M05_ANDROID_HIDE_CONTACT_CLEARED');
    const current=(await call('/unikate/listings/'+unikateId,'GET',specialistToken)).draft;
    check(current.state==='hidden'&&current.reviewReason==='safety','M05_ANDROID_ACTUAL_ADMIN_HIDE');
    const fav=(await db.query('SELECT count(*)::int AS n FROM unikate_favorites WHERE listing_id=$1 AND user_id=$2',[unikateId,customer.id])).rows[0];check(fav.n===0,'M05_ANDROID_HIDE_FAVORITE_CLEARED');
    await evaluate("document.getElementById('logout').click()",true);await waitFor(()=>evaluate("document.getElementById('msg').dataset.logoutStatus==='confirmed'"),'M02_ANDROID_VIEWER_LOGOUT');
    urow=(await call('/unikate/listings/'+unikateId,'GET',specialistToken)).draft;
    await call('/unikate/listings/'+unikateId+'?revision='+urow.revision,'DELETE',specialistToken);unikateId=null;
    console.log('PASS M05 real Android Unikate picker-to-inquiry, favorite, explicit grant/revoke, actual report/admin hide, no hidden contact or favorite resurrection.');
    // I05: after the genuine buyer/seller picker flow, open the exact same
    // candidate Studio in the real dedicated Android WebView and run the
    // operator workflow. No external service, payment or contact action.
    const buyerToken=(await call('/auth/login','POST',null,{email:customer.email,password:customer.password})).token;
    const niche=(await db.query("SELECT id FROM niches WHERE slug='mikrozement' AND is_active=TRUE")).rows[0].id;
    const nativeInquiry=(await call('/inquiries','POST',buyerToken,{nicheId:niche})).inquiryId;
    const before=(await db.query("SELECT (SELECT count(*)::int FROM credit_ledger) AS credits,(SELECT count(*)::int FROM billing_events) AS billing,(SELECT count(*)::int FROM inquiry_messages) AS messages,(SELECT count(*)::int FROM inquiry_contact_consents) AS grants,(SELECT count(*)::int FROM pilot_audit) AS pilot")).rows[0];
    await cdp('Page.navigate',{url:origin+'/studio'});await waitFor(()=>evaluate('location.pathname==="/studio"&&!!document.getElementById("message")'),'I05_ANDROID_STUDIO_ORIGIN',25000);await login(admin);await foreground();
    await waitFor(()=>evaluate('!!document.querySelector("#center-workflow")&&!!document.querySelector("#control-business-section")&&!!document.querySelector("#control-work-create")'),'I05_ANDROID_STUDIO_BOARD',25000);
    await clickLabel('#center-workflow','Geschäftszentrale öffnen');
    await waitFor(()=>evaluate('document.activeElement===document.querySelector("#control-business-section h2")'),'I05_ANDROID_BUSINESS_NAV');
    await evaluate('document.querySelector("#control-business-scenario button[type=submit]").click()',true);
    await waitFor(()=>evaluate('document.querySelector("[data-scenario-metric=contributionCents] strong")?.textContent==="5.594,00 €"&&document.querySelector("[data-scenario-metric=requiredRecurringClients] strong")?.textContent==="14"'),'I05_ANDROID_SCENARIO',25000);
    await evaluate("(()=>{const f=document.querySelector('#control-followup-create');f.elements.inquiry.value=Array.from(f.elements.inquiry.options).find(x=>x.textContent.includes("+JSON.stringify(nativeInquiry.slice(0,8))+")).value;f.elements.confirmed.checked=true;f.querySelector('button[type=submit]').click();return true})()",true);
    const nativeFollow=await waitFor(async()=>(await db.query('SELECT id FROM control_followups WHERE inquiry_id=$1 AND owner_user_id=$2',[nativeInquiry,admin.id])).rows[0],'I05_ANDROID_REAL_FOLLOWUP');
    const followSelector='[data-business-followup="'+nativeFollow.id+'"]';await waitFor(()=>evaluate('document.querySelector('+JSON.stringify(followSelector)+')?.dataset.businessState==="draft"'),'I05_ANDROID_FOLLOWUP_CARD');
    await evaluate('window.confirm=()=>true');await clickLabel(followSelector,'Folgeentwurf intern prüfen');
    await waitFor(()=>evaluate('document.querySelector('+JSON.stringify(followSelector)+')?.dataset.businessState==="reviewed"'),'I05_ANDROID_FOLLOWUP_REVIEW');
    await clickLabel('#center-workflow','Interne Aufgaben öffnen');
    await waitFor(()=>evaluate('document.activeElement===document.querySelector("#control-work-section h2")'),'I05_ANDROID_TASK_NAV');
    const nativeBrief='I05 Android lokale Testcheckliste '+key;
    await evaluate("(()=>{const f=document.querySelector('#control-work-create');f.elements.capability.value='engineering';f.elements.capability.dispatchEvent(new Event('change',{bubbles:true}));f.elements.brief.value="+JSON.stringify(nativeBrief)+";f.elements.confirmed.checked=true;f.querySelector('button[type=submit]').click();return true})()",true);
    const nativeTask=await waitFor(async()=>(await db.query('SELECT id FROM control_work_items WHERE owner_user_id=$1 AND brief=$2',[admin.id,nativeBrief])).rows[0],'I05_ANDROID_REAL_TASK');
    const taskSelector='[data-control-work="'+nativeTask.id+'"]';await waitFor(()=>evaluate('document.querySelector('+JSON.stringify(taskSelector)+')?.dataset.controlWorkState==="queued"'),'I05_ANDROID_TASK_CARD');
    await clickLabel(taskSelector,'Lokal vorbereiten');await waitFor(()=>evaluate('document.querySelector('+JSON.stringify(taskSelector)+')?.dataset.controlWorkState==="draft_ready"'),'I05_ANDROID_LOCAL_PREPARATION');
    check(await evaluate('document.querySelector('+JSON.stringify(taskSelector+' pre')+')?.textContent.includes("nicht ausgeführte Aufgaben")'),'I05_ANDROID_REAL_CHECKLIST');
    await clickLabel(taskSelector,'Intern als geprüft bestätigen');await waitFor(()=>evaluate('document.querySelector('+JSON.stringify(taskSelector)+')?.dataset.controlWorkState==="reviewed"'),'I05_ANDROID_TASK_REVIEW');
    const after=(await db.query("SELECT (SELECT count(*)::int FROM credit_ledger) AS credits,(SELECT count(*)::int FROM billing_events) AS billing,(SELECT count(*)::int FROM inquiry_messages) AS messages,(SELECT count(*)::int FROM inquiry_contact_consents) AS grants,(SELECT count(*)::int FROM pilot_audit) AS pilot")).rows[0];
    check(JSON.stringify(before)===JSON.stringify(after),'I05_ANDROID_EXTERNAL_ACTION_GUARD');
    check((await call('/studio/control-business','GET',adminToken)).actualPlatformRevenueCents===null,'I05_ANDROID_NO_REAL_REVENUE');
    await evaluate('document.getElementById("logout").click()',true);await waitFor(()=>evaluate('document.getElementById("message").dataset.logoutStatus==="confirmed"'),'I05_ANDROID_ADMIN_LOGOUT');
    console.log('PASS I05 real Android Studio workflow navigation, actual scenario, persisted internal inquiry follow-up and local task review; no message, credit, contact or payment effect.');


  } finally {
    try{ws?.close();}catch{};for(const p of pending.values()){clearTimeout(p.timer);p.reject(new Error('S33_ANDROID_CLOSED'));}
    // DB and devices are checked synthetic fixtures; cleanup affects only known owned objects.
    if(cardId&&specialistToken)await call('/craft/cards/'+cardId,'DELETE',specialistToken).catch(()=>{});
    if(unikateId&&specialistToken){try{const row=(await call('/unikate/listings/'+unikateId,'GET',specialistToken)).draft;await call('/unikate/listings/'+unikateId+'?revision='+row.revision,'DELETE',specialistToken);}catch{}}
    if(port)adb('forward','--remove','tcp:'+port);if(reverse)adb('reverse','--remove','tcp:18765');
    if(installed){check(adb('uninstall',pkg).includes('Success'),'S33_ANDROID_FIXTURE_UNINSTALL');}
    adb('shell','rm','-f',...paths,'/sdcard/speziell-s33-ui.xml');await rm(folder,{recursive:true,force:true});
  }
}
