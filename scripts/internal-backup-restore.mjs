// S29: local disposable PostgreSQL 16 custom archive only. Never invoke on production.
import pg from 'pg';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {mkdtemp,chmod,writeFile,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {internalTarget,isolatedDsn,schemaIdentifier,assertDedicatedEmptyDb,assertSchemaConnection,InternalFixtureError} from './internal-fixture-guard.mjs';
import {withInternalBrowser,waitFor,check} from './internal-browser.mjs';
import {assertExactRelationInventory} from '../dist/db/schemaInventory.js';
import {compareRestoreStructures} from '../dist/db/restoreSchemaComparison.js';
import {assertRestoreArchiveDigest} from '../dist/db/restoreArchiveIntegrity.js';
import {assertPrivateRestoreArchive,assertPrivateRestoreDirectory,removePrivateRestoreDirectory} from '../dist/db/restoreTempArtifacts.js';
import {canonicalJson} from '../dist/pilot/evidence.js';
import {tokenDigest} from '../dist/auth/auth.js';

const sha=value=>createHash('sha256').update(value).digest('hex');
const MAX_ARCHIVE=32*1024*1024;
const MAX_ROWS=10000;
const GPS_CANARY=Buffer.from(['GPS','GEHEIM'].join('-'),'latin1');
const idPattern=/^[0-9a-f]{64}$/;
function deny(code){throw new InternalFixtureError(code);}
export function backupTargetPair(env,source){
  const verified=internalTarget(env);
  if(!source||source.adminDsn!==verified.adminDsn||source.database!==verified.database||source.schema!==verified.schema)deny('S29_SOURCE_IDENTITY_MISMATCH');
  const restore=internalTarget({SPEZIELL_INTERNAL_TEST:env.SPEZIELL_INTERNAL_TEST,
    SPEZIELL_INTERNAL_TEST_DATABASE_URL:env.SPEZIELL_INTERNAL_TEST_RESTORE_DATABASE_URL,
    SPEZIELL_INTERNAL_TEST_SCHEMA:source.schema});
  const sourceId=env.SPEZIELL_INTERNAL_TEST_SOURCE_CONTAINER_ID,restoreId=env.SPEZIELL_INTERNAL_TEST_RESTORE_CONTAINER_ID,marker=env.SPEZIELL_INTERNAL_TEST_DOCKER_MARKER;
  if(typeof sourceId!=='string'||typeof restoreId!=='string'||!idPattern.test(sourceId)||!idPattern.test(restoreId)||
     typeof marker!=='string'||! /^[0-9a-f]{20}$/.test(marker))deny('S29_OWNED_CONTAINER_IDS_REQUIRED');
  if(sourceId===restoreId||source.database===restore.database||new URL(source.adminDsn).port===new URL(restore.adminDsn).port)deny('S29_RESTORE_MUST_BE_DISTINCT');
  return {source,restore,sourceId,restoreId,marker};
}
function docker(args,{input,max=MAX_ARCHIVE}={}){
  // Exact local Unix socket and only the redacted allowlisted process environment.
  const env=Object.fromEntries(['PATH','HOME','TMPDIR','LANG','LC_ALL'].filter(x=>process.env[x]).map(x=>[x,process.env[x]]));
  return new Promise((resolve,reject)=>{
    const child=spawn('docker',['--host','unix:///var/run/docker.sock',...args],{env,stdio:['pipe','pipe','ignore']});
    const chunks=[];let bytes=0,failed=false,finished=false;
    const finish=(error,result)=>{if(finished)return;finished=true;clearTimeout(timer);error?reject(new Error(error)):resolve(result);};
    const timer=setTimeout(()=>{failed=true;child.kill('SIGKILL');finish('S29_DOCKER_COMMAND_TIMEOUT');},60000);
    child.stdout.on('data',chunk=>{
      bytes+=chunk.length;
      if(bytes>max){failed=true;child.kill('SIGKILL');finish('S29_ARCHIVE_SIZE_LIMIT');return;}
      chunks.push(chunk);
    });
    child.stdin.on('error',()=>{failed=true;child.kill('SIGKILL');});
    child.once('error',()=>finish('S29_DOCKER_COMMAND_START_FAILED'));
    child.once('close',code=>failed||code!==0?finish('S29_DOCKER_COMMAND_FAILED'):finish(null,Buffer.concat(chunks)));
    child.stdin.end(input);
  });
}
async function binding(target,id,marker,kind){
  const actual=(await docker(['inspect','--format','{{.Id}}|{{.Name}}|{{index .Config.Labels "io.speziell.fixture"}}|{{index .Config.Labels "io.speziell.fixture.role"}}|{{.State.Running}}',id],{max:4096})).toString().trim();
  const expectedName='/speziell-internal-'+(kind==='restore'?'restore-':'')+marker;
  check(actual===[id,expectedName,marker,kind,'true'].join('|'),'S29_DOCKER_OWNERSHIP_MISMATCH');
  const mapping=(await docker(['port',id,'5432/tcp'],{max:4096})).toString().trim();
  check(mapping==='127.0.0.1:'+new URL(target.adminDsn).port,'S29_DOCKER_LOOPBACK_BINDING_MISMATCH');
}
const connect=dsn=>new pg.Client({connectionString:dsn,connectionTimeoutMillis:5000,statement_timeout:20000});
const ident=name=>{if(typeof name!=='string'||! /^[a-z][a-z0-9_]{0,62}$/.test(name))deny('S29_UNSAFE_DB_IDENTIFIER');return '"'+name+'"';};
async function readRelationInventory(client,target){
  await assertSchemaConnection(client,target);
  return (await client.query("SELECT c.relkind::text AS kind,c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=current_schema() AND c.relkind IN ('r','p','v','m','S','f','i','I') ORDER BY c.relkind::text COLLATE \"C\",c.relname::text COLLATE \"C\""))
    .rows.map(row=>`${row.kind}:${row.name}`);
}
const known=['internal_fixture_run','schema_migrations','users','niches','specialist_profiles','specialist_niches','portfolio_items','inquiries','inquiry_details',
  'inquiry_matches','inquiry_contact_consents','inquiry_messages','inquiry_message_read_markers','media_files','credit_ledger','lead_unlocks',
  'billing_events','speziell_pilot','pilot_candidates','pilot_audit','pilot_inquiries','revoked_sessions'];
async function hashDatabase(client,target){
  const relations=await readRelationInventory(client,target);
  await client.query("SET TIME ZONE 'UTC'");await client.query("SET bytea_output='hex'");
  const tables=(await client.query("SELECT tablename FROM pg_tables WHERE schemaname=current_schema() ORDER BY tablename::text COLLATE \"C\"")).rows.map(r=>r.tablename);
  check(known.every(t=>tables.includes(t)),'S29_REQUIRED_TABLE_MISSING');
  const data={};let totalBytes=0;
  for(const name of tables){
    const rows=(await client.query('SELECT to_jsonb(t)::text AS row FROM '+ident(name)+' t ORDER BY to_jsonb(t)::text COLLATE "C" LIMIT $1',[MAX_ROWS+1])).rows;
    check(rows.length<=MAX_ROWS,'S29_ROW_LIMIT');
    const h=createHash('sha256');
    for(const row of rows){
      const bytes=Buffer.from(row.row,'utf8');totalBytes+=bytes.length;
      check(totalBytes<=MAX_ARCHIVE,'S29_FINGERPRINT_SIZE_LIMIT');
      h.update(String(bytes.length)+':');h.update(bytes);
    }
    data[name]={count:rows.length,sha256:h.digest('hex')};
  }
  // Evaluate the real restored view rows too, not just their deparsed SQL.
  const viewNames=(await client.query("SELECT viewname FROM pg_views WHERE schemaname=current_schema() ORDER BY viewname::text COLLATE \"C\"")).rows.map(r=>r.viewname);
  check(viewNames.includes('validated_specialist_references')&&viewNames.includes('specialist_niche_readiness'),'S29_REQUIRED_VIEW_MISSING');
  const views={};
  for(const name of viewNames){
    const rows=(await client.query('SELECT to_jsonb(v)::text AS row FROM '+ident(name)+' v ORDER BY to_jsonb(v)::text COLLATE "C" LIMIT $1',[MAX_ROWS+1])).rows;
    check(rows.length<=MAX_ROWS,'S29_VIEW_ROW_LIMIT');
    const h=createHash('sha256');for(const r of rows){const bytes=Buffer.from(r.row,'utf8');totalBytes+=bytes.length;check(totalBytes<=MAX_ARCHIVE,'S29_FINGERPRINT_SIZE_LIMIT');h.update(bytes.length+':');h.update(bytes);}
    views[name]={count:rows.length,sha256:h.digest('hex')};
  }
  const sequences=(await client.query("SELECT relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=current_schema() AND c.relkind='S' ORDER BY relname::text COLLATE \"C\"")).rows;
  const seq={};for(const row of sequences)seq[row.relname]=(await client.query('SELECT last_value::text,is_called FROM '+ident(row.relname))).rows[0];
  const structure=(await client.query(`SELECT kind,key,definition FROM (
    SELECT 'column' AS kind,c.relname||'.'||a.attname AS key,format_type(a.atttypid,a.atttypmod)||'|'||a.attnotnull::text||'|'||COALESCE(pg_get_expr(d.adbin,d.adrelid),'') AS definition
    FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace
    LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
    WHERE n.nspname=current_schema() AND c.relkind IN ('r','p','v') AND a.attnum>0 AND NOT a.attisdropped
    UNION ALL SELECT 'constraint',c.relname||'.'||k.conname,pg_get_constraintdef(k.oid,true)
    FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=current_schema()
    UNION ALL SELECT 'index',indexname,indexdef FROM pg_indexes WHERE schemaname=current_schema()
    UNION ALL SELECT 'view',viewname,definition FROM pg_views WHERE schemaname=current_schema()
    UNION ALL SELECT 'function',p.proname||'('||pg_get_function_identity_arguments(p.oid)||')',pg_get_functiondef(p.oid)
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname=current_schema() AND p.prokind='f'
    UNION ALL SELECT 'trigger',c.relname||'.'||t.tgname,pg_get_triggerdef(t.oid,true)
    FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname=current_schema() AND NOT t.tgisinternal
  ) defs ORDER BY kind COLLATE "C",key COLLATE "C",definition COLLATE "C"`)).rows;
  const images=(await client.query("SELECT key,data,jpeg_sha256 FROM media_files WHERE jpeg_sha256 IS NOT NULL ORDER BY key COLLATE \"C\"")).rows;
  check(images.length>0&&images.every(x=>Buffer.isBuffer(x.data)&&sha(x.data)===x.jpeg_sha256&&!x.data.includes(GPS_CANARY)),'S127_MEDIA_BYTES_HASH_OR_GPS_CANARY_INVALID');
  const imageHashes=images.map(x=>({key:x.key,bytes:x.data.length,sha256:sha(x.data)}));
  const manifest={relations,tables:data,views,sequences:seq,structureSha256:sha(canonicalJson(structure)),imageSha256:sha(canonicalJson(imageHashes)),imageCount:images.length};
  return {manifest,structure,relations,digest:sha(canonicalJson(manifest)),rows:Object.values(data).reduce((n,t)=>n+t.count,0),tableCount:tables.length};
}
function compareDatabases(source,restored){
  assertExactRelationInventory(source.relations,restored.relations);
  const left=source.manifest,right=restored.manifest;
  const {structureSha256:ls,...ld}=left,{structureSha256:rs,...rd}=right;
  if(canonicalJson(ld)!==canonicalJson(rd)){
    const differing=Object.keys(left.tables).filter(k=>canonicalJson(left.tables[k])!==canonicalJson(right.tables[k]??null));
    const category=differing.length?'TABLE_'+differing[0].toUpperCase():left.imageSha256!==right.imageSha256?'IMAGE':canonicalJson(left.views)!==canonicalJson(right.views)?'VIEW_ROWS':'SEQUENCE_OR_MANIFEST';
    throw new Error('S29_FINGERPRINT_MISMATCH_'+category);
  }
  if(ls===rs)return source.digest;
  const comparison=compareRestoreStructures(source.structure,restored.structure);
  if(comparison.acceptedNormalization!=='specialist_niche_readiness_associative_and'){
    const differences=comparison.differences.map(({kind,key,status})=>({kind,key:key.replace(/[^a-zA-Z0-9_ :(),.-]/g,'?'),status}));
    console.log(`S123 RESTORE STRUCTURE DIFFERENCES ${JSON.stringify(differences)}`);
    throw new Error('S29_FINGERPRINT_MISMATCH_STRUCTURE');
  }
  const l=new Map(source.structure.map(x=>[x.kind+':'+x.key,x.definition]));
  const r=new Map(restored.structure.map(x=>[x.kind+':'+x.key,x.definition]));
  const viewKey='view:specialist_niche_readiness';
  // Both manifests have identical view values and output-column fingerprints.
  // Choose the shorter (constant associative) representation for the single
  // proven PostgreSQL deparse/reparse difference. All other definitions exact.
  const canonical=source.structure.map(x=>x.kind+':'+x.key===viewKey?{...x,definition:l.get(viewKey).length<r.get(viewKey).length?l.get(viewKey):r.get(viewKey)}:x);
  console.log('PASS S29 exact schema definitions except one proven associative AND deparse grouping; view rows and output columns exact.');
  return sha(canonicalJson({...left,structureSha256:sha(canonicalJson(canonical))}));
}
async function verifyArchive(file,expected,folder){
  const size=await assertPrivateRestoreArchive(file,folder,tmpdir(),MAX_ARCHIVE);
  const bytes=await readFile(file);
  check(bytes.length===size,'S29_ARCHIVE_SHA_MISMATCH');
  return assertRestoreArchiveDigest(bytes,expected); // same verified bytes go straight to pg_restore; no time-of-check path swap.
}
async function reject(expected,fn){
  let blocked=false;
  try{await fn();}catch(e){blocked=e?.code===expected||e?.message===expected;}
  check(blocked,'S29_EXPECTED_REFUSAL_NOT_OBSERVED');
}

export async function testBackupRestore({db,target,marker,accounts,profile,sessionProof,startRestored,migrateRestored}){
  const pair=backupTargetPair(process.env,target);
  let targetAdmin,restoredDb,restoredServer,folder,ownedSchema=false,sourceBefore;
  let failure=null,phase='GUARDS';
  try{
    // Reject non-local or same-source destination before a network operation.
    const unsafe=new URL(pair.restore.adminDsn);unsafe.hostname='example.invalid';
    await reject('UNSAFE_INTERNAL_TEST_DSN',()=>backupTargetPair({...process.env,SPEZIELL_INTERNAL_TEST_RESTORE_DATABASE_URL:unsafe.href},target));
    await reject('S29_RESTORE_MUST_BE_DISTINCT',()=>backupTargetPair({...process.env,SPEZIELL_INTERNAL_TEST_RESTORE_DATABASE_URL:target.adminDsn},target));
    await reject('S29_RESTORE_MUST_BE_DISTINCT',()=>backupTargetPair({...process.env,SPEZIELL_INTERNAL_TEST_RESTORE_CONTAINER_ID:pair.sourceId},target));
    const readinessKey='specialist_niche_readiness';
    const readinessExpected={kind:'view',key:readinessKey,definition:'SELECT x AS enabled, ((a AND b) AND c) AS profile_valid'};
    const readinessActual={...readinessExpected,definition:'SELECT x AS enabled, (a AND b AND c) AS profile_valid'};
    const normalized=compareRestoreStructures([readinessExpected],[readinessActual]);
    const orChanged=compareRestoreStructures([{...readinessExpected,definition:'SELECT x AS enabled, ((a OR b) AND c) AS profile_valid'}],[{...readinessActual,definition:'SELECT x AS enabled, (a OR b AND c) AS profile_valid'}]);
    const otherView=compareRestoreStructures([{...readinessExpected,key:'other_view'}],[{...readinessActual,key:'other_view'}]);
    const extraDrift=compareRestoreStructures([readinessExpected,{kind:'constraint',key:'users.users_email_key',definition:'UNIQUE (email)'}],[readinessActual,{kind:'constraint',key:'users.users_email_key',definition:'UNIQUE (lower(email))'}]);
    check(normalized.acceptedNormalization==='specialist_niche_readiness_associative_and'&&orChanged.acceptedNormalization===null&&
      otherView.acceptedNormalization===null&&extraDrift.acceptedNormalization===null,'S123_AND_NORMALIZATION_CONTROL_FAILED');
    await binding(target,pair.sourceId,pair.marker,'source');await binding(pair.restore,pair.restoreId,pair.marker,'restore');
    await reject('S29_DOCKER_OWNERSHIP_MISMATCH',()=>binding(pair.restore,pair.sourceId,pair.marker,'restore'));
    await assertSchemaConnection(db,target);
    const originalMarker=(await db.query('SELECT run_id::text FROM internal_fixture_run')).rows;
    check(originalMarker.length===1&&originalMarker[0].run_id===marker,'S29_SOURCE_MARKER_MISMATCH');
    targetAdmin=connect(pair.restore.adminDsn);await targetAdmin.connect();
    await assertDedicatedEmptyDb(targetAdmin,pair.restore);
    // Keep an existing sentinel visible through refusal; rollback only removes this test's own probe.
    await targetAdmin.query('BEGIN');
    try{
      await targetAdmin.query('CREATE TABLE public.s29_refusal_probe (id int PRIMARY KEY,marker text NOT NULL)');
      await targetAdmin.query("INSERT INTO public.s29_refusal_probe (id,marker) VALUES (1,'S124_EXISTING_TARGET_SENTINEL')");
      await reject('INTERNAL_DB_NOT_EMPTY',()=>assertDedicatedEmptyDb(targetAdmin,pair.restore));
      const sentinel=(await targetAdmin.query('SELECT marker FROM public.s29_refusal_probe WHERE id=1')).rows;
      check(sentinel.length===1&&sentinel[0].marker==='S124_EXISTING_TARGET_SENTINEL','S124_NONEMPTY_TARGET_DATA_CHANGED');
    }finally{await targetAdmin.query('ROLLBACK');}
    await assertDedicatedEmptyDb(targetAdmin,pair.restore);
    console.log('PASS S29 exact two owned loopback PostgreSQL containers/databases verified; remote, same/wrong target and real nonempty target refused before restore.');
    phase='SOURCE_FINGERPRINT';
    sourceBefore=await hashDatabase(db,target);
    const c=sourceBefore.manifest.tables;
    check(c.inquiries.count>0&&c.inquiry_matches.count>0&&c.inquiry_messages.count>200&&c.inquiry_message_read_markers.count>0&&
      c.inquiry_contact_consents.count>0&&c.credit_ledger.count>0&&c.pilot_audit.count>0&&c.revoked_sessions.count>0,'S29_REQUIRED_FIXTURE_DATA_MISSING');
    check((await db.query("SELECT count(*)::int AS n FROM inquiry_matches WHERE status='ACCEPTED' AND quote_revision IS NOT NULL")).rows[0].n>0,'S29_ACCEPTED_REVISION_MISSING');
    check((await db.query('SELECT count(*)::int AS n FROM inquiry_contact_consents WHERE revoked_at IS NOT NULL')).rows[0].n>0,'S29_REVOKED_CONSENT_MISSING');
    const pilot=(await db.query('SELECT state,snapshot FROM speziell_pilot WHERE id=1')).rows[0];check(pilot.state==='finished'&&pilot.snapshot.state==='finished','S29_FROZEN_PILOT_MISSING');
    check((await db.query('SELECT count(*)::int AS n FROM revoked_sessions WHERE token_hash=$1',[tokenDigest(sessionProof.revokedToken)])).rows[0].n===1,'S29_KNOWN_REVOKED_SESSION_MISSING');
    phase='ARCHIVE';
    folder=await mkdtemp(join(tmpdir(),'speziell-s29-backup-'));await chmod(folder,0o700);
    await assertPrivateRestoreDirectory(folder,tmpdir());
    const file=join(folder,'fixture.dump'),tampered=join(folder,'tampered.dump');
    const archive=await docker(['exec',pair.sourceId,'pg_dump','--no-password','--format=custom','--no-owner','--no-acl','--schema='+target.schema,'-U',target.role,'-d',target.database]);
    check(archive.length>5&&archive.subarray(0,5).toString()==='PGDMP','S29_NOT_REAL_CUSTOM_PG_DUMP');
    await writeFile(file,archive,{mode:0o600,flag:'wx'});const digest=sha(archive);
    const tamperedBytes=Buffer.from(archive);tamperedBytes[tamperedBytes.length-1]^=1;
    await writeFile(tampered,tamperedBytes,{mode:0o600,flag:'wx'});
    await reject('S29_ARCHIVE_SHA_MISMATCH',()=>verifyArchive(tampered,digest,folder));
    await assertDedicatedEmptyDb(targetAdmin,pair.restore);
    const wrongDigest=digest==='0'.repeat(64)?'1'.repeat(64):'0'.repeat(64);
    await reject('S29_ARCHIVE_SHA_MISMATCH',()=>verifyArchive(file,wrongDigest,folder));
    await assertDedicatedEmptyDb(targetAdmin,pair.restore);
    const verified=await verifyArchive(file,digest,folder);
    console.log('PASS S124 actual archive-byte and digest mismatches refused; existing target sentinel preserved; exact verified bytes retained for restore.');
    phase='RESTORE';
    // Restore only the exact verified bytes to the separately attested empty DB.
    await binding(pair.restore,pair.restoreId,pair.marker,'restore');
    await assertDedicatedEmptyDb(targetAdmin,pair.restore);
    await docker(['exec','-i',pair.restoreId,'pg_restore','--no-password','--exit-on-error','--single-transaction','--no-owner','--no-acl','-U',pair.restore.role,'-d',pair.restore.database],{input:verified,max:1024*1024});
    restoredDb=connect(isolatedDsn(pair.restore));await restoredDb.connect();
    await assertSchemaConnection(restoredDb,pair.restore);
    const restoredMarker=(await restoredDb.query('SELECT run_id::text FROM internal_fixture_run')).rows;
    check(restoredMarker.length===1&&restoredMarker[0].run_id===marker,'S29_RESTORED_SOURCE_MARKER_MISMATCH');ownedSchema=true;
    assertExactRelationInventory(sourceBefore.relations,await readRelationInventory(restoredDb,pair.restore));
    const restoredBefore=await hashDatabase(restoredDb,pair.restore);
    const portableDigest=compareDatabases(sourceBefore,restoredBefore);
    await migrateRestored(pair.restore);await migrateRestored(pair.restore);
    assertExactRelationInventory(sourceBefore.relations,await readRelationInventory(restoredDb,pair.restore));
    const migrated=await hashDatabase(restoredDb,pair.restore);
    check(migrated.digest===restoredBefore.digest&&compareDatabases(sourceBefore,migrated)===portableDigest,'S29_RESTORED_MIGRATIONS_NOT_IDEMPOTENT');
    console.log('PASS S29 actual pg_restore single transaction; '+sourceBefore.tableCount+' tables, '+sourceBefore.rows+' rows, '+sourceBefore.manifest.imageCount+' verified JPEGs; canonical data/sequences/schema/image SHA256 '+portableDigest+' identical before/after restore and two migrations.');
    phase='RESTORED_RUNTIME';
    restoredServer=await startRestored(pair.restore);const base=restoredServer.base;
    const customer=accounts.find(a=>a.role==='CUSTOMER'),specialist=accounts.find(a=>a.role==='SPECIALIST'),admin=accounts.find(a=>a.role==='ADMIN');
    async function call(method,path,token,body,status=200,cache='private, no-store'){
      const res=await fetch(base+path,{method,headers:{...(token?{authorization:'Bearer '+token}:{}),...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
      check(res.status===status,'S29_RESTORED_HTTP_'+method+'_'+status+'_GOT_'+res.status);
      check(res.headers.get('cache-control')===cache,'S126_RESTORED_CACHE_POLICY_MISMATCH');return res.json();
    }
    const health=await call('GET','/health/ready',null,undefined,200,'no-store');
    check(health.status==='ok','S126_RESTORED_APP_NOT_READY');
    const legal=await call('GET','/legal/status',null,undefined,200,'no-store');check(!legal.publicSignupAllowed&&!legal.imprintConfigured&&!legal.privacyConfigured,'S29_RESTORED_GATES_OPEN');
    await call('GET','/me',sessionProof.revokedToken,undefined,401);
    check((await call('GET','/me',sessionProof.validToken)).role==='CUSTOMER','S29_RESTORED_VALID_SESSION_NOT_USABLE');
    const login=async who=>(await call('POST','/auth/login',null,{email:who.email,password:who.password})).token;
    const [st,at]=await Promise.all([login(specialist),login(admin)]);
    check((await call('GET','/specialist/readiness',st)).ready===true,'S29_RESTORED_READY_PROFILE_MISSING');
    const booked=(await restoredDb.query("SELECT i.id,m.specialist_id,m.quote_revision,m.quoted_amount_eur::text AS amount FROM inquiries i JOIN inquiry_matches m ON m.inquiry_id=i.id WHERE i.customer_id=$1 AND i.status='BOOKED' AND m.status='ACCEPTED' AND m.quote_revision IS NOT NULL LIMIT 1",[customer.id])).rows[0];
    check(booked,'S29_RESTORED_BOOKING_MISSING');
    const offer=(await call('GET','/inquiries/'+booked.id,sessionProof.validToken)).matches.find(x=>x.specialistId===booked.specialist_id);
    check(offer?.quoteRevision===booked.quote_revision&&offer.quotedAmountEur===Number(booked.amount)&&offer.status==='ACCEPTED','S29_RESTORED_QUOTE_BINDING_MISMATCH');
    const image=(await restoredDb.query('SELECT v.image_key,f.data,f.jpeg_sha256 FROM validated_specialist_references v JOIN media_files f ON f.key=v.image_key WHERE v.owner_user_id=$1 ORDER BY v.image_key LIMIT 1',[specialist.id])).rows[0];
    check(Buffer.isBuffer(image?.data)&&sha(image.data)===image.jpeg_sha256&&!image.data.includes(GPS_CANARY),'S127_RESTORED_FIXTURE_JPEG_INVALID');
    const imageResponse=await fetch(base+'/media/'+image.image_key,{headers:{authorization:'Bearer '+st}});
    const mediaBytes=Buffer.from(await imageResponse.arrayBuffer());
    check(imageResponse.status===200&&imageResponse.headers.get('content-type')==='image/jpeg'&&
      imageResponse.headers.get('content-disposition')==='inline; filename="speziell-bild.jpg"'&&
      imageResponse.headers.get('cache-control')==='private, no-store'&&imageResponse.headers.get('x-content-type-options')==='nosniff'&&
      imageResponse.headers.get('content-security-policy')==="default-src 'none'; sandbox"&&
      imageResponse.headers.get('content-length')===String(image.data.length)&&mediaBytes.equals(image.data)&&
      sha(mediaBytes)===image.jpeg_sha256&&!mediaBytes.includes(GPS_CANARY),'S127_RESTORED_MEDIA_BYTES_METADATA_MISMATCH');
    check((await fetch(base+'/media/'+image.image_key)).status===404,'S29_RESTORED_PRIVATE_MEDIA_PUBLIC');
    const thread=(await restoredDb.query('SELECT inquiry_id,count(*)::int AS n FROM inquiry_messages WHERE specialist_id=$1 GROUP BY inquiry_id HAVING count(*)>200 ORDER BY count(*) DESC LIMIT 1',[profile])).rows[0];
    check(thread,'S29_RESTORED_LONG_THREAD_MISSING');
    const detail=(await restoredDb.query('SELECT contact_name,contact_email,contact_phone FROM inquiry_details WHERE inquiry_id=$1',[thread.inquiry_id])).rows[0];
    check(detail&&detail.contact_email,'S29_RESTORED_CONTACT_DETAILS_MISSING');
    await call('GET','/leads/'+thread.inquiry_id+'/contact',st,undefined,403);
    const chat='/inquiries/'+thread.inquiry_id+'/matches/'+profile+'/messages';
    const readBefore=await call('GET',chat+'?limit=1',st);
    check(readBefore.lastReadMessageId!==null,'S29_RESTORED_READ_MARKER_MISSING');
    const evidence=await call('GET','/studio/pilot/evidence',at);
    check(evidence.report.measurement.basis==='frozen_final_snapshot'&&canonicalJson(evidence.report.metrics)===canonicalJson(pilot.snapshot.metrics)&&
       sha(canonicalJson(evidence.report))===evidence.sha256,'S29_RESTORED_FROZEN_PILOT_EVIDENCE_WRONG');
    phase='RESTORED_CUSTOMER_BROWSER';
    await withInternalBrowser(base,async b=>{
      await b.go('/');await b.login(customer);check(await b.role()==='CUSTOMER','S29_CUSTOMER_LOGIN_ROLE');
      const row="Array.from(document.querySelectorAll('.inquiry-list .row')).find(x=>x.textContent.includes("+JSON.stringify(booked.id.slice(0,8))+"))";
      await waitFor(()=>b.evaluate("!!("+row+")"),'S29_BOOKED_ROW_MISSING');
      await b.evaluate(row+'.click()');
      const amount=new Intl.NumberFormat('de-DE',{style:'currency',currency:'EUR'}).format(Number(booked.amount)).split(' ')[0];
      await waitFor(()=>b.evaluate("document.getElementById('view').innerText.includes('Status: Gebucht')&&document.getElementById('view').innerText.includes("+JSON.stringify(amount)+")"),'S29_RESTORED_CUSTOMER_QUOTE_UI_MISSING');
      await b.logout('token');
    });
    phase='RESTORED_SPECIALIST_BROWSER';
    await withInternalBrowser(base,async b=>{
      await b.go('/');await b.login(specialist);check(await b.role()==='SPECIALIST','S29_SPECIALIST_LOGIN_ROLE');
      await waitFor(()=>b.evaluate("document.getElementById('specialist-readiness')?.textContent.includes('Mindestens ein Fachbereich ist bereit')"),'S29_RESTORED_READINESS_UI');
      await b.evaluate("document.querySelector('[data-nav=messages]').click()");
      const row='document.querySelector('+JSON.stringify('[data-thread="'+thread.inquiry_id+':'+profile+'"]')+')';
      await waitFor(()=>b.evaluate("!!"+row),'S29_RESTORED_INBOX_ROW_MISSING');
      await b.evaluate(row+'.click()');
      const card='document.querySelector('+JSON.stringify('section[data-thread="'+profile+'"]')+')';
      await waitFor(()=>b.evaluate(card+"?.querySelectorAll('.message-item').length===50"),'S29_RESTORED_MESSAGE_PAGE_MISSING');
      for(let count=50;count<thread.n;count+=50){
        const expected=Math.min(thread.n,count+50);
        await b.evaluate("Array.from("+card+".querySelectorAll('button')).find(b=>b.textContent==='Ältere Nachrichten laden').click()");
        await waitFor(()=>b.evaluate(card+".querySelectorAll('.message-item').length==="+expected),'S29_RESTORED_OLDER_PAGE_MISSING');
      }
      const allIds=await b.evaluate("Array.from("+card+".querySelectorAll('.message-item')).map(x=>x.dataset.messageId)");
      const expectedIds=(await restoredDb.query('SELECT id FROM inquiry_messages WHERE inquiry_id=$1 AND specialist_id=$2 ORDER BY message_seq',[thread.inquiry_id,profile])).rows.map(x=>x.id);
      check(JSON.stringify(allIds)===JSON.stringify(expectedIds),'S29_RESTORED_THREAD_ORDER_LOSS');
      for(const field of [detail.contact_name,detail.contact_email,detail.contact_phone])if(field)check(await b.evaluate("!"+card+".querySelector('.message-list').textContent.includes("+JSON.stringify(field)+")"),'S29_RESTORED_REVOKED_CONTACT_UI_LEAK');
      await b.logout('token');
    });
    const readAfter=await call('GET',chat+'?limit=1',st);
    check(readAfter.lastReadMessageId===readBefore.lastReadMessageId&&readAfter.unreadCount===readBefore.unreadCount,'S29_RESTORED_OPEN_CHANGED_READ_MARKER');
    phase='RESTORED_ADMIN_BROWSER';
    await withInternalBrowser(base,async b=>{
      await b.go('/studio');await b.login(admin);check(await b.role()==='ADMIN','S29_ADMIN_LOGIN_ROLE');
      await waitFor(()=>b.evaluate("Array.from(document.querySelectorAll('button')).some(x=>x.textContent.trim()==='Pilot öffnen')"),'S29_RESTORED_PILOT_BUTTON');
      await b.evaluate("Array.from(document.querySelectorAll('button')).find(x=>x.textContent.trim()==='Pilot öffnen').click()");
      await waitFor(()=>b.visible('.pilot-grid'),'S29_RESTORED_PILOT_GRID');
      await b.evaluate("Array.from(document.querySelectorAll('button')).find(x=>x.textContent==='Aggregierten Pilotnachweis laden').click()");
      await waitFor(()=>b.visible('#pilot-evidence-digest'),'S29_RESTORED_PILOT_REPORT');
      check(await b.evaluate("document.getElementById('main').textContent.includes('Historischer Abschlussstand')"),'S29_RESTORED_FROZEN_UI');
      await b.logout('studio-token');
    });
    console.log('PASS S127 restored JPEG bytes/digest, response metadata, GPS-canary absence and private media logging checks; S126 restored-loopback readiness/role/no-store; S29 Chromium CUSTOMER/SPECIALIST/ADMIN, accepted quote revision/amount, valid vs revoked session, private media gate, '+thread.n+' chronological message IDs/masking/unchanged read marker, ready profile and frozen SHA-256 integrity-checked pilot evidence; all legal/public flags remain closed.');
    phase='SOURCE_UNCHANGED';
    await restoredServer.stop();restoredServer=null;
    assertExactRelationInventory(sourceBefore.relations,await readRelationInventory(db,target));
    const after=await hashDatabase(db,target);
    check(after.digest===sourceBefore.digest,'S29_ORIGINAL_SOURCE_CHANGED');
    console.log('PASS S29 original quiesced source canonical fingerprint unchanged after independent restore and browser use.');
  }catch{failure='S29_INTERNAL_FAILURE';}
  finally{
    try{
      if(restoredServer)await restoredServer.stop();
      if(restoredDb)await restoredDb.end();
      if(targetAdmin){
        if(ownedSchema){
          const identity=(await targetAdmin.query('SELECT current_database() AS database,current_user AS role')).rows[0];
          check(identity.database===pair.restore.database&&identity.role===pair.restore.role,'S29_RESTORE_CLEANUP_IDENTITY');
          const mark=(await targetAdmin.query('SELECT run_id::text FROM '+schemaIdentifier(pair.restore.schema)+'.internal_fixture_run')).rows;
          check(mark.length===1&&mark[0].run_id===marker,'S29_RESTORE_CLEANUP_MARKER');
          await targetAdmin.query('DROP SCHEMA '+schemaIdentifier(pair.restore.schema)+' CASCADE');
        }
        await assertDedicatedEmptyDb(targetAdmin,pair.restore);
        console.log('PASS S29 exact restored schema marker verified and target database empty.');
      }
    }catch{failure='S29_RESTORE_CLEANUP_UNVERIFIED';}
    finally{if(targetAdmin)await targetAdmin.end().catch(()=>{});}
    try{
      if(folder){
        await removePrivateRestoreDirectory(folder,tmpdir());
        console.log('PASS S29 own private dump/tamper folder removed; no raw archive publication.');
      }
    }catch{failure='S29_DUMP_CLEANUP_UNVERIFIED';}
  }
  if(failure)throw new Error(failure);
}
