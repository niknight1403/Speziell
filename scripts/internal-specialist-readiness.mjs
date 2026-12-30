// S23: isolated local/CI fixture only, after verified S21 and S22 controls.
import {randomUUID} from 'node:crypto';
import {mkdtemp,writeFile,rm,access} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {decode} from 'jpeg-js';
import {syntheticJpeg,attachFixtureMetadata} from './synthetic-jpeg.mjs';
import {withInternalBrowser,waitFor,check} from './internal-browser.mjs';
export async function testSpecialistReadiness({db,base,accounts,fakeAccount}){
  const owner=await fakeAccount('SPECIALIST'),customer=await fakeAccount('CUSTOMER');
  async function call(method,path,token,body,status=200){
    const res=await fetch(base+path,{method,headers:{...(token?{authorization:'Bearer '+token}:{}),...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
    check(res.status===status,'S23_HTTP_'+method+'_'+status+'_GOT_'+res.status);
    return res.json();
  }
  async function auth(a){return (await call('POST','/auth/login',null,{email:a.email,password:a.password})).token;}
  const [st,ct,foreignToken]=await Promise.all([owner,customer,accounts.find(a=>a.role==='SPECIALIST')].map(auth));
  const niche=(await db.query("SELECT id FROM niches WHERE slug='denkmalschutz'")).rows[0].id;
  const setup={companyName:'Fiktiver S23 Betrieb',postalCode:'52525',city:'Fiktiver Testort',latitude:51.06,longitude:6.1,serviceRadiusKm:30,nicheId:niche,methodSummary:'Nur Testdaten'};
  check(!(await call('GET','/specialist/readiness',st)).ready,'S23_MISSING_PROFILE_READY');
  const bad={...setup,nicheId:randomUUID()};
  await call('PUT','/specialist/profile',st,bad,404);
  // Actual browser profile form creates no placeholder and displays readiness.
  await withInternalBrowser(base,async browser=>{
    const {go,login,evaluate,logout,visible}=browser;
    await go('/');await login(owner);
    await waitFor(()=>visible('#specialist-readiness'),'S23_READINESS_UI_MISSING');
    check(await evaluate("document.getElementById('specialist-readiness').textContent.includes('Noch nicht bereit')"),'S23_WRONG_EMPTY_READINESS');
    await evaluate("(()=>{const f=document.querySelector('#view form');const d="+JSON.stringify(setup)+";for(const [k,v] of Object.entries(d)){f.elements[k].value=v;}f.querySelector('button').click();return true;})()");
    await waitFor(()=>evaluate("document.getElementById('msg').textContent.includes('Profil gespeichert')"),'S23_PROFILE_FORM_FAILED');
    await logout('token');
  });
  const result=await call('PUT','/specialist/profile',st,{...setup,portfolioTitle:'Legacy Platzhalter',portfolioImageKey:'referenz.jpg'});
  const sid=result.specialistId;
  const sn=(await db.query('SELECT id FROM specialist_niches WHERE specialist_id=$1 AND niche_id=$2',[sid,niche])).rows[0].id;
  check((await db.query('SELECT count(*)::int AS n FROM portfolio_items WHERE specialist_niche_id=$1',[sn])).rows[0].n===0,'S23_PLACEHOLDER_CREATED');
  await call('PUT','/showcase/profile',st,{tags:['denkmalschutz'],freeKm:20,eurPerKm:0});
  await call('GET','/specialist/readiness',ct,undefined,403);
  const own=()=>call('GET','/specialist/readiness',st);
  const inquiry=(await call('POST','/inquiries',ct,{nicheId:niche},201)).inquiryId;
  await call('POST','/inquiries/'+inquiry+'/details',ct,{tags:['denkmalschutz'],region:'heinsberg',description:'Rein synthetische S23-Testanfrage zur Referenzprüfung. Es gibt keine realen Kontakte oder Aufträge.',contactName:'Test Name',contactEmail:'test@example.invalid',contactPhone:'00000000'});
  const match=()=>call('POST','/inquiries/'+inquiry+'/match',ct,{customerLat:51.06,customerLon:6.1,limit:50});
  check((await match()).matchedCount===0,'S23_MATCH_WITHOUT_REFERENCE');
  async function upload(token,body,mime='image/jpeg',status=201){
    const res=await fetch(base+'/media',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':mime},body});
    check(res.status===status,'S23_UPLOAD_STATUS_'+status+'_GOT_'+res.status);
    return res.json();
  }
  await upload(st,Buffer.from([0xff,0xd8,0xff,0xda,0x00,0x02,0x01,0x02,0xff,0xd9]),'image/jpeg',400);
  const pdf=(await upload(st,Buffer.from('%PDF-1.7\nsynthetic'),'application/pdf')).fileKey;
  const key=(await upload(foreignToken,syntheticJpeg(11))).fileKey;
  const reference=(fileKey,token=st,status=200)=>call('PUT','/studio/portfolio',token,{nicheId:niche,title:'Synthetische Referenz',fileKey},status);
  await reference(key,st,400);
  await reference(pdf,st,400); // strict path extension before ownership
  const rawKey=randomUUID()+'.jpg';
  // Legacy direct row with even valid bytes has no upload validation proof.
  await db.query("INSERT INTO media_files (key,owner_user_id,mime,data) VALUES ($1,$2,'image/jpeg',$3)",[rawKey,owner.id,syntheticJpeg(12)]);
  await reference(rawKey,st,400);
  await db.query("INSERT INTO portfolio_items (specialist_niche_id,title,image_key) VALUES ($1,'Legacy fehlend','referenz.jpg'),($1,'Legacy fremd',$2),($1,'Legacy ohne Uploadbeweis',$3)",[sn,key,rawKey]);
  check(!(await own()).ready&&(await match()).matchedCount===0,'S23_LEGACY_OR_FOREIGN_MATCHED');
  console.log('PASS S23 no fabricated row, actual readiness denies missing, cross-owner, PDF, malformed JPEG and unvalidated legacy references.');
  const folder=await mkdtemp(join(tmpdir(),'speziell-s23-')),file=join(folder,'synthetic.jpg');
  try{
    await writeFile(file,attachFixtureMetadata(syntheticJpeg(13)),{mode:0o600});
    await withInternalBrowser(base,async browser=>{
      const {go,login,evaluate,logout,visible,setFixtureFile}=browser;
      await go('/studio');await login(owner);
      await waitFor(()=>visible('#reference-form'),'S23_REFERENCE_FORM_MISSING');
      check(await evaluate("document.querySelector('#reference-form select').value==="+JSON.stringify(niche)),'S23_NICHE_SELECTION_WRONG');
      await setFixtureFile('#reference-form input[type=file]',file);
      check(await evaluate("document.querySelector('#reference-form input[type=file]').files.length===1"),'S23_PICKER_FILE_MISSING');
      await evaluate("document.querySelector('#reference-form input:not([type=file])').value='Echtes synthetisches Foto';document.querySelector('#reference-form button').click()");
      await waitFor(()=>evaluate("document.getElementById('message').textContent.includes('Vorstellungsfoto gespeichert')"),'S23_REFERENCE_UPLOAD_UI_FAILED');
      check(await evaluate("document.getElementById('main').textContent.includes('Bereit für passende Anfragen')"),'S23_UI_READY_MISSING');
      await logout('studio-token');
    });
  }finally{await rm(folder,{recursive:true,force:true});try{await access(folder);throw Error('S23_FILE_CLEANUP_FAILED');}catch(e){if(e.code!=='ENOENT')throw e;}}
  const refs=(await db.query('SELECT image_key,jpeg_sha256 FROM validated_specialist_references WHERE specialist_niche_id=$1',[sn])).rows;
  check(refs.length===1&&refs[0].jpeg_sha256.length===64&&(await own()).ready,'S23_VALIDATED_REFERENCE_NOT_READY');
  const photo=refs[0].image_key;
  const ownMedia=await fetch(base+'/media/'+photo,{headers:{authorization:'Bearer '+st}});
  check(ownMedia.status===200,'S23_OWN_MEDIA_DENIED');
  const bytes=Buffer.from(await ownMedia.arrayBuffer());
  check(decode(bytes,{tolerantDecoding:false}).width===32&&!bytes.includes('GEHEIM')&&!bytes.includes('ANHANG'),'S23_JPEG_DECODE_OR_METADATA_FAILURE');
  for(const token of [null,ct,foreignToken]){
    const res=await fetch(base+'/media/'+photo,{headers:token?{authorization:'Bearer '+token}:{}});
    check(res.status===404,'S23_INTERNAL_REFERENCE_PUBLIC');
  }
  check((await fetch(base+'/specialists/'+sid+'/showcase')).status===404&&(await fetch(base+'/sitemap-spezialisten.xml')).status===404,'S23_PUBLIC_SHOWCASE_OPEN_WHILE_CLOSED');
  check((await call('GET','/legal/status')).publicSignupAllowed===false,'S23_PUBLIC_GATE_CHANGED');
  let found=await match();
  check(found.matchedCount===1&&found.matches[0].specialist_id===sid&&found.matches[0].portfolio_count===1,'S23_ACTUAL_REFERENCE_NOT_MATCHED');
  await reference(photo);
  check((await own()).niches[0].reference_count===1,'S23_DUPLICATE_KEY_COUNTED');
  const identical=syntheticJpeg(14);
  const key1=(await upload(st,identical)).fileKey,key2=(await upload(st,identical)).fileKey;
  check((await reference(key1)).added===true&&(await reference(key2)).added===false,'S23_DUPLICATE_UPLOAD_COUNTED');
  check((await own()).niches[0].reference_count===2,'S23_DISTINCT_PHOTO_COUNT_WRONG');
  // Exercise actual matching rules dynamically without deleting historical matches.
  await db.query('UPDATE specialist_profiles SET latitude=52,longitude=13 WHERE id=$1',[sid]);
  check((await match()).matchedCount===0,'S23_OUTSIDE_RADIUS_MATCHED');
  await db.query('UPDATE specialist_profiles SET latitude=51.06,longitude=6.1 WHERE id=$1',[sid]);
  await call('PUT','/showcase/profile',st,{tags:['mikrozement'],freeKm:20,eurPerKm:0});
  check((await match()).matchedCount===0,'S23_WRONG_TAG_MATCHED');
  await call('PUT','/showcase/profile',st,{tags:['denkmalschutz'],freeKm:20,eurPerKm:0});
  await db.query('UPDATE specialist_niches SET is_enabled=false WHERE id=$1',[sn]);
  check(!(await own()).ready&&(await match()).matchedCount===0,'S23_DISABLED_NICHE_MATCHED');
  await db.query('UPDATE specialist_niches SET is_enabled=true WHERE id=$1',[sn]);
  await db.query('UPDATE niches SET min_portfolio_items=3 WHERE id=$1',[niche]);
  check(!(await own()).ready&&(await match()).matchedCount===0,'S23_INSUFFICIENT_DISTINCT_REFERENCE_MATCHED');
  await db.query('UPDATE niches SET min_portfolio_items=1 WHERE id=$1',[niche]);
  found=await match();check(found.matchedCount===1&&found.matches[0].specialist_id===sid,'S23_MATCH_RECOVERY_FAILED');
  check((await db.query('SELECT count(*)::int AS n FROM portfolio_items WHERE specialist_niche_id=$1',[sn])).rows[0].n===5,'S23_LEGACY_ROWS_REMOVED');
  console.log('PASS S23 actual Chromium file picker, pixel-decoded owned JPEG and metadata removal; internal private media; matching correct niche/radius/tags/active/distinct references, legacy rows retained.');
}
