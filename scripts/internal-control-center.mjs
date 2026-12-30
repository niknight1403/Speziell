// I01: actual private operator snapshot, browser and configuration-only proof.
import {createServer} from 'node:http';
import {randomUUID,randomBytes} from 'node:crypto';
import {withInternalBrowser,waitFor,check} from './internal-browser.mjs';
export async function testControlCenter({db,base,accounts,fakeAccount,startSibling}){
  const [customer,specialist,admin]=['CUSTOMER','SPECIALIST','ADMIN'].map(role=>accounts.find(a=>a.role===role));
  const login=async(a,origin=base)=>{const r=await fetch(origin+'/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:a.email,password:a.password})});check(r.ok,'I01_LOGIN');return(await r.json()).token;};
  const [ct,st,at]=await Promise.all([customer,specialist,admin].map(a=>login(a)));
  const url='/studio/control-center';
  async function get(token,path=url,origin=base,status=200){const r=await fetch(origin+path,{headers:token?{authorization:'Bearer '+token}:{}});check(r.status===status,'I01_HTTP_'+status+'_GOT_'+r.status);check(r.headers.get('cache-control')==='private, no-store','I01_PRIVATE_CACHE');return r.json();}
  await get(null,url,base,401);await get(ct,url,base,403);await get(st,url,base,403);await get(at,url+'?ownerId='+customer.id,base,400);
  const initial=await get(at);
  const sources={craftPending:"craft_cards WHERE status='pending'",craftApproved:"craft_cards WHERE status='approved' AND rights_withdrawn_at IS NULL",collectionsPending:"craft_collections WHERE status='pending'",collectionsApproved:"craft_collections WHERE status='approved' AND rights_withdrawn_at IS NULL",unikateDraft:"unikate_listings WHERE state='draft'",unikatePending:"unikate_listings WHERE state='pending'",unikateApproved:"unikate_listings WHERE state='approved'",unikateHidden:"unikate_listings WHERE state='hidden'",unikateReportsOpen:"unikate_reports WHERE status='open'",unikateInquiriesCurrent:"unikate_inquiries i JOIN unikate_listings l ON l.id=i.listing_id AND l.owner_user_id=i.seller_user_id AND l.revision=i.listing_revision AND l.state='approved' AND l.quantity_available>0 WHERE i.state='open'",unikateInquiriesHistory:'unikate_inquiries',craftInquiriesSubmitted:"inquiries WHERE status='SUBMITTED'",craftInquiriesQuoted:"inquiries WHERE status='QUOTED'",craftInquiriesBooked:"inquiries WHERE status='BOOKED'",craftInquiriesCompleted:"inquiries WHERE status='COMPLETED'",pilotCandidates:"pilot_candidates WHERE status='candidate'",pilotOptedIn:"pilot_candidates WHERE status IN ('opted_in','approved','feedback','active')",pilotActive:"pilot_candidates WHERE status='active'"};
  for(const [key,source] of Object.entries(sources)){const actual=(await db.query('SELECT count(*)::int AS n FROM '+source)).rows[0].n;check(initial.metrics[key]===actual,'I01_ACTUAL_METRIC_'+key);}
  check(initial.source==='local_database'&&initial.scope==='internal_operator'&&Number.isFinite(Date.parse(initial.observedAt))&&initial.metrics.unikateDraft>0&&initial.metrics.unikateApproved>0,'I01_REAL_DATA');
  check(initial.capabilities.filter(x=>x.scope==='local'&&x.status==='available_local'&&x.connectionVerified).length===4&&initial.capabilities.filter(x=>x.scope==='external'&&x.status==='not_configured'&&!x.connectionVerified&&!x.costVerified).length===5,'I01_HONEST_DEFAULT_REGISTRY');
  check(initial.controls.readOnly&&!initial.controls.externalActionsEnabled&&!initial.controls.liveCapacityVerified&&initial.controls.privateRouting==='local_only'&&!initial.legal.publicSignupAllowed&&!initial.legal.imprintConfigured&&!initial.legal.privacyConfigured,'I01_GOVERNANCE');
  check(!JSON.stringify(initial).includes('@example.invalid')&&!JSON.stringify(initial).includes(customer.id)&&!JSON.stringify(initial).includes('ENDPOINT')&&!JSON.stringify(initial).includes('TOKEN'),'I01_METADATA_PRIVACY');
  const baseline=(await db.query("SELECT (SELECT count(*)::int FROM credit_ledger) AS credits,(SELECT count(*)::int FROM billing_events) AS billing,(SELECT count(*)::int FROM inquiry_contact_consents) AS grants,(SELECT count(*)::int FROM inquiries) AS inquiries,(SELECT count(*)::int FROM pilot_audit) AS pilot")).rows[0];
  // Actual admin Studio and refresh after a genuine owner-authenticated new draft.
  const fixtureOwner=await fakeAccount('CUSTOMER'),ft=await login(fixtureOwner);
  await withInternalBrowser(base,async browser=>{
    await browser.go('/studio');await browser.login(admin);await waitFor(()=>browser.visible('#control-center'),'I01_ADMIN_DASHBOARD');
    check(await browser.evaluate("document.querySelector('[data-control-metric=unikateDraft] strong').textContent==="+JSON.stringify(String(initial.metrics.unikateDraft))+"&&document.querySelectorAll('[data-control-state=not_configured]').length===5&&document.querySelector('#control-center').innerText.includes('Live-Kapazität nicht verifiziert')"),'I01_DASHBOARD_REAL_VALUES');
    await browser.evaluate("Array.from(document.querySelector('#control-center').querySelectorAll('button')).find(b=>b.textContent.trim()==='Unikate prüfen').click()");
    await waitFor(()=>browser.evaluate("document.activeElement===document.querySelector('#unikate-review-section h2')"),'I01_QUICK_NAV');
    const made=await fetch(base+'/unikate/listings',{method:'POST',headers:{authorization:'Bearer '+ft,'content-type':'application/json'},body:JSON.stringify({clientRequestId:randomUUID(),category:'tische',title:'I01 Synthetischer Entwurf',description:'Rein synthetische Zählerprüfung ohne echtes Angebot.',materials:'Holz',dimensions:null,priceCents:10000,pieceKind:'unique',quantityTotal:1,quantityAvailable:1,pickup:true,shipping:false,rights:true})});check(made.status===201,'I01_ACTUAL_OWNER_WRITE');
    await browser.evaluate("Array.from(document.querySelector('#control-center').querySelectorAll('button')).find(b=>b.textContent.trim()==='Systemdaten aktualisieren').click()");
    await waitFor(()=>browser.evaluate("document.querySelector('[data-control-metric=unikateDraft] strong')?.textContent==="+JSON.stringify(String(initial.metrics.unikateDraft+1))),'I01_REFRESH_REAL_CHANGE');
    for(const size of [[320,844],[390,844],[844,390]]){await browser.reflow(...size,true);check(await browser.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),'I01_MOBILE_REFLOW');}
    await browser.logout('studio-token');
  });
  await withInternalBrowser(base,async browser=>{await browser.go('/studio');await browser.login(customer);await waitFor(()=>browser.evaluate('document.querySelector("#main h2")?.textContent==="Projekte freigeben"'),'I01_CUSTOMER_STUDIO');check(await browser.evaluate('!document.querySelector("#control-center")'),'I01_CUSTOMER_DASHBOARD_LEAK');await browser.logout('studio-token');});
  // Isolated configured capability cannot perform network requests at I01.
  let requests=0,sibling;const trap=createServer((_req,res)=>{requests++;res.writeHead(500).end();});
  await new Promise((resolve,reject)=>{trap.once('error',reject);trap.listen(0,'127.0.0.1',resolve);});
  try{
    const addr=trap.address();check(addr.address==='127.0.0.1','I01_TRAP_LOOPBACK');const secret=randomBytes(24).toString('hex'),endpoint='http://127.0.0.1:'+addr.port+'/synthetic';
    sibling=await startSibling({SPEZIELL_CAPABILITY_CONTENT_ENABLED:'true',SPEZIELL_CAPABILITY_CONTENT_ENDPOINT:endpoint,SPEZIELL_CAPABILITY_CONTENT_TOKEN:secret,SPEZIELL_CAPABILITY_CONTENT_COST_POLICY:'strict-free',SPEZIELL_CAPABILITY_ENGINEERING_ENABLED:'false',SPEZIELL_CAPABILITY_BUILD_ENABLED:'true',SPEZIELL_CAPABILITY_ROUTING_ENABLED:'true',SPEZIELL_CAPABILITY_ROUTING_ENDPOINT:endpoint,SPEZIELL_CAPABILITY_ROUTING_TOKEN:secret,SPEZIELL_CAPABILITY_ROUTING_COST_POLICY:'paid'});
    const token=await login(admin,sibling.base),configured=await get(token,url,sibling.base),byId=Object.fromEntries(configured.capabilities.map(x=>[x.id,x]));
    check(byId.content.status==='configured_unverified'&&!byId.content.connectionVerified&&!byId.content.costVerified&&byId.engineering.status==='disabled'&&byId.build.status==='blocked'&&byId.routing.status==='blocked'&&byId.revenue.status==='not_configured','I01_CONFIGURATION_STATES');
    check(!JSON.stringify(configured).includes(secret)&&!JSON.stringify(configured).includes(endpoint)&&requests===0,'I01_CONFIG_SECRET_OR_NETWORK_LEAK');
    await get(token,url,sibling.base);check(requests===0,'I01_UNAUTHORIZED_EXTERNAL_CALL');
  }finally{if(sibling)await sibling.stop();await new Promise(resolve=>trap.close(resolve));}
  const final=(await db.query("SELECT (SELECT count(*)::int FROM credit_ledger) AS credits,(SELECT count(*)::int FROM billing_events) AS billing,(SELECT count(*)::int FROM inquiry_contact_consents) AS grants,(SELECT count(*)::int FROM inquiries) AS inquiries,(SELECT count(*)::int FROM pilot_audit) AS pilot")).rows[0];
  check(JSON.stringify(baseline)===JSON.stringify(final),'I01_COMMERCE_OR_PILOT_MUTATION');
  console.log('PASS I01 actual admin-only PostgreSQL overview, live owner-draft count refresh in real mobile Studio, honest capability configuration, isolated no-network proof and privacy.');
}
