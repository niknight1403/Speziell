// Run only from the isolated PostgreSQL + Chromium fixture; no real media or accounts.
import {execFileSync} from 'node:child_process';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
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
    await call('GET','/craft/cards/'+photo.id+'/media',ct,undefined,404);
    await call('POST','/craft/cards/'+photo.id+'/review',st,{approved:true},403);
    check((await call('GET','/craft/cards?scope=feed',ct)).cards.length===0,'S31_PENDING_VISIBLE');
    const stored=await call('GET','/craft/cards/'+photo.id+'/media',st);
    check(stored[0]===255&&stored[1]===216&&!stored.includes('EXIF'),'S31_INVALID_JPEG');
    execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=size=128x96:rate=12','-t','1','-c:v','libx264','-threads','1','-metadata','comment=PRIVATE_FIXTURE',file],{timeout:10000});
    await withInternalBrowser(base,async b=>{
      await b.go('/studio');await b.login(specialist);await waitFor(()=>b.visible('#craft-submit'),'S31_STUDIO_FORM_MISSING');
      await b.setFixtureFile('#craft-submit input[type=file]',file);
      await b.evaluate("(()=>{const f=document.querySelector('#craft-submit');f.querySelector('select').value='bewegliche-boeden';f.querySelector('input:not([type=file]):not([type=checkbox])').value='S31 Synthetisches Bewegungsvideo';f.querySelector('textarea').value='Rein synthetische animierte Prüfaufnahme ohne echte Personen oder Aufträge.';f.querySelector('input[type=checkbox]').checked=true;f.querySelector('button').click();return true;})()");
      await waitFor(()=>b.evaluate("document.getElementById('message').textContent.includes('Meisterstück eingereicht')"),'S31_VIDEO_UPLOAD_UI_FAILED',30000);
      await b.logout('studio-token');
    });
    const video=(await db.query("SELECT id,data,mime FROM craft_cards WHERE title='S31 Synthetisches Bewegungsvideo'")).rows[0];
    check(video?.mime==='video/mp4'&&!video.data.includes('PRIVATE_FIXTURE'),'S31_VIDEO_METADATA_NOT_CLEAN');
    const cleaned=join(folder,'clean.mp4');await writeFile(cleaned,video.data,{mode:0o600});
    const probe=JSON.parse(execFileSync('ffprobe',['-v','error','-show_streams','-show_format','-of','json',cleaned],{encoding:'utf8'}));
    check(probe.streams.length===1&&probe.streams[0].codec_name==='h264'&&Number(probe.format.duration)>0,'S31_VIDEO_NOT_DECODABLE');
    await call('GET','/craft/cards/'+video.id+'/media',ct,undefined,404);
    await call('POST','/craft/cards/'+photo.id+'/review',at,{approved:true});
    await call('POST','/craft/cards/'+video.id+'/review',at,{approved:true});
    const feed=await call('GET','/craft/cards?scope=feed&category=bewegliche-boeden',ct);
    check(feed.cards.length===1&&feed.cards[0].id===video.id&&!('data' in feed.cards[0]),'S31_FILTER_OR_MEDIA_LEAK');
    await withInternalBrowser(base,async b=>{
      await b.go('/');await b.login(customer);
      await waitFor(()=>b.evaluate("Array.from(document.querySelectorAll('button')).some(x=>x.textContent.trim()==='Meisterstücke ansehen')"),'S31_FEED_ENTRY_MISSING');
      await b.evaluate("Array.from(document.querySelectorAll('button')).find(x=>x.textContent.trim()==='Meisterstücke ansehen').click()");
      await waitFor(()=>b.evaluate("document.querySelectorAll('.craft-card').length===2"),'S31_CARD_RENDER_MISSING');
      await b.evaluate("Array.from(document.querySelectorAll('.craft-card button')).find(x=>x.textContent.includes('Video ansehen')).click()");
      await waitFor(()=>b.evaluate("document.querySelector('.craft-card video')?.videoWidth>0"),'S31_VIDEO_METADATA_UI_FAILED',20000);
      await b.evaluate("Array.from(document.querySelectorAll('.craft-card button')).find(x=>x.textContent.includes('Foto ansehen')).click()");
      await waitFor(()=>b.evaluate("document.querySelector('.craft-card img')?.naturalWidth>0"),'S31_IMAGE_UI_FAILED');
      for(const size of [[320,844],[390,844],[844,390]]){await b.reflow(...size);check(await b.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),'S31_MOBILE_OVERFLOW');}
      await b.logout('token');
    });
    await call('POST','/craft/cards/'+video.id+'/review',at,{approved:false});
    await call('GET','/craft/cards/'+video.id+'/media',ct,undefined,404);
    check((await call('GET','/craft/cards?scope=feed',ct)).cards.length===1,'S31_WITHDRAW_NOT_VISIBLE');
    await call('DELETE','/craft/cards/'+photo.id,ct,undefined,403);
    await call('DELETE','/craft/cards/'+photo.id,st);
    await call('GET','/craft/cards/'+photo.id+'/media',ct,undefined,404);
    check((await db.query('SELECT count(*)::int AS n FROM craft_cards WHERE id=$1',[photo.id])).rows[0].n===0,'S31_DELETE_NOT_PERSISTED');
    const old=await retentionInventory(db,new Date(Date.now()+60_000));
    check(old.readOnly&&old.counts.oldCraftCards===1,'S31_RETENTION_INVENTORY_MISSING');
    const own=(await collectReviewExport(db,specialist.id)).records.ownCraftCards;
    check(own.length===1&&own[0].id===video.id&&own[0].mime==='video/mp4'&&!('data' in own[0]),'S31_PRIVATE_EXPORT_NOT_METADATA_ONLY');
    // Leave the hidden synthetic clip in the isolated DB for actual backup/restore.
    console.log('PASS S31 real PostgreSQL photo and MP4, browser Studio upload & customer decode, internal admin approval and withdrawal, filters, privacy, dedupe, deletion and responsive viewport.');
  }finally{await rm(folder,{recursive:true,force:true});}
}
