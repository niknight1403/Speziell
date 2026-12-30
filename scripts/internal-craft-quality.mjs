// S40 uses actual loopback network, Chromium image decode, browser offline
// transport and delayed *real* responses (not fabricated content or status).
import {syntheticJpeg} from './synthetic-jpeg.mjs';
import {withInternalBrowser,waitFor,check} from './internal-browser.mjs';
import {reviewSnapshot} from './internal-craft-review-requests.mjs';
export async function testCraftQuality({db,base,accounts,fakeAccount}){
  const customer=accounts.find(a=>a.role==='CUSTOMER'),admin=accounts.find(a=>a.role==='ADMIN');
  const owner=await fakeAccount('SPECIALIST'),other=await fakeAccount('CUSTOMER'),otherOwner=await fakeAccount('SPECIALIST');
  for(const a of [owner,otherOwner])await db.query("INSERT INTO specialist_profiles(user_id,company_name,postal_code,city,latitude,longitude,service_radius_km) VALUES($1,'S40 Fiktive Werkstatt','52525','Fiktiver Testort',51.06,6.1,30)",[a.id]);
  const login=async a=>{const r=await fetch(base+'/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:a.email,password:a.password})});check(r.ok,'S40_LOGIN');return(await r.json()).token;};
  const [ct,at,ot,ft]=await Promise.all([customer,admin,owner,otherOwner].map(login));
  async function response(method,path,token,body){
    body=await reviewSnapshot(db,path,body);
    return fetch(base+path,{method,headers:{...(token?{authorization:'Bearer '+token}:{}),...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
  }
  async function call(method,path,token,body,status=200){
    const r=await response(method,path,token,body);check(r.status===status,'S40_HTTP_'+status+'_GOT_'+r.status);check(r.headers.get('cache-control')==='private, no-store','S40_CACHE');
    return method==='HEAD'?r.text():r.headers.get('content-type')?.includes('application/json')?r.json():Buffer.from(await r.arrayBuffer());
  }
  const details={category:'wasser-glas',description:'Rein synthetische Arbeitsprobe zur isolierten Qualitätsprüfung.',materials:'Glas',technique:'S40 Prüfmethode',applications:'Innenraum',rights:true};
  const cards=[];
  for(const [i,suffix] of ['A','B','C','D'].entries()){
    const title='S40 Medienprobe '+suffix;
    const c=await call('POST','/craft/cards',ot,{...details,title,mime:'image/jpeg',base64:syntheticJpeg(145+i).toString('base64')},201);
    cards.push({...c,title});await call('POST','/craft/cards/'+c.id+'/review',at,{approved:true,revision:c.revision});
  }
  const [a,b,c,d]=cards;
  const group=await call('POST','/craft/collections',ot,{title:'S40 Mediensammlung',description:'Rein synthetisches zusammengehöriges Projekt für die Qualitätsprüfung.',cardIds:[a.id,b.id],rights:true},201);
  await call('POST','/craft/collections/'+group.id+'/review',at,{approved:true});
  const mediaPath=card=>'/craft/cards/'+card.id+'/media?revision='+card.revision;
  check((await call('HEAD',mediaPath(a),ct,undefined,204))==='','S40_HEAD_RETURNED_BODY');
  await call('HEAD',mediaPath(a),null,undefined,401);
  await call('HEAD',mediaPath(a).replace('revision=1','revision=2'),ct,undefined,404);
  await call('GET',mediaPath(a).replace('revision=1','revision=2'),ct,undefined,404);
  await call('HEAD',mediaPath(a).replace('revision=1','revision=0'),ct,undefined,400);
  const reviewHide=card=>call('POST','/craft/cards/'+card.id+'/review',at,{approved:false,revision:card.revision});
  // Track only actual URL creation/revocation counts and hold the delivery
  // of one real response in the temporary browser; never intercept login,
  // send to external origins, or replace a response.
  const installProbe=browser=>browser.evaluate(`(()=>{
    const originalCreate=URL.createObjectURL.bind(URL),originalRevoke=URL.revokeObjectURL.bind(URL),originalFetch=window.fetch.bind(window);
    const state=window.__s40={created:0,revoked:0,active:new Set(),peak:0,hold:null};
    URL.createObjectURL=blob=>{const url=originalCreate(blob);if(['image/jpeg','video/mp4'].includes(blob.type)){state.created++;state.active.add(url);state.peak=Math.max(state.peak,state.active.size);}return url;};
    URL.revokeObjectURL=url=>{if(state.active.delete(url))state.revoked++;return originalRevoke(url);};
    window.fetch=async(input,opts={})=>{
      const response=await originalFetch(input,opts),hold=state.hold;
      if(hold&&!hold.seen&&typeof input==='string'&&input===hold.path&&opts.method==='GET'){
        hold.seen=response.status;await new Promise(resolve=>{hold.release=resolve;});hold.returned=true;
      }
      return response;
    };return true;
  })()`);
  const stats=browser=>browser.evaluate("({created:__s40.created,revoked:__s40.revoked,active:__s40.active.size,peak:__s40.peak})");
  const hold=async(browser,card)=>browser.evaluate('window.__s40.hold={path:'+JSON.stringify(mediaPath(card))+'};true');
  const waitHeld=browser=>waitFor(()=>browser.evaluate('window.__s40.hold?.seen===200&&typeof window.__s40.hold.release==="function"'),'S40_REAL_RESPONSE_NOT_HELD');
  const releaseHeld=async browser=>{
    await browser.evaluate('window.__s40.hold.release();true');
    await waitFor(()=>browser.evaluate('window.__s40.hold.returned===true'),'S40_REAL_RESPONSE_NOT_RELEASED');
    // Let the original fetch/body resolution and any media callbacks settle.
    await browser.evaluate('new Promise(resolve=>setTimeout(()=>resolve(true),300))');
  };
  const selector=(card,studio=false)=>"Array.from(document.querySelectorAll('"+(studio?'.craft-card':'#craft-discovery-cards .craft-card')+"')).find(x=>!x.closest('.craft-collection')&&x.querySelector('h3')?.textContent==="+JSON.stringify(card.title)+")";
  const open=(browser,card,studio=false)=>browser.evaluate("(()=>{const card="+selector(card,studio)+";Array.from(card.querySelectorAll('button')).find(x=>x.textContent.trim()==='Foto ansehen').click();return true})()");
  const ready=(browser,card,studio=false)=>waitFor(()=>browser.evaluate("("+selector(card,studio)+")?.querySelector('.craft-preview-state')?.dataset.phase==='ready'&&("+selector(card,studio)+").querySelector('img')?.naturalWidth>0"),'S40_ACTUAL_DECODE');
  const search=async browser=>{
    await waitFor(()=>browser.evaluate("Array.from(document.querySelectorAll('button')).some(x=>x.textContent.trim()==='Meisterstücke ansehen')"),'S40_ENTRY');
    await browser.evaluate("Array.from(document.querySelectorAll('button')).find(x=>x.textContent.trim()==='Meisterstücke ansehen').click()");
    await waitFor(()=>browser.visible('#craft-discovery-filter'),'S40_FILTER');
    await browser.evaluate("(()=>{const f=document.querySelector('#craft-discovery-filter');f.querySelector('[name=q]').value='S40 Medienprobe';f.querySelector('button[type=submit]').click();return true})()");
    await waitFor(()=>browser.evaluate("document.querySelector('#craft-discovery-filter').dataset.appliedQuery==='S40 Medienprobe'"),'S40_FILTER_APPLIED');
  };
  await withInternalBrowser(base,async browser=>{
    await browser.go('/');await browser.login(customer);await installProbe(browser);await search(browser);
    check(browser.craftTraffic().mediaGets===0&&browser.craftTraffic().mediaChecks===0,'S40_EAGER_MEDIA_NETWORK');
    check(await browser.evaluate("document.querySelectorAll('#craft-discovery-cards .craft-card').length===4"),'S40_CARD_COUNT');
    for(const card of [a,b,c]){await open(browser,card);await ready(browser,card);}
    const bounded=await stats(browser);
    check(bounded.created===3&&bounded.revoked===1&&bounded.active===2&&bounded.peak===2&&browser.craftTraffic().mediaGets===3&&browser.craftTraffic().mediaChecks>=3,'S40_PREVIEW_OR_NETWORK_LIMIT');
    check(await browser.evaluate("!("+selector(a)+").querySelector('img')&&("+selector(a)+").querySelector('.craft-preview-state').innerText.includes('Älteste')"),'S40_EVICTION_NOT_VISIBLE');
    // Actual keyboard close, focus moves back to the open button.
    await browser.evaluate("Array.from(("+selector(b)+").querySelectorAll('button')).find(x=>x.textContent.trim()==='Vorschau schließen').focus()");
    await browser.keyboard('Enter');
    await waitFor(async()=>(await stats(browser)).active===1,'S40_KEYBOARD_CLOSE');
    check(await browser.evaluate("document.activeElement.textContent.trim()==='Foto ansehen'"),'S40_CLOSE_FOCUS');
    // Collapsing a collection closes its nested real media.
    await browser.evaluate("document.querySelector('#craft-discovery-collections .craft-collection summary').click()");
    check(browser.craftTraffic().mediaGets===3,'S40_COLLECTION_EAGER_MEDIA');
    await browser.evaluate("document.querySelector('#craft-discovery-collections .craft-card button').click()");
    await waitFor(()=>browser.evaluate("document.querySelector('#craft-discovery-collections .craft-card img')?.naturalWidth>0"),'S40_NESTED_IMAGE');
    await browser.evaluate("document.querySelector('#craft-discovery-collections .craft-collection summary').click()");
    await waitFor(async()=>(await stats(browser)).active===1,'S40_COLLAPSE_RELEASE');
    // Genuine transport outage, no fake media, honest inline retry.
    await browser.offline(true);await open(browser,a);
    await waitFor(()=>browser.evaluate("("+selector(a)+").querySelector('.craft-preview-state').dataset.phase==='error'"),'S40_OFFLINE_NOT_HONEST');
    check(await browser.evaluate("("+selector(a)+").querySelector('.craft-preview-state').innerText.includes('Keine Verbindung')&&!document.querySelector('#craft-discovery-cards img')&&!("+selector(a)+").querySelector('button').disabled"),'S40_OFFLINE_RETRY_OR_CLEANUP');
    await browser.offline(false);await open(browser,a);await ready(browser,a);
    for(const size of [[320,844],[390,844],[844,390]]){
      await browser.reflow(...size,true);await browser.evaluate("document.querySelector('#craft-discovery-filter [name=q]').focus()");
      check(await browser.evaluate("document.documentElement.scrollWidth<=innerWidth+1&&document.activeElement.name==='q'"),'S40_MOBILE_KEYBOARD_OVERFLOW');
    }
    // A real displayed preview is revoked by another authenticated actor;
    // the follow-up HEAD closes it without a second file transfer.
    await open(browser,d);await ready(browser,d);
    const beforeCheck=browser.craftTraffic();await reviewHide(d);
    await waitFor(()=>browser.evaluate("("+selector(d)+").querySelector('.craft-preview-state').dataset.phase==='error'&&!("+selector(d)+").querySelector('img')"),'S40_DISPLAYED_WITHDRAWAL_RECHECK',25000);
    check(browser.craftTraffic().mediaGets===beforeCheck.mediaGets&&browser.craftTraffic().mediaChecks>beforeCheck.mediaChecks,'S40_RECHECK_FETCHED_BYTES_OR_MISSING');
    // Actual bytes authorized before withdrawal must not be decoded after
    // the user-visible response is released: recheck denies it.
    const beforeDelay=await stats(browser);await hold(browser,b);await open(browser,b);await waitHeld(browser);await reviewHide(b);await releaseHeld(browser);
    await waitFor(()=>browser.evaluate("("+selector(b)+").querySelector('.craft-preview-state').dataset.phase==='error'"),'S40_INFLIGHT_WITHDRAWAL');
    check((await stats(browser)).created===beforeDelay.created&&await browser.evaluate("!("+selector(b)+").querySelector('img')"),'S40_WITHDRAWN_BYTES_RENDERED');
    // A new gallery view/navigation aborts a pending request and clears all
    // existing media, even when the real response returns late.
    await hold(browser,a);await open(browser,a);await waitHeld(browser);
    const beforeNav=await stats(browser);
    await browser.evaluate("Array.from(document.querySelectorAll('button')).find(x=>x.textContent.trim()==='Zurück zur Startseite').click()");
    await waitFor(()=>browser.visible('#inquiry-list'),'S40_NAV_HOME');
    await releaseHeld(browser);await waitFor(async()=>(await stats(browser)).active===0,'S40_NAV_RELEASE');
    check((await stats(browser)).created===beforeNav.created,'S40_NAV_STALE_MEDIA');
    await search(browser);
    check(await browser.evaluate("document.querySelectorAll('#craft-discovery-cards .craft-card').length===2&&!document.querySelector('#craft-discovery-collections .craft-collection')"),'S40_REFRESH_WITHDRAWAL');
    await hold(browser,c);await open(browser,c);await waitHeld(browser);
    const beforeLogout=await stats(browser);await browser.logout('token');await browser.login(other);await waitFor(()=>browser.visible('#inquiry-list'),'S40_OTHER_CUSTOMER_HOME');
    await releaseHeld(browser);
    await waitFor(async()=>(await stats(browser)).active===0,'S40_LOGOUT_RELEASE');
    check((await stats(browser)).created===beforeLogout.created&&await browser.evaluate("!document.querySelector('.craft-card img')&&document.querySelector('#inquiry-list')!==null"),'S40_CROSS_SESSION_MEDIA');
    await browser.logout('token');
  });
  await call('HEAD',mediaPath(b),ct,undefined,404);
  await call('HEAD',mediaPath(b),ot,undefined,204); // owner may inspect their own hidden work
  await call('HEAD',mediaPath(b),ft,undefined,404);
  // Real Studio private hidden media and delayed response after local logout.
  await withInternalBrowser(base,async browser=>{
    await browser.go('/studio');await browser.login(owner);await installProbe(browser);
    await waitFor(()=>browser.evaluate('!!('+selector(b,true)+')'),'S40_STUDIO_PRIVATE_CARD');
    check(browser.craftTraffic().mediaGets===0,'S40_STUDIO_EAGER_MEDIA');
    await open(browser,b,true);await ready(browser,b,true);
    for(const size of [[320,844],[390,844],[844,390]]){await browser.reflow(...size,true);check(await browser.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),'S40_STUDIO_OVERFLOW');}
    await hold(browser,b);await open(browser,b,true);await waitHeld(browser);
    const before=await stats(browser);await browser.logout('studio-token');await browser.login(otherOwner);await waitFor(()=>browser.evaluate("document.getElementById('main').innerText.includes('Mein Handwerks-Atelier')"),'S40_OTHER_STUDIO_HOME');
    await releaseHeld(browser);await waitFor(async()=>(await stats(browser)).active===0,'S40_STUDIO_LOGOUT_RELEASE');
    check((await stats(browser)).created===before.created&&await browser.evaluate("!document.querySelector('.craft-card img')&&!document.getElementById('main').innerText.includes('S40 Medienprobe B')"),'S40_STUDIO_OTHER_OWNER_LEAK');
    await browser.logout('studio-token');
  });
  console.log('PASS S40 actual lazy revision-bound media, two-preview resource cap, keyboard close/focus, collapsed gallery cleanup, offline retry, periodic withdrawal denial, delayed real response navigation/logout isolation for customer and Studio, no duplicate bytes and 200% mobile.');
}
