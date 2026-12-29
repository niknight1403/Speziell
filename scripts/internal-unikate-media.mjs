// M02 real isolated media, owner/editor and admin review flow.
import {randomUUID} from 'node:crypto';
import {mkdtemp,writeFile,readFile,rm,stat} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {syntheticJpeg,attachFixtureMetadata} from './synthetic-jpeg.mjs';
import {withInternalBrowser,waitFor,check} from './internal-browser.mjs';
import {collectReviewExport,retentionInventory} from '../dist/privacy/requests.js';
export async function testUnikateMedia({db,base,accounts,fakeAccount}){
  const seller=await fakeAccount('CUSTOMER'),viewer=await fakeAccount('CUSTOMER'),admin=accounts.find(a=>a.role==='ADMIN');
  const login=async a=>{const r=await fetch(base+'/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:a.email,password:a.password})});check(r.ok,'M02_LOGIN');return(await r.json()).token;};
  const [st,vt,at]=await Promise.all([seller,viewer,admin].map(login));
  async function response(method,path,token,body){return fetch(base+path,{method,headers:{...(token?{authorization:'Bearer '+token}:{}),...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});}
  async function call(method,path,token,body,status=200){const r=await response(method,path,token,body);check(r.status===status,'M02_HTTP_'+status+'_GOT_'+r.status);check(r.headers.get('cache-control')==='private, no-store','M02_PRIVATE_CACHE');return method==='HEAD'?r.text():r.headers.get('content-type')?.includes('application/json')?r.json():Buffer.from(await r.arrayBuffer());}
  const root='/unikate/listings',title='M02 Fiktive Lichtkunst';
  const details={category:'leuchten',title,description:'Nur synthetische Lichtkunst für die interne Medienprüfung.',materials:'Holz und Glas',dimensions:null,priceCents:7990,pieceKind:'unique',quantityTotal:1,quantityAvailable:1,pickup:true,shipping:false,rights:true};
  const draft=(await call('POST',root,st,{...details,clientRequestId:randomUUID()},201)).draft,path=root+'/'+draft.id;
  const get=async()=>(await call('GET',path,st)).draft;
  const mediaPath=(m,revision)=>'/unikate/media/'+m.id+'?revision='+revision;
  const folder=await mkdtemp(join(tmpdir(),'speziell-m02-'));
  const photo=join(folder,'photo.jpg'),clip=join(folder,'clip.mp4'),large=join(folder,'large.mp4');
  const counters=async()=>(await db.query("SELECT (SELECT count(*)::int FROM credit_ledger) AS credits,(SELECT count(*)::int FROM billing_events) AS billing,(SELECT count(*)::int FROM inquiry_contact_consents) AS grants,(SELECT count(*)::int FROM inquiries) AS inquiries")).rows[0];
  const baseline=await counters();
  try{
    await writeFile(photo,attachFixtureMetadata(syntheticJpeg(170)),{mode:0o600});
    const encode=(file,size,time,crf)=>execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=size='+size+':rate=30','-t',time,'-c:v','libx264','-preset','ultrafast','-crf',crf,'-threads','1',file],{timeout:30000});
    encode(clip,'360x640','2.5','22');encode(large,'720x1280','5','0');check((await stat(large)).size>4*1024*1024,'M02_OVERSIZE_FIXTURE');
    await call('POST',path+'/submit',st,{revision:1,rights:true,safety:true,sellerKind:'private'},409);
    await call('POST',path+'/media',vt,{revision:1,rights:true,mime:'image/jpeg',base64:(await readFile(photo)).toString('base64')},404);
    await call('POST',path+'/media',st,{revision:1,rights:true,mime:'image/jpeg',base64:'YQ=='},400);
    check((await call('GET','/unikate/catalog',vt)).listings.every(x=>x.id!==draft.id),'M02_DRAFT_CATALOG_LEAK');
    const card='[data-unikate-id="'+draft.id+'"][data-unikate-mode=own]';
    const selector='form[data-unikate-upload="'+draft.id+'"] input[type=file]';
    await withInternalBrowser(base,async browser=>{
      await browser.go('/');await browser.login(seller);
      await waitFor(()=>browser.visible('[data-nav=unikate]'),'M02_NAV');
      await browser.evaluate("document.querySelector('[data-nav=unikate]').click()");
      await waitFor(()=>browser.visible(card),'M02_OWNER_CARD');
      const openUpload=()=>browser.evaluate('document.querySelector('+JSON.stringify(card+' .unikate-upload-details')+').open=true');
      const setFile=file=>browser.setFixtureFile(selector,file);
      await openUpload();await setFile(large);
      await waitFor(()=>browser.evaluate("document.getElementById("+JSON.stringify('unikate-media-status-'+draft.id)+").dataset.phase==='error'"),'M02_OVERSIZE_UI');
      check((await get()).media.length===0&&browser.craftTraffic().unikateMediaPosts===0,'M02_OVERSIZE_STORED');
      await setFile(photo);
      await waitFor(()=>browser.evaluate("document.getElementById("+JSON.stringify('unikate-media-status-'+draft.id)+").dataset.phase==='ready'"),'M02_PHOTO_PREVIEW');
      const upload=()=>browser.evaluate("(()=>{const f=document.querySelector("+JSON.stringify('form[data-unikate-upload="'+draft.id+'"]')+");f.elements.mediaRights.checked=true;f.querySelector('button[type=submit]').click();return true})()");
      await upload();
      try{
        await waitFor(()=>browser.evaluate("document.querySelectorAll("+JSON.stringify(card+' [data-unikate-media]')+").length===1"),'M02_PHOTO_UPLOAD',35000);
        check(browser.craftTraffic().unikateMediaPosts===1&&browser.craftTraffic().unikateMediaStatuses[0]===201,'M02_PHOTO_ACTUAL_HTTP');
      }catch(error){
        const flags=await browser.evaluate("(()=>{const f=document.querySelector("+JSON.stringify('form[data-unikate-upload="'+draft.id+'"]')+"),s=document.getElementById("+JSON.stringify('unikate-media-status-'+draft.id)+");return {phase:s?.dataset.phase??null,fileSelected:!!f?.elements.media?.files?.length,rights:!!f?.elements.mediaRights?.checked,invalid:!!f?.querySelector(':invalid'),busy:!!f?.querySelector('button[type=submit]:disabled')}})()").catch(()=>null);
        console.log('M02 safe actual photo upload diagnostic '+JSON.stringify({traffic:browser.craftTraffic(),flags}));throw error;
      }
      await openUpload();await setFile(clip);
      await waitFor(()=>browser.evaluate("document.getElementById("+JSON.stringify('unikate-media-status-'+draft.id)+").dataset.phase==='ready'&&document.querySelector("+JSON.stringify(card+' .craft-draft-preview video')+")?.videoHeight>0"),'M02_REAL_CLIP_PREVIEW');
      await upload();await waitFor(()=>browser.evaluate("document.querySelectorAll("+JSON.stringify(card+' [data-unikate-media]')+").length===2"),'M02_REAL_CLIP_UPLOAD',35000);
      check(browser.craftTraffic().unikateMediaPosts===2&&browser.craftTraffic().unikateMediaStatuses.every(x=>x===201),'M02_CLIP_ACTUAL_HTTP');
      await browser.evaluate("(()=>{const f=document.querySelector("+JSON.stringify(card+' .unikate-submit-review')+");f.elements.submitRights.checked=true;f.elements.safety.checked=true;f.elements.sellerKind.value='private';f.querySelector('button').click();return true})()");
      await waitFor(()=>browser.evaluate("document.querySelector("+JSON.stringify(card)+").innerText.includes('Interne Prüfung ausstehend')"),'M02_OWNER_SUBMIT_UI');
      for(const size of [[320,844],[390,844],[844,390]]){await browser.reflow(...size,true);check(await browser.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),'M02_OWNER_REFLOW');}
      await browser.logout('token');
    });
    let row=await get();check(row.state==='pending'&&row.revision===4&&row.media.length===2,'M02_PENDING_VERSION');
    const image=row.media.find(x=>x.mime==='image/jpeg'),video=row.media.find(x=>x.mime==='video/mp4');
    const bytes=await call('GET',mediaPath(image,row.revision),st);
    check(bytes.length>0&&!bytes.includes('Exif GPS-GEHEIM'),'M02_METADATA_NOT_REMOVED');
    await call('GET',mediaPath(image,row.revision),vt,undefined,404);
    await call('GET',mediaPath(image,row.revision),null,undefined,401);
    await call('POST',path+'/review',vt,{revision:row.revision,approved:true,reason:'reviewed'},403);
    await call('POST',path+'/review',at,{revision:row.revision-1,approved:true,reason:'reviewed'},409);
    await call('POST',path+'/review',at,{revision:row.revision,approved:true,reason:'privacy'},400);
    // Admin actual Studio approves the exact displayed media/version.
    await withInternalBrowser(base,async browser=>{
      await browser.go('/studio');await browser.login(admin);
      const selector='#unikate-review-section [data-unikate-id="'+draft.id+'"]';
      await waitFor(()=>browser.visible(selector),'M02_ADMIN_REVIEW');
      await browser.evaluate("document.querySelector("+JSON.stringify(selector+' [data-unikate-media="'+image.id+'"] button')+").click()");
      await waitFor(()=>browser.evaluate("document.querySelector("+JSON.stringify(selector+' img')+")?.naturalWidth>0"),'M02_ADMIN_IMAGE');
      await browser.evaluate("window.confirm=()=>true;Array.from(document.querySelector("+JSON.stringify(selector)+").querySelectorAll('button')).find(b=>b.textContent.trim()==='Unikat intern freigeben').click()");
      await waitFor(()=>browser.evaluate("document.getElementById('message').textContent.includes('Unikat-Prüfung gespeichert')"),'M02_ADMIN_APPROVAL');
      for(const size of [[320,844],[390,844],[844,390]]){await browser.reflow(...size,true);check(await browser.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),'M02_ADMIN_REFLOW');}
      await browser.logout('studio-token');
    });
    row=await get();check(row.state==='approved'&&row.revision===5,'M02_APPROVAL_NOT_PERSISTED');
    const catalog=await call('GET','/unikate/catalog',vt);const visible=catalog.listings.find(x=>x.id===draft.id);
    check(visible?.media.length===2&&!('reviewReason' in visible)&&!('rightsConfirmedAt' in visible)&&!('owner_user_id' in visible),'M02_CATALOG_PRIVACY');
    await call('HEAD',mediaPath(video,row.revision),vt,undefined,204);
    await withInternalBrowser(base,async browser=>{
      await browser.go('/');await browser.login(viewer);
      await waitFor(()=>browser.visible('[data-nav=unikate]'),'M02_VIEWER_NAV');
      await browser.evaluate("document.querySelector('[data-nav=unikate]').click()");
      const selector='#unikate-catalog [data-unikate-id="'+draft.id+'"] [data-unikate-media="'+video.id+'"]';
      await waitFor(()=>browser.visible(selector+' button'),'M02_VIEWER_CLIP');
      await browser.evaluate("document.querySelector("+JSON.stringify(selector+' button')+").click()");
      await waitFor(()=>browser.evaluate("document.querySelector("+JSON.stringify(selector+' video')+")?.videoHeight>0"),'M02_VIEWER_REAL_DECODER');
      check(await browser.evaluate("document.querySelector("+JSON.stringify(selector+' video')+").muted"),'M02_AUDIO_NOT_MUTED');
      await browser.evaluate("document.querySelector("+JSON.stringify(selector+' video')+").play()");
      await waitFor(()=>browser.evaluate("document.querySelector("+JSON.stringify(selector+' video')+").currentTime>0.6"),'M02_ACTUAL_PLAYBACK');
      await browser.logout('token');
    });
    // Real competing edit and old review: no stale reapproval after change.
    const old=row.revision;
    await call('PUT',path,st,{...details,title:'M02 Geänderte Fassung',revision:old});
    await call('HEAD',mediaPath(video,old),vt,undefined,404);
    row=await get();check(row.state==='draft'&&row.revision===old+1,'M02_EDIT_DID_NOT_INVALIDATE');
    await call('POST',path+'/review',at,{approved:true,reason:'reviewed',revision:old},404);
    await call('POST',path+'/submit',st,{revision:row.revision,rights:true,safety:true,sellerKind:'private'});row=await get();
    let pending,finished=false;
    await db.query('BEGIN');try{
      await db.query('SELECT pg_advisory_xact_lock($1)',[1851716090]);
      await db.query("UPDATE unikate_listings SET state='hidden',revision=revision+1,rights_withdrawn_at=now(),reviewed_at=now(),review_reason='owner_withdrawn' WHERE id=$1",[draft.id]);
      pending=response('POST',path+'/review',at,{approved:true,reason:'reviewed',revision:row.revision}).then(r=>{finished=true;return r;});
      await waitFor(async()=> (await db.query("SELECT count(*)::int AS n FROM pg_locks WHERE locktype='advisory' AND database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND classid=0 AND objid=1851716090 AND NOT granted")).rows[0].n>0,'M02_ADVISORY_WAIT',7000);
      check(!finished,'M02_STALE_REVIEW_NOT_SERIALIZED');await db.query('COMMIT');
    }catch(error){await db.query('ROLLBACK');if(pending)await pending.catch(()=>{});throw error;}
    check((await pending).status===409,'M02_CONCURRENT_REVIEW_BYPASSED_WITHDRAWAL');
    row=await get();await call('POST',path+'/review',at,{approved:true,reason:'reviewed',revision:row.revision},409);
    await call('HEAD',mediaPath(video,row.revision),at,undefined,404);
    await call('HEAD',mediaPath(video,row.revision),st,undefined,204);
    await call('PUT',path,st,{...details,revision:row.revision});row=await get();
    await call('POST',path+'/submit',st,{revision:row.revision,rights:true,safety:true,sellerKind:'private'});row=await get();
    await call('POST',path+'/review',at,{approved:true,reason:'reviewed',revision:row.revision});row=await get();
    // Owner withdraws the approved listing through actual UI/API semantics.
    await call('POST',path+'/withdraw',st,{revision:row.revision});row=await get();
    check(row.rightsWithdrawnAt&&row.state==='hidden'&&!(await call('GET','/unikate/catalog',vt)).listings.some(x=>x.id===draft.id),'M02_OWNER_WITHDRAWAL_LEAK');
    await call('DELETE',path+'/media/'+video.id+'?revision='+row.revision,st);row=await get();
    check(row.state==='hidden'&&row.media.length===1,'M02_REMOVE_RESURRECTED_RIGHTS');
    const exported=await collectReviewExport(db,seller.id),foreign=await collectReviewExport(db,viewer.id);
    check(exported.records.ownUnikateMedia.length===1&&foreign.records.ownUnikateMedia.length===0&&!('data' in exported.records.ownUnikateMedia[0]),'M02_MEDIA_EXPORT');
    check((await retentionInventory(db,new Date(Date.now()+60000))).counts.oldUnikateMedia>=1,'M02_MEDIA_RETENTION');
    check(JSON.stringify(await counters())===JSON.stringify(baseline),'M02_COMMERCE_MUTATION');
    console.log('PASS M02 actual PostgreSQL owner media and internal revision-bound review, real browser photo/portrait clip selection, oversize denial, admin preview/approval, muted playback, hidden/foreign denial, actual concurrent withdrawal, privacy and restore.');
  }finally{await rm(folder,{recursive:true,force:true});}
}
