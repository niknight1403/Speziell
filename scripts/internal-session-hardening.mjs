// S27 only within S21 verified ephemeral schema and loopback server processes.
import {createHmac,randomUUID} from 'node:crypto';
import {tokenDigest} from '../dist/auth/auth.js';
import {purgeExpiredRevocations} from '../dist/auth/revocations.js';
import {withInternalBrowser,waitFor,check} from './internal-browser.mjs';
export async function testSessionHardening({db,base,accounts,authSecret,startSibling}){
  const customer=accounts.find(a=>a.role==='CUSTOMER'),specialist=accounts.find(a=>a.role==='SPECIALIST'),admin=accounts.find(a=>a.role==='ADMIN');
  let sibling,limiterProbe,phase='RATE_LIMIT_CONTROL';
  async function raw(origin,method,path,token,body){
    const res=await fetch(origin+path,{method,headers:{...(token?{authorization:'Bearer '+token}:{}),...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
    return {status:res.status,json:await res.json(),cache:res.headers.get('cache-control')};
  }
  async function call(origin,method,path,token,body,status=200){
    const r=await raw(origin,method,path,token,body);
    check(r.status===status,'S27_HTTP_'+method+'_'+status+'_GOT_'+r.status);
    if(path.startsWith('/auth/')||path==='/me')check(r.cache==='private, no-store','S27_SESSION_CACHE_UNSAFE');
    return r.json;
  }
  const login=async(origin,a)=>(await call(origin,'POST','/auth/login',null,{email:a.email,password:a.password})).token;
  function signedText(text){
    const data=Buffer.from(text).toString('base64url');
    return data+'.'+createHmac('sha256',authSecret).update(data).digest('base64url');
  }
  const signed=x=>signedText(JSON.stringify(x));
  const baseline=(await db.query("SELECT (SELECT count(*)::int FROM users) AS users,(SELECT count(*)::int FROM credit_ledger) AS credits,(SELECT count(*)::int FROM pilot_candidates) AS candidates")).rows[0];
  try{
    // Real unchanged production rate limiter, on a fresh isolated server.
    // The scenario must not burn the login window of later browser stages.
    limiterProbe=await startSibling();
    const probeBody={email:customer.email,password:customer.password};
    for(let i=0;i<10;i++)await call(limiterProbe.base,'POST','/auth/login',null,probeBody);
    const denied=await call(limiterProbe.base,'POST','/auth/login',null,probeBody,429);
    check(denied.error==='RATE_LIMITED','S27_RATE_LIMIT_RESPONSE_WRONG');
    check(typeof await login(limiterProbe.base,specialist)==='string','S27_RATE_LIMIT_ACCOUNT_ISOLATION_WRONG');
    await limiterProbe.stop();limiterProbe=null;
    console.log('PASS S27 actual fresh-process auth limiter: 10 successful same-account logins, 11th denied HTTP 429, other account still logs in. Production guard unchanged.');
    phase='SERVER';sibling=await startSibling();
    const [first,second,other,operator]=await Promise.all([login(base,customer),login(base,customer),login(sibling.base,specialist),login(sibling.base,admin)]);
    check(first!==second,'S27_SAME_USER_IDENTICAL_SESSIONS');
    for(const origin of [base,sibling.base]){
      check((await call(origin,'GET','/me',first)).role==='CUSTOMER','S27_FIRST_ROLE_WRONG');
      check((await call(origin,'GET','/me',second)).role==='CUSTOMER','S27_OTHER_SESSION_ROLE_WRONG');
      check((await call(origin,'GET','/me',other)).role==='SPECIALIST','S27_SPECIALIST_ROLE_WRONG');
      check((await call(origin,'GET','/me',operator)).role==='ADMIN','S27_ADMIN_ROLE_WRONG');
      await call(origin,'GET','/studio/pilot/evidence',second,undefined,403);
    }
    await call(sibling.base,'GET','/studio/pilot/evidence',operator);
    // Header only: a body containing another valid bearer cannot revoke it or the caller.
    await call(sibling.base,'POST','/auth/logout',first,{token:second},400);
    await call(base,'GET','/me',second);
    await call(sibling.base,'GET','/me',first);
    await call(sibling.base,'POST','/auth/logout',first);
    await call(base,'POST','/auth/logout',first); // idempotent on another server
    const stored=(await db.query('SELECT token_hash,expires_at,revoked_at FROM revoked_sessions WHERE token_hash=$1',[tokenDigest(first)])).rows;
    check(stored.length===1&&stored[0].token_hash===tokenDigest(first)&&stored[0].token_hash!==first,'S27_DIGEST_NOT_STORED');
    for(const origin of [base,sibling.base]){
      await call(origin,'GET','/me',first,undefined,401);
      await call(origin,'GET','/me',second);
      await call(origin,'GET','/me',other);
      await call(origin,'GET','/me',operator);
    }
    // A real process restart against the same DB, not an in-memory cache.
    await sibling.stop();sibling=null;sibling=await startSibling();
    await call(sibling.base,'GET','/me',first,undefined,401);
    await call(sibling.base,'GET','/me',second);
    await call(sibling.base,'GET','/studio/pilot/evidence',operator);
    const now=Math.floor(Date.now()/1000);
    const old=signed({sub:customer.id,exp:now+60});
    check((await call(base,'GET','/me',old)).role==='CUSTOMER','S27_LEGACY_VALID_TOKEN_LOCKED_OUT');
    await call(base,'POST','/auth/logout',old);
    await call(sibling.base,'GET','/me',old,undefined,401);
    // Sign malformed payloads with the generated synthetic fixture secret so
    // tests exercise strict parsing after the signature check, not only bad HMAC.
    const invalid=[signedText('invalid json'),signedText('null'),signedText('[]'),signed({sub:'not-a-uuid',exp:now+60}),
      signed({sub:customer.id,exp:now-1}),signed({sub:customer.id,exp:now+86400}),
      signed({sub:customer.id,exp:String(now+60)}),signed({sub:customer.id,exp:now+60,role:'ADMIN'}),
      signed({sub:customer.id,exp:now+60,jti:'short'}),signedText('{"sub":"'+customer.id+'","sub":"'+customer.id+'","exp":'+(now+60)+'}'),
      'a'.repeat(513),'a.b.c',second.slice(0,-1)+(second.endsWith('A')?'B':'A')];
    for(const bad of invalid){
      await call(base,'GET','/me',bad,undefined,401);
      await call(base,'POST','/auth/logout',bad,undefined,401);
    }
    console.log('PASS S27 two actual same-DB server processes and real sibling restart, hashed durable scoped revocation/replay, other valid sessions/roles and legacy UUID bearer unaffected, malformed/expired/tampered/oversized tokens denied without 500.');
    // Actual app and Studio browser logout, keeping the old token ONLY in the
    // ephemeral browser JS context until the replay probe completes.
    for(const studio of [false,true]){
      phase=studio?'STUDIO_REMOTE_LOGOUT':'APP_REMOTE_LOGOUT';
      await withInternalBrowser(base,async browser=>{
        const {go,login,evaluate,logout}=browser;
        await go(studio?'/studio':'/');await login(studio?admin:customer);
        const store=studio?'sessionStorage':'localStorage',key=studio?'studio-token':'token',endpoint=studio?'/studio/me':'/me';
        const digest=await evaluate("(async()=>{window.__s27old="+store+".getItem("+JSON.stringify(key)+");const d=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(window.__s27old));return Array.from(new Uint8Array(d)).map(x=>x.toString(16).padStart(2,'0')).join('')})()");
        check(typeof digest==='string'&&digest.length===64,'S27_BROWSER_DIGEST_MISSING');
        await logout(key);
        check((await db.query('SELECT count(*)::int AS n FROM revoked_sessions WHERE token_hash=$1',[digest])).rows[0].n===1,'S27_BROWSER_REVOCATION_NOT_PERSISTED');
        check(await evaluate("(async()=>{const r=await fetch("+JSON.stringify(endpoint)+",{headers:{authorization:'Bearer '+window.__s27old}});delete window.__s27old;return r.status})()")===401,'S27_BROWSER_OLD_TOKEN_STILL_WORKS');
      });
    }
    // A deliberately failed real network request in the isolated browser:
    // clear local state and show the truthful warning; do not claim remote success.
    for(const studio of [false,true]){
      phase=studio?'STUDIO_NETWORK_FAILURE':'APP_NETWORK_FAILURE';
      await withInternalBrowser(base,async browser=>{
        const {go,login,evaluate,logout,simulateLogoutNetworkFailure,simulateLogoutProxyFailure}=browser;
        await go(studio?'/studio':'/');await login(customer);
        const key=studio?'studio-token':'token',store=studio?'sessionStorage':'localStorage',msgId=studio?'message':'msg';
        await evaluate("window.__s27old="+store+".getItem("+JSON.stringify(key)+");true");
        simulateLogoutNetworkFailure();
        await logout(key,'failed');
        check(await evaluate("document.getElementById("+JSON.stringify(msgId)+").textContent.includes('kann bis zu ihrem Ablauf noch gültig sein')"),'S27_LOCAL_ONLY_WARNING_MISSING');
        check(await evaluate("(async()=>{const r=await fetch('/me',{headers:{authorization:'Bearer '+window.__s27old}});return r.status})()")===200,'S27_NETWORK_FAILURE_REPLAY_NOT_TRUTHFUL');
        // Fixture cleanup: explicitly revoke this synthetic token after proving the failure.
        check(await evaluate("(async()=>{const r=await fetch('/auth/logout',{method:'POST',headers:{authorization:'Bearer '+window.__s27old}});delete window.__s27old;return r.status})()")===200,'S27_FAILED_LOGOUT_FIXTURE_CLEANUP');
        if(!studio){
          phase='APP_PROXY_RELOGIN';await login(customer);await evaluate("window.__s27old=localStorage.getItem('token');true");
          phase='APP_PROXY_FAILURE';simulateLogoutProxyFailure();await logout(key,'failed');
          check(await evaluate("document.getElementById('msg').textContent.includes('kann bis zu ihrem Ablauf noch gültig sein')"),'S27_PROXY_DENIAL_FALSE_CONFIRMATION');
          check(await evaluate("(async()=>{const r=await fetch('/me',{headers:{authorization:'Bearer '+window.__s27old}});return r.status})()")===200,'S27_PROXY_DENIAL_ACTUAL_SESSION_WRONG');
          check(await evaluate("(async()=>{const r=await fetch('/auth/logout',{method:'POST',headers:{authorization:'Bearer '+window.__s27old}});delete window.__s27old;return r.status})()")===200,'S27_PROXY_FIXTURE_CLEANUP');
        }
      });
    }
    // Delay real old protected request and old logout across a new user's
    // successful login. Releasing old logout first revokes the old bearer;
    // delayed protected request returns 401. Neither response may alter new UI/session.
    for(const studio of [false,true]){
      const label=studio?'STUDIO':'APP';phase=label+'_RACE_INITIAL';
      await withInternalBrowser(base,async browser=>{
        const {go,login,evaluate,role,logout,holdSessionRequests,waitHeldSessionRequest,releaseHeldSessionRequest,waitHeldSessionResponse}=browser;
        await go(studio?'/studio':'/');await login(studio?admin:customer);
        const key=studio?'studio-token':'token',store=studio?'sessionStorage':'localStorage',endpoint=studio?'/studio/pilot':'/me',statusId=studio?'message':'msg';
        const digest=await evaluate("(async()=>{const t="+store+".getItem("+JSON.stringify(key)+");return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(t)))).map(x=>x.toString(16).padStart(2,'0')).join('')})()");
        phase=label+'_RACE_HOLD';holdSessionRequests(endpoint);
        if(studio){
          await waitFor(()=>evaluate("Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='Pilot öffnen')"),'S27_OLD_ADMIN_ACTION_MISSING');
          await evaluate("Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='Pilot öffnen').click()");
        }else await evaluate("window.__s27oldOutcome='pending';void api('GET',"+JSON.stringify(endpoint)+").then(()=>{window.__s27oldOutcome='resolved';}).catch(e=>{window.__s27oldOutcome=e.code||'OTHER';});true");
        await waitHeldSessionRequest('protected');
        await evaluate("document.getElementById('logout').click()");
        await waitHeldSessionRequest('logout');phase=label+'_RACE_RELOGIN';
        check(await evaluate(store+'.getItem('+JSON.stringify(key)+')===null'),'S27_DELAYED_LOGOUT_NOT_LOCALLY_CLEARED');
        await login(specialist);
        check(await role()==='SPECIALIST','S27_NEW_LOGIN_BEFORE_OLD_RESPONSE_FAILED');
        phase=label+'_RACE_RELEASE_LOGOUT';await releaseHeldSessionRequest('logout');await waitHeldSessionResponse('logout',200);
        await waitFor(async()=> (await db.query('SELECT count(*)::int AS n FROM revoked_sessions WHERE token_hash=$1',[digest])).rows[0].n===1,'S27_DELAYED_OLD_REVOCATION_NOT_PERSISTED');
        phase=label+'_RACE_RELEASE_PROTECTED';await releaseHeldSessionRequest('protected');await waitHeldSessionResponse('protected',401);
        if(!studio)await waitFor(()=>evaluate("window.__s27oldOutcome==='STALE_SESSION'"),'S27_STALE_401_NOT_IGNORED');
        // Let the actual old response reach and settle in the module/UI handler.
        await new Promise(r=>setTimeout(r,200));
        check(await role()==='SPECIALIST','S27_OLD_RESPONSE_CLEARED_NEW_SESSION');
        check(await evaluate("!document.getElementById("+JSON.stringify(statusId)+").dataset.logoutStatus&&!document.getElementById('logout').hidden"),'S27_OLD_RESPONSE_OVERWROTE_NEW_STATUS');
        await logout(key);
      });
    }
    console.log('PASS S27 delayed actual old logout and protected 401, both app and Studio preserve newly authenticated different account and status.');
    console.log('PASS S27 real Chromium app and Studio call backend logout, local token clears, revoked digest durable and replay denied; controlled network-failure both clients and non-app proxy 401 honestly warn local-only and clear local storage, synthetic token then revoked.');
    // Actual indexed bounded cleanup. Existing still-valid revocations must survive.
    await db.query("INSERT INTO revoked_sessions (token_hash,expires_at) SELECT replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-',''),now()-interval '10 minutes' FROM generate_series(1,505)");
    check(await purgeExpiredRevocations(db)===500,'S27_CLEANUP_BATCH_UNBOUNDED');
    check((await db.query("SELECT count(*)::int AS n FROM revoked_sessions WHERE expires_at<now()-interval '5 minutes'")).rows[0].n===5,'S27_CLEANUP_REMAINDER_WRONG');
    check(await purgeExpiredRevocations(db)===5,'S27_CLEANUP_SECOND_BATCH_WRONG');
    check((await db.query('SELECT count(*)::int AS n FROM revoked_sessions WHERE token_hash=$1',[tokenDigest(first)])).rows[0].n===1,'S27_ACTIVE_REVOCATION_PURGED');
    await call(sibling.base,'GET','/me',first,undefined,401);
    await call(sibling.base,'GET','/me',second);
    const legal=await call(base,'GET','/legal/status');check(!legal.publicSignupAllowed&&!legal.imprintConfigured&&!legal.privacyConfigured,'S27_LEGAL_GATE_CHANGED');
    const final=(await db.query("SELECT (SELECT count(*)::int FROM users) AS users,(SELECT count(*)::int FROM credit_ledger) AS credits,(SELECT count(*)::int FROM pilot_candidates) AS candidates")).rows[0];
    check(JSON.stringify(baseline)===JSON.stringify(final),'S27_UNEXPECTED_MARKETPLACE_OR_ACCOUNT_MUTATION');
    console.log('PASS S27 exact 500+5 bounded real PG expiry cleanup, valid revocation preserved, other session active, no account/pilot/credit/public gate mutations.');
    // Runtime-only synthetic proof handed to the immediately following isolated backup drill.
    return {revokedToken:first,validToken:second};
  }catch(e){const code=/^[A-Z0-9_]+$/.test(e?.message??'')?e.message:'FAILURE';throw new Error('S27_'+phase+'_'+code);}
  finally{try{if(limiterProbe)await limiterProbe.stop();}finally{if(sibling)await sibling.stop();}}
}
