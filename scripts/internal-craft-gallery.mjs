import {reviewSnapshot} from './internal-craft-review-requests.mjs';
// Run only from the isolated PostgreSQL + Chromium fixture; no real media or accounts.
import {execFileSync} from 'node:child_process';
import {mkdtemp,readFile,rm,writeFile,stat} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {collectReviewExport,retentionInventory} from '../dist/privacy/requests.js';
import {syntheticJpeg,attachFixtureMetadata} from './synthetic-jpeg.mjs';
import {withInternalBrowser,waitFor,check} from './internal-browser.mjs';
export async function testCraftGallery({db,base,accounts}){
  const specialist=accounts.find(a=>a.role==='SPECIALIST'),customer=accounts.find(a=>a.role==='CUSTOMER'),admin=accounts.find(a=>a.role==='ADMIN');
  const token=async a=>{
    const r=await fetch(base+'/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:a.email,password:a.password})});
    check(r.status===200,'S31_LOGIN_FAILED');return (await r.json()).token;
  };
  const [st,ct,at]=await Promise.all([token(specialist),token(customer),token(admin)]);
  async function call(method,path,t,body,status=200){
    body=await reviewSnapshot(db,path,body);
    const r=await fetch(base+path,{method,headers:{...(t?{authorization:'Bearer '+t}:{}),...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
    check(r.status===status,'S31_HTTP_'+status+'_GOT_'+r.status);
    check(r.headers.get('cache-control')==='private, no-store','S31_CACHE_HEADER_MISSING');
    return r.headers.get('content-type')?.includes('application/json')?r.json():Buffer.from(await r.arrayBuffer());
  }
  const folder=await mkdtemp(join(tmpdir(),'speziell-s31-')),file=join(folder,'synthetic.mp4');
  const title='S31 Synthetisches Handwerksfoto';
  try{
    await call('GET','/craft/cards',null,undefined,401);
    await call('GET','/craft/cards?scope=review',ct,undefined,403);
    const sample={category:'fugenlos-stein-marmor',title,description:'Nur synthetische technische Arbeitsprobe. Keine echte Kundeninformation.',mime:'image/jpeg',base64:attachFixtureMetadata(syntheticJpeg(31)).toString('base64'),rights:true};
    await call('POST','/craft/cards',ct,sample,403);
    await call('POST','/craft/cards',st,{...sample,rights:false},400);
    await call('POST','/craft/cards',st,{...sample,base64:Buffer.from('not a photo').toString('base64')},400);
    const photo=await call('POST','/craft/cards',st,sample,201);
    check(photo.status==='pending','S31_NOT_PENDING');
    await call('POST','/craft/cards',st,sample,409);
    await call('GET','/craft/cards/'+photo.id+'/media?revision='+photo.revision,ct,undefined,404);
    await call('POST','/craft/cards/'+photo.id+'/review',st,{approved:true,revision:photo.revision},403);
    check((await call('GET','/craft/cards?scope=feed',ct)).cards.length===0,'S31_PENDING_VISIBLE');
    const stored=await call('GET','/craft/cards/'+photo.id+'/media?revision='+photo.revision,st);
    check(stored[0]===255&&stored[1]===216&&!stored.includes('EXIF'),'S31_INVALID_JPEG');
    const large=join(folder,'oversize.mp4'),long=join(folder,'overlength.mp4'),preview=join(folder,'preview.jpg');
    const encode=(path,size,seconds,quality='25')=>execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=size='+size+':rate=30','-t',seconds,'-c:v','libx264','-preset','ultrafast','-crf',quality,'-threads','1','-metadata','comment=PRIVATE_FIXTURE',path],{timeout:20000});
    encode(file,'360x640','2.5');encode(large,'720x1280','5','0');encode(long,'128x228','13');await writeFile(preview,syntheticJpeg(33),{mode:0o600});
    check((await stat(large)).size>4*1024*1024,'S33_OVERSIZE_FIXTURE_TOO_SMALL');
    check((await stat(file)).size<4*1024*1024,'S33_PORTRAIT_FIXTURE_TOO_LARGE');
    await withInternalBrowser(base,async b=>{
      await b.go('/studio');await b.login(specialist);await waitFor(()=>b.visible('#craft-submit'),'S31_STUDIO_FORM_MISSING');
      await b.evaluate("(()=>{const f=document.querySelector('#craft-submit');f.querySelector('select').value='bewegliche-boeden';f.querySelector('input:not([type=file]):not([type=checkbox])').value='S31 Synthetisches Bewegungsvideo';f.querySelector('textarea').value='Rein synthetische animierte Prüfaufnahme ohne echte Personen oder Aufträge.';f.querySelector('input[type=checkbox]').checked=true;return true;})()");
      const selector='#craft-submit input[type=file]', phase=p=>b.evaluate("document.querySelector('#craft-media-status').dataset.phase==="+JSON.stringify(p));
      const draftPreserved=()=>b.evaluate("document.querySelector('#craft-submit input:not([type=file]):not([type=checkbox])').value==='S31 Synthetisches Bewegungsvideo'&&document.querySelector('#craft-submit textarea').value.includes('synthetische')&&document.querySelector('#craft-submit input[type=checkbox]').checked");
      const before=b.craftTraffic().posts;
      await b.setFixtureFile(selector,large);await waitFor(()=>phase('error'),'S33_OVERSIZE_NOT_REJECTED');
      check(await b.evaluate("document.querySelector('#craft-media-status').textContent.includes('4 MB')"),'S33_SIZE_GUIDANCE_MISSING');
      await b.evaluate("document.querySelector('#craft-submit button[type=submit]').click()");
      check(b.craftTraffic().posts===before&&await draftPreserved(),'S33_OVERSIZE_UPLOADED_OR_DRAFT_LOST');
      await b.setFixtureFile(selector,long);await waitFor(()=>phase('error'),'S33_OVERLENGTH_NOT_REJECTED');
      check(await b.evaluate("document.querySelector('#craft-media-status').textContent.includes('12 Sekunden')"),'S33_TRIM_GUIDANCE_MISSING');
      await b.evaluate("document.querySelector('#craft-submit button[type=submit]').click()");
      check(b.craftTraffic().posts===before&&await draftPreserved(),'S33_OVERLENGTH_UPLOADED_OR_DRAFT_LOST');
      await b.setFixtureFile(selector,preview);await waitFor(()=>phase('ready'),'S33_LOCAL_JPEG_PREVIEW_MISSING');
      check(await b.evaluate("document.querySelector('.craft-draft-preview img')?.naturalWidth>0"),'S33_JPEG_NOT_DECODED');
      await b.evaluate("document.querySelector('.craft-draft button').click()");
      check(await b.evaluate("!document.querySelector('#craft-submit input[type=file]').files.length&&!document.querySelector('.craft-draft-preview img')")&&await draftPreserved(),'S33_CANCEL_LOST_DRAFT');
      await b.setFixtureFile(selector,file);await waitFor(()=>phase('ready'),'S33_LOCAL_MP4_PREVIEW_MISSING');
      check(await b.evaluate("(()=>{const v=document.querySelector('.craft-draft-preview video');return v.muted&&v.playsInline&&v.videoHeight>v.videoWidth&&v.duration<=12})()"),'S33_INVALID_PORTRAIT_PREVIEW');
      check(b.craftTraffic().posts===before,'S33_PREVIEW_TRIGGERED_UPLOAD');
      // Actual disconnected transfer fails, then retry retains the same draft.
      await b.offline(true);await b.evaluate("document.querySelector('#craft-submit button[type=submit]').click()");
      await waitFor(()=>phase('error'),'S33_OFFLINE_ERROR_MISSING');
      check(await draftPreserved()&&await b.evaluate("document.querySelector('#craft-submit input[type=file]').files.length===1&&!document.querySelector('.craft-draft-preview video')"),'S33_OFFLINE_LOST_DRAFT_OR_DECODER_NOT_RELEASED');
      await b.offline(false);await b.evaluate("document.querySelector('#craft-submit button[type=submit]').click()");
      await waitFor(()=>b.evaluate("document.getElementById('message').textContent.includes('Meisterstück eingereicht')"),'S31_VIDEO_UPLOAD_UI_FAILED',30000);
      await b.logout('studio-token');
    });
    console.log('PASS S33 local portrait MP4/JPEG preview, oversized and overlength rejection before POST, cancel keeps draft, actual offline error and successful retry.');
    const video=(await db.query("SELECT id,data,mime,revision FROM craft_cards WHERE title='S31 Synthetisches Bewegungsvideo'")).rows[0];
    check(video?.mime==='video/mp4'&&!video.data.includes('PRIVATE_FIXTURE'),'S31_VIDEO_METADATA_NOT_CLEAN');
    const cleaned=join(folder,'clean.mp4');await writeFile(cleaned,video.data,{mode:0o600});
    const probe=JSON.parse(execFileSync('ffprobe',['-v','error','-show_streams','-show_format','-of','json',cleaned],{encoding:'utf8'}));
    check(probe.streams.length===1&&probe.streams[0].codec_name==='h264'&&Number(probe.format.duration)>0,'S31_VIDEO_NOT_DECODABLE');
    await call('GET','/craft/cards/'+video.id+'/media?revision='+video.revision,ct,undefined,404);
    await call('POST','/craft/cards/'+photo.id+'/review',at,{approved:true,revision:photo.revision});
    await call('POST','/craft/cards/'+video.id+'/review',at,{approved:true,revision:video.revision});
    const feed=await call('GET','/craft/cards?scope=feed&category=bewegliche-boeden',ct);
    check(feed.cards.length===1&&feed.cards[0].id===video.id&&!('data' in feed.cards[0]),'S31_FILTER_OR_MEDIA_LEAK');
    await withInternalBrowser(base,async b=>{
      await b.go('/');await b.login(customer);
      await waitFor(()=>b.evaluate("Array.from(document.querySelectorAll('button')).some(x=>x.textContent.trim()==='Meisterstücke ansehen')"),'S31_FEED_ENTRY_MISSING');
      await b.evaluate("Array.from(document.querySelectorAll('button')).find(x=>x.textContent.trim()==='Meisterstücke ansehen').click()");
      await waitFor(()=>b.evaluate("document.querySelectorAll('.craft-card').length===2"),'S31_CARD_RENDER_MISSING');
      check(b.craftTraffic().mediaGets===0,'S33_EAGER_MEDIA_DOWNLOAD');
      await b.evaluate("Array.from(document.querySelectorAll('.craft-card button')).find(x=>x.textContent.includes('Video ansehen')).click()");
      await waitFor(()=>b.evaluate("document.querySelector('.craft-card video')?.videoWidth>0"),'S31_VIDEO_METADATA_UI_FAILED',20000);
      check(await b.evaluate("(()=>{const v=document.querySelector('.craft-card video');return v.muted&&v.playsInline&&v.videoHeight>v.videoWidth})()"),'S33_CUSTOMER_VIDEO_NOT_PORTRAIT_MUTED');
      // Playback advances in the real Chromium decoder and visibly changes pixels.
      const frame=await b.evaluate("(async()=>{const v=document.querySelector('.craft-card video');await v.play();const c=document.createElement('canvas');c.width=32;c.height=32;const x=c.getContext('2d');x.drawImage(v,0,0,32,32);return Array.from(x.getImageData(0,0,32,32).data)})()");
      await waitFor(()=>b.evaluate("document.querySelector('.craft-card video').currentTime>0.6"),'S33_ACTUAL_PLAYBACK_NOT_ADVANCING');
      const next=await b.evaluate("(()=>{const v=document.querySelector('.craft-card video'),c=document.createElement('canvas');c.width=32;c.height=32;const x=c.getContext('2d');x.drawImage(v,0,0,32,32);v.pause();return Array.from(x.getImageData(0,0,32,32).data)})()");
      check(frame.some((v,i)=>Math.abs(v-next[i])>20),'S33_VIDEO_FRAMES_NOT_MOVING');
      await b.evaluate("Array.from(document.querySelectorAll('.craft-card button')).find(x=>x.textContent.includes('Foto ansehen')).click()");
      await waitFor(()=>b.evaluate("document.querySelector('.craft-card img')?.naturalWidth>0"),'S31_IMAGE_UI_FAILED');
      for(const size of [[320,844],[390,844],[844,390]]){await b.reflow(...size);check(await b.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),'S31_MOBILE_OVERFLOW');}
      await b.logout('token');
    });
    console.log('PASS S33 actual muted customer portrait playback, advancing time and changed decoded pixels; no eager download.');
    await call('POST','/craft/cards/'+video.id+'/review',at,{approved:false,revision:video.revision});
    await call('GET','/craft/cards/'+video.id+'/media?revision='+video.revision,ct,undefined,404);
    check((await call('GET','/craft/cards?scope=feed',ct)).cards.length===1,'S31_WITHDRAW_NOT_VISIBLE');
    await call('DELETE','/craft/cards/'+photo.id,ct,undefined,403);
    await call('DELETE','/craft/cards/'+photo.id,st);
    await call('GET','/craft/cards/'+photo.id+'/media?revision='+photo.revision,ct,undefined,404);
    check((await db.query('SELECT count(*)::int AS n FROM craft_cards WHERE id=$1',[photo.id])).rows[0].n===0,'S31_DELETE_NOT_PERSISTED');
    const old=await retentionInventory(db,new Date(Date.now()+60_000));
    check(old.readOnly&&old.counts.oldCraftCards===1,'S31_RETENTION_INVENTORY_MISSING');
    const own=(await collectReviewExport(db,specialist.id)).records.ownCraftCards;
    check(own.length===1&&own[0].id===video.id&&own[0].mime==='video/mp4'&&!('data' in own[0]),'S31_PRIVATE_EXPORT_NOT_METADATA_ONLY');
    // Leave the hidden synthetic clip in the isolated DB for actual backup/restore.
    console.log('PASS S31 real PostgreSQL photo and MP4, browser Studio upload & customer decode, internal admin approval and withdrawal, filters, privacy, dedupe, deletion and responsive viewport.');
  }finally{await rm(folder,{recursive:true,force:true});}
}
