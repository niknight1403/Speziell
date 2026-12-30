// S21: real isolated local PostgreSQL + application + browser fixture.
// No public registration, seed route, ambient production DSN or provider use.
import pg from 'pg';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {readFile,readdir} from 'node:fs/promises';
import {internalTarget,isolatedDsn,schemaIdentifier,assertDedicatedEmptyDb,assertSchemaConnection} from './internal-fixture-guard.mjs';
import {formatInternalTestFailure} from './internal-test-report.mjs';
import {withInternalBrowser,waitFor,check} from './internal-browser.mjs';
import {testBackupRestore,backupTargetPair} from './internal-backup-restore.mjs';
import {testAccessibility} from './internal-accessibility.mjs';
import {testSessionHardening} from './internal-session-hardening.mjs';
import {testPilotEvidence} from './internal-pilot-evidence.mjs';
import {testMessageInbox} from './internal-message-inbox.mjs';
import {testQuoteIntegrity} from './internal-quote-integrity.mjs';
import {testSpecialistReadiness} from './internal-specialist-readiness.mjs';
import {testCraftCollections} from './internal-craft-collections.mjs';
import {testCraftGallery} from './internal-craft-gallery.mjs';
import {testCraftTechniques} from './internal-craft-techniques.mjs';
import {testCraftDiscovery} from './internal-craft-discovery.mjs';
import {testCraftProfiles} from './internal-craft-profiles.mjs';
import {testCraftFavorites} from './internal-craft-favorites.mjs';
import {testCraftInspiration} from './internal-craft-inspiration.mjs';
import {testCraftModeration} from './internal-craft-moderation.mjs';
import {testCraftQuality} from './internal-craft-quality.mjs';
import {testCraftIntegrated} from './internal-craft-integrated.mjs';
import {testUnikateDrafts} from './internal-unikate-drafts.mjs';
import {testUnikateMedia} from './internal-unikate-media.mjs';
import {testUnikateDiscovery} from './internal-unikate-discovery.mjs';
import {testUnikateModeration} from './internal-unikate-moderation.mjs';
import {testUnikateIntegrated} from './internal-unikate-integrated.mjs';
import {testControlCenter} from './internal-control-center.mjs';
import {testIntegratedSystem} from './internal-system-integrated.mjs';
import {testControlBusiness} from './internal-control-business.mjs';
import {testControlAdapter} from './internal-control-adapter.mjs';
import {testControlWork} from './internal-control-work.mjs';
import {testAndroidMediaFixture} from './internal-android-media.mjs';
import {testCustomerJourney} from './internal-customer-journey.mjs';
import {hashPassword,verifyPassword} from '../dist/auth/auth.js';
import {syntheticFixtureLocation,syntheticFixtureUuid} from './synthetic-fixture.mjs';
const networkPreload=new URL('./internal-network-preload.mjs',import.meta.url).href;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let admin,db,server,target,marker,created=false,stage='configuration',error=null;
let fixtureAccountSequence=0;
function connect(dsn){return new pg.Client({connectionString:dsn,connectionTimeoutMillis:5000,statement_timeout:15000});}
function childEnv(extra){
  // No dotenv or inherited Railway, payment, operator or production credentials.
  const allowed=Object.fromEntries(['PATH','HOME','TMPDIR','LANG','LC_ALL','SYSTEMROOT'].filter(k=>process.env[k]).map(k=>[k,process.env[k]]));
  return {...allowed,NODE_ENV:'test',...extra,NODE_OPTIONS:'--import='+networkPreload};
}
async function runNode(path,env,timeout=60000){
  const child=spawn(process.execPath,[path],{env,stdio:['ignore','ignore','ignore']});
  let timer;
  try {
    await new Promise((resolve,reject)=>{
      timer=setTimeout(()=>{child.kill('SIGKILL');reject(new Error('CHILD_TIMEOUT'));},timeout);
      child.on('error',()=>reject(new Error('CHILD_START_FAILED')));
      child.on('exit',code=>code===0?resolve():reject(new Error('CHILD_FAILED')));
    });
  } finally {clearTimeout(timer);}
}
async function pickPort(){
  const s=createServer();
  await new Promise((resolve,reject)=>{s.once('error',reject);s.listen(0,'127.0.0.1',resolve);});
  const address=s.address();check(address?.address==='127.0.0.1','PORT_NOT_LOOPBACK');
  await new Promise(resolve=>s.close(resolve));
  return address.port;
}
async function stopChild(child){
  if(!child)return;
  if(child.exitCode===null){child.kill('SIGTERM');await Promise.race([new Promise(r=>child.once('exit',r)),sleep(4000)]);}
  if(child.exitCode===null){child.kill('SIGKILL');await Promise.race([new Promise(r=>child.once('exit',r)),sleep(1000)]);}
  check(child.exitCode!==null||child.signalCode!==null,'TEST_SERVER_STOP_UNVERIFIED');
}
const fakeAccount=async role=>{
  const id=syntheticFixtureUuid('user',`internal-account-${++fixtureAccountSequence}-${role.toLowerCase()}`);
  const email='internal-'+role.toLowerCase()+'-'+id+'@example.invalid';
  const password=randomBytes(24).toString('base64url');
  const hash=await hashPassword(password);
  check(hash!==password&&await verifyPassword(password,hash),'ACTUAL_PASSWORD_HASH_FAILED');
  await db.query('INSERT INTO users (id,email,password_hash,role) VALUES ($1,$2,$3,$4)',[id,email,hash,role]);
  return {id,email,password,role};
};
try{
  target=internalTarget(process.env); // reject unsafe input before connecting
  backupTargetPair(process.env,target); // S29 target must be explicit, distinct and local before any source writes
  marker=randomUUID();
  const schema=schemaIdentifier(target.schema);
  stage='dedicated-db-preflight';
  admin=connect(target.adminDsn);
  await admin.connect();
  await assertDedicatedEmptyDb(admin,target);
  // Real fixture guard regression: the presence of any data/schema causes
  // refusal, not deletion. Probe is transactional and rolls back immediately.
  await admin.query('BEGIN');
  try{
    await admin.query('CREATE TABLE public.internal_guard_probe (id int)');
    let refused=false;
    try{await assertDedicatedEmptyDb(admin,target);}catch(e){refused=e instanceof InternalFixtureError&&e.code==='INTERNAL_DB_NOT_EMPTY';}
    check(refused,'NONEMPTY_TEST_DB_NOT_REFUSED');
  }finally{await admin.query('ROLLBACK');}
  await assertDedicatedEmptyDb(admin,target);
  console.log('PASS dedicated local DB identity and real nonempty-DB refusal; no existing data cleared.');
  stage='isolated-schema-create';
  await admin.query('BEGIN');
  try{
    await admin.query('CREATE SCHEMA '+schema);
    await admin.query('CREATE TABLE '+schema+'.internal_fixture_run (run_id uuid PRIMARY KEY)');
    await admin.query('INSERT INTO '+schema+'.internal_fixture_run VALUES ($1)',[marker]);
    await admin.query('COMMIT');created=true;
  }catch(e){await admin.query('ROLLBACK').catch(()=>{});throw e;}
  const dsn=isolatedDsn(target);
  db=connect(dsn);await db.connect();await assertSchemaConnection(db,target);
  stage='migrations';
  const env=childEnv({DATABASE_URL:dsn});
  await runNode('dist/db/migrate.js',env);
  await runNode('dist/db/migrate.js',env);
  const migrationCount=(await db.query('SELECT count(*)::int AS n FROM schema_migrations')).rows[0].n;
  const migrationFiles=(await readdir('migrations')).filter(x=>x.endsWith('.sql')).sort();
  const expectedMigrations=migrationFiles.length;
  check(migrationCount===expectedMigrations,'MIGRATION_SCOPE_OR_IDEMPOTENCE_FAILED');
  const expectedDigests=new Map(await Promise.all(migrationFiles.map(async name=>[name,createHash('sha256').update(await readFile('migrations/'+name)).digest('hex')])));
  const ledger=(await db.query('SELECT name,checksum FROM schema_migrations ORDER BY name')).rows;
  check(ledger.length===expectedMigrations&&ledger.every(row=>expectedDigests.get(row.name)===row.checksum),'MIGRATION_CHECKSUM_PERSISTENCE_FAILED');
  const firstMigration=migrationFiles[0],firstDigest=expectedDigests.get(firstMigration);
  await db.query('UPDATE schema_migrations SET checksum=NULL WHERE name=$1',[firstMigration]);
  await runNode('dist/db/migrate.js',env);
  check((await db.query('SELECT checksum FROM schema_migrations WHERE name=$1',[firstMigration])).rows[0]?.checksum===firstDigest,'MIGRATION_LEGACY_BASELINE_FAILED');
  await db.query('UPDATE schema_migrations SET checksum=$2 WHERE name=$1',[firstMigration,'0'.repeat(64)]);
  let driftRejected=false;
  try{await runNode('dist/db/migrate.js',env);}catch{driftRejected=true;}
  check(driftRejected,'MIGRATION_DRIFT_NOT_REJECTED');
  check((await db.query('SELECT count(*)::int AS n FROM schema_migrations')).rows[0].n===expectedMigrations,'MIGRATION_DRIFT_MUTATED_LEDGER');
  await db.query('UPDATE schema_migrations SET checksum=$2 WHERE name=$1',[firstMigration,firstDigest]);
  await runNode('dist/db/migrate.js',env);
  await assertSchemaConnection(db,target);
  console.log('PASS real isolated schema migrations twice, checksum ledger, legacy baseline and fail-closed drift: '+migrationCount+'.');
  stage='seed-synthetic-accounts';
  const accounts=[];
  for(const role of ['CUSTOMER','SPECIALIST','ADMIN'])accounts.push(await fakeAccount(role));
  const specialist=accounts.find(a=>a.role==='SPECIALIST');
  // Minimal actual synthetic profile, deliberately no fake portfolio, leads,
  // credit movements, customer details, messages or pilot start.
  const profile=(await db.query("INSERT INTO specialist_profiles (user_id,company_name,postal_code,city,latitude,longitude,service_radius_km) VALUES ($1,'Fiktiver interner Testbetrieb',$2,$3,$4,$5,30) RETURNING id",[specialist.id,syntheticFixtureLocation.postalCode,syntheticFixtureLocation.city,syntheticFixtureLocation.latitude,syntheticFixtureLocation.longitude])).rows[0].id;
  await db.query("INSERT INTO specialist_niches (specialist_id,niche_id,method_summary_de) SELECT $1,id,'Nur synthetische Testdaten' FROM niches WHERE slug='mikrozement'",[profile]);
  const seeded=(await db.query('SELECT role,count(*)::int AS n FROM users GROUP BY role ORDER BY role')).rows;
  check(seeded.length===3&&seeded.every(x=>x.n===1),'FIXTURE_ROLE_COUNTS_INVALID');
  check((await db.query('SELECT count(*)::int AS n FROM portfolio_items')).rows[0].n===0,'FIXTURE_MUST_NOT_FAKE_REFERENCES');
  console.log('PASS exactly one hashed synthetic account per role, no public registration or fake reference.');
  stage='loopback-server';
  const port=await pickPort(),base='http://127.0.0.1:'+port;
  const authSecret=randomBytes(48).toString('hex');
  // Independent public/legal gates false, no provider secret. No ambient env
  // leakage from the existing CI tests (which use synthetic approved flags).
  const serverEnv=childEnv({DATABASE_URL:dsn,AUTH_SECRET:authSecret,PORT:String(port),BIND_HOST:'127.0.0.1',PUBLIC_URL:base,
    MEDIA_URL:base+'/media',INTAKE_URL:base+'/anfrage',TRUST_PROXY_CIDRS:'',STRIPE_WEBHOOK_SECRET:'',
    LEGAL_IMPRINT_APPROVED:'false',LEGAL_PRIVACY_APPROVED:'false',PUBLIC_SIGNUP_APPROVED:'false'});
  server=spawn(process.execPath,['dist/server.js'],{env:serverEnv,stdio:['ignore','ignore','ignore']});
  let serverFailed=false;
  server.on('error',()=>{serverFailed=true;});
  await waitFor(async()=>{
    if(serverFailed||server.exitCode!==null)return false;
    const r=await fetch(base+'/health/ready',{signal:AbortSignal.timeout(1000)});
    return r.ok&&(await r.json()).status==='ok';
  },'LOOPBACK_APP_NOT_READY',30000);
  check(server.exitCode===null&&!serverFailed,'LOOPBACK_SERVER_START_FAILED');
  const status=await (await fetch(base+'/legal/status')).json();
  check(status.imprintConfigured===false&&status.privacyConfigured===false&&status.publicSignupAllowed===false,'PUBLIC_OR_LEGAL_GATE_OPEN');
  const denied=await fetch(base+'/auth/register',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({
    email:'must-not-register-'+randomUUID()+'@example.invalid',password:randomBytes(24).toString('base64url'),role:'CUSTOMER'
  })});
  check(denied.status===503,'CLOSED_REGISTRATION_UNEXPECTED_STATUS');
  check((await denied.json()).error==='LEGAL_NOTICES_REQUIRED','CLOSED_REGISTRATION_REASON_MISSING');
  check((await db.query('SELECT count(*)::int AS n FROM users')).rows[0].n===3,'REGISTRATION_MUTATED_FIXTURE');
  console.log('PASS actual loopback backend public and legal flags closed; attempted synthetic registration denied, account count unchanged.');
  stage='actual-role-browser-tests';
  for(const account of accounts){
    stage='actual-browser-'+account.role;
    await withInternalBrowser(base,async browser=>{
      const {evaluate,visible,go,login,logout,role,pilotStatus}=browser;
      stage='browser-'+account.role+'-public-login-page';
      await go('/');
      await waitFor(()=>visible('input[type=email]'),'PUBLIC_LOGIN_MISSING');
      await waitFor(()=>evaluate("window.speziellPublicSignupAllowed===false"),'PUBLIC_GATE_STATE_MISSING');
      check(await evaluate("Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='Konto anlegen'&&b.disabled)"),'PUBLIC_SIGNUP_BUTTON_NOT_DISABLED');
      check(await pilotStatus()===401,'ANONYMOUS_PILOT_NOT_DENIED');
      stage='browser-'+account.role+'-app-login';
      await login(account);
      check(await role()===account.role,'ACTUAL_BROWSER_ROLE_MISMATCH');
      if(account.role==='CUSTOMER')await waitFor(()=>evaluate("document.querySelector('.inquiry-list')?.innerText.includes('Noch keine Anfragen.')"),'CUSTOMER_EMPTY_STATE_MISSING');
      if(account.role==='SPECIALIST')await waitFor(()=>evaluate("document.getElementById('view')?.innerText.includes('Betriebsprofil')"),'SPECIALIST_VIEW_MISSING');
      if(account.role==='ADMIN')await waitFor(()=>visible('.inquiry-list'),'ADMIN_VIEW_MISSING');
      if(account.role!=='ADMIN')check(await pilotStatus()===403,'PILOT_ROLE_ISOLATION_FAILED');
      await waitFor(()=>evaluate("document.querySelector('#section-nav a')?.getAttribute('href')==='/studio'"),'STUDIO_LINK_MISSING');
      stage='browser-'+account.role+'-studio-navigation';
      await evaluate("document.querySelector('#section-nav a').click()");
      await waitFor(()=>evaluate("location.pathname==='/studio'&&!!document.querySelector('input[type=email]')"),'STUDIO_NAVIGATION_FAILED');
      stage='browser-'+account.role+'-studio-login';
      await login(account);
      check(await role()===account.role,'ACTUAL_STUDIO_ROLE_MISMATCH');
      if(account.role==='CUSTOMER')await waitFor(()=>evaluate("document.getElementById('main')?.innerText.includes('Projekte freigeben')"),'CUSTOMER_STUDIO_MISSING');
      if(account.role==='SPECIALIST')await waitFor(()=>evaluate("document.getElementById('main')?.innerText.includes('Vorstellungsfoto')"),'SPECIALIST_STUDIO_MISSING');
      if(account.role==='ADMIN'){
        stage='browser-ADMIN-pilot-view';
        await waitFor(()=>evaluate("Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='Pilot öffnen')"),'ADMIN_STUDIO_MISSING');
        await evaluate("Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='Pilot öffnen').click()");
        await waitFor(()=>visible('.pilot-grid'),'PILOT_VIEW_MISSING');
        check(await evaluate("document.getElementById('main').innerText.includes('Vorbereitung')&&document.getElementById('main').innerText.includes('Gesperrt')"),'PILOT_PREPARATION_OR_GATE_MISSING');
        // Browse only the private plan; never start/attest/import.
        check(await evaluate("!Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='Rechtliche Prüfung bestätigen')"),'PILOT_ATTESTATION_VISIBLE_WHILE_CLOSED');
      }
      stage='browser-'+account.role+'-logout';
      await logout('studio-token');
      await go('/');
      await waitFor(()=>evaluate("!document.getElementById('logout').hidden"),'RETURN_TO_APP_FAILED');
      await logout('token');
      stage='browser-'+account.role+'-cleanup';
    });
    console.log('PASS real Chromium form login, role isolation, navigation, Studio and local logout: '+account.role+'.');
  }
  stage='fixture-invariants';
  const counters=(await db.query("SELECT (SELECT count(*)::int FROM users) AS users,(SELECT count(*)::int FROM inquiries) AS inquiries,(SELECT count(*)::int FROM inquiry_messages) AS messages,(SELECT count(*)::int FROM credit_ledger) AS credits,(SELECT count(*)::int FROM pilot_candidates) AS candidates,(SELECT state FROM speziell_pilot WHERE id=1) AS pilot_state,(SELECT legal_verified_at IS NULL AND legal_notice_revision IS NULL FROM speziell_pilot WHERE id=1) AS pilot_locked")).rows[0];
  check(counters.users===3&&counters.inquiries===0&&counters.messages===0&&counters.credits===0&&counters.candidates===0&&counters.pilot_state==='ready'&&counters.pilot_locked===true,'UNEXPECTED_FIXTURE_OR_PILOT_MUTATION');
  console.log('PASS zero inquiry/message/credit/candidate writes and pilot still ready/locked; no provider/outreach or business launch.');
  stage='S22-customer-journey';
  await testCustomerJourney({db,base,accounts,profile,fakeAccount});
  if(process.env.SPEZIELL_INTERNAL_TEST_S113_ONLY==='1'){
    console.log('PASS S113 isolated E2E checkpoint after S21/S22; later suites intentionally skipped.');
  }else{
  stage='S23-specialist-readiness';
  await testSpecialistReadiness({db,base,accounts,fakeAccount});
  stage='S24-quote-integrity';
  await testQuoteIntegrity({db,base,accounts,profile,fakeAccount});
  stage='S25-message-inbox';
  await testMessageInbox({db,base,accounts,profile,fakeAccount});
  stage='S26-pilot-evidence';
  await testPilotEvidence({db,base,accounts});
  stage='S27-session-hardening';
  const startSibling=async(extra={})=>{
    check(Object.entries(extra).every(([key,value])=>/^SPEZIELL_CAPABILITY_(CONTENT|ENGINEERING|BUILD|ROUTING|REVENUE)_(ENABLED|ENDPOINT|TOKEN|COST_POLICY|LOCAL_APPROVED)$/.test(key)&&typeof value==='string'),'I01_FIXTURE_CONFIGURATION_GUARD');
    // Reuse only the verified isolated DSN and generated secret, never ambient config.
    const siblingPort=await pickPort(),siblingBase='http://127.0.0.1:'+siblingPort;
    const child=spawn(process.execPath,['dist/server.js'],{env:{...serverEnv,PORT:String(siblingPort),
      PUBLIC_URL:siblingBase,MEDIA_URL:siblingBase+'/media',INTAKE_URL:siblingBase+'/anfrage',...extra},stdio:['ignore','ignore','ignore']});
    let failed=false;child.on('error',()=>{failed=true;});
    try{
      await waitFor(async()=>{
        if(failed||child.exitCode!==null)return false;
        const r=await fetch(siblingBase+'/health/ready',{signal:AbortSignal.timeout(1000)});
        return r.ok&&(await r.json()).status==='ok';
      },'S27_SIBLING_NOT_READY',30000);
      return {base:siblingBase,stop:()=>stopChild(child)};
    }catch(e){await stopChild(child);throw e;}
  };
  // Real production rate limit is per process/IP/account. Reset the isolated
  // process boundary between independent scenarios, never its policy/window.
  // Both stages continue using the same actual fixture DB and auth secret.
  const runIsolatedStage=async work=>{
    const owned=await startSibling();
    try{return await work(owned.base);}finally{await owned.stop();}
  };
  const sessionProof=await runIsolatedStage(stageBase=>testSessionHardening({db,base:stageBase,accounts,authSecret,startSibling}));
  stage='S28-accessibility';
  await runIsolatedStage(stageBase=>testAccessibility({db,base:stageBase,accounts,profile,fakeAccount}));
  stage='S31-craft-gallery';
  await runIsolatedStage(stageBase=>testCraftGallery({db,base:stageBase,accounts}));
  stage='S32-craft-collections';
  await runIsolatedStage(stageBase=>testCraftCollections({db,base:stageBase,accounts,fakeAccount}));
  stage='S34-craft-techniques';
  await runIsolatedStage(stageBase=>testCraftTechniques({db,base:stageBase,accounts,fakeAccount}));
  stage='S35-craft-discovery';
  await runIsolatedStage(stageBase=>testCraftDiscovery({db,base:stageBase,accounts,fakeAccount}));
  stage='S36-craft-profiles';
  await runIsolatedStage(stageBase=>testCraftProfiles({db,base:stageBase,accounts,fakeAccount}));
  stage='S37-craft-favorites';
  await runIsolatedStage(stageBase=>testCraftFavorites({db,base:stageBase,accounts,fakeAccount}));
  stage='S38-craft-inspiration';
  await runIsolatedStage(stageBase=>testCraftInspiration({db,base:stageBase,accounts,fakeAccount}));
  stage='S39-craft-moderation';
  await runIsolatedStage(stageBase=>testCraftModeration({db,base:stageBase,accounts,fakeAccount}));
  stage='S40-craft-quality';
  await runIsolatedStage(stageBase=>testCraftQuality({db,base:stageBase,accounts,fakeAccount}));
  stage='S41-craft-integrated';
  await runIsolatedStage(stageBase=>testCraftIntegrated({db,base:stageBase,accounts,profile,fakeAccount}));
  stage='M01-unikate-drafts';
  await runIsolatedStage(stageBase=>testUnikateDrafts({db,base:stageBase,accounts,fakeAccount}));
  stage='M02-unikate-media';
  await runIsolatedStage(stageBase=>testUnikateMedia({db,base:stageBase,accounts,fakeAccount}));
  stage='M03-unikate-discovery';
  await runIsolatedStage(stageBase=>testUnikateDiscovery({db,base:stageBase,accounts,fakeAccount}));
  stage='M04-unikate-moderation';
  await runIsolatedStage(stageBase=>testUnikateModeration({db,base:stageBase,accounts,fakeAccount}));
  stage='M05-unikate-integrated';
  await runIsolatedStage(stageBase=>testUnikateIntegrated({db,base:stageBase,accounts,fakeAccount}));
  stage='I01-control-center';
  await runIsolatedStage(stageBase=>testControlCenter({db,base:stageBase,accounts,fakeAccount,startSibling}));
  stage='I02-control-work';
  await runIsolatedStage(stageBase=>testControlWork({db,base:stageBase,accounts,fakeAccount}));
  stage='I03-control-adapter';
  await runIsolatedStage(stageBase=>testControlAdapter({db,base:stageBase,accounts,fakeAccount,startSibling}));
  stage='I04-control-business';
  await runIsolatedStage(stageBase=>testControlBusiness({db,base:stageBase,accounts,profile,fakeAccount}));
  stage='I05-system-integrated';
  await runIsolatedStage(stageBase=>testIntegratedSystem({db,base:stageBase,accounts,profile,fakeAccount}));
  if(process.env.SPEZIELL_ANDROID_MEDIA_FIXTURE_APK){
    stage='S33-android-media-fixture';
    await runIsolatedStage(stageBase=>testAndroidMediaFixture({db,base:stageBase,accounts}));
  }
  stage='S29-backup-restore';
  // Quiesce *only* the owned local source server. No source writes during archive and checks.
  await stopChild(server);server=null;
  const startRestored=async restoredTarget=>{
    const verified=backupTargetPair(process.env,target).restore;
    check(restoredTarget.database===verified.database&&restoredTarget.adminDsn===verified.adminDsn&&restoredTarget.schema===verified.schema,'S29_RESTORE_SERVER_TARGET_MISMATCH');
    const restoredPort=await pickPort(),restoredBase='http://127.0.0.1:'+restoredPort;
    const child=spawn(process.execPath,['dist/server.js'],{env:{...serverEnv,DATABASE_URL:isolatedDsn(verified),PORT:String(restoredPort),
      PUBLIC_URL:restoredBase,MEDIA_URL:restoredBase+'/media',INTAKE_URL:restoredBase+'/anfrage'},stdio:['ignore','ignore','ignore']});
    let failed=false;child.on('error',()=>{failed=true;});
    try{
      await waitFor(async()=>{
        if(failed||child.exitCode!==null)return false;
        const r=await fetch(restoredBase+'/health/ready',{signal:AbortSignal.timeout(1000)});
        return r.ok&&(await r.json()).status==='ok';
      },'S29_RESTORED_APP_NOT_READY',30000);
      return {base:restoredBase,stop:()=>stopChild(child)};
    }catch(e){await stopChild(child);throw e;}
  };
  await testBackupRestore({db,target,marker,accounts,profile,sessionProof,startRestored,
    migrateRestored:async restoredTarget=>runNode('dist/db/migrate.js',childEnv({DATABASE_URL:isolatedDsn(restoredTarget)}))});
  }
}catch(e){
  error=formatInternalTestFailure(e);
}finally{
  try {
    await stopChild(server);
    if(db)await db.end();
    if(created&&admin){
      // Only remove the exact schema this process created, after its marker
      // is checked on the original verified local database connection.
      const schema=schemaIdentifier(target.schema);
      const identity=(await admin.query('SELECT current_database() AS database,current_user AS role')).rows[0];
      check(identity.database===target.database&&identity.role===target.role,'CLEANUP_IDENTITY_MISMATCH');
      const markerRows=(await admin.query('SELECT run_id::text FROM '+schema+'.internal_fixture_run')).rows;
      check(markerRows.length===1&&markerRows[0].run_id===marker,'CLEANUP_MARKER_MISMATCH');
      await admin.query('DROP SCHEMA '+schema+' CASCADE');
      await assertDedicatedEmptyDb(admin,target);
      console.log('PASS own schema marker checked and only this fixture schema removed; dedicated DB empty.');
    }
  }catch{error='INTERNAL_TEST_CLEANUP_UNVERIFIED';}
  finally{if(admin)await admin.end().catch(()=>{});}
}
if(error){console.error(error);process.exitCode=1;}
