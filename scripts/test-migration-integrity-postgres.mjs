// S42: real PostgreSQL-16 migration-integrity test in a dedicated temporary local cluster.
// The cluster binds only to 127.0.0.1, uses a fresh random data directory and credentials,
// and is stopped and removed by exact owned path. No Docker, ambient DSN, or remote DB.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { Writable } from 'node:stream';
import { access, chmod, cp, mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import pg from 'pg';
import Fastify from 'fastify';
import { marketplaceRoutes } from '../dist/routes/marketplace.js';
import { inquiriesWorkflowRoute } from '../dist/routes/inquiriesWorkflow.js';
import { assertDedicatedEmptyDb, assertSchemaConnection, internalTarget, isolatedDsn, schemaIdentifier } from './internal-fixture-guard.mjs';
import { assertExactRelationInventory, compareRelationInventories, compareSchemaInventories } from '../dist/db/schemaInventory.js';
import { sortMigrationFiles } from '../dist/db/migrationIntegrity.js';
import { inspectMigrationPreflight } from '../dist/db/migrationPreflight.js';
import { createDb } from '../dist/db/pool.js';
import { MarketplaceService } from '../dist/marketplace/marketplaceService.js';
import { CraftService } from '../dist/craft/service.js';
import { CraftCollectionService } from '../dist/craft/collections.js';
import { CraftFavoritesService } from '../dist/craft/favorites.js';
import { CraftInspirationService } from '../dist/craft/inspiration.js';
import { craftRoutes } from '../dist/routes/craft.js';
import { unikateRoutes } from '../dist/routes/unikate.js';
import { coreRoutes, createGetAuthUser } from '../dist/routes/core.js';
import { createToken, hashPassword, tokenDigest } from '../dist/auth/auth.js';
import { ControlBusiness } from '../dist/control-center/business.js';
import { ControlWorkService } from '../dist/control-center/work.js';
import { accountInventory, collectReviewExport, eraseUnusedAccount, retentionInventory } from '../dist/privacy/requests.js';
import { withInternalBrowser, waitFor } from './internal-browser.mjs';
import { installSafeTestFailureHandler } from './internal-test-report.mjs';
import { syntheticJpeg } from './synthetic-jpeg.mjs';
import { testCraftQuality } from './internal-craft-quality.mjs';
import { testContrast } from './internal-contrast.mjs';
import { testReflowLayout } from './internal-reflow.mjs';
import { testS117Composition } from './internal-s117-composition.mjs';

const networkPreload = new URL('./internal-network-preload.mjs', import.meta.url).href;
installSafeTestFailureHandler();

const role = 'speziell_internal_test';
const check = (condition, code) => { if (!condition) throw new Error(code); };
const safeEnv = () => Object.fromEntries(
  ['PATH', 'HOME', 'TMPDIR', 'LANG', 'LC_ALL'].filter((key) => process.env[key]).map((key) => [key, process.env[key]]),
);

function command(file, args, { cwd, env = safeEnv(), timeout = 60_000 } = {}) {
  return new Promise((resolveCommand, rejectCommand) => {
    const child = spawn(file, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    const stdout = [];
    const stderr = [];
    let bytes = 0;
    let settled = false;
    const finish = (error, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      error ? rejectCommand(error) : resolveCommand(result);
    };
    const collect = (target) => (chunk) => {
      bytes += chunk.length;
      if (bytes > 1_000_000) {
        child.kill('SIGKILL');
        finish(new Error('S42_CHILD_OUTPUT_LIMIT'));
        return;
      }
      target.push(chunk);
    };
    child.stdout.on('data', collect(stdout));
    child.stderr.on('data', collect(stderr));
    child.once('error', () => finish(new Error(`S42_CHILD_START_FAILED_${basename(file)}`)));
    child.once('close', (code, signal) => finish(null, {
      code,
      signal,
      stdout: Buffer.concat(stdout).toString('utf8'),
      stderr: Buffer.concat(stderr).toString('utf8'),
    }));
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish(new Error(`S42_CHILD_TIMEOUT_${basename(file)}`));
    }, timeout);
  });
}

async function freeLoopbackPort() {
  const server = createServer();
  await new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(0, '127.0.0.1', resolveListen);
  });
  const address = server.address();
  check(address && typeof address === 'object' && address.address === '127.0.0.1' && address.port >= 1024, 'S42_LOOPBACK_PORT_INVALID');
  await new Promise((resolveClose, rejectClose) => server.close((error) => error ? rejectClose(error) : resolveClose()));
  return address.port;
}

async function postgresBinDirectory() {
  const candidates = [process.env.SPEZIELL_POSTGRES_BIN, '/usr/lib/postgresql/16/bin', '/usr/local/pgsql/bin'].filter(Boolean);
  for (const candidate of candidates) {
    try {
      await Promise.all(['initdb', 'pg_ctl'].map((name) => access(join(candidate, name))));
      return candidate;
    } catch { /* try the next local PostgreSQL 16 installation */ }
  }
  throw new Error('S42_LOCAL_POSTGRES_16_BINARIES_REQUIRED');
}

async function waitForDatabase(connectionString) {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const client = new pg.Client({ connectionString, connectionTimeoutMillis: 1_000 });
    try {
      await client.connect();
      const row = (await client.query('SELECT host(inet_server_addr()) AS address')).rows[0];
      check(row.address === '127.0.0.1', 'S42_POSTGRES_NOT_LOOPBACK');
      await client.end();
      return;
    } catch {
      await client.end().catch(() => {});
      await new Promise((resolveWait) => setTimeout(resolveWait, 250));
    }
  }
  throw new Error('S42_LOCAL_POSTGRES_NOT_READY');
}

async function testPoolTimeoutRecovery(connectionString) {
  const pool = new pg.Pool({ connectionString, max: 1, connectionTimeoutMillis: 1_000, idleTimeoutMillis: 1_000, statement_timeout: 250 });
  let stallStarted = false;
  let recoveryQueryStarted = false;
  let timeoutCode;
  const logs = [];
  const stream = new Writable({ write(chunk, _encoding, callback) { logs.push(Buffer.from(chunk).toString('utf8')); callback(); } });
  const db = {
    query: async (sql, params) => {
      if (sql === 'SELECT 1' && !stallStarted) {
        stallStarted = true;
        try { return await pool.query('SELECT pg_sleep(1.5)'); }
        catch (error) { timeoutCode = error?.code; throw error; }
      }
      if (sql === 'SELECT 1' && stallStarted) recoveryQueryStarted = true;
      return pool.query(sql, params);
    },
  };
  const app = Fastify({ logger: { level: 'error', stream } });
  let base;
  try {
    await app.register(marketplaceRoutes, { db, getAuthUser: async () => null });
    base = await app.listen({ host: '127.0.0.1', port: 0 });
    check(new URL(base).hostname === '127.0.0.1', 'S128_HEALTH_SERVER_NOT_LOOPBACK');
    const stalledRequest = fetch(base + '/health/ready', { signal: AbortSignal.timeout(5_000) });
    for (let attempt = 0; attempt < 200 && !stallStarted; attempt += 1) await new Promise((resolveWait) => setTimeout(resolveWait, 5));
    check(stallStarted, 'S128_DATABASE_STALL_NOT_STARTED');
    const recoveryRequest = fetch(base + '/health/ready', { signal: AbortSignal.timeout(5_000) });
    for (let attempt = 0; attempt < 200 && !recoveryQueryStarted; attempt += 1) await new Promise((resolveWait) => setTimeout(resolveWait, 5));
    check(recoveryQueryStarted && pool.waitingCount === 1, 'S128_RECOVERY_REQUEST_NOT_PENDING');
    const live = await fetch(base + '/health/live', { signal: AbortSignal.timeout(5_000) });
    const liveBody = await live.json();
    check(live.status === 200 && live.headers.get('cache-control') === 'no-store' &&
      liveBody.status === 'ok' && Object.keys(liveBody).length === 1 && pool.waitingCount === 1,
    'S129_LIVENESS_FAILED_DURING_DATABASE_STALL');
    const [stalled, recovered] = await Promise.all([stalledRequest, recoveryRequest]);
    const [stalledBody, recoveredBody] = await Promise.all([stalled.json(), recovered.json()]);
    check(timeoutCode === '57014' && stalled.status === 503 && stalled.headers.get('cache-control') === 'no-store' &&
      stalledBody.status === 'unavailable' && Object.keys(stalledBody).length === 1, 'S128_TIMEOUT_RESPONSE_UNSAFE');
    check(recovered.status === 200 && recovered.headers.get('cache-control') === 'no-store' &&
      recoveredBody.status === 'ok' && Object.keys(recoveredBody).length === 1, 'S128_RECOVERY_FAILED');
    check(pool.totalCount === 1 && pool.idleCount === 1 && pool.waitingCount === 0, 'S128_POOL_CLIENT_LEAK');
    const logText = logs.join('');
    check(logText.includes('Datenbank nicht erreichbar') && !logText.includes(connectionString) &&
      !logText.includes('pg_sleep') && !logText.includes('57014'), 'S128_TIMEOUT_LOG_LEAK');
    console.log('PASS S128 real PostgreSQL statement-timeout on loopback, safe 503, queued recovery 200 and returned pool client.');
    console.log('PASS S129 process liveness stays 200 while actual PostgreSQL readiness is stalled; no database client is added.');
  } finally {
    if (base) await app.close();
    await pool.end();
  }
}

async function testMaintenanceConcurrency(connectionString) {
  const fixedNow = new Date('2026-12-31T00:00:00.000Z');
  const customerId = randomUUID();
  const specialistUserId = randomUUID();
  const specialistId = randomUUID();
  const staleId = randomUUID();
  const recentId = randomUUID();
  const bookedId = randomUUID();
  const nicheId = '33333333-3333-4333-8333-333333333301';
  const namedDsn = (applicationName) => {
    const url = new URL(connectionString);
    url.searchParams.set('application_name', applicationName);
    return url.href;
  };
  const webDb = createDb(namedDsn('s130_web_action'));
  const blocker = new pg.Client({ connectionString: namedDsn('s130_lock_owner'), connectionTimeoutMillis: 3_000, statement_timeout: 15_000 });
  const app = Fastify({ logger: false });
  const workerFile = resolve('scripts/test-maintenance-worker.mjs');
  const workerEnv = { ...safeEnv(), DATABASE_URL: namedDsn('s130_maintenance'), S130_FIXED_NOW: fixedNow.toISOString() };
  const runWorker = () => command(process.execPath, [workerFile], { cwd: process.cwd(), env: workerEnv, timeout: 20_000 });
  let base;
  let blockerConnected = false;
  let transactionOpen = false;
  let maintenancePromise;
  let webPromise;

  const waitForLock = async (applicationName, queryMarker, code) => {
    for (let attempt = 0; attempt < 250; attempt += 1) {
      const waiting = await client.query(
        `SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND application_name=$1
           AND state='active' AND wait_event_type='Lock' AND query ILIKE $2 LIMIT 1`,
        [applicationName, `%${queryMarker}%`],
      );
      if (waiting.rows.length === 1) return;
      await new Promise((resolveWait) => setTimeout(resolveWait, 20));
    }
    throw new Error(code);
  };
  const assertWorkerResult = (result, expectedChanged, code) => {
    check(result.code === 0, `${code}_EXIT`);
    let output;
    try { output = JSON.parse(result.stdout.trim()); }
    catch { throw new Error(`${code}_OUTPUT_INVALID`); }
    check(output.applied === true && output.changed === expectedChanged, code);
  };

  try {
    await blocker.connect();
    blockerConnected = true;
    await client.query(
      `INSERT INTO users (id,email,password_hash,role) VALUES
       ($1,$2,'s130-synthetic-hash','CUSTOMER'),($3,$4,'s130-synthetic-hash','SPECIALIST')`,
      [customerId, `s130-customer-${customerId}@example.invalid`, specialistUserId, `s130-specialist-${specialistUserId}@example.invalid`],
    );
    await client.query(
      `INSERT INTO specialist_profiles (id,user_id,company_name,postal_code,city,latitude,longitude,service_radius_km)
       VALUES ($1,$2,'S130 synthetic specialist','52525','Teststadt',0,0,25)`,
      [specialistId, specialistUserId],
    );
    await client.query(
      `INSERT INTO inquiries (id,customer_id,niche_id,status,created_at,updated_at) VALUES
       ($1,$2,$5,'SUBMITTED',$6::timestamptz-interval '45 days',$6::timestamptz-interval '45 days'),
       ($3,$2,$5,'SUBMITTED',$6::timestamptz-interval '45 days',$6::timestamptz-interval '1 day'),
       ($4,$2,$5,'BOOKED',$6::timestamptz-interval '60 days',$6::timestamptz-interval '45 days')`,
      [staleId, customerId, recentId, bookedId, nicheId, fixedNow],
    );
    await client.query('INSERT INTO inquiry_matches (inquiry_id,specialist_id,status) VALUES ($1,$2,\'PENDING\')', [staleId, specialistId]);

    await app.register(inquiriesWorkflowRoute, {
      db: webDb.db,
      getAuthUser: async () => ({ userId: customerId, role: 'CUSTOMER' }),
    });
    base = await app.listen({ host: '127.0.0.1', port: 0 });
    check(new URL(base).hostname === '127.0.0.1', 'S130_WEB_SERVER_NOT_LOOPBACK');

    await blocker.query('BEGIN');
    transactionOpen = true;
    await blocker.query('SELECT id FROM inquiries WHERE id=$1 FOR UPDATE', [staleId]);
    maintenancePromise = runWorker();
    await waitForLock('s130_maintenance', 'WITH expired', 'S130_MAINTENANCE_LOCK_WAIT_MISSING');
    webPromise = fetch(`${base}/inquiries/${staleId}/transition`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ targetStatus: 'CANCELED', expectedStatus: 'SUBMITTED' }),
      signal: AbortSignal.timeout(15_000),
    });
    await waitForLock('s130_web_action', 'FOR UPDATE', 'S130_WEB_ACTION_LOCK_WAIT_MISSING');
    await blocker.query('COMMIT');
    transactionOpen = false;

    const [firstWorker, webResponse] = await Promise.all([maintenancePromise, webPromise]);
    assertWorkerResult(firstWorker, 1, 'S130_MAINTENANCE_FIRST_APPLY_MISMATCH');
    const webBody = await webResponse.json();
    check(webResponse.status === 409 && webBody.error === 'INVALID_TRANSITION', 'S130_WEB_ACTION_NOT_SERIALIZED');

    const finalState = (await client.query(
      `SELECT i.status,i.updated_at,m.status AS match_status,
         (SELECT count(*)::int FROM inquiry_status_history h WHERE h.inquiry_id=i.id
           AND h.from_status='SUBMITTED' AND h.to_status='CANCELED') AS cancel_events
       FROM inquiries i JOIN inquiry_matches m ON m.inquiry_id=i.id WHERE i.id=$1`,
      [staleId],
    )).rows[0];
    check(finalState.status === 'CANCELED' && finalState.match_status === 'DECLINED' &&
      finalState.cancel_events === 1 && new Date(finalState.updated_at).getTime() === fixedNow.getTime(),
    'S130_SINGLE_SERIALIZED_TRANSITION_MISMATCH');

    const untouched = (await client.query(
      'SELECT id,status,updated_at FROM inquiries WHERE id=ANY($1::uuid[])', [[recentId, bookedId]],
    )).rows;
    const untouchedById = new Map(untouched.map((row) => [row.id, row]));
    check(untouched.length === 2 && untouchedById.get(recentId)?.status === 'SUBMITTED' &&
      untouchedById.get(recentId)?.updated_at.getTime() === fixedNow.getTime() - 24 * 60 * 60 * 1_000 &&
      untouchedById.get(bookedId)?.status === 'BOOKED' &&
      untouchedById.get(bookedId)?.updated_at.getTime() === fixedNow.getTime() - 45 * 24 * 60 * 60 * 1_000,
    'S130_UNRELATED_ROWS_CHANGED');

    const repeatedWorker = await runWorker();
    assertWorkerResult(repeatedWorker, 0, 'S130_MAINTENANCE_REPLAY_NOT_IDEMPOTENT');
    console.log('PASS S130 two isolated local processes serialized fixed-clock maintenance against the real HTTP cancellation route; one transition, idempotent replay and unrelated rows unchanged.');
  } finally {
    if (transactionOpen) await blocker.query('ROLLBACK').catch(() => {});
    await Promise.all([maintenancePromise?.catch(() => {}), webPromise?.catch(() => {})]);
    if (base) await app.close().catch(() => {});
    await webDb.pool.end().catch(() => {});
    if (blockerConnected) await blocker.end().catch(() => {});
  }
}

async function testInquiryCustomerIndexPlan() {
  const targetCustomerId = randomUUID();
  const noiseCustomerIds = Array.from({ length: 128 }, () => randomUUID());
  const customerIds = [targetCustomerId, ...noiseCustomerIds];
  const targetCount = 64;
  const noiseCount = 12_000;
  const targetInquiryIds = Array.from({ length: targetCount }, () => randomUUID());
  const noiseInquiryIds = Array.from({ length: noiseCount }, () => randomUUID());
  const inquiryIds = [...targetInquiryIds, ...noiseInquiryIds];
  const inquiryOwners = [
    ...Array(targetCount).fill(targetCustomerId),
    ...noiseInquiryIds.map((_id, index) => noiseCustomerIds[index % noiseCustomerIds.length]),
  ];
  const nicheId = '33333333-3333-4333-8333-333333333301';

  await client.query(
    `INSERT INTO users (id,email,password_hash,role)
     SELECT id,'s131-' || id::text || '@example.invalid','s131-synthetic-hash','CUSTOMER'
     FROM unnest($1::uuid[]) AS fixture(id)`,
    [customerIds],
  );
  await client.query(
    `INSERT INTO inquiries (id,customer_id,niche_id,status,updated_at)
     SELECT fixture.inquiry_id,fixture.customer_id,$3::uuid,'SUBMITTED',
       now()-fixture.ordinality*interval '1 second'
     FROM unnest($1::uuid[],$2::uuid[]) WITH ORDINALITY AS fixture(inquiry_id,customer_id,ordinality)`,
    [inquiryIds, inquiryOwners, nicheId],
  );
  await client.query('ANALYZE inquiries');

  let capturedSql;
  let capturedParams;
  const captureDb = {
    query: async (sql, params) => {
      capturedSql = sql;
      capturedParams = params;
      return { rows: [] };
    },
  };
  await new MarketplaceService(captureDb).listInquiries({ userId: targetCustomerId, role: 'CUSTOMER' }, 100);
  check(typeof capturedSql === 'string' && Array.isArray(capturedParams), 'S131_REAL_QUERY_NOT_CAPTURED');

  const explained = await client.query(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${capturedSql}`, capturedParams);
  const root = explained.rows[0]?.['QUERY PLAN']?.[0];
  check(Boolean(root?.Plan), 'S131_EXPLAIN_PLAN_MISSING');
  const nodes = [];
  const visit = (node) => {
    nodes.push(node);
    for (const child of node.Plans ?? []) visit(child);
  };
  visit(root.Plan);
  const customerIndexNodes = nodes.filter((node) => node['Index Name'] === 'inquiries_customer_updated_idx');
  check(customerIndexNodes.length > 0, 'S131_CUSTOMER_INQUIRY_INDEX_NOT_USED');
  check(root.Plan['Actual Rows'] === targetCount, 'S131_EXPLAIN_FIXTURE_RESULT_MISMATCH');
  console.log(`PASS S131 actual MarketplaceService.listInquiries customer query used inquiries_customer_updated_idx on ${inquiryIds.length} synthetic inquiries; EXPLAIN actual rows=${root.Plan['Actual Rows']}, no performance claim.`);
}

async function runMigrator(script, cwd, databaseUrl) {
  const env = {
    PATH: process.env.PATH ?? '/usr/bin:/bin',
    ...(process.env.HOME ? { HOME: process.env.HOME } : {}),
    TMPDIR: process.env.TMPDIR ?? tmpdir(),
    LANG: process.env.LANG ?? 'C.UTF-8',
    LC_ALL: process.env.LC_ALL ?? 'C.UTF-8',
    NODE_ENV: 'test',
    NODE_OPTIONS: `--import=${networkPreload}`,
    DATABASE_URL: databaseUrl,
  };
  return command(process.execPath, [script], { cwd, env, timeout: 60_000 });
}

async function readSchemaInventory(client) {
  const tables = (await client.query(
    "SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=current_schema() AND c.relkind IN ('r','p') AND c.relname<>'schema_migrations' ORDER BY c.relname",
  )).rows.map((row) => row.name);
  const constraints = (await client.query(
    "SELECT t.relname AS table_name,k.conname AS name,k.contype::text AS kind FROM pg_constraint k JOIN pg_class t ON t.oid=k.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname=current_schema() AND t.relname<>'schema_migrations' ORDER BY t.relname,k.conname,k.contype",
  )).rows.map((row) => `${row.table_name}.${row.name}:${row.kind}`);
  return { tables, constraints };
}

async function readRelationInventory(client) {
  return (await client.query(
    "SELECT c.relkind::text AS kind,c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=current_schema() AND c.relkind IN ('r','p','v','m','S','f') AND c.relname<>'schema_migrations' ORDER BY c.relkind::text COLLATE \"C\",c.relname::text COLLATE \"C\"",
  )).rows.map((row) => `${row.kind}:${row.name}`);
}

const quoteIdentifier = (value) => `"${value.replaceAll('"', '""')}"`;

const bin = await postgresBinDirectory();
const root = await mkdtemp(join(tmpdir(), 'speziell-s42-pg-'));
const marker = randomBytes(16).toString('hex');
const markerPath = join(root, '.speziell-s42-owner');
const dataDir = join(root, 'data');
const logPath = join(root, 'postgres.log');
const workspace = join(root, 'work');
const suffix = randomBytes(10).toString('hex');
const database = `speziell_internal_test_${suffix}`;
const schema = `speziell_internal_test_${randomBytes(10).toString('hex')}`;
const password = randomBytes(32).toString('base64url');
const port = await freeLoopbackPort();
const passwordFile = join(root, '.postgres-password');
const pgPassFile = join(root, '.pgpass');
const pgCtl = join(bin, 'pg_ctl');
let started = false;
let admin;
let client;
let referenceClient;
let restoredClient;
let privacyDb;
let completed = false;

try {
  await chmod(root, 0o700);
  await writeFile(markerPath, marker, { mode: 0o600, flag: 'wx' });
  await writeFile(passwordFile, `${password}\n`, { mode: 0o600, flag: 'wx' });
  await writeFile(pgPassFile, `127.0.0.1:${port}:*:${role}:${password}\n`, { mode: 0o600, flag: 'wx' });
  const init = await command(join(bin, 'initdb'), [
    '-D', dataDir, '--username', role, '--pwfile', passwordFile,
    '--auth-host=scram-sha-256', '--auth-local=trust', '--encoding=UTF8', '--locale=C.UTF-8', '--no-instructions',
  ], { timeout: 60_000 });
  check(init.code === 0, 'S42_POSTGRES_INITDB_FAILED');

  const listenOptions = `-h 127.0.0.1 -p ${port} -c listen_addresses=127.0.0.1 -c unix_socket_directories=${root}`;
  const start = await command(pgCtl, ['-D', dataDir, '-l', logPath, '-o', listenOptions, '-w', 'start'], { timeout: 60_000 });
  check(start.code === 0, 'S42_POSTGRES_START_FAILED');
  started = true;

  const adminDsn = `postgres://${role}:${password}@127.0.0.1:${port}/postgres`;
  await waitForDatabase(adminDsn);
  admin = new pg.Client({ connectionString: adminDsn, connectionTimeoutMillis: 3_000, statement_timeout: 15_000 });
  await admin.connect();
  const identity = (await admin.query('SELECT current_database() AS database,current_user AS role,host(inet_server_addr()) AS address')).rows[0];
  check(identity.database === 'postgres' && identity.role === role && identity.address === '127.0.0.1', 'S42_POSTGRES_IDENTITY_MISMATCH');
  await admin.query(`CREATE DATABASE "${database}"`);
  await admin.end();
  admin = undefined;

  const baseDsn = `postgres://${role}:${password}@127.0.0.1:${port}/${database}`;
  const target = internalTarget({
    SPEZIELL_INTERNAL_TEST: '1',
    SPEZIELL_INTERNAL_TEST_DATABASE_URL: baseDsn,
    SPEZIELL_INTERNAL_TEST_SCHEMA: schema,
  });
  admin = new pg.Client({ connectionString: target.adminDsn, connectionTimeoutMillis: 3_000, statement_timeout: 15_000 });
  await admin.connect();
  await assertDedicatedEmptyDb(admin, target);
  await admin.query(`CREATE SCHEMA ${schemaIdentifier(schema)}`);
  await admin.end();
  admin = undefined;

  const databaseUrl = isolatedDsn(target);
  client = new pg.Client({ connectionString: databaseUrl, connectionTimeoutMillis: 3_000, statement_timeout: 15_000 });
  await client.connect();
  await assertSchemaConnection(client, target);
  await testPoolTimeoutRecovery(databaseUrl);
  await mkdir(workspace, { mode: 0o700 });
  await cp(resolve('migrations'), join(workspace, 'migrations'), { recursive: true, errorOnExist: true });
  const migrationScript = resolve('dist/db/migrate.js');
  await access(migrationScript);
  const migrationDirectory = join(workspace, 'migrations');
  const migrationFiles = (await (await import('node:fs/promises')).readdir(migrationDirectory))
    .filter((name) => name.endsWith('.sql'));
  const orderedMigrationFiles = sortMigrationFiles(migrationFiles);
  check(orderedMigrationFiles.length > 0, 'S42_MIGRATIONS_MISSING');
  const digests = new Map();
  const migrationSources = [];
  for (const name of orderedMigrationFiles) {
    const source = await readFile(join(migrationDirectory, name), 'utf8');
    migrationSources.push({ name, sql: source });
    digests.set(name, createHash('sha256').update(source, 'utf8').digest('hex'));
  }

  const first = orderedMigrationFiles[0];
  const assertLedger = async () => {
    const rows = (await client.query('SELECT name,checksum FROM schema_migrations ORDER BY name')).rows;
    check(rows.length === digests.size, 'S42_LEDGER_COUNT_MISMATCH');
    check(rows.every((row) => digests.get(row.name) === row.checksum), 'S42_LEDGER_DIGEST_MISMATCH');
    return rows.length;
  };

  let result = await runMigrator(migrationScript, workspace, databaseUrl);
  check(result.code === 0, 'S42_FIRST_MIGRATION_RUN_FAILED');
  const firstCount = await assertLedger();
  result = await runMigrator(migrationScript, workspace, databaseUrl);
  check(result.code === 0 && await assertLedger() === firstCount, 'S42_MIGRATION_NOT_IDEMPOTENT');

  await client.query('BEGIN READ ONLY');
  try {
    const preflight = await inspectMigrationPreflight((statement) => client.query(statement), migrationSources);
    check(preflight.status === 'ready' && preflight.appliedCount === firstCount, 'S51_READY_PREFLIGHT_FAILED');
  } finally {
    await client.query('ROLLBACK');
  }
  check(await assertLedger() === firstCount, 'S51_READY_PREFLIGHT_WROTE_TO_LEDGER');

  // Simulate the exact legacy filename-only table and prove all rows get one baseline.
  await client.query('ALTER TABLE schema_migrations DROP COLUMN checksum');
  result = await runMigrator(migrationScript, workspace, databaseUrl);
  check(result.code === 0 && await assertLedger() === firstCount, 'S42_LEGACY_BASELINE_FAILED');
  result = await runMigrator(migrationScript, workspace, databaseUrl);
  check(result.code === 0 && await assertLedger() === firstCount, 'S42_LEGACY_BASELINE_NOT_IDEMPOTENT');

  // An applied-source drift must block a pending migration before any DDL or ledger write.
  const probeName = `99999999_s42_probe_${suffix}.sql`;
  const probePath = join(migrationDirectory, probeName);
  const probeSource = 'CREATE TABLE s42_pending_must_not_run (id integer PRIMARY KEY);\n';
  await writeFile(probePath, probeSource, { mode: 0o600, flag: 'wx' });
  await client.query('BEGIN READ ONLY');
  try {
    const preflight = await inspectMigrationPreflight((statement) => client.query(statement), [
      ...migrationSources,
      { name: probeName, sql: probeSource },
    ]);
    check(preflight.status === 'changes_needed' && preflight.pendingCount === 1, 'S51_PENDING_PREFLIGHT_FAILED');
  } finally {
    await client.query('ROLLBACK');
  }
  check(await assertLedger() === firstCount, 'S51_PENDING_PREFLIGHT_WROTE_TO_LEDGER');
  check((await client.query("SELECT to_regclass('s42_pending_must_not_run')::text AS relation")).rows[0].relation === null,
    'S51_PENDING_PREFLIGHT_EXECUTED_MIGRATION');
  console.log('PASS S51 read-only PostgreSQL preflight reported ready and pending states inside READ ONLY transactions without changing the ledger or running DDL.');

  const s55UserId = (await client.query(
    'INSERT INTO users(email,password_hash,role) VALUES ($1,$2,$3) RETURNING id',
    [`s55-race-${suffix}@example.invalid`, 'synthetic-s55-hash', 'CUSTOMER'],
  )).rows[0].id;
  const s55Secret = randomBytes(32).toString('hex');
  const s55Token = createToken(s55UserId, s55Secret);
  const s55Digest = tokenDigest(s55Token);
  const s55Db = createDb(databaseUrl);
  const revoker = new pg.Client({ connectionString: databaseUrl, connectionTimeoutMillis: 3_000, statement_timeout: 15_000 });
  let revocationOpen = false;
  let signalLockAttempt;
  const lockAttemptStarted = new Promise((resolveSignal) => { signalLockAttempt = resolveSignal; });
  try {
    await revoker.connect();
    await revoker.query('BEGIN');
    revocationOpen = true;
    await revoker.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [s55Digest]);
    await revoker.query(
      'INSERT INTO revoked_sessions (token_hash,expires_at) VALUES ($1,to_timestamp($2)) ON CONFLICT DO NOTHING',
      [s55Digest, Math.floor(Date.now() / 1000) + 12 * 3600],
    );

    const instrumentedAuthDb = {
      query: (...args) => s55Db.db.query(...args),
      transaction: (operation) => s55Db.db.transaction((tx) => operation({
        query: (sql, params) => {
          if (sql.includes('pg_advisory_xact_lock')) signalLockAttempt();
          return tx.query(sql, params);
        },
      })),
    };
    const getAuthUser = createGetAuthUser(instrumentedAuthDb, s55Secret);
    const inFlightAuth = getAuthUser({ headers: { authorization: `Bearer ${s55Token}` } });
    await lockAttemptStarted;
    let observedWait = false;
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const wait = (await client.query(
        "SELECT count(*)::int AS count FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND wait_event_type='Lock' AND query LIKE '%pg_advisory_xact_lock%'",
      )).rows[0];
      if (wait.count > 0) { observedWait = true; break; }
      await new Promise((resolveWait) => setTimeout(resolveWait, 25));
    }
    check(observedWait, 'S55_AUTH_DID_NOT_WAIT_FOR_REVOCATION_LOCK');
    await revoker.query('COMMIT');
    revocationOpen = false;
    check(await inFlightAuth === null, 'S55_STALE_AUTHORIZATION_SUCCEEDED');
    check((await client.query('SELECT count(*)::int AS count FROM revoked_sessions WHERE token_hash=$1', [s55Digest])).rows[0].count === 1,
      'S55_REVOCATION_NOT_COMMITTED');
  } finally {
    if (revocationOpen) await revoker.query('ROLLBACK').catch(() => {});
    await revoker.end().catch(() => {});
    await s55Db.pool.end().catch(() => {});
  }
  console.log('PASS S55 concurrent PostgreSQL transaction held the token advisory lock; the waiting auth recheck observed the committed revocation and denied stale access.');

  const originalDigest = digests.get(first);
  const probeLedgerCount = (await client.query('SELECT count(*)::int AS n FROM schema_migrations')).rows[0].n;
  await client.query('UPDATE schema_migrations SET checksum=$2 WHERE name=$1', [first, '0'.repeat(64)]);
  result = await runMigrator(migrationScript, workspace, databaseUrl);
  check(result.code !== 0, 'S42_DRIFT_NOT_REJECTED');
  const probe = (await client.query("SELECT to_regclass('s42_pending_must_not_run')::text AS relation")).rows[0];
  check(probe.relation === null, 'S42_PENDING_MIGRATION_RAN_AFTER_DRIFT');
  check((await client.query('SELECT count(*)::int AS n FROM schema_migrations')).rows[0].n === probeLedgerCount, 'S42_DRIFT_MUTATED_LEDGER');
  await client.query('UPDATE schema_migrations SET checksum=$2 WHERE name=$1', [first, originalDigest]);
  await rm(probePath);
  result = await runMigrator(migrationScript, workspace, databaseUrl);
  check(result.code === 0 && await assertLedger() === firstCount, 'S42_RECOVERY_AFTER_REPAIRED_DIGEST_FAILED');

  // A missing already-applied migration source must also fail closed.
  const sourcePath = join(migrationDirectory, first);
  const heldPath = `${sourcePath}.s42-held`;
  await rename(sourcePath, heldPath);
  try {
    result = await runMigrator(migrationScript, workspace, databaseUrl);
    check(result.code !== 0, 'S42_MISSING_APPLIED_FILE_NOT_REJECTED');
    check((await client.query('SELECT count(*)::int AS n FROM schema_migrations')).rows[0].n === firstCount, 'S42_MISSING_FILE_MUTATED_LEDGER');
  } finally {
    await rename(heldPath, sourcePath);
  }
  check(await assertLedger() === firstCount, 'S42_FINAL_LEDGER_INVALID');
  console.log(`PASS S42 PostgreSQL 16 isolated migrations: ${firstCount} SHA-256 digests, full legacy baseline, idempotency, drift-before-pending, missing-file refusal.`);

  const parallelDatabase = `speziell_internal_test_parallel_${suffix}`;
  const parallelSchema = `speziell_internal_test_parallel_${randomBytes(10).toString('hex')}`;
  admin = new pg.Client({ connectionString: adminDsn, connectionTimeoutMillis: 3_000, statement_timeout: 15_000 });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${parallelDatabase}"`);
  await admin.end();
  admin = undefined;

  const parallelBaseDsn = `postgres://${role}:${password}@127.0.0.1:${port}/${parallelDatabase}`;
  const parallelTarget = internalTarget({
    SPEZIELL_INTERNAL_TEST: '1',
    SPEZIELL_INTERNAL_TEST_DATABASE_URL: parallelBaseDsn,
    SPEZIELL_INTERNAL_TEST_SCHEMA: parallelSchema,
  });
  admin = new pg.Client({ connectionString: parallelTarget.adminDsn, connectionTimeoutMillis: 3_000, statement_timeout: 15_000 });
  await admin.connect();
  await assertDedicatedEmptyDb(admin, parallelTarget);
  await admin.query(`CREATE SCHEMA ${schemaIdentifier(parallelSchema)}`);
  await admin.end();
  admin = undefined;

  const parallelDsn = isolatedDsn(parallelTarget);
  const parallelWorkspace = join(root, 'parallel-work');
  await mkdir(parallelWorkspace, { mode: 0o700 });
  await cp(resolve('migrations'), join(parallelWorkspace, 'migrations'), { recursive: true, errorOnExist: true });
  const parallelMigrationDirectory = join(parallelWorkspace, 'migrations');
  const lockProbeName = `99999999_s46_lock_probe_${suffix}.sql`;
  await writeFile(
    join(parallelMigrationDirectory, lockProbeName),
    'SELECT pg_sleep(1.5);\nCREATE TABLE s46_migration_lock_probe (id integer PRIMARY KEY);\n',
    { mode: 0o600, flag: 'wx' },
  );
  const parallelFiles = (await (await import('node:fs/promises')).readdir(parallelMigrationDirectory))
    .filter((name) => name.endsWith('.sql'));
  const orderedParallelFiles = sortMigrationFiles(parallelFiles);
  const parallelDigests = new Map();
  for (const name of orderedParallelFiles) {
    const source = await readFile(join(parallelMigrationDirectory, name), 'utf8');
    parallelDigests.set(name, createHash('sha256').update(source, 'utf8').digest('hex'));
  }

  const parallelClient = new pg.Client({ connectionString: parallelDsn, connectionTimeoutMillis: 3_000, statement_timeout: 15_000 });
  try {
    await parallelClient.connect();
    await assertSchemaConnection(parallelClient, parallelTarget);
    const parallelResults = await Promise.all([
      runMigrator(migrationScript, parallelWorkspace, parallelDsn),
      runMigrator(migrationScript, parallelWorkspace, parallelDsn),
    ]);
    check(parallelResults.every((result) => result.code === 0), 'S46_CONCURRENT_MIGRATOR_FAILED');
    const ledger = (await parallelClient.query('SELECT name,checksum FROM schema_migrations ORDER BY name')).rows;
    check(ledger.length === orderedParallelFiles.length, 'S46_MIGRATION_LEDGER_COUNT_MISMATCH');
    check(ledger.every((row) => parallelDigests.get(row.name) === row.checksum), 'S46_MIGRATION_DIGEST_MISMATCH');
    const probe = (await parallelClient.query("SELECT to_regclass('s46_migration_lock_probe')::text AS relation")).rows[0];
    check(probe.relation !== null, 'S46_LOCK_PROBE_MISSING');
  } finally {
    await parallelClient.end().catch(() => {});
  }
  console.log(`PASS S46 two concurrent migrator processes serialized on an isolated PostgreSQL 16 database: ${orderedParallelFiles.length} files applied once with matching digests.`);

  const referenceDatabase = `speziell_internal_test_reference_${suffix}`;
  const referenceSchema = `speziell_internal_test_reference_${randomBytes(10).toString('hex')}`;
  admin = new pg.Client({ connectionString: adminDsn, connectionTimeoutMillis: 3_000, statement_timeout: 15_000 });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${referenceDatabase}"`);
  await admin.end();
  admin = undefined;

  const referenceBaseDsn = `postgres://${role}:${password}@127.0.0.1:${port}/${referenceDatabase}`;
  const referenceTarget = internalTarget({
    SPEZIELL_INTERNAL_TEST: '1',
    SPEZIELL_INTERNAL_TEST_DATABASE_URL: referenceBaseDsn,
    SPEZIELL_INTERNAL_TEST_SCHEMA: referenceSchema,
  });
  admin = new pg.Client({ connectionString: referenceTarget.adminDsn, connectionTimeoutMillis: 3_000, statement_timeout: 15_000 });
  await admin.connect();
  await assertDedicatedEmptyDb(admin, referenceTarget);
  await admin.query(`CREATE SCHEMA ${schemaIdentifier(referenceSchema)}`);
  await admin.end();
  admin = undefined;

  referenceClient = new pg.Client({ connectionString: isolatedDsn(referenceTarget), connectionTimeoutMillis: 3_000, statement_timeout: 15_000 });
  await referenceClient.connect();
  await assertSchemaConnection(referenceClient, referenceTarget);
  await referenceClient.query(`SET search_path TO ${schemaIdentifier(referenceSchema)}, public`);
  for (const name of orderedMigrationFiles) {
    await referenceClient.query(await readFile(join(migrationDirectory, name), 'utf8'));
  }

  const expectedInventory = await readSchemaInventory(referenceClient);
  const actualInventory = await readSchemaInventory(client);
  const isExactInventory = (difference) => Object.values(difference).every((values) => values.length === 0);
  check(isExactInventory(compareSchemaInventories(expectedInventory, actualInventory)), 'S47_SCHEMA_INVENTORY_MISMATCH');

  const extraTable = `s47_unexpected_${suffix}`;
  await client.query(`CREATE TABLE ${quoteIdentifier(extraTable)} (id integer PRIMARY KEY)`);
  try {
    const difference = compareSchemaInventories(expectedInventory, await readSchemaInventory(client));
    check(difference.unexpectedTables.includes(extraTable), 'S47_UNEXPECTED_TABLE_NOT_DETECTED');
  } finally {
    await client.query(`DROP TABLE IF EXISTS ${quoteIdentifier(extraTable)}`);
  }

  const removable = (await client.query(
    "SELECT t.relname AS table_name,k.conname AS name,k.contype::text AS kind,pg_get_constraintdef(k.oid) AS definition FROM pg_constraint k JOIN pg_class t ON t.oid=k.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname=current_schema() AND t.relname<>'schema_migrations' ORDER BY t.relname,k.conname,k.contype LIMIT 1",
  )).rows[0];
  check(removable, 'S47_NO_NAMED_CONSTRAINT_TO_PROBE');
  const constraintKey = `${removable.table_name}.${removable.name}:${removable.kind}`;
  await client.query(`ALTER TABLE ${quoteIdentifier(schema)}.${quoteIdentifier(removable.table_name)} DROP CONSTRAINT ${quoteIdentifier(removable.name)}`);
  try {
    const difference = compareSchemaInventories(expectedInventory, await readSchemaInventory(client));
    check(difference.missingConstraints.includes(constraintKey), 'S47_MISSING_CONSTRAINT_NOT_DETECTED');
  } finally {
    await client.query(`ALTER TABLE ${quoteIdentifier(schema)}.${quoteIdentifier(removable.table_name)} ADD CONSTRAINT ${quoteIdentifier(removable.name)} ${removable.definition}`);
  }
  const expectedRelations = await readRelationInventory(referenceClient);
  const actualRelations = await readRelationInventory(client);
  assertExactRelationInventory(expectedRelations, actualRelations);

  const missingRelation = `s122_missing_${suffix}`;
  await referenceClient.query(`CREATE TABLE ${quoteIdentifier(referenceSchema)}.${quoteIdentifier(missingRelation)} (id integer PRIMARY KEY)`);
  try {
    const difference = compareRelationInventories(await readRelationInventory(referenceClient), await readRelationInventory(client));
    check(difference.missingRelations.includes(`r:${missingRelation}`), 'S122_MISSING_RELATION_NOT_DETECTED');
    let rejected = false;
    try { assertExactRelationInventory(await readRelationInventory(referenceClient), await readRelationInventory(client)); }
    catch (error) { rejected = error?.message === 'S122_RELATION_INVENTORY_MISMATCH'; }
    check(rejected, 'S122_MISSING_RELATION_NOT_FAILED_CLOSED');
  } finally {
    await referenceClient.query(`DROP TABLE IF EXISTS ${quoteIdentifier(referenceSchema)}.${quoteIdentifier(missingRelation)}`);
  }

  const unexpectedRelation = `s122_unexpected_${suffix}`;
  await client.query(`CREATE TABLE ${quoteIdentifier(schema)}.${quoteIdentifier(unexpectedRelation)} (id integer PRIMARY KEY)`);
  try {
    const difference = compareRelationInventories(await readRelationInventory(referenceClient), await readRelationInventory(client));
    check(difference.unexpectedRelations.includes(`r:${unexpectedRelation}`), 'S122_UNEXPECTED_RELATION_NOT_DETECTED');
    let rejected = false;
    try { assertExactRelationInventory(await readRelationInventory(referenceClient), await readRelationInventory(client)); }
    catch (error) { rejected = error?.message === 'S122_RELATION_INVENTORY_MISMATCH'; }
    check(rejected, 'S122_UNEXPECTED_RELATION_NOT_FAILED_CLOSED');
  } finally {
    await client.query(`DROP TABLE IF EXISTS ${quoteIdentifier(schema)}.${quoteIdentifier(unexpectedRelation)}`);
  }
  assertExactRelationInventory(await readRelationInventory(referenceClient), await readRelationInventory(client));
  console.log('PASS S122 isolated PostgreSQL source/target inventory rejected missing and additional relations before data comparison; exact relation set restored.');

  check(isExactInventory(compareSchemaInventories(expectedInventory, await readSchemaInventory(client))), 'S47_SCHEMA_NOT_RESTORED');
  await referenceClient.end();
  referenceClient = undefined;
  console.log(`PASS S47 compared ${expectedInventory.tables.length} tables and ${expectedInventory.constraints.length} named constraints against direct migration replay; unexpected-table and missing-constraint probes were detected and restored.`);

  const nicheId = '33333333-3333-4333-8333-333333333301';
  const seedCustomerId = (await client.query(
    'INSERT INTO users(email,password_hash,role) VALUES ($1,$2,$3) RETURNING id',
    [`s49-customer-${suffix}@example.invalid`, 'synthetic-s49-hash', 'CUSTOMER'],
  )).rows[0].id;
  const specialistUserId = (await client.query(
    'INSERT INTO users(email,password_hash,role) VALUES ($1,$2,$3) RETURNING id',
    [`s49-specialist-${suffix}@example.invalid`, 'synthetic-s49-hash', 'SPECIALIST'],
  )).rows[0].id;
  const specialistId = (await client.query(
    'INSERT INTO specialist_profiles(user_id,company_name,postal_code,city,latitude,longitude,service_radius_km) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id',
    [specialistUserId, 'S49 Synthetic Studio', '10115', 'Berlin', 52.53, 13.38, 30],
  )).rows[0].id;
  const seedInquiryId = (await client.query(
    'INSERT INTO inquiries(customer_id,niche_id) VALUES ($1,$2) RETURNING id', [seedCustomerId, nicheId],
  )).rows[0].id;
  await client.query(
    "INSERT INTO inquiry_matches(inquiry_id,specialist_id,status) VALUES ($1,$2,'PENDING')",
    [seedInquiryId, specialistId],
  );
  const seedHistoryId = (await client.query(
    'SELECT id::text AS id FROM inquiry_status_history WHERE inquiry_id=$1', [seedInquiryId],
  )).rows[0]?.id;
  check(seedHistoryId, 'S49_SOURCE_HISTORY_SEQUENCE_MISSING');
  const seedMessage = (await client.query(
    'INSERT INTO inquiry_messages(inquiry_id,specialist_id,sender_user_id,body,client_message_id) VALUES ($1,$2,$3,$4,$5) RETURNING id,message_seq::text AS message_seq',
    [seedInquiryId, specialistId, seedCustomerId, 'synthetic S49 pre-restore message', randomUUID()],
  )).rows[0];

  const archivePath = join(root, `s49-${suffix}.dump`);
  const pgToolEnv = {
    ...safeEnv(), PGHOST: '127.0.0.1', PGPORT: String(port), PGUSER: role, PGPASSFILE: pgPassFile,
  };
  const dump = await command(join(bin, 'pg_dump'), [
    '--format=custom', '--no-owner', '--no-privileges', `--schema=${schema}`,
    `--file=${archivePath}`, `--dbname=${database}`,
  ], { env: pgToolEnv, timeout: 60_000 });
  check(dump.code === 0, 'S49_PG_DUMP_FAILED');
  const archiveInfo = await stat(archivePath);
  check(archiveInfo.size > 0 && archiveInfo.size <= 32 * 1024 * 1024, 'S49_ARCHIVE_SIZE_INVALID');

  const restoreDatabase = `speziell_internal_test_restore_${suffix}`;
  admin = new pg.Client({ connectionString: adminDsn, connectionTimeoutMillis: 3_000, statement_timeout: 15_000 });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${restoreDatabase}"`);
  await admin.end();
  admin = undefined;
  const restoreBaseDsn = `postgres://${role}:${password}@127.0.0.1:${port}/${restoreDatabase}`;
  const restoreTarget = internalTarget({
    SPEZIELL_INTERNAL_TEST: '1',
    SPEZIELL_INTERNAL_TEST_DATABASE_URL: restoreBaseDsn,
    SPEZIELL_INTERNAL_TEST_SCHEMA: schema,
  });
  admin = new pg.Client({ connectionString: restoreTarget.adminDsn, connectionTimeoutMillis: 3_000, statement_timeout: 15_000 });
  await admin.connect();
  await assertDedicatedEmptyDb(admin, restoreTarget);
  await admin.end();
  admin = undefined;

  const restored = await command(join(bin, 'pg_restore'), [
    '--exit-on-error', '--no-owner', '--no-privileges', `--dbname=${restoreDatabase}`, archivePath,
  ], { env: pgToolEnv, timeout: 60_000 });
  check(restored.code === 0, 'S49_PG_RESTORE_FAILED');
  restoredClient = new pg.Client({ connectionString: isolatedDsn(restoreTarget), connectionTimeoutMillis: 3_000, statement_timeout: 15_000 });
  await restoredClient.connect();
  await assertSchemaConnection(restoredClient, restoreTarget);
  check((await restoredClient.query('SELECT id FROM inquiries WHERE id=$1', [seedInquiryId])).rows.length === 1, 'S49_RESTORED_REFERENCE_MISSING');

  const newCustomerId = (await restoredClient.query(
    'INSERT INTO users(email,password_hash,role) VALUES ($1,$2,$3) RETURNING id',
    [`s49-after-restore-${suffix}@example.invalid`, 'synthetic-s49-hash', 'CUSTOMER'],
  )).rows[0].id;
  const newInquiryId = (await restoredClient.query(
    'INSERT INTO inquiries(customer_id,niche_id) VALUES ($1,$2) RETURNING id', [newCustomerId, nicheId],
  )).rows[0].id;
  const newHistoryId = (await restoredClient.query(
    'SELECT id::text AS id FROM inquiry_status_history WHERE inquiry_id=$1', [newInquiryId],
  )).rows[0]?.id;
  check(newCustomerId !== seedCustomerId && newInquiryId !== seedInquiryId, 'S49_UUID_COLLISION_AFTER_RESTORE');
  check(newHistoryId && BigInt(newHistoryId) > BigInt(seedHistoryId), 'S49_BIGSERIAL_DID_NOT_ADVANCE');

  const newMessage = (await restoredClient.query(
    'INSERT INTO inquiry_messages(inquiry_id,specialist_id,sender_user_id,body,client_message_id) VALUES ($1,$2,$3,$4,$5) RETURNING id,message_seq::text AS message_seq',
    [seedInquiryId, specialistId, newCustomerId, 'synthetic S49 post-restore message', randomUUID()],
  )).rows[0];
  check(newMessage.id !== seedMessage.id && BigInt(newMessage.message_seq) > BigInt(seedMessage.message_seq), 'S49_MESSAGE_SEQUENCE_DID_NOT_ADVANCE');
  const references = (await restoredClient.query(
    'SELECT i.id,u.id AS customer_id,n.id AS niche_id FROM inquiries i JOIN users u ON u.id=i.customer_id JOIN niches n ON n.id=i.niche_id WHERE i.id=$1',
    [newInquiryId],
  )).rows[0];
  check(references?.id === newInquiryId && references.customer_id === newCustomerId && references.niche_id === nicheId, 'S49_RESTORED_FOREIGN_KEYS_INVALID');
  const messageReferences = (await restoredClient.query(
    'SELECT m.id,i.id AS inquiry_id,p.id AS specialist_id FROM inquiry_messages m JOIN inquiries i ON i.id=m.inquiry_id JOIN specialist_profiles p ON p.id=m.specialist_id WHERE m.id=$1',
    [newMessage.id],
  )).rows[0];
  check(messageReferences?.inquiry_id === seedInquiryId && messageReferences.specialist_id === specialistId, 'S49_MESSAGE_FOREIGN_KEYS_INVALID');
  const sequenceValue = (await restoredClient.query(
    "SELECT currval(pg_get_serial_sequence($1,'id')::regclass)::text AS value",
    [`${schema}.inquiry_status_history`],
  )).rows[0]?.value;
  check(sequenceValue && BigInt(sequenceValue) >= BigInt(newHistoryId), 'S49_RESTORED_SEQUENCE_STATE_INVALID');
  const distinctMessages = (await restoredClient.query(
    'SELECT count(*)::int AS total,count(DISTINCT message_seq)::int AS distinct_count FROM inquiry_messages WHERE inquiry_id=$1 AND specialist_id=$2',
    [seedInquiryId, specialistId],
  )).rows[0];
  check(distinctMessages.total >= 2 && distinctMessages.total === distinctMessages.distinct_count, 'S49_DUPLICATE_MESSAGE_SEQUENCE');
  await restoredClient.end();
  restoredClient = undefined;
  console.log('PASS S49 local PostgreSQL 16 custom archive restored into a fresh database; post-restore UUIDs, foreign keys, history bigserial, and message sequence advanced without cleanup.');

  const s62CustomerHash = 'S62_SYNTHETIC_CUSTOMER_PASSWORD_HASH_CANARY';
  const s62SellerHash = 'S62_SYNTHETIC_SELLER_PASSWORD_HASH_CANARY';
  const s62CustomerBody = 'S62_SYNTHETIC_CUSTOMER_OWN_MESSAGE_BODY';
  const s62SellerBody = 'S62_SYNTHETIC_SELLER_FOREIGN_MESSAGE_BODY';
  const s62CustomerBytes = Buffer.from('S62_SYNTHETIC_CUSTOMER_PRIVATE_MEDIA_BYTES');
  const s62SellerBytes = Buffer.from('S62_SYNTHETIC_SELLER_PRIVATE_MEDIA_BYTES');
  const s62Customer = (await client.query(
    'INSERT INTO users(email,password_hash,role) VALUES ($1,$2,$3) RETURNING id,email',
    [`s62-customer-${suffix}@example.invalid`, s62CustomerHash, 'CUSTOMER'],
  )).rows[0];
  const s62Seller = (await client.query(
    'INSERT INTO users(email,password_hash,role) VALUES ($1,$2,$3) RETURNING id,email',
    [`s62-seller-${suffix}@example.invalid`, s62SellerHash, 'SPECIALIST'],
  )).rows[0];
  const s62CustomerBaseline = await collectReviewExport(client, s62Customer.id);
  const s62SellerBaseline = await collectReviewExport(client, s62Seller.id);
  const s62Sections = Object.keys(s62CustomerBaseline.records);
  check(s62Sections.length > 40 && s62Sections.length === Object.keys(s62SellerBaseline.records).length
      && s62Sections.every((section) => Array.isArray(s62CustomerBaseline.records[section]) && Array.isArray(s62SellerBaseline.records[section])
        && (section === 'account' || (s62CustomerBaseline.records[section].length === 0 && s62SellerBaseline.records[section].length === 0)))
      && Object.values(s62CustomerBaseline.inventory.references).every((count) => count === 0)
      && Object.values(s62SellerBaseline.inventory.references).every((count) => count === 0),
    'S62_BASELINE_FOREIGN_OR_UNSCOPED_RECORD_EXPORTED');
  const s62Profile = (await client.query(
    'INSERT INTO specialist_profiles(user_id,company_name,postal_code,city,latitude,longitude,service_radius_km) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id',
    [s62Seller.id, 'S62 Synthetic Studio', '10115', 'Berlin', 52.53, 13.38, 30],
  )).rows[0].id;
  const s62Inquiry = (await client.query(
    'INSERT INTO inquiries(customer_id,niche_id) VALUES ($1,$2) RETURNING id',
    [s62Customer.id, nicheId],
  )).rows[0].id;
  await client.query("INSERT INTO inquiry_matches(inquiry_id,specialist_id,status) VALUES ($1,$2,'PENDING')", [s62Inquiry, s62Profile]);
  await client.query(
    'INSERT INTO inquiry_messages(inquiry_id,specialist_id,sender_user_id,body,client_message_id) VALUES ($1,$2,$3,$4,$5),($1,$2,$6,$7,$8)',
    [s62Inquiry, s62Profile, s62Customer.id, s62CustomerBody, randomUUID(), s62Seller.id, s62SellerBody, randomUUID()],
  );
  const s62CustomerMediaKey = `${randomUUID()}.jpg`;
  const s62SellerMediaKey = `${randomUUID()}.jpg`;
  await client.query(
    'INSERT INTO media_files(key,owner_user_id,mime,data) VALUES ($1,$2,$3,$4),($5,$6,$3,$7)',
    [s62CustomerMediaKey, s62Customer.id, 'image/jpeg', s62CustomerBytes, s62SellerMediaKey, s62Seller.id, s62SellerBytes],
  );
  const s62Token = createToken(s62Customer.id, randomBytes(32).toString('hex'));
  const s62TokenDigest = tokenDigest(s62Token);
  await client.query('INSERT INTO revoked_sessions(token_hash,expires_at) VALUES ($1,to_timestamp($2))',
    [s62TokenDigest, Math.floor(Date.now() / 1000) + 3600]);

  const s62CustomerExport = await collectReviewExport(client, s62Customer.id);
  const s62SellerExport = await collectReviewExport(client, s62Seller.id);
  const s62CustomerJson = JSON.stringify(s62CustomerExport);
  const s62SellerJson = JSON.stringify(s62SellerExport);
  check(s62Sections.length === Object.keys(s62CustomerExport.records).length && s62Sections.length === Object.keys(s62SellerExport.records).length
      && s62Sections.every((section) => Array.isArray(s62CustomerExport.records[section]) && Array.isArray(s62SellerExport.records[section])),
    'S62_EXPORT_SECTION_INVENTORY_INCOMPLETE');
  check(s62CustomerExport.accountId === s62Customer.id && s62CustomerExport.records.account[0]?.email === s62Customer.email
      && s62SellerExport.accountId === s62Seller.id && s62SellerExport.records.account[0]?.email === s62Seller.email
      && !s62CustomerJson.includes(s62Seller.email) && !s62SellerJson.includes(s62Customer.email),
    'S62_FOREIGN_ACCOUNT_DATA_EXPORTED');
  check(s62CustomerExport.records.ownInquiries.some((row) => row.id === s62Inquiry)
      && s62SellerExport.records.ownInquiries.every((row) => row.id !== s62Inquiry),
    'S62_CUSTOMER_INQUIRY_OWNER_SCOPE_WRONG');
  check(s62CustomerExport.records.ownSentMessages.some((row) => row.body === s62CustomerBody)
      && s62CustomerExport.records.ownSentMessages.every((row) => row.body !== s62SellerBody)
      && s62SellerExport.records.ownSentMessages.some((row) => row.body === s62SellerBody)
      && s62SellerExport.records.ownSentMessages.every((row) => row.body !== s62CustomerBody)
      && s62CustomerExport.records.involvedIncomingMessageMetadata.length === 1
      && s62CustomerExport.records.involvedIncomingMessageMetadata[0]?.inquiry_id === s62Inquiry
      && s62SellerExport.records.involvedIncomingMessageMetadata.length === 1
      && s62SellerExport.records.involvedIncomingMessageMetadata[0]?.inquiry_id === s62Inquiry
      && s62CustomerExport.records.involvedIncomingMessageMetadata.every((row) => !('body' in row))
      && s62SellerExport.records.involvedIncomingMessageMetadata.every((row) => !('body' in row))
      && !s62CustomerJson.includes(s62SellerBody) && !s62SellerJson.includes(s62CustomerBody),
    'S62_FOREIGN_MESSAGE_BODY_EXPORTED');
  check(s62CustomerExport.records.involvedOfferRecords.some((row) => row.inquiry_id === s62Inquiry && row.status === 'PENDING')
      && s62SellerExport.records.involvedOfferRecords.some((row) => row.inquiry_id === s62Inquiry && row.status === 'PENDING'),
    'S62_ALLOWED_PARTICIPATION_METADATA_MISSING');
  check(s62CustomerExport.records.ownMediaMetadata.length === 1 && s62CustomerExport.records.ownMediaMetadata[0]?.key === s62CustomerMediaKey
      && s62SellerExport.records.ownMediaMetadata.length === 1 && s62SellerExport.records.ownMediaMetadata[0]?.key === s62SellerMediaKey
      && s62CustomerExport.records.ownMediaMetadata.every((row) => !('data' in row))
      && s62SellerExport.records.ownMediaMetadata.every((row) => !('data' in row))
      && !s62CustomerJson.includes(s62SellerMediaKey) && !s62SellerJson.includes(s62CustomerMediaKey)
      && !s62CustomerJson.includes(s62CustomerBytes.toString()) && !s62CustomerJson.includes(s62SellerBytes.toString())
      && !s62SellerJson.includes(s62CustomerBytes.toString()) && !s62SellerJson.includes(s62SellerBytes.toString()),
    'S62_FOREIGN_OR_RAW_MEDIA_EXPORTED');
  check(!s62CustomerJson.includes(s62CustomerHash) && !s62CustomerJson.includes(s62SellerHash)
      && !s62SellerJson.includes(s62CustomerHash) && !s62SellerJson.includes(s62SellerHash)
      && !s62CustomerJson.includes(s62Token) && !s62CustomerJson.includes(s62TokenDigest)
      && !s62SellerJson.includes(s62Token) && !s62SellerJson.includes(s62TokenDigest),
    'S62_CREDENTIAL_OR_TOKEN_EXPORTED');
  console.log(`PASS S62 synthetic two-account PostgreSQL export: ${s62Sections.length} sections returned arrays; own account/inquiry/message/media data scoped correctly, only participation metadata shared, password hashes, token/digest, foreign message bodies, and media bytes omitted.`);

  privacyDb = createDb(databaseUrl);
  let releaseSnapshotRead;
  const snapshotReadReleased = new Promise((resolveRelease) => { releaseSnapshotRead = resolveRelease; });
  let signalSnapshotRead;
  const snapshotReadReached = new Promise((resolveSignal) => { signalSnapshotRead = resolveSignal; });
  let heldSnapshotQuery = false;
  const snapshotDb = {
    query: (...args) => privacyDb.db.query(...args),
    transaction: (operation) => privacyDb.db.transaction((tx) => operation({
      query: async (sql, params) => {
        const result = await tx.query(sql, params);
        if (!heldSnapshotQuery && sql === 'SELECT role FROM users WHERE id=$1') {
          heldSnapshotQuery = true;
          signalSnapshotRead();
          await snapshotReadReleased;
        }
        return result;
      },
    })),
  };
  const s63ExportPromise = collectReviewExport(snapshotDb, s62Customer.id);
  await snapshotReadReached;
  const s63UpdatedEmail = `s63-updated-${suffix}@example.invalid`;
  const s63NewMessage = 'S63_SYNTHETIC_POST_SNAPSHOT_MESSAGE';
  await client.query('BEGIN');
  try {
    await client.query('UPDATE users SET email=$2 WHERE id=$1', [s62Customer.id, s63UpdatedEmail]);
    await client.query(
      'INSERT INTO inquiry_messages(inquiry_id,specialist_id,sender_user_id,body,client_message_id) VALUES ($1,$2,$3,$4,$5)',
      [s62Inquiry, s62Profile, s62Customer.id, s63NewMessage, randomUUID()],
    );
    await client.query('COMMIT');
  } finally {
    releaseSnapshotRead();
  }
  const s63Snapshot = await s63ExportPromise;
  const s63ActualAccount = (await client.query('SELECT email FROM users WHERE id=$1', [s62Customer.id])).rows[0];
  const s63ActualMessages = (await client.query(
    'SELECT body FROM inquiry_messages WHERE inquiry_id=$1 AND sender_user_id=$2 ORDER BY message_seq',
    [s62Inquiry, s62Customer.id],
  )).rows;
  check(s63Snapshot.records.account[0]?.email === s62Customer.email
      && s63Snapshot.inventory.references.sentMessages === 1
      && s63Snapshot.records.ownSentMessages.length === 1
      && s63Snapshot.records.ownSentMessages[0]?.body === s62CustomerBody
      && !JSON.stringify(s63Snapshot).includes(s63NewMessage),
    'S63_MIXED_EXPORT_SNAPSHOT_OBSERVED');
  check(s63ActualAccount.email === s63UpdatedEmail && s63ActualMessages.length === 2
      && s63ActualMessages.some((row) => row.body === s63NewMessage),
    'S63_CONCURRENT_UPDATE_NOT_COMMITTED');
  console.log('PASS S63 PostgreSQL repeatable-read export: concurrent email/message commit appeared in live state but not in the held snapshot; inventory and rows stayed consistent.');

  const s64Operator = (await client.query(
    'INSERT INTO users(email,password_hash,role) VALUES ($1,$2,$3) RETURNING id',
    [`s64-operator-${suffix}@example.invalid`, s62CustomerHash, 'CUSTOMER'],
  )).rows[0];
  const s64OldDate = new Date(Date.now() - 86_400_000);
  await client.query(
    'INSERT INTO wishes(customer,title,region,description,budget,created_at) VALUES ($1,$2,$3,$4,$5,$6)',
    [s64Operator.id, 'S64 synthetic wish', 'Synthetic region', 'Synthetic retention fixture', 100, s64OldDate],
  );
  await client.query(
    'INSERT INTO pilot_inquiries(inquiry_id,operator_id,evidence,linked_at) VALUES ($1,$2,$3,$4)',
    [s62Inquiry, s64Operator.id, 'S64 synthetic operator link evidence', s64OldDate],
  );
  const s64KnownInventory = await accountInventory(client, s64Operator.id);
  const s64Retention = await retentionInventory(client, new Date(Date.now() + 60_000));
  check(s64KnownInventory.unknownForeignKeys === 0
      && s64KnownInventory.references.wishes === 1
      && s64KnownInventory.references.pilotInquiryLinks === 1
      && s64KnownInventory.blockers.includes('pilotInquiryLinks')
      && !s64KnownInventory.eligibleForUnusedAccountRowErasure
      && s64Retention.counts.oldWishes >= 1
      && s64Retention.counts.oldPilotInquiryLinks >= 1,
    'S64_KNOWN_USER_FK_OR_RETENTION_INVENTORY_MISSING');
  await client.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
  let s64KnownEraseCode = 'NO_ERROR';
  try { await eraseUnusedAccount(client, s64Operator.id); }
  catch (error) { s64KnownEraseCode = error?.code; }
  await client.query('ROLLBACK');
  check(s64KnownEraseCode === 'ERASURE_MANUAL_REVIEW_REQUIRED'
      && (await client.query('SELECT id FROM users WHERE id=$1', [s64Operator.id])).rows.length === 1
      && (await client.query('SELECT inquiry_id FROM pilot_inquiries WHERE inquiry_id=$1 AND operator_id=$2', [s62Inquiry, s64Operator.id])).rows.length === 1,
    'S64_KNOWN_USER_FK_ERASURE_NOT_BLOCKED');

  const s64UnreviewedUser = (await client.query(
    'INSERT INTO users(email,password_hash,role) VALUES ($1,$2,$3) RETURNING id',
    [`s64-unreviewed-${suffix}@example.invalid`, s62CustomerHash, 'CUSTOMER'],
  )).rows[0];
  const s64UnknownTable = `s64_unknown_user_fk_${suffix}`;
  await client.query(`CREATE TABLE ${quoteIdentifier(s64UnknownTable)} (user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE)`);
  try {
    await client.query(`INSERT INTO ${quoteIdentifier(s64UnknownTable)}(user_id) VALUES ($1)`, [s64UnreviewedUser.id]);
    const s64UnknownInventory = await accountInventory(client, s64UnreviewedUser.id);
    check(s64UnknownInventory.unknownForeignKeys === 1
        && s64UnknownInventory.blockers.includes('schemaReviewRequired')
        && !s64UnknownInventory.eligibleForUnusedAccountRowErasure,
      'S64_UNKNOWN_USER_FK_NOT_DETECTED');
    await client.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
    let s64UnknownEraseCode = 'NO_ERROR';
    try { await eraseUnusedAccount(client, s64UnreviewedUser.id); }
    catch (error) { s64UnknownEraseCode = error?.code; }
    await client.query('ROLLBACK');
    check(s64UnknownEraseCode === 'ERASURE_MANUAL_REVIEW_REQUIRED'
        && (await client.query('SELECT id FROM users WHERE id=$1', [s64UnreviewedUser.id])).rows.length === 1
        && (await client.query(`SELECT user_id FROM ${quoteIdentifier(s64UnknownTable)} WHERE user_id=$1`, [s64UnreviewedUser.id])).rows.length === 1,
      'S64_UNKNOWN_USER_FK_ERASURE_CASCADE_OR_DELETE');
  } finally {
    await client.query(`DROP TABLE ${quoteIdentifier(s64UnknownTable)}`);
  }
  console.log('PASS S64 PostgreSQL user-FK and retention inventory: old wishes and pilot links are counted; known and newly introduced unknown user FKs both block unused-account erasure without cascading or deleting rows.');

  const s66User = async (label, role) => (await client.query(
    'INSERT INTO users(email,password_hash,role) VALUES ($1,$2,$3) RETURNING id',
    [`s66-${label}-${suffix}@example.invalid`, 'S66_SYNTHETIC_PASSWORD_HASH', role],
  )).rows[0].id;
  const s66Admin = await s66User('admin', 'ADMIN');
  const s66Buyer = await s66User('buyer', 'CUSTOMER');
  const s66FavoriteRemoved = await s66User('favorite-removed', 'CUSTOMER');
  const s66FavoriteSurvivor = await s66User('favorite-survivor', 'CUSTOMER');
  const s66CraftSpecialistUser = await s66User('craft-owner', 'SPECIALIST');
  const s66CraftSpecialist = (await client.query(
    'INSERT INTO specialist_profiles(user_id,company_name,postal_code,city,latitude,longitude,service_radius_km) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id',
    [s66CraftSpecialistUser, 'S66 Synthetic Studio', '10115', 'Berlin', 52.53, 13.38, 20],
  )).rows[0].id;
  const s66CraftCard = async (label, digest) => (await client.query(
    `INSERT INTO craft_cards(specialist_id,category,title,description,mime,data,digest,submitted_at,reviewed_at,status)
     VALUES ($1,'eigene-innovation',$2,'Synthetic S66 internal fixture description.','image/jpeg',$3,$4,now(),now(),'approved') RETURNING id`,
    [s66CraftSpecialist, `S66 ${label} craft fixture`, Buffer.from(`S66_SYNTHETIC_CRAFT_${label}`), digest],
  )).rows[0].id;

  const s66StatusCard = await s66CraftCard('status', 'a'.repeat(64));
  await client.query('INSERT INTO craft_favorites(user_id,card_id) VALUES ($1,$3),($2,$3)',
    [s66FavoriteRemoved, s66FavoriteSurvivor, s66StatusCard]);
  await client.query('DELETE FROM users WHERE id=$1', [s66FavoriteRemoved]);
  const s66UserCascadeCounts = (await client.query(
    'SELECT count(*) FILTER (WHERE user_id=$1)::int AS removed_user, count(*) FILTER (WHERE user_id=$2)::int AS survivor FROM craft_favorites WHERE card_id=$3',
    [s66FavoriteRemoved, s66FavoriteSurvivor, s66StatusCard],
  )).rows[0];
  check(s66UserCascadeCounts.removed_user === 0 && s66UserCascadeCounts.survivor === 1,
    'S66_CRAFT_FAVORITE_USER_FK_CASCADE_FAILED');
  await client.query("UPDATE craft_cards SET status='hidden',rights_withdrawn_at=now() WHERE id=$1", [s66StatusCard]);
  const s66StatusFavoriteCount = (await client.query(
    'SELECT count(*)::int AS count FROM craft_favorites WHERE card_id=$1', [s66StatusCard],
  )).rows[0].count;
  check(s66StatusFavoriteCount === 0, 'S66_CRAFT_FAVORITE_STATUS_INVALIDATION_FAILED');
  const s66DeleteCard = await s66CraftCard('delete', 'b'.repeat(64));
  await client.query('INSERT INTO craft_favorites(user_id,card_id) VALUES ($1,$2)', [s66FavoriteSurvivor, s66DeleteCard]);
  await client.query('DELETE FROM craft_cards WHERE id=$1', [s66DeleteCard]);
  const s66DeletedCardFavorite = (await client.query(
    'SELECT count(*)::int AS count FROM craft_favorites WHERE card_id=$1', [s66DeleteCard],
  )).rows[0].count;
  const s66CraftDeletedAudit = (await client.query(
    "SELECT count(*)::int AS count FROM craft_moderation_events WHERE entity_type='card' AND entity_id=$1 AND event='deleted' AND status='deleted' AND reason='deleted'",
    [s66DeleteCard],
  )).rows[0].count;
  check(s66DeletedCardFavorite === 0 && s66CraftDeletedAudit === 1,
    'S66_CRAFT_CARD_DELETE_FK_OR_MINIMAL_HISTORY_FAILED');

  await client.query(
    'INSERT INTO inquiry_contact_consents(inquiry_id,specialist_id) VALUES ($1,$2)', [s62Inquiry, s62Profile],
  );
  const s66ConsentBeforeDelete = (await client.query(
    'SELECT count(*)::int AS count FROM inquiry_contact_consents WHERE inquiry_id=$1 AND specialist_id=$2',
    [s62Inquiry, s62Profile],
  )).rows[0].count;
  await client.query('DELETE FROM inquiry_matches WHERE inquiry_id=$1 AND specialist_id=$2', [s62Inquiry, s62Profile]);
  const s66ConsentAfterDelete = (await client.query(
    'SELECT count(*)::int AS count FROM inquiry_contact_consents WHERE inquiry_id=$1 AND specialist_id=$2',
    [s62Inquiry, s62Profile],
  )).rows[0].count;
  check(s66ConsentBeforeDelete === 1 && s66ConsentAfterDelete === 0,
    'S66_INQUIRY_CONTACT_CONSENT_MATCH_CASCADE_FAILED');

  const s66ApprovedListing = async (label, digest) => {
    const listingId = (await client.query(
      `INSERT INTO unikate_listings(owner_user_id,category,title,description,materials,price_cents,piece_kind,quantity_total,quantity_available,pickup,shipping)
       VALUES ($1,'deko-kunst',$2,'Synthetic S66 listing description for local database acceptance tests.','synthetic wood',12345,'unique',1,1,true,false) RETURNING id`,
      [s66Admin, `S66 ${label} Unikate fixture`],
    )).rows[0].id;
    await client.query(
      'INSERT INTO unikate_media(listing_id,owner_user_id,mime,data,digest) VALUES ($1,$2,$3,$4,$5)',
      [listingId, s66Admin, 'image/jpeg', Buffer.from(`S66_SYNTHETIC_UNIKATE_MEDIA_${label}`), digest.repeat(64)],
    );
    await client.query(
      `UPDATE unikate_listings SET state='pending',revision=revision+1,submitted_at=now(),reviewed_at=NULL,review_reason=NULL,
         seller_kind='private',safety_confirmed_at=now(),safety_revision=revision+1 WHERE id=$1`,
      [listingId],
    );
    await client.query(
      `UPDATE unikate_listings SET state='approved',revision=revision+1,reviewed_at=now(),review_reason='reviewed',safety_revision=revision+1 WHERE id=$1`,
      [listingId],
    );
    return (await client.query('SELECT id,revision FROM unikate_listings WHERE id=$1', [listingId])).rows[0];
  };
  const s66Inquiry = async (listing, label) => (await client.query(
    `INSERT INTO unikate_inquiries(buyer_user_id,seller_user_id,listing_id,original_listing_id,listing_revision,reference_price_cents,client_request_id,message,
       contact_name,contact_email,contact_phone,contact_granted_at)
     VALUES ($1,$2,$3,$3,$4,12345,$5,'Synthetic S66 inquiry for local database acceptance tests.','S66 Synthetic Contact',$6,'+490000000000',now()) RETURNING id`,
    [s66Buyer, s66Admin, listing.id, listing.revision, randomUUID(), `s66-${label}-${suffix}@example.invalid`],
  )).rows[0].id;
  const s66Work = async (listing, label) => (await client.query(
    `INSERT INTO control_work_items(owner_user_id,request_id,request_hash,capability,brief,source_kind,source_id,source_revision)
     VALUES ($1,$2,$3,'content',$4,'unikate',$5,$6) RETURNING id`,
    [s66Admin, randomUUID(), 'c'.repeat(64), `Synthetic S66 source-bound work ${label}.`, listing.id, listing.revision],
  )).rows[0].id;
  const s66PrepareWork = async (workId, label) => {
    await client.query(
      "UPDATE control_work_items SET state='draft_ready',revision=revision+1,result_kind='local_template',result_text=$2,updated_at=now() WHERE id=$1",
      [workId, `S66 synthetic derived result ${label}.`],
    );
  };

  const s66MediaListing = await s66ApprovedListing('media', 'c');
  await client.query('INSERT INTO unikate_favorites(user_id,listing_id) VALUES ($1,$2)', [s66Buyer, s66MediaListing.id]);
  const s66MediaInquiry = await s66Inquiry(s66MediaListing, 'media');
  await client.query('DELETE FROM unikate_media WHERE listing_id=$1', [s66MediaListing.id]);
  const s66MediaState = (await client.query(
    'SELECT state,revision,submitted_at,reviewed_at,review_reason,seller_kind,safety_confirmed_at,safety_revision FROM unikate_listings WHERE id=$1',
    [s66MediaListing.id],
  )).rows[0];
  const s66MediaInquiryState = (await client.query(
    'SELECT listing_id,contact_name,contact_email,contact_phone,contact_revoked_at FROM unikate_inquiries WHERE id=$1',
    [s66MediaInquiry],
  )).rows[0];
  const s66MediaFavoriteCount = (await client.query(
    'SELECT count(*)::int AS count FROM unikate_favorites WHERE listing_id=$1', [s66MediaListing.id],
  )).rows[0].count;
  const s66MediaLeftCount = (await client.query(
    'SELECT count(*)::int AS count FROM unikate_media WHERE listing_id=$1', [s66MediaListing.id],
  )).rows[0].count;
  check(s66MediaState.state === 'draft' && s66MediaState.revision === s66MediaListing.revision + 1
      && s66MediaState.submitted_at === null && s66MediaState.reviewed_at === null && s66MediaState.review_reason === null
      && s66MediaState.seller_kind === null && s66MediaState.safety_confirmed_at === null && s66MediaState.safety_revision === null
      && s66MediaFavoriteCount === 0 && s66MediaLeftCount === 0
      && s66MediaInquiryState.listing_id === s66MediaListing.id && s66MediaInquiryState.contact_revoked_at !== null
      && s66MediaInquiryState.contact_name === null && s66MediaInquiryState.contact_email === null && s66MediaInquiryState.contact_phone === null,
    'S66_UNIKATE_MEDIA_CHANGE_DID_NOT_INVALIDATE_OR_REVOKE');

  const s66DeleteListing = await s66ApprovedListing('delete', 'd');
  await client.query('INSERT INTO unikate_favorites(user_id,listing_id) VALUES ($1,$2)', [s66Buyer, s66DeleteListing.id]);
  const s66DeleteInquiry = await s66Inquiry(s66DeleteListing, 'delete');
  const s66DeleteWork = await s66Work(s66DeleteListing, 'listing-delete');
  await s66PrepareWork(s66DeleteWork, 'listing-delete');
  await client.query(
    'INSERT INTO unikate_reports(reporter_user_id,listing_id,original_listing_id,listing_revision,reason) VALUES ($1,$2,$2,$3,$4)',
    [s66Buyer, s66DeleteListing.id, s66DeleteListing.revision, 'safety'],
  );
  await client.query('DELETE FROM unikate_listings WHERE id=$1', [s66DeleteListing.id]);
  const s66DeleteInquiryState = (await client.query(
    'SELECT listing_id,original_listing_id,contact_name,contact_email,contact_phone,contact_revoked_at FROM unikate_inquiries WHERE id=$1',
    [s66DeleteInquiry],
  )).rows[0];
  const s66DeleteReportState = (await client.query(
    'SELECT listing_id,original_listing_id FROM unikate_reports WHERE reporter_user_id=$1 AND original_listing_id=$2',
    [s66Buyer, s66DeleteListing.id],
  )).rows[0];
  const s66DeleteWorkState = (await client.query(
    'SELECT state,brief,result_kind,result_text FROM control_work_items WHERE id=$1', [s66DeleteWork],
  )).rows[0];
  const s66DeleteWorkEvents = (await client.query(
    "SELECT count(*)::int AS count FROM control_work_events WHERE work_id=$1 AND event='source_invalidated' AND actor_role='SYSTEM'",
    [s66DeleteWork],
  )).rows[0].count;
  const s66DeleteAudit = (await client.query(
    "SELECT count(*)::int AS count FROM unikate_audit_events WHERE owner_user_id=$1 AND listing_id=$2 AND event='deleted' AND reason IS NULL",
    [s66Admin, s66DeleteListing.id],
  )).rows[0].count;
  const s66DeleteMediaCount = (await client.query(
    'SELECT count(*)::int AS count FROM unikate_media WHERE listing_id=$1', [s66DeleteListing.id],
  )).rows[0].count;
  const s66DeleteFavoriteCount = (await client.query(
    'SELECT count(*)::int AS count FROM unikate_favorites WHERE listing_id=$1', [s66DeleteListing.id],
  )).rows[0].count;
  check(s66DeleteMediaCount === 0 && s66DeleteFavoriteCount === 0
      && s66DeleteInquiryState.listing_id === null && s66DeleteInquiryState.original_listing_id === s66DeleteListing.id
      && s66DeleteInquiryState.contact_revoked_at !== null && s66DeleteInquiryState.contact_name === null
      && s66DeleteInquiryState.contact_email === null && s66DeleteInquiryState.contact_phone === null
      && s66DeleteReportState.listing_id === null && s66DeleteReportState.original_listing_id === s66DeleteListing.id
      && s66DeleteAudit === 1 && s66DeleteWorkState.state === 'blocked' && s66DeleteWorkState.brief === null
      && s66DeleteWorkState.result_kind === null && s66DeleteWorkState.result_text === null && s66DeleteWorkEvents === 1,
    'S66_UNIKATE_LISTING_DELETE_FK_TRIGGER_OR_MINIMAL_HISTORY_FAILED');
  await client.query('DELETE FROM control_work_items WHERE id=$1', [s66DeleteWork]);
  const s66DeletedWorkEventCount = (await client.query(
    'SELECT count(*)::int AS count FROM control_work_events WHERE work_id=$1', [s66DeleteWork],
  )).rows[0].count;
  check(s66DeletedWorkEventCount === 0, 'S66_CONTROL_WORK_EVENT_FK_CASCADE_FAILED');

  const s66WithdrawListing = await s66ApprovedListing('withdraw', 'e');
  await client.query('INSERT INTO unikate_favorites(user_id,listing_id) VALUES ($1,$2)', [s66Buyer, s66WithdrawListing.id]);
  const s66WithdrawInquiry = await s66Inquiry(s66WithdrawListing, 'withdraw');
  const s66WithdrawWork = await s66Work(s66WithdrawListing, 'rights-withdrawal');
  await s66PrepareWork(s66WithdrawWork, 'rights-withdrawal');
  await client.query(
    `UPDATE unikate_listings SET state='hidden',revision=revision+1,reviewed_at=now(),review_reason='owner_withdrawn',rights_withdrawn_at=now() WHERE id=$1`,
    [s66WithdrawListing.id],
  );
  const s66WithdrawState = (await client.query(
    'SELECT state,rights_withdrawn_at FROM unikate_listings WHERE id=$1', [s66WithdrawListing.id],
  )).rows[0];
  const s66WithdrawInquiryState = (await client.query(
    'SELECT contact_name,contact_email,contact_phone,contact_revoked_at FROM unikate_inquiries WHERE id=$1',
    [s66WithdrawInquiry],
  )).rows[0];
  const s66WithdrawWorkState = (await client.query(
    'SELECT state,brief,result_kind,result_text FROM control_work_items WHERE id=$1', [s66WithdrawWork],
  )).rows[0];
  const s66WithdrawFavoriteCount = (await client.query(
    'SELECT count(*)::int AS count FROM unikate_favorites WHERE listing_id=$1', [s66WithdrawListing.id],
  )).rows[0].count;
  const s66WithdrawWorkEvents = (await client.query(
    "SELECT count(*)::int AS count FROM control_work_events WHERE work_id=$1 AND event='source_invalidated' AND actor_role='SYSTEM'",
    [s66WithdrawWork],
  )).rows[0].count;
  const s66WithdrawAudit = (await client.query(
    "SELECT count(*)::int AS count FROM unikate_audit_events WHERE owner_user_id=$1 AND listing_id=$2 AND event='withdrawn' AND reason='owner_withdrawn'",
    [s66Admin, s66WithdrawListing.id],
  )).rows[0].count;
  check(s66WithdrawState.state === 'hidden' && s66WithdrawState.rights_withdrawn_at !== null
      && s66WithdrawFavoriteCount === 0 && s66WithdrawInquiryState.contact_revoked_at !== null
      && s66WithdrawInquiryState.contact_name === null && s66WithdrawInquiryState.contact_email === null
      && s66WithdrawInquiryState.contact_phone === null && s66WithdrawWorkState.state === 'blocked'
      && s66WithdrawWorkState.brief === null && s66WithdrawWorkState.result_kind === null
      && s66WithdrawWorkState.result_text === null && s66WithdrawWorkEvents === 1 && s66WithdrawAudit === 1,
    'S66_UNIKATE_RIGHTS_WITHDRAWAL_DID_NOT_REVOKE_OR_BLOCK');
  console.log('PASS S66 PostgreSQL 16: craft favorites cascade on user/card deletion and disappear on status withdrawal; inquiry consents cascade with matches; Unikate media edits invalidate review and revoke derived access; listing deletion applies FK actions and minimal audit; rights withdrawal blocks and clears source-bound work, whose event history cascades on work deletion.');

  const s67Business = new ControlBusiness(privacyDb.db);
  const s67Actor = { userId: s66Admin, role: 'ADMIN' };
  const s67ExistingSource = (await s67Business.dashboard(s67Actor)).sources.find((source) => source.id === s62Inquiry);
  check(s67ExistingSource, 'S67_SOURCE_FIXTURE_MISSING');
  const s67Key = randomUUID();
  const s67Original = await s67Business.create(s67Actor, {
    requestId: s67Key, inquiryId: s62Inquiry, sourceVersion: s67ExistingSource.sourceVersion, confirmed: true,
  });
  const s67NormalizedReplay = await s67Business.create(s67Actor, {
    requestId: s67Key.toUpperCase(), inquiryId: s62Inquiry.toUpperCase(), sourceVersion: s67ExistingSource.sourceVersion, confirmed: true,
  });
  let s67ConflictCode = null;
  try {
    await s67Business.create(s67Actor, {
      requestId: s67Key, inquiryId: s62Inquiry, sourceVersion: 'f'.repeat(64), confirmed: true,
    });
  } catch (error) {
    s67ConflictCode = error?.code;
  }
  const s67ParallelInquiry = (await client.query(
    'INSERT INTO inquiries(customer_id,niche_id) VALUES ($1,$2) RETURNING id', [s66Buyer, nicheId],
  )).rows[0].id;
  const s67ParallelSource = (await s67Business.dashboard(s67Actor)).sources.find((source) => source.id === s67ParallelInquiry);
  check(s67ParallelSource, 'S67_PARALLEL_SOURCE_FIXTURE_MISSING');
  const s67ParallelRequest = {
    requestId: randomUUID(), inquiryId: s67ParallelInquiry, sourceVersion: s67ParallelSource.sourceVersion, confirmed: true,
  };
  const s67Race = await Promise.all([
    s67Business.create(s67Actor, s67ParallelRequest),
    s67Business.create(s67Actor, s67ParallelRequest),
  ]);
  check(s67Original.replayed === false && s67NormalizedReplay.replayed === true
      && s67NormalizedReplay.item.id === s67Original.item.id && s67ConflictCode === 'FOLLOWUP_REQUEST_CONFLICT'
      && s67Race.map((result) => result.replayed).sort().join(',') === 'false,true'
      && s67Race[0].item.id === s67Race[1].item.id,
    'S67_IDEMPOTENCY_NORMALIZATION_CONFLICT_OR_RACE_FAILED');
  console.log('PASS S67 PostgreSQL 16: canonical UUID casing replays the same normalized follow-up request; changed source content conflicts; two simultaneous identical requests create one row and replay the same ID.');

  const s68UuidPrefix = `${randomUUID().split('-').slice(0, 4).join('-')}-`;
  const s68Rows = [
    { id: `${s68UuidPrefix}ffffffffffff`, label: 'newest-low-sort-key', submittedAt: '2026-12-25T09:00:00.123999Z' },
    { id: `${s68UuidPrefix}000000000002`, label: 'same-microsecond-low-id', submittedAt: '2026-12-25T09:00:00.123456Z' },
    { id: `${s68UuidPrefix}000000000003`, label: 'same-microsecond-high-id', submittedAt: '2026-12-25T09:00:00.123456Z' },
    { id: `${s68UuidPrefix}000000000001`, label: 'oldest-high-sort-key', submittedAt: '2026-12-25T09:00:00.123001Z' },
  ];
  for (const row of s68Rows) {
    const data = Buffer.from(`S68_SYNTHETIC_CURSOR_${row.label}`);
    const digest = createHash('sha256').update(data).digest('hex');
    await client.query(
      `INSERT INTO craft_cards(id,specialist_id,category,title,description,mime,data,digest,submitted_at,reviewed_at,status)
       VALUES ($1,$2,'eigene-innovation',$3,'Synthetic S68 cursor pagination fixture.','image/jpeg',$4,$5,$6,now(),'approved')`,
      [row.id, s66CraftSpecialist, `S68 Cursor ${row.label}`, data, digest, row.submittedAt],
    );
  }
  const s68Craft = new CraftService(privacyDb.db);
  const s68Actor = { userId: s66Admin, role: 'ADMIN' };
  let s68Cursor;
  let s68Complete = false;
  const s68Seen = [];
  const s68CursorPositions = [];
  for (let page = 0; page < 5; page += 1) {
    const result = await s68Craft.list(s68Actor, 'feed', {
      q: 'S68 cursor', limit: 1, specialist: s66CraftSpecialist,
      ...(s68Cursor ? { cursor: s68Cursor } : {}),
    });
    s68Seen.push(...result.cards.map((card) => card.id));
    if (!result.nextCursor) {
      s68Complete = true;
      break;
    }
    const position = JSON.parse(Buffer.from(result.nextCursor, 'base64url').toString('utf8'));
    s68CursorPositions.push([position[1], position[2]]);
    s68Cursor = result.nextCursor;
  }
  const s68ExpectedIds = s68Rows.map((row) => row.id);
  const s68ExpectedPositions = s68Rows.slice(0, -1).map((row) => [row.submittedAt, row.id]);
  check(s68Complete && s68Seen.join(',') === s68ExpectedIds.join(',')
      && new Set(s68Seen).size === s68ExpectedIds.length
      && JSON.stringify(s68CursorPositions) === JSON.stringify(s68ExpectedPositions),
    'S68_UTC_MICROSECOND_CURSOR_ORDER_OR_DUPLICATE_FAILED');
  console.log('PASS S68 PostgreSQL 16: real craft-feed pages preserve UTC microseconds, order equal timestamps by UUID, keep distinct microseconds in timestamp order, and return every synthetic row exactly once.');

  const s80Tail = randomUUID().replaceAll('-', '');
  const s80Term = `%_\"Äther${s80Tail}`;
  const s80Rows = [
    { id: randomUUID(), title: `S80 literal one ${s80Term}`, submittedAt: '2026-12-25T10:00:00.123458Z' },
    { id: randomUUID(), title: `S80 literal two ${s80Term}`, submittedAt: '2026-12-25T10:00:00.123457Z' },
    { id: randomUUID(), title: `S80 wildcard lookalike X\"äther${s80Tail}`, submittedAt: '2026-12-25T10:00:00.123459Z' },
  ];
  for (const row of s80Rows) {
    const data = Buffer.from(`S80_SYNTHETIC_LITERAL_${row.id}`);
    const digest = createHash('sha256').update(data).digest('hex');
    await client.query(
      `INSERT INTO craft_cards(id,specialist_id,category,title,description,mime,data,digest,submitted_at,reviewed_at,status)
       VALUES ($1,$2,'eigene-innovation',$3,'Synthetic S80 literal search fixture.','image/jpeg',$4,$5,$6,now(),'approved')`,
      [row.id, s66CraftSpecialist, row.title, data, digest, row.submittedAt],
    );
  }
  const s80First = await s68Craft.list(s68Actor, 'feed', { q: s80Term, limit: 1, specialist: s66CraftSpecialist });
  const s80Second = await s68Craft.list(s68Actor, 'feed', {
    q: s80Term, limit: 1, specialist: s66CraftSpecialist, cursor: s80First.nextCursor ?? undefined,
  });
  check(s80First.cards.length === 1 && s80First.cards[0].id === s80Rows[0].id && s80First.nextCursor
      && s80Second.cards.length === 1 && s80Second.cards[0].id === s80Rows[1].id && !s80Second.nextCursor
      && ![s80First.cards[0].id, s80Second.cards[0].id].includes(s80Rows[2].id),
    'S80_LITERAL_SEARCH_WILDCARD_MATCH_OR_BOUND_FAILED');
  console.log('PASS S80 PostgreSQL 16: percent, underscore, quotes and Unicode are literal bound search text; a SQL-LIKE wildcard lookalike is excluded, and two exact synthetic matches paginate one per page.');

  const s86Service = new CraftService(privacyDb.db);
  const s86Owner = { userId: s66CraftSpecialistUser, role: 'SPECIALIST' };
  const s86Customer = { userId: s66Buyer, role: 'CUSTOMER' };
  const s86Admin = { userId: s66Admin, role: 'ADMIN' };
  const s86Id = randomUUID();
  const s86Bytes = Buffer.from('S86_SYNTHETIC_MEDIA_BYTES');
  const s86Digest = createHash('sha256').update(s86Bytes).digest('hex');
  const s86Card = (await client.query(
    `INSERT INTO craft_cards(id,specialist_id,category,title,description,mime,data,digest,submitted_at,reviewed_at,status,revision,moderation_revision)
     VALUES ($1,$2,'eigene-innovation','S86 Synthetic media card','Synthetic S86 response-lock fixture with no real media.','image/jpeg',$3,$4,now(),now(),'approved',1,1)
     RETURNING id,revision,moderation_revision`,
    [s86Id, s66CraftSpecialist, s86Bytes, s86Digest],
  )).rows[0];
  const s86Actors = new Map([
    ['s86-customer', s86Customer],
    ['s86-owner', s86Owner],
    ['s86-admin', s86Admin],
  ]);
  const s86App = Fastify({ logger: false });
  let s86Gate;
  s86App.addHook('onSend', async (request, _reply, payload) => {
    if (s86Gate && request.method === s86Gate.method && request.url.split('?')[0] === `/craft/cards/${s86Gate.id}/media`) {
      s86Gate.arrived.resolve();
      await s86Gate.release.promise;
    }
    return payload;
  });
  const s86Deferred = () => {
    let resolveDeferred;
    const promise = new Promise((resolvePromise) => { resolveDeferred = resolvePromise; });
    return { promise, resolve: resolveDeferred };
  };
  const s86WaitFor = async (promise, code) => {
    let timer;
    try {
      await Promise.race([promise, new Promise((_resolve, reject) => { timer = setTimeout(() => reject(new Error(code)), 5_000); })]);
    } finally { clearTimeout(timer); }
  };
  const s86WaitForWriterLock = async (code) => {
    for (let attempt = 0; attempt < 80; attempt += 1) {
      const waiting = (await client.query(
        "SELECT count(*)::int AS count FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND wait_event_type='Lock' AND query ILIKE '%FROM craft_cards%' AND query ILIKE '%FOR UPDATE%'",
      )).rows[0].count;
      if (waiting > 0) return;
      await new Promise((resolveWait) => setTimeout(resolveWait, 25));
    }
    throw new Error(code);
  };
  const s86MediaPath = `/craft/cards/${s86Id}/media`;
  const s86Headers = { authorization: 'Bearer s86-customer' };
  let s86Base;
  const s86Stale = async (method, revision, code) => {
    const response = await fetch(`${s86Base}${s86MediaPath}?revision=${revision}`, { method, headers: s86Headers });
    const body = Buffer.from(await response.arrayBuffer());
    check(response.status === 404 && !body.includes(s86Bytes), code);
  };
  try {
    await s86App.register(craftRoutes, {
      db: privacyDb.db,
      getAuthUser: async (request) => s86Actors.get(String(request.headers.authorization ?? '').replace(/^Bearer /, '')) ?? null,
    });
    s86Base = await s86App.listen({ host: '127.0.0.1', port: await freeLoopbackPort() });
    const s86InitialEdit = await s86Service.edit(s86Owner, s86Id, {
      category: 'eigene-innovation', title: 'S86 First edited revision', description: 'Synthetic S86 edited fixture for stale reads.', rights: true,
      revision: s86Card.revision, moderationRevision: s86Card.moderation_revision,
    });
    await s86Stale('GET', s86Card.revision, 'S86_WRITER_FIRST_STALE_GET_SERVED');
    await s86Stale('HEAD', s86Card.revision, 'S86_WRITER_FIRST_STALE_HEAD_ALLOWED');
    const s86FirstApproval = await s86Service.review(s86Admin, s86Id, true, s86InitialEdit.revision, s86InitialEdit.moderationRevision, 'reviewed');

    const s86GetArrived = s86Deferred();
    const s86GetRelease = s86Deferred();
    s86Gate = { id: s86Id, method: 'GET', arrived: s86GetArrived, release: s86GetRelease };
    const s86GetPromise = fetch(`${s86Base}${s86MediaPath}?revision=${s86InitialEdit.revision}`, { headers: s86Headers })
      .then(async (response) => ({ status: response.status, bytes: Buffer.from(await response.arrayBuffer()) }));
    await s86WaitFor(s86GetArrived.promise, 'S86_GET_ONSEND_GATE_NOT_REACHED');
    const s86EditWhileGet = s86Service.edit(s86Owner, s86Id, {
      category: 'eigene-innovation', title: 'S86 Response-held edit', description: 'Synthetic S86 response-lock edit fixture.', rights: true,
      revision: s86InitialEdit.revision, moderationRevision: s86FirstApproval.moderationRevision,
    });
    await s86WaitForWriterLock('S86_EDIT_DID_NOT_WAIT_FOR_GET_ROW_LOCK');
    s86GetRelease.resolve();
    const [s86GetResult, s86Edited] = await Promise.all([s86GetPromise, s86EditWhileGet]);
    s86Gate = undefined;
    check(s86GetResult.status === 200 && s86GetResult.bytes.equals(s86Bytes), 'S86_GET_RESPONSE_BYTES_OR_STATUS_WRONG');
    await s86Stale('GET', s86InitialEdit.revision, 'S86_EDITED_REVISION_STALE_GET_SERVED');
    await s86Stale('HEAD', s86InitialEdit.revision, 'S86_EDITED_REVISION_STALE_HEAD_ALLOWED');

    const s86SecondApproval = await s86Service.review(s86Admin, s86Id, true, s86Edited.revision, s86Edited.moderationRevision, 'reviewed');
    const s86HeadArrived = s86Deferred();
    const s86HeadRelease = s86Deferred();
    s86Gate = { id: s86Id, method: 'HEAD', arrived: s86HeadArrived, release: s86HeadRelease };
    const s86HeadPromise = fetch(`${s86Base}${s86MediaPath}?revision=${s86Edited.revision}`, { method: 'HEAD', headers: s86Headers })
      .then(async (response) => ({ status: response.status, bytes: Buffer.from(await response.arrayBuffer()) }));
    await s86WaitFor(s86HeadArrived.promise, 'S86_HEAD_ONSEND_GATE_NOT_REACHED');
    const s86WithdrawWhileHead = s86Service.review(s86Admin, s86Id, false, s86Edited.revision, s86SecondApproval.moderationRevision, 'quality');
    await s86WaitForWriterLock('S86_WITHDRAWAL_DID_NOT_WAIT_FOR_HEAD_ROW_LOCK');
    s86HeadRelease.resolve();
    const [s86HeadResult, s86Withdrawn] = await Promise.all([s86HeadPromise, s86WithdrawWhileHead]);
    s86Gate = undefined;
    check(s86HeadResult.status === 204 && s86HeadResult.bytes.length === 0 && s86Withdrawn.reviewed, 'S86_HEAD_RESPONSE_OR_WITHDRAWAL_WRONG');
    await s86Stale('GET', s86Edited.revision, 'S86_WITHDRAWN_REVISION_GET_SERVED');
    await s86Stale('HEAD', s86Edited.revision, 'S86_WITHDRAWN_REVISION_HEAD_ALLOWED');
  } finally {
    if (s86Gate) s86Gate.release.resolve();
    await s86App.close();
  }
  console.log('PASS S86 real loopback PostgreSQL HTTP: committed edits reject stale GET/HEAD; GET and HEAD hold FOR SHARE through onSend, and concurrent edit/revoke wait until response completion.');

  const s87OtherUser = await s66User('craft-second-owner', 'SPECIALIST');
  const s87OtherProfile = (await client.query(
    'INSERT INTO specialist_profiles(user_id,company_name,postal_code,city,latitude,longitude,service_radius_km) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id',
    [s87OtherUser, 'S87 Synthetic Studio B', '20095', 'Hamburg', 53.55, 10.0, 20],
  )).rows[0].id;
  const s87CardId = randomUUID();
  const s87Bytes = Buffer.from('S87_SYNTHETIC_PRIVATE_MEDIA_B');
  const s87Digest = createHash('sha256').update(s87Bytes).digest('hex');
  await client.query(
    `INSERT INTO craft_cards(id,specialist_id,category,title,description,mime,data,digest)
     VALUES ($1,$2,'eigene-innovation','S87 Synthetic owner B','Synthetic S87 owner-binding test media.','image/jpeg',$3,$4)`,
    [s87CardId, s87OtherProfile, s87Bytes, s87Digest],
  );
  const s87BoundOwner = (await client.query(
    'SELECT owner_user_id FROM craft_cards WHERE id=$1', [s87CardId],
  )).rows[0]?.owner_user_id;
  check(s87BoundOwner === s87OtherUser, 'S87_CARD_OWNER_NOT_BOUND_TO_PROFILE_USER');
  const s87Service = new CraftService(privacyDb.db);
  const s87OwnerEdit = await s87Service.edit({ userId: s87OtherUser, role: 'SPECIALIST' }, s87CardId, {
    category: 'eigene-innovation', title: 'S87 Synthetic owner B edited',
    description: 'Synthetic S87 second-owner update through the real service.', rights: true,
    revision: 1, moderationRevision: 1,
  });
  check(s87OwnerEdit.revision === 2, 'S87_VALID_OWNER_UPDATE_REJECTED');

  const s87Snapshot = async () => {
    const row = (await client.query(
      'SELECT specialist_id,owner_user_id,title,data,digest,revision,moderation_revision,status FROM craft_cards WHERE id=$1',
      [s87CardId],
    )).rows[0];
    const events = (await client.query(
      "SELECT count(*)::int AS count FROM craft_moderation_events WHERE entity_type='card' AND entity_id=$1",
      [s87CardId],
    )).rows[0].count;
    return { row, events };
  };
  const s87RejectUnchanged = async (label, sql, values, expectedSqlState, actorUserId) => {
    const before = await s87Snapshot();
    await client.query('BEGIN');
    try {
      if (actorUserId) {
        await client.query(
          "SELECT set_config('speziell.craft_actor','SPECIALIST',true),set_config('speziell.craft_actor_user_id',$1,true)",
          [actorUserId],
        );
      }
      let rejection;
      try { await client.query(sql, values); } catch (error) { rejection = error; }
      check(rejection?.code === expectedSqlState, `${label}_DB_REJECTION_MISMATCH`);
    } finally {
      await client.query('ROLLBACK');
    }
    const after = await s87Snapshot();
    check(after.row && before.row.specialist_id === after.row.specialist_id
        && before.row.owner_user_id === after.row.owner_user_id && before.row.title === after.row.title
        && before.row.data.equals(after.row.data) && before.row.digest === after.row.digest
        && before.row.revision === after.row.revision && before.row.moderation_revision === after.row.moderation_revision
        && before.row.status === after.row.status && before.events === after.events,
      `${label}_CHANGED_ROW_OR_HISTORY`);
  };
  const s87BadInsertId = randomUUID();
  const s87BadBytes = Buffer.from('S87_SYNTHETIC_INVALID_OWNER_PAIR');
  await s87RejectUnchanged('S87_COMPOSITE_FK',
    `INSERT INTO craft_cards(id,specialist_id,owner_user_id,category,title,description,mime,data,digest)
     VALUES ($1,$2,$3,'eigene-innovation','S87 Invalid owner pair','Synthetic invalid owner pair for S87.','image/jpeg',$4,$5)`,
    [s87BadInsertId, s87OtherProfile, s66CraftSpecialistUser, s87BadBytes, createHash('sha256').update(s87BadBytes).digest('hex')],
    '23503');
  await s87RejectUnchanged('S87_OWNER_PAIR_IMMUTABLE',
    'UPDATE craft_cards SET specialist_id=$2,owner_user_id=$3 WHERE id=$1',
    [s87CardId, s66CraftSpecialist, s66CraftSpecialistUser], '23514');
  await s87RejectUnchanged('S87_FOREIGN_OWNER_UPDATE',
    "UPDATE craft_cards SET title='S87 rejected foreign edit' WHERE id=$1",
    [s87CardId], '23514', s66CraftSpecialistUser);
  await s87RejectUnchanged('S87_FOREIGN_OWNER_DELETE',
    'DELETE FROM craft_cards WHERE id=$1', [s87CardId], '23514', s66CraftSpecialistUser);
  console.log('PASS S87 PostgreSQL 16: two synthetic specialists bind cards to profile/user pairs; mismatched composite-FK inserts, owner-pair reassignment, and foreign-owner update/delete are rejected with the card and audit history unchanged.');

  const s88Owner = { userId: s66CraftSpecialistUser, role: 'SPECIALIST' };
  const s88Admin = { userId: s66Admin, role: 'ADMIN' };
  const s88Craft = new CraftService(privacyDb.db);
  const s88Collections = new CraftCollectionService(privacyDb.db);
  const s88Card = async (label) => {
    const id = randomUUID();
    const bytes = Buffer.from(`S88_SYNTHETIC_MEDIA_${label}`);
    const digest = createHash('sha256').update(bytes).digest('hex');
    await client.query(
      `INSERT INTO craft_cards(id,specialist_id,category,title,description,mime,data,digest,submitted_at,reviewed_at,status)
       VALUES ($1,$2,'eigene-innovation',$3,'Synthetic S88 collection lifecycle fixture.','image/jpeg',$4,$5,now(),now(),'approved')`,
      [id, s66CraftSpecialist, `S88 ${label}`, bytes, digest],
    );
    return { id, bytes };
  };
  const s88CreateApprovedGroup = async (title, cards) => {
    const created = await s88Collections.create(s88Owner, {
      title, description: 'Synthetic S88 gallery lifecycle with two approved members.',
      cardIds: cards.map((card) => card.id), rights: true,
    });
    const approved = await s88Collections.review(s88Admin, created.id, true, created.revision, 'reviewed');
    return { id: created.id, revision: approved.revision };
  };
  const s88GroupState = async (id) => (await client.query(
    'SELECT status,revision,member_revision,expected_count FROM craft_collections WHERE id=$1', [id],
  )).rows[0];
  const s88Members = async (id) => (await client.query(
    `SELECT i.card_id,c.status,c.data FROM craft_collection_items i
     LEFT JOIN craft_cards c ON c.id=i.card_id AND c.specialist_id=i.specialist_id
     WHERE i.collection_id=$1 ORDER BY i.position`, [id],
  )).rows;
  const s88AssertServiceError = async (label, operation, expected) => {
    let code;
    try { await operation(); } catch (error) { code = error.code; }
    check(code === expected, label);
  };

  const s88EditMember = await s88Card('edit-member');
  const s88EditKeep = await s88Card('edit-keep');
  const s88EditGroup = await s88CreateApprovedGroup('S88 Edit and restore gallery', [s88EditMember, s88EditKeep]);
  const s88Edited = await s88Craft.edit(s88Owner, s88EditMember.id, {
    category: 'eigene-innovation', title: 'S88 Edited member',
    description: 'Synthetic S88 edit invalidates exact gallery membership review.', rights: true,
    revision: 1, moderationRevision: 1,
  });
  let s88State = await s88GroupState(s88EditGroup.id);
  let s88Rows = await s88Members(s88EditGroup.id);
  check(s88State.status === 'hidden' && s88State.member_revision === 2 && s88Rows.length === 2
      && s88Rows.filter((row) => row.status === 'pending').length === 1
      && s88Rows.some((row) => row.card_id === s88EditMember.id && row.data.equals(s88EditMember.bytes)),
    'S88_EDIT_DID_NOT_HIDE_GROUP_OR_PRESERVE_MEMBER_MEDIA');
  const s88RestoredMember = await s88Craft.review(
    s88Admin, s88EditMember.id, true, s88Edited.revision, s88Edited.moderationRevision, 'reviewed',
  );
  s88State = await s88GroupState(s88EditGroup.id);
  s88Rows = await s88Members(s88EditGroup.id);
  check(s88State.status === 'hidden' && s88Rows.length === 2 && s88Rows.every((row) => row.status === 'approved'),
    'S88_MEMBER_REAPPROVAL_RESURRECTED_GROUP');
  await s88AssertServiceError('S88_STALE_GROUP_REVIEW_ACCEPTED',
    () => s88Collections.review(s88Admin, s88EditGroup.id, true, s88EditGroup.revision, 'reviewed'),
    'CRAFT_REVISION_CONFLICT');
  const s88ExplicitRestore = await s88Collections.review(s88Admin, s88EditGroup.id, true, s88State.revision, 'reviewed');
  s88State = await s88GroupState(s88EditGroup.id);
  check(s88State.status === 'approved' && s88State.revision === s88ExplicitRestore.revision && s88Rows.length === 2,
    'S88_EXPLICIT_GROUP_REVIEW_DID_NOT_RESTORE_EXACT_MEMBERS');

  const s88Revoked = await s88Craft.review(
    s88Admin, s88EditMember.id, false, s88RestoredMember.revision, s88RestoredMember.moderationRevision, 'quality',
  );
  s88State = await s88GroupState(s88EditGroup.id);
  s88Rows = await s88Members(s88EditGroup.id);
  check(s88State.status === 'hidden' && s88Rows.length === 2 && s88Rows.some((row) => row.status === 'hidden'),
    'S88_REVIEW_REVOKE_LEFT_VISIBLE_GROUP_WITH_HIDDEN_MEMBER');
  await s88AssertServiceError('S88_HIDDEN_MEMBER_GROUP_REAPPROVED',
    () => s88Collections.review(s88Admin, s88EditGroup.id, true, s88State.revision, 'reviewed'),
    'COLLECTION_NOT_READY');
  const s88RestoredAgain = await s88Craft.review(
    s88Admin, s88EditMember.id, true, s88Revoked.revision, s88Revoked.moderationRevision, 'reviewed',
  );
  s88State = await s88GroupState(s88EditGroup.id);
  s88Rows = await s88Members(s88EditGroup.id);
  check(s88State.status === 'hidden' && s88Rows.length === 2 && s88Rows.every((row) => row.status === 'approved'),
    'S88_RESTORING_MEMBER_RESURRECTED_GROUP');
  await s88Collections.review(s88Admin, s88EditGroup.id, true, s88State.revision, 'reviewed');
  await s88Collections.remove(s88Owner, s88EditGroup.id);
  const s88DeletedGroupRows = (await client.query(
    `SELECT (SELECT count(*)::int FROM craft_collection_items WHERE collection_id=$1) AS items,
            (SELECT count(*)::int FROM craft_cards WHERE id=ANY($2::uuid[])) AS cards`,
    [s88EditGroup.id, [s88EditMember.id, s88EditKeep.id]],
  )).rows[0];
  check(s88DeletedGroupRows.items === 0 && s88DeletedGroupRows.cards === 2,
    'S88_COLLECTION_DELETE_REMOVED_MEMBER_MEDIA_OR_LEFT_ITEMS');

  const s88DeleteMember = await s88Card('delete-member');
  const s88DeleteKeep = await s88Card('delete-keep');
  const s88DeleteGroup = await s88CreateApprovedGroup('S88 Delete gallery', [s88DeleteMember, s88DeleteKeep]);
  await s88Craft.remove(s88Owner, s88DeleteMember.id);
  s88State = await s88GroupState(s88DeleteGroup.id);
  s88Rows = await s88Members(s88DeleteGroup.id);
  const s88Orphans = (await client.query(
    `SELECT count(*)::int AS count FROM craft_collection_items i LEFT JOIN craft_cards c
       ON c.id=i.card_id AND c.specialist_id=i.specialist_id WHERE c.id IS NULL AND i.collection_id=$1`,
    [s88DeleteGroup.id],
  )).rows[0].count;
  const s88DeletedCardCount = (await client.query(
    'SELECT count(*)::int AS count FROM craft_cards WHERE id=$1', [s88DeleteMember.id],
  )).rows[0].count;
  const s88DeleteData = (await client.query('SELECT data FROM craft_cards WHERE id=$1', [s88DeleteKeep.id])).rows[0]?.data;
  check(s88State.status === 'hidden' && s88State.expected_count === 2 && s88Rows.length === 1
      && s88Rows[0].card_id === s88DeleteKeep.id && s88Rows[0].data.equals(s88DeleteKeep.bytes)
      && s88Orphans === 0 && s88DeletedCardCount === 0 && s88DeleteData.equals(s88DeleteKeep.bytes),
    'S88_CARD_DELETE_ORPHANED_MEMBER_OR_REMOVED_SURVIVING_MEDIA');
  await s88AssertServiceError('S88_INCOMPLETE_GROUP_REAPPROVED',
    () => s88Collections.review(s88Admin, s88DeleteGroup.id, true, s88State.revision, 'reviewed'),
    'COLLECTION_NOT_READY');
  console.log('PASS S88 PostgreSQL 16: card edit and review revoke hide approved galleries; member re-approval does not resurrect them, stale group reviews conflict, and explicit review requires all members approved. Card deletion cascades its member/media while collection deletion removes only member links and preserves card bytes; no orphan rows remain.');

  const s89CardId = randomUUID();
  const s89Bytes = Buffer.from('S89_SYNTHETIC_APPROVED_CARD');
  await client.query(
    `INSERT INTO craft_cards(id,specialist_id,category,title,description,mime,data,digest,submitted_at,reviewed_at,status,revision,moderation_revision)
     VALUES ($1,$2,'eigene-innovation','S89 Synthetic source','Synthetic S89 moderation and revision lifecycle.','image/jpeg',$3,$4,now(),now(),'approved',1,1)`,
    [s89CardId, s66CraftSpecialist, s89Bytes, createHash('sha256').update(s89Bytes).digest('hex')],
  );
  const s89Secret = randomBytes(32).toString('base64url');
  const s89CustomerToken = createToken(s66Buyer, s89Secret);
  const s89OwnerToken = createToken(s66CraftSpecialistUser, s89Secret);
  const s89AdminToken = createToken(s66Admin, s89Secret);
  const s89App = Fastify({ logger: false });
  const s89GetAuthUser = createGetAuthUser(privacyDb.db, s89Secret);
  const s89Headers = (token) => ({ authorization: `Bearer ${token}` });
  const s89Call = async (method, url, token, payload, expected) => {
    const response = await s89App.inject({ method, url, headers: s89Headers(token), ...(payload === undefined ? {} : { payload }) });
    check(response.statusCode === expected, `S89_HTTP_${method}_${expected}_GOT_${response.statusCode}`);
    return response.body ? response.json() : undefined;
  };
  const s89InspirationPayload = (cardId, moderationRevision, clientRequestId = randomUUID()) => ({
    nicheId,
    inspiration: {
      cardId, revision: 1, moderationRevision, clientRequestId,
      intent: 'Synthetic S89 project inspiration for lifecycle testing.', confirmed: true,
    },
  });
  try {
    await s89App.register(coreRoutes, { db: privacyDb.db, secret: s89Secret });
    await s89App.register(craftRoutes, { db: privacyDb.db, getAuthUser: s89GetAuthUser });
    const s89Original = await s89Call('POST', '/inquiries', s89CustomerToken, s89InspirationPayload(s89CardId, 1), 201);
    check((await s89Call('GET', `/inquiries/${s89Original.inquiryId}/inspiration`, s89CustomerToken, undefined, 200)).inspiration.available,
      'S89_INITIAL_EXACT_ORIGIN_NOT_AVAILABLE');
    await s89Call('PUT', `/craft/favorites/${s89CardId}`, s89CustomerToken, { saved: true }, 200);
    const s89InitialFavorite = await s89Call('GET', '/craft/favorites?view=ids', s89CustomerToken, undefined, 200);
    check(s89InitialFavorite.ids.includes(s89CardId), 'S89_INITIAL_FAVORITE_NOT_SAVED');

    const s89Hidden = await s89Call('POST', `/craft/cards/${s89CardId}/review`, s89AdminToken,
      { approved: false, revision: 1, moderationRevision: 1, reason: 'quality' }, 200);
    check(!(await s89Call('GET', `/inquiries/${s89Original.inquiryId}/inspiration`, s89CustomerToken, undefined, 200)).inspiration.available,
      'S89_WITHDRAWN_ORIGIN_STILL_AVAILABLE');
    const s89HiddenFavorites = await s89Call('GET', '/craft/favorites?view=ids', s89CustomerToken, undefined, 200);
    check(!s89HiddenFavorites.ids.includes(s89CardId), 'S89_STATUS_WITHDRAWAL_LEFT_FAVORITE');
    const s89Reapproved = await s89Call('POST', `/craft/cards/${s89CardId}/review`, s89AdminToken,
      { approved: true, revision: 1, moderationRevision: s89Hidden.moderationRevision, reason: 'reviewed' }, 200);
    check(s89Reapproved.moderationRevision !== s89Hidden.moderationRevision
        && !(await s89Call('GET', `/inquiries/${s89Original.inquiryId}/inspiration`, s89CustomerToken, undefined, 200)).inspiration.available,
      'S89_SAME_CONTENT_REREVIEW_RESURRECTED_ORIGIN');
    const s89ReapprovedFavorites = await s89Call('GET', '/craft/favorites?view=ids', s89CustomerToken, undefined, 200);
    check(!s89ReapprovedFavorites.ids.includes(s89CardId), 'S89_REAPPROVAL_RESURRECTED_FAVORITE');

    const s89Current = await s89Call('POST', '/inquiries', s89CustomerToken,
      s89InspirationPayload(s89CardId, s89Reapproved.moderationRevision), 201);
    check((await s89Call('GET', `/inquiries/${s89Current.inquiryId}/inspiration`, s89CustomerToken, undefined, 200)).inspiration.available,
      'S89_CURRENT_REVIEW_SNAPSHOT_NOT_AVAILABLE');
    await s89Call('PUT', `/craft/favorites/${s89CardId}`, s89CustomerToken, { saved: true }, 200);

    // Model a pre-S89 provenance row without an exact review snapshot. The
    // NOT VALID legacy constraint preserves it while new rows remain guarded.
    await client.query('ALTER TABLE inquiry_craft_origins DROP CONSTRAINT inquiry_craft_origins_active_snapshot_required');
    await client.query('UPDATE inquiry_craft_origins SET source_moderation_revision=NULL WHERE inquiry_id=$1', [s89Current.inquiryId]);
    await client.query(
      'ALTER TABLE inquiry_craft_origins ADD CONSTRAINT inquiry_craft_origins_active_snapshot_required CHECK (revoked_at IS NOT NULL OR card_id IS NULL OR source_moderation_revision IS NOT NULL) NOT VALID',
    );
    check(!(await s89Call('GET', `/inquiries/${s89Current.inquiryId}/inspiration`, s89CustomerToken, undefined, 200)).inspiration.available,
      'S89_LEGACY_MISSING_REVIEW_SNAPSHOT_NOT_FAIL_CLOSED');

    // Change only content revision while status stays approved. Both the
    // transitive moderation token and the favorite trigger must still expire.
    await client.query('BEGIN');
    try {
      await client.query(
        "SELECT set_config('speziell.craft_actor','SPECIALIST',true),set_config('speziell.craft_actor_user_id',$1,true)",
        [s66CraftSpecialistUser],
      );
      await client.query('UPDATE craft_cards SET revision=revision+1 WHERE id=$1', [s89CardId]);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
    const s89RevisionState = (await client.query(
      'SELECT revision,moderation_revision,status FROM craft_cards WHERE id=$1', [s89CardId],
    )).rows[0];
    const s89AfterRevisionFavorites = await s89Call('GET', '/craft/favorites?view=ids', s89CustomerToken, undefined, 200);
    check(s89RevisionState.revision === 2 && s89RevisionState.moderation_revision > s89Reapproved.moderationRevision
        && s89RevisionState.status === 'approved' && !s89AfterRevisionFavorites.ids.includes(s89CardId)
        && !(await s89Call('GET', `/inquiries/${s89Current.inquiryId}/inspiration`, s89CustomerToken, undefined, 200)).inspiration.available,
      'S89_CONTENT_REVISION_ONLY_LEFT_FAVORITE_OR_ORIGIN');

    const s89UiCardId = randomUUID();
    const s89UiTitle = 'S89 Browser exact review source';
    const s89UiBytes = Buffer.from('S89_SYNTHETIC_BROWSER_CARD');
    await client.query(
      `INSERT INTO craft_cards(id,specialist_id,category,title,description,mime,data,digest,submitted_at,reviewed_at,status,revision,moderation_revision)
       VALUES ($1,$2,'eigene-innovation',$3,'Synthetic S89 browser payload contract.','image/jpeg',$4,$5,now(),now(),'approved',1,1)`,
      [s89UiCardId, s66CraftSpecialist, s89UiTitle, s89UiBytes, createHash('sha256').update(s89UiBytes).digest('hex')],
    );
    const s89UiCustomerId = randomUUID();
    const s89UiPassword = randomBytes(24).toString('base64url');
    const s89UiEmail = `s89-browser-${randomUUID()}@example.invalid`;
    await client.query('INSERT INTO users(id,email,password_hash,role) VALUES($1,$2,$3,\'CUSTOMER\')',
      [s89UiCustomerId, s89UiEmail, await hashPassword(s89UiPassword)]);
    const s89UiAccount = { id: s89UiCustomerId, email: s89UiEmail, password: s89UiPassword, role: 'CUSTOMER' };
    const s89UiPort = await freeLoopbackPort();
    const s89UiBase = `http://127.0.0.1:${s89UiPort}`;
    const s89UiSecret = randomBytes(48).toString('hex');
    const s89UiEnv = {
      ...safeEnv(), NODE_ENV: 'test', DATABASE_URL: isolatedDsn(target), AUTH_SECRET: s89UiSecret,
      PORT: String(s89UiPort), BIND_HOST: '127.0.0.1', PUBLIC_URL: s89UiBase,
      MEDIA_URL: `${s89UiBase}/media`, INTAKE_URL: `${s89UiBase}/anfrage`, TRUST_PROXY_CIDRS: '',
      STRIPE_WEBHOOK_SECRET: '', LEGAL_IMPRINT_APPROVED: 'false', LEGAL_PRIVACY_APPROVED: 'false', PUBLIC_SIGNUP_APPROVED: 'false',
    };
    const s89UiServer = spawn(process.execPath, [resolve('dist/server.js')], {
      cwd: process.cwd(), env: s89UiEnv, stdio: ['ignore', 'ignore', 'ignore'],
    });
    let s89UiServerFailed = false;
    s89UiServer.on('error', () => { s89UiServerFailed = true; });
    let s89UiInquiryId;
    try {
      await waitFor(async () => {
        if (s89UiServerFailed || s89UiServer.exitCode !== null) return false;
        try {
          const response = await fetch(`${s89UiBase}/health/ready`, { signal: AbortSignal.timeout(1_000) });
          return response.ok && (await response.json()).status === 'ok';
        } catch { return false; }
      }, 'S89_UI_LOOPBACK_SERVER_NOT_READY', 30_000);
      await withInternalBrowser(s89UiBase, async (browser) => {
        await browser.go('/');
        await browser.login(s89UiAccount);
        await waitFor(
          () => browser.evaluate("Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='Meisterstücke ansehen')"),
          'S89_UI_CRAFT_ENTRY_MISSING',
        );
        await browser.evaluate("Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='Meisterstücke ansehen').click()");
        await waitFor(() => browser.visible('#craft-discovery-filter'), 'S89_UI_SEARCH_FORM_MISSING');
        await browser.evaluate(`(()=>{const f=document.querySelector('#craft-discovery-filter');f.querySelector('[name=q]').value=${JSON.stringify(s89UiTitle)};f.querySelector('button[type=submit]').click();return true})()`);
        await waitFor(
          () => browser.evaluate(`document.querySelector('#craft-discovery-filter').dataset.appliedQuery===${JSON.stringify(s89UiTitle)}&&document.querySelectorAll('#craft-discovery-cards .craft-card').length===1`),
          'S89_UI_SOURCE_NOT_VISIBLE',
        );
        await browser.evaluate("Array.from(document.querySelector('#craft-discovery-cards .craft-card').querySelectorAll('button')).find(b=>b.textContent.trim()==='Projekt anfragen').click()");
        await waitFor(() => browser.visible('#craft-inspiration-form'), 'S89_UI_INSPIRATION_FORM_MISSING');
        const intent = 'Synthetic S89 browser request with exact moderation snapshot.';
        await browser.evaluate(`(()=>{const f=document.querySelector('#craft-inspiration-form');f.elements.nicheId.value=${JSON.stringify(nicheId)};f.elements.intent.value=${JSON.stringify(intent)};document.getElementById('craft-inspiration-confirm').click();f.querySelector('button[type=submit]').click();return true})()`);
        await waitFor(() => browser.visible('#inquiry-inspiration'), 'S89_UI_INSPIRATION_RESPONSE_MISSING');
        check(await browser.evaluate(`document.querySelector('#inquiry-inspiration').innerText.includes(${JSON.stringify(s89UiTitle)})`),
          'S89_UI_CURRENT_SOURCE_TITLE_MISSING');
      });
      const s89UiOrigin = (await client.query(
        'SELECT o.inquiry_id,o.source_revision,o.source_moderation_revision,c.moderation_revision,c.status FROM inquiry_craft_origins o JOIN craft_cards c ON c.id=o.card_id WHERE o.customer_id=$1 AND o.original_card_id=$2',
        [s89UiCustomerId, s89UiCardId],
      )).rows[0];
      s89UiInquiryId = s89UiOrigin?.inquiry_id;
      check(s89UiInquiryId && s89UiOrigin.source_revision === 1
          && s89UiOrigin.source_moderation_revision === s89UiOrigin.moderation_revision && s89UiOrigin.status === 'approved',
        'S89_UI_DID_NOT_SEND_EXACT_REVIEW_SNAPSHOT');
    } finally {
      if (s89UiServer.exitCode === null && s89UiServer.signalCode === null) {
        const stopped = new Promise((resolveStop) => s89UiServer.once('exit', resolveStop));
        s89UiServer.kill('SIGTERM');
        await Promise.race([stopped, new Promise((resolveWait) => setTimeout(resolveWait, 5_000))]);
      }
      if (s89UiServer.exitCode === null && s89UiServer.signalCode === null) {
        const killed = new Promise((resolveStop) => s89UiServer.once('exit', resolveStop));
        s89UiServer.kill('SIGKILL');
        await Promise.race([killed, new Promise((resolveWait) => setTimeout(resolveWait, 1_000))]);
      }
      check(s89UiServer.exitCode !== null || s89UiServer.signalCode !== null, 'S89_UI_SERVER_STOP_UNVERIFIED');
    }
    const s89UiRead = await new CraftInspirationService(privacyDb.db).get(
      { userId: s89UiCustomerId, role: 'CUSTOMER' }, s89UiInquiryId,
    );
    check(s89UiRead.inspiration?.available === true, 'S89_UI_ORIGIN_NOT_READABLE_AFTER_BROWSER_SUBMIT');

    const s90OwnerId = randomUUID();
    const s90Email = `s90-catalog-${randomUUID()}@example.invalid`;
    const s90Password = randomBytes(24).toString('base64url');
    await client.query('INSERT INTO users(id,email,password_hash,role) VALUES($1,$2,$3,\'CUSTOMER\')',
      [s90OwnerId, s90Email, await hashPassword(s90Password)]);
    await client.query('INSERT INTO unikate_seller_profiles(owner_user_id,display_label,region) VALUES($1,$2,$3)',
      [s90OwnerId, 'S90 Testatelier', 'Heinsberg']);
    const s90CreateListing = async (label, priceCents, quantityAvailable, approved = true) => {
      const id = randomUUID();
      const bytes = Buffer.from(`S90_SYNTHETIC_UNIKATE_MEDIA_${label}_${randomUUID()}`);
      const digest = createHash('sha256').update(bytes).digest('hex');
      await client.query(
        `INSERT INTO unikate_listings(id,owner_user_id,category,title,description,materials,price_cents,piece_kind,quantity_total,quantity_available,pickup,shipping)
         VALUES($1,$2,'tische',$3,$4,'Testholz',$5,'unique',1,$6,true,false)`,
        [id, s90OwnerId, `S90 Filter ${label}`, `Synthetic private catalog fixture ${label}.`, priceCents, quantityAvailable],
      );
      await client.query(
        'INSERT INTO unikate_media(listing_id,owner_user_id,mime,data,digest) VALUES($1,$2,\'image/jpeg\',$3,$4)',
        [id, s90OwnerId, bytes, digest],
      );
      await client.query(
        `UPDATE unikate_listings SET state='pending',revision=revision+1,submitted_at=now(),reviewed_at=NULL,review_reason=NULL,
           seller_kind='private',safety_confirmed_at=now(),safety_revision=revision+1,updated_at=now() WHERE id=$1`, [id],
      );
      if (approved) {
        await client.query(
          `UPDATE unikate_listings SET state='approved',revision=revision+1,reviewed_at=now(),review_reason='reviewed',
             safety_revision=revision+1,updated_at=now() WHERE id=$1`, [id],
        );
      }
      return (await client.query('SELECT id,revision,state FROM unikate_listings WHERE id=$1', [id])).rows[0];
    };
    const s90Lower = await s90CreateListing('Lower edge', 10000, 1);
    const s90Upper = await s90CreateListing('Upper edge', 15000, 1);
    const s90OutOfStock = await s90CreateListing('Unavailable', 12500, 0);
    const s90Below = await s90CreateListing('Below range', 9999, 1);
    const s90Above = await s90CreateListing('Above range', 15001, 1);
    const s90Pending = await s90CreateListing('Pending only', 12000, 1, false);
    const s90ListingIds = [s90Lower.id, s90Upper.id, s90OutOfStock.id, s90Below.id, s90Above.id, s90Pending.id];
    await client.query(
      "UPDATE unikate_listings SET updated_at=statement_timestamp()-interval '5 minutes' WHERE id=ANY($1::uuid[])",
      [s90ListingIds],
    );

    const s90Api = Fastify({ logger: false });
    const s90ApiToken = { owner: 'S90_OWNER', viewer: 'S90_VIEWER', admin: 'S90_ADMIN' };
    const s90Actors = {
      [s90ApiToken.owner]: { userId: s90OwnerId, role: 'CUSTOMER' },
      [s90ApiToken.viewer]: { userId: s66Buyer, role: 'CUSTOMER' },
      [s90ApiToken.admin]: { userId: s66Admin, role: 'ADMIN' },
    };
    const s90Headers = (token) => ({ authorization: `Bearer ${token}` });
    const s90Call = async (method, url, token, payload, expected) => {
      const response = await s90Api.inject({
        method, url, headers: s90Headers(token), ...(payload === undefined ? {} : { payload }),
      });
      check(response.statusCode === expected, `S90_HTTP_${method}_${expected}_GOT_${response.statusCode}`);
      return response.body ? response.json() : undefined;
    };
    try {
      await s90Api.register(unikateRoutes, {
        db: privacyDb.db,
        getAuthUser: async (request) => s90Actors[String(request.headers.authorization ?? '').replace(/^Bearer /, '')] ?? null,
      });
      const s90Range = '/unikate/catalog?q=S90%20Filter&category=tische&min=10000&max=15000&available=1';
      const s90Initial = await s90Call('GET', s90Range, s90ApiToken.viewer, undefined, 200);
      const s90InitialIds = s90Initial.listings.map((row) => row.id).sort();
      check(JSON.stringify(s90InitialIds) === JSON.stringify([s90Lower.id, s90Upper.id].sort())
          && s90Initial.listings.every((row) => row.state === 'approved')
          && s90Initial.listings.find((row) => row.id === s90Lower.id)?.priceCents === 10000
          && s90Initial.listings.find((row) => row.id === s90Upper.id)?.priceCents === 15000,
        'S90_PRICE_BOUNDARIES_AVAILABILITY_OR_APPROVAL_FILTER_FAILED');
      const s90IncludingUnavailable = await s90Call(
        'GET', '/unikate/catalog?q=S90%20Filter&category=tische&min=10000&max=15000', s90ApiToken.viewer, undefined, 200,
      );
      check(s90IncludingUnavailable.listings.some((row) => row.id === s90OutOfStock.id)
          && !s90IncludingUnavailable.listings.some((row) => row.id === s90Below.id || row.id === s90Above.id || row.id === s90Pending.id),
        'S90_PRICE_FILTER_OR_NONAPPROVED_ROW_LEAK');
      const s90PageOne = await s90Call('GET', `${s90Range}&limit=1`, s90ApiToken.viewer, undefined, 200);
      check(s90PageOne.listings.length === 1 && typeof s90PageOne.nextCursor === 'string', 'S90_FIRST_CURSOR_PAGE_MISSING');
      const s90PageTwo = await s90Call(
        'GET', `${s90Range}&limit=1&cursor=${encodeURIComponent(s90PageOne.nextCursor)}`,
        s90ApiToken.viewer, undefined, 200,
      );
      check(s90PageTwo.listings.length === 1 && s90PageTwo.nextCursor === null
          && s90PageTwo.listings[0].id !== s90PageOne.listings[0].id,
        'S90_VALID_CURRENT_FILTER_CURSOR_PAGE_FAILED');
      const s90WrongFilterCursor = Buffer.from(JSON.stringify([
        1, '2026-12-25T09:00:00.123456Z', s90Lower.id, '0'.repeat(24),
      ])).toString('base64url');
      for (const cursor of ['', 'not-valid', s90WrongFilterCursor]) {
        const invalid = await s90Api.inject({
          method: 'GET', url: `/unikate/catalog?cursor=${encodeURIComponent(cursor)}`, headers: s90Headers(s90ApiToken.viewer),
        });
        check(invalid.statusCode === 400 && invalid.json().error === 'UNIKATE_CURSOR_INVALID',
          'S90_INVALID_CURSOR_NOT_REJECTED');
      }

      const s90BeforeEdit = (await s90Call(
        'GET', `/unikate/listings/${s90Lower.id}`, s90ApiToken.owner, undefined, 200,
      )).draft;
      const s90Edit = await s90Call('PUT', `/unikate/listings/${s90Lower.id}`, s90ApiToken.owner, {
        category: 'tische', title: 'S90 Filter Lower current revision',
        description: 'Synthetic current revision after a private listing edit.', materials: 'Testholz', dimensions: null,
        priceCents: 11000, pieceKind: 'unique', quantityTotal: 1, quantityAvailable: 1,
        pickup: true, shipping: false, rights: true, revision: s90BeforeEdit.revision,
      }, 200);
      check(s90Edit.draft.state === 'draft' && s90Edit.draft.revision === s90BeforeEdit.revision + 1,
        'S90_EDIT_DID_NOT_REVOKE_PREVIOUS_APPROVAL');
      const s90AfterEdit = await s90Call('GET', s90Range, s90ApiToken.viewer, undefined, 200);
      check(s90AfterEdit.listings.length === 1 && s90AfterEdit.listings[0].id === s90Upper.id,
        'S90_STALE_APPROVED_REVISION_REMAINED_IN_CATALOG');
      const s90Submitted = await s90Call('POST', `/unikate/listings/${s90Lower.id}/submit`, s90ApiToken.owner, {
        revision: s90Edit.draft.revision, rights: true, safety: true, sellerKind: 'private',
      }, 200);
      check(s90Submitted.state === 'pending', 'S90_EDITED_REVISION_NOT_PENDING');
      const s90AfterSubmit = await s90Call('GET', s90Range, s90ApiToken.viewer, undefined, 200);
      check(s90AfterSubmit.listings.length === 1 && s90AfterSubmit.listings[0].id === s90Upper.id,
        'S90_PENDING_REVISION_LEAKED_INTO_CATALOG');
      const s90Approved = await s90Call('POST', `/unikate/listings/${s90Lower.id}/review`, s90ApiToken.admin, {
        revision: s90Submitted.revision, approved: true, reason: 'reviewed',
      }, 200);
      const s90CurrentRange = await s90Call(
        'GET', '/unikate/catalog?q=S90%20Filter&category=tische&min=11000&max=15000&available=1',
        s90ApiToken.viewer, undefined, 200,
      );
      const s90CurrentLower = s90CurrentRange.listings.find((row) => row.id === s90Lower.id);
      check(s90CurrentRange.listings.length === 2 && s90CurrentLower?.priceCents === 11000
          && s90CurrentLower.revision === s90Approved.revision && s90CurrentLower.state === 'approved',
        'S90_CURRENT_APPROVED_REVISION_NOT_RETURNED');

      const s90UiPort = await freeLoopbackPort();
      const s90UiBase = `http://127.0.0.1:${s90UiPort}`;
      const s90UiSecret = randomBytes(48).toString('hex');
      const s90UiEnv = {
        ...safeEnv(), NODE_ENV: 'test', DATABASE_URL: isolatedDsn(target), AUTH_SECRET: s90UiSecret,
        PORT: String(s90UiPort), BIND_HOST: '127.0.0.1', PUBLIC_URL: s90UiBase,
        MEDIA_URL: `${s90UiBase}/media`, INTAKE_URL: `${s90UiBase}/anfrage`, TRUST_PROXY_CIDRS: '',
        NODE_OPTIONS: `--import=${networkPreload}`, SPEZIELL_TEST_CHECKOUT: 'false',
        STRIPE_TEST_SECRET_KEY: '', STRIPE_TEST_WEBHOOK_SECRET: '', STRIPE_WEBHOOK_SECRET: '',
        LEGAL_IMPRINT_APPROVED: 'false', LEGAL_PRIVACY_APPROVED: 'false', PUBLIC_SIGNUP_APPROVED: 'false',
        SPEZIELL_CAPABILITY_CONTENT_ENABLED: 'true',
        SPEZIELL_CAPABILITY_CONTENT_ENDPOINT: 'https://synthetic.invalid/content',
        SPEZIELL_CAPABILITY_CONTENT_TOKEN: 'S94_SYNTHETIC_CONTENT_TOKEN_NOT_REAL',
        SPEZIELL_CAPABILITY_CONTENT_COST_POLICY: 'strict-free',
        SPEZIELL_CAPABILITY_ENGINEERING_ENABLED: 'false',
        SPEZIELL_CAPABILITY_BUILD_ENABLED: 'true',
        SPEZIELL_CAPABILITY_ROUTING_ENABLED: 'true',
        SPEZIELL_CAPABILITY_ROUTING_ENDPOINT: 'https://synthetic.invalid/routing',
        SPEZIELL_CAPABILITY_ROUTING_TOKEN: 'S94_SYNTHETIC_ROUTING_TOKEN_NOT_REAL',
        SPEZIELL_CAPABILITY_ROUTING_COST_POLICY: 'paid',
      };
      const s90UiServer = spawn(process.execPath, [resolve('dist/server.js')], {
        cwd: process.cwd(), env: s90UiEnv, stdio: ['ignore', 'ignore', 'ignore'],
      });
      let s90UiServerFailed = false;
      s90UiServer.on('error', () => { s90UiServerFailed = true; });
      try {
        await waitFor(async () => {
          if (s90UiServerFailed || s90UiServer.exitCode !== null) return false;
          try {
            const response = await fetch(`${s90UiBase}/health/ready`, { signal: AbortSignal.timeout(1_000) });
            return response.ok && (await response.json()).status === 'ok';
          } catch { return false; }
        }, 'S90_UI_LOOPBACK_SERVER_NOT_READY', 30_000);
        await testS117Composition({db: client, base: s90UiBase, customer: s89UiAccount, inquiryId: s89UiInquiryId});
        await withInternalBrowser(s90UiBase, async (browser) => {
          await browser.go('/');
          await browser.login({ id: s90OwnerId, email: s90Email, password: s90Password, role: 'CUSTOMER' });
          await waitFor(() => browser.visible('[data-nav=unikate]'), 'S90_UI_UNIKATE_NAV_MISSING');
          await browser.evaluate("document.querySelector('[data-nav=unikate]').click()");
          await waitFor(() => browser.visible('#unikate-filter'), 'S90_UI_FILTER_FORM_MISSING');
          await browser.evaluate("(()=>{const f=document.querySelector('#unikate-filter');f.elements.q.value='S90 Filter';f.elements.category.value='tische';f.elements.min.value='110,00';f.elements.max.value='150,00';f.elements.available.checked=true;f.querySelector('button[type=submit]').click();return true})()");
          await waitFor(
            () => browser.evaluate("document.querySelector('#unikate-filter')?.dataset.appliedQuery==='S90 Filter'&&document.querySelectorAll('#unikate-catalog-grid [data-unikate-id]').length===2"),
            'S90_UI_BOUNDARY_FILTER_RESULTS_MISMATCH',
          );
          const s90UiCards = await browser.evaluate(
            "Array.from(document.querySelectorAll('#unikate-catalog-grid [data-unikate-id]')).map(card=>({id:card.dataset.unikateId,text:card.innerText}))",
          );
          const s90UiLower = s90UiCards.find((card) => card.id === s90Lower.id);
          check(s90UiLower?.text.includes(`Fassung ${s90Approved.revision}`)
              && s90UiLower.text.includes('110,00')
              && s90UiCards.some((card) => card.id === s90Upper.id)
              && !s90UiCards.some((card) => card.id === s90OutOfStock.id),
            'S90_UI_DID_NOT_SHOW_CURRENT_APPROVED_FILTERED_ROWS');
          await browser.evaluate("(()=>{const f=document.querySelector('#unikate-filter');f.elements.min.value='200,00';f.elements.max.value='100,00';f.querySelector('button[type=submit]').click();return true})()");
          const s91ErrorMessage = 'Der Mindestpreis darf den Höchstpreis nicht überschreiten.';
          await waitFor(
            () => browser.evaluate(`document.getElementById('msg')?.textContent===${JSON.stringify(s91ErrorMessage)}`),
            'S91_ERROR_STATUS_MESSAGE_MISSING',
          );
          const s91ErrorStatus = await browser.evaluate(
            "(()=>{const n=document.getElementById('msg');return {text:n.textContent,role:n.getAttribute('role'),live:n.getAttribute('aria-live'),atomic:n.getAttribute('aria-atomic'),kind:n.dataset.kind}})()",
          );
          check(s91ErrorStatus.role === 'status' && s91ErrorStatus.live === 'polite' && s91ErrorStatus.atomic === 'true'
              && s91ErrorStatus.kind === 'error' && await browser.axStatusContains(s91ErrorMessage),
            'S91_ERROR_STATUS_NOT_IN_ACCESSIBILITY_TREE');

          const s91Created = await s90Call('POST', '/unikate/listings', s90ApiToken.owner, {
            category: 'tische', title: 'S91 Accessibility upload fixture',
            description: 'Synthetic private draft for accessibility status checks.', materials: 'Testholz', dimensions: null,
            priceCents: 13500, pieceKind: 'unique', quantityTotal: 1, quantityAvailable: 1,
            pickup: true, shipping: false, rights: true, clientRequestId: randomUUID(),
          }, 201);
          const s91Id = s91Created.draft.id;
          const s91FixtureDir = await mkdtemp(join(tmpdir(), 'speziell-m05-'));
          const s91FixturePath = join(s91FixtureDir, 'photo.jpg');
          await writeFile(s91FixturePath, syntheticJpeg(91), { mode: 0o600 });
          try {
            await browser.evaluate("document.querySelector('[data-nav=unikate]').click()");
            const s91OwnCard = `[data-unikate-id="${s91Id}"][data-unikate-mode="own"]`;
            await waitFor(
              () => browser.evaluate(`!!document.querySelector(${JSON.stringify(s91OwnCard)}+' .unikate-draft-badge')`),
              'S91_DRAFT_CARD_MISSING',
            );
            const s91DraftStatus = await browser.evaluate(
              `(()=>{const n=document.querySelector(${JSON.stringify(s91OwnCard+' .unikate-draft-badge')});return {text:n?.textContent.trim(),role:n?.getAttribute('role'),live:n?.getAttribute('aria-live'),atomic:n?.getAttribute('aria-atomic')}})()`,
            );
            check(s91DraftStatus.text === 'Privater Entwurf' && s91DraftStatus.role === 'status'
                && s91DraftStatus.live === 'polite' && s91DraftStatus.atomic === 'true'
                && await browser.axStatusContains('Privater Entwurf'),
              'S91_DRAFT_STATUS_NOT_IN_ACCESSIBILITY_TREE');
            await browser.evaluate(
              `(()=>{const card=document.querySelector(${JSON.stringify(s91OwnCard)});const details=Array.from(card.querySelectorAll('details')).find(x=>x.querySelector('summary')?.textContent.trim()==='Foto oder Video hinzufügen');if(!details)throw Error('upload');details.open=true;return true})()`,
            );
            const s91UploadSelector = `form[data-unikate-upload="${s91Id}"] input[type=file]`;
            await browser.setFixtureFile(s91UploadSelector, s91FixturePath);
            const s91MediaStatusSelector = `#unikate-media-status-${s91Id}`;
            await waitFor(
              () => browser.evaluate(`document.querySelector(${JSON.stringify(s91MediaStatusSelector)})?.textContent.startsWith('Bereit:')`),
              'S91_MEDIA_READY_STATUS_MISSING',
            );
            const s91MediaStatus = await browser.evaluate(
              `(()=>{const n=document.querySelector(${JSON.stringify(s91MediaStatusSelector)});return {text:n?.textContent,role:n?.getAttribute('role'),live:n?.getAttribute('aria-live'),atomic:n?.getAttribute('aria-atomic')}})()`,
            );
            check(s91MediaStatus.role === 'status' && s91MediaStatus.live === 'polite' && s91MediaStatus.atomic === 'true'
                && await browser.axStatusContains('Bereit:'),
              'S91_MEDIA_STATUS_NOT_IN_ACCESSIBILITY_TREE');
            await browser.evaluate(
              `(()=>{const f=document.querySelector(${JSON.stringify(`form[data-unikate-upload="${s91Id}"]`)});f.elements.mediaRights.checked=true;f.querySelector('button[type=submit]').click();return true})()`,
            );
            const s91UploadMessage = 'Eigenes Medium gespeichert. Interne Prüfung erforderlich.';
            await waitFor(
              () => browser.evaluate(`document.getElementById('msg')?.textContent===${JSON.stringify(s91UploadMessage)}`),
              'S91_UPLOAD_RESULT_STATUS_MISSING',
            );
            check(await browser.axStatusContains(s91UploadMessage), 'S91_UPLOAD_RESULT_NOT_ANNOUNCED');
            const s91Traffic = await browser.craftTraffic();
            check(s91Traffic.unikateMediaPosts === 1 && s91Traffic.unikateMediaStatuses.includes(201),
              'S91_REAL_MEDIA_UPLOAD_NOT_CONFIRMED');

            const s91CurrentDraft = (await s90Call(
              'GET', `/unikate/listings/${s91Id}`, s90ApiToken.owner, undefined, 200,
            )).draft;
            const s91Submitted = await s90Call('POST', `/unikate/listings/${s91Id}/submit`, s90ApiToken.owner, {
              revision: s91CurrentDraft.revision, rights: true, safety: true, sellerKind: 'private',
            }, 200);
            await browser.evaluate("document.querySelector('[data-nav=unikate]').click()");
            await waitFor(
              () => browser.evaluate(`document.querySelector(${JSON.stringify(s91OwnCard+' .unikate-draft-badge')})?.textContent.trim()==='Interne Prüfung ausstehend'`),
              'S91_REVIEW_PENDING_STATUS_MISSING',
            );
            check(await browser.axStatusContains('Interne Prüfung ausstehend'), 'S91_REVIEW_PENDING_NOT_ANNOUNCED');
            const s91Approved = await s90Call('POST', `/unikate/listings/${s91Id}/review`, s90ApiToken.admin, {
              revision: s91Submitted.revision, approved: true, reason: 'reviewed',
            }, 200);
            await browser.evaluate("document.querySelector('[data-nav=unikate]').click()");
            await waitFor(
              () => browser.evaluate(`document.querySelector(${JSON.stringify(s91OwnCard+' .unikate-draft-badge')})?.textContent.trim()==='Intern freigegeben'`),
              'S91_REVIEW_APPROVED_STATUS_MISSING',
            );
            check(s91Approved.state === 'approved' && await browser.axStatusContains('Intern freigegeben'),
              'S91_REVIEW_APPROVED_NOT_ANNOUNCED');
            const s91Withdrawn = await s90Call('POST', `/unikate/listings/${s91Id}/withdraw`, s90ApiToken.owner, {
              revision: s91Approved.revision,
            }, 200);
            await browser.evaluate("document.querySelector('[data-nav=unikate]').click()");
            await waitFor(
              () => browser.evaluate(`document.querySelector(${JSON.stringify(s91OwnCard+' .unikate-draft-badge')})?.textContent.trim()==='Ausgeblendet'`),
              'S91_WITHDRAWN_STATUS_MISSING',
            );
            check(s91Withdrawn.state === 'hidden'
                && await browser.axStatusContains('Ausgeblendet')
                && await browser.axStatusContains('Darstellungsrechte zurückgezogen.'),
              'S91_WITHDRAWAL_STATUS_NOT_ANNOUNCED');
          } finally {
            await rm(s91FixtureDir, { recursive: true, force: true });
          }

          const s92CreateAccount = async (label, role) => {
            const id = randomUUID();
            const email = `s92-${label}-${randomUUID()}@example.invalid`;
            const password = randomBytes(24).toString('base64url');
            await client.query('INSERT INTO users(id,email,password_hash,role) VALUES($1,$2,$3,$4)',
              [id, email, await hashPassword(password), role]);
            if (role === 'SPECIALIST') {
              await client.query(
                `INSERT INTO specialist_profiles(user_id,company_name,postal_code,city,latitude,longitude,service_radius_km)
                 VALUES($1,'S92 Synthetic Studio','00000','Testort',50.9,6.1,10)`, [id],
              );
            }
            return { id, email, password, role };
          };
          const s92Specialist = await s92CreateAccount('specialist', 'SPECIALIST');
          const s92Admin = await s92CreateAccount('admin', 'ADMIN');
          const s92DirectAdminCheck = async () => browser.evaluate(
            "(async()=>{const r=await fetch('/studio/admin',{headers:{authorization:'Bearer '+sessionStorage.getItem('studio-token')}});return {status:r.status,cache:r.headers.get('cache-control'),body:await r.json()}})()",
          );
          const s92NoAdminScreen = async (label) => {
            const screen = await browser.evaluate(
              "(()=>({adminSection:!!document.querySelector('#control-center,#center-craft-review'),text:document.getElementById('main')?.innerText||''}))()",
            );
            check(!screen.adminSection && !screen.text.includes('Nachweise prüfen')
                && !screen.text.includes('Speziell Systemzentrale'), `S92_${label}_ADMIN_SCREEN_LEAK`);
          };
          await browser.go('/studio');
          await browser.login({ id: s90OwnerId, email: s90Email, password: s90Password, role: 'CUSTOMER' });
          await waitFor(() => browser.evaluate("document.querySelector('#main h2')?.textContent==='Projekte freigeben'"),
            'S92_CUSTOMER_STUDIO_SCREEN_MISSING');
          await s92NoAdminScreen('CUSTOMER');
          const s92CustomerDirect = await s92DirectAdminCheck();
          check(s92CustomerDirect.status === 403 && s92CustomerDirect.cache === 'private, no-store'
              && JSON.stringify(s92CustomerDirect.body) === JSON.stringify({ error: 'FORBIDDEN' }),
            'S92_CUSTOMER_ADMIN_DEEP_LINK_OR_COUNTS_LEAKED');
          await browser.logout('studio-token');

          await browser.login(s92Specialist);
          const s92SpecialistOverview = await browser.evaluate(
            "(async()=>{const r=await fetch('/studio/overview',{headers:{authorization:'Bearer '+sessionStorage.getItem('studio-token')}});const b=await r.json();return {status:r.status,error:b.error||null}})()",
          );
          check(s92SpecialistOverview.status === 200, 'S92_SPECIALIST_OVERVIEW_NOT_AVAILABLE');
          await waitFor(() => browser.evaluate(
            "Array.from(document.querySelectorAll('#main h2')).some(h=>h.textContent==='S92 Synthetic Studio')",
          ), 'S92_SPECIALIST_STUDIO_SCREEN_MISSING');
          await s92NoAdminScreen('SPECIALIST');
          const s92SpecialistDirect = await s92DirectAdminCheck();
          check(s92SpecialistDirect.status === 403 && s92SpecialistDirect.cache === 'private, no-store'
              && JSON.stringify(s92SpecialistDirect.body) === JSON.stringify({ error: 'FORBIDDEN' }),
            'S92_SPECIALIST_ADMIN_DEEP_LINK_OR_COUNTS_LEAKED');
          await browser.logout('studio-token');

          await browser.login(s92Admin);
          await waitFor(() => browser.evaluate(
            "!!document.querySelector('#control-center')&&!!document.querySelector('#center-craft-review')&&document.getElementById('main').innerText.includes('Nachweise prüfen')",
          ), 'S92_ADMIN_SCREEN_NOT_RENDERED');
          const s92AdminDirect = await s92DirectAdminCheck();
          check(s92AdminDirect.status === 200 && Array.isArray(s92AdminDirect.body.proofs)
              && Array.isArray(s92AdminDirect.body.leads), 'S92_ADMIN_SCREEN_API_NOT_AVAILABLE');
          console.log('PASS S92 real loopback Chromium: CUSTOMER and SPECIALIST see only their Studio screens; direct /studio/admin requests return cache-safe 403 without counts, while ADMIN sees the review screen and authorized queue.');

          const s93HealthyCenter = await browser.evaluate(
            "(()=>({metrics:document.querySelectorAll('#control-center [data-control-metric]').length,observed:!!document.querySelector('#control-center .center-time')}))()",
          );
          check(s93HealthyCenter.metrics > 0 && s93HealthyCenter.observed, 'S93_HEALTHY_CENTER_SNAPSHOT_MISSING');
          let s93TableRenamed = false;
          try {
            await client.query(`ALTER TABLE ${schemaIdentifier(schema)}.pilot_candidates RENAME TO pilot_candidates_s93_unavailable`);
            s93TableRenamed = true;
            const s93ApiFailure = await browser.evaluate(
              "(async()=>{const r=await fetch('/studio/control-center',{headers:{authorization:'Bearer '+sessionStorage.getItem('studio-token')}});const b=await r.json();return {status:r.status,error:b.error||null}})()",
            );
            check(s93ApiFailure.status === 503 && s93ApiFailure.error === 'CONTROL_CENTER_UNAVAILABLE',
              'S93_REAL_DATABASE_FAILURE_NOT_BOUNDED');
            await browser.evaluate("document.querySelector('#control-center button')?.click();true");
            await waitFor(() => browser.evaluate(
              "document.querySelector('#control-center')?.innerText.includes('Systemdaten derzeit nicht verfügbar. Keine Kennzahlen geschätzt.')",
            ), 'S93_UI_FAILURE_STATUS_MISSING');
            const s93FailureUi = await browser.evaluate(
              "(()=>({metrics:document.querySelectorAll('#control-center [data-control-metric]').length,observed:!!document.querySelector('#control-center .center-time'),text:document.querySelector('#control-center')?.innerText||''}))()",
            );
            check(s93FailureUi.metrics === 0 && !s93FailureUi.observed
                && s93FailureUi.text.includes('Systemdaten derzeit nicht verfügbar. Keine Kennzahlen geschätzt.')
                && !s93FailureUi.text.includes('Stand:'), 'S93_STALE_METRICS_PRESENTED_AS_CURRENT');
          } finally {
            if (s93TableRenamed) {
              await client.query(`ALTER TABLE ${schemaIdentifier(schema)}.pilot_candidates_s93_unavailable RENAME TO pilot_candidates`);
            }
          }
          await browser.evaluate("document.querySelector('#control-center button')?.click();true");
          await waitFor(() => browser.evaluate(
            "document.querySelectorAll('#control-center [data-control-metric]').length>0&&!!document.querySelector('#control-center .center-time')",
          ), 'S93_CENTER_DID_NOT_RECOVER_AFTER_DATABASE_RESTORATION');
          console.log('PASS S93 PostgreSQL/Chromium: an actual table-query failure returns a bounded 503; the refreshed UI shows no stale metrics or current timestamp, then reloads the live snapshot after database restoration.');

          const s94Capabilities = await browser.evaluate(
            "(()=>{const root=document.querySelector('#control-center');const states=Object.fromEntries(Array.from(root?.querySelectorAll('[data-control-capability]')||[]).map(n=>[n.dataset.controlCapability,n.dataset.controlState]));return {states,text:root?.innerText||''}})()",
          );
          check(s94Capabilities.states.craft === 'available_local'
              && s94Capabilities.states.content === 'configured_unverified'
              && s94Capabilities.states.engineering === 'disabled'
              && s94Capabilities.states.build === 'blocked'
              && s94Capabilities.states.routing === 'blocked'
              && s94Capabilities.states.revenue === 'not_configured', 'S94_CAPABILITY_STATES_MISSING_OR_MISLEADING');
          check(!s94Capabilities.text.includes('synthetic.invalid')
              && !s94Capabilities.text.includes('S94_SYNTHETIC_CONTENT_TOKEN_NOT_REAL')
              && !s94Capabilities.text.includes('S94_SYNTHETIC_ROUTING_TOKEN_NOT_REAL'),
            'S94_CAPABILITY_CONFIGURATION_LEAKED_TO_UI');
          console.log('PASS S94 Chromium/Capability Registry: local, unconfigured, disabled, blocked, and configured-unverified states are distinct; synthetic endpoint/token values stay hidden and the loopback-only browser observed no provider request.');

          const s95Call = (session, method, url, payload) => {
            const contentType = payload === undefined ? '' : "headers['content-type']='application/json';";
            const body = payload === undefined ? '' : `,body:${JSON.stringify(JSON.stringify(payload))}`;
            return session.evaluate(
              `(async()=>{const headers={authorization:'Bearer '+sessionStorage.getItem('studio-token')};${contentType}const r=await fetch(${JSON.stringify(url)},{method:${JSON.stringify(method)},headers${body}});return {status:r.status,body:await r.json()}})()`,
            );
          };
          const s95RequestId = randomUUID();
          const s95Payload = {
            requestId: s95RequestId, capability: 'build',
            brief: 'Synthetic S95 parallel queue item.', source: null, confirmed: true,
          };
          const s95WorkPath = '/studio/control-work';
          let s95OwnerAWorkId;
          await withInternalBrowser(s90UiBase, async (browserA2) => {
            await browserA2.go('/studio');
            await browserA2.login(s92Admin);
            await waitFor(() => browserA2.visible('#control-work-section'), 'S95_SECOND_ADMIN_SESSION_MISSING');
            const duplicateCreates = await Promise.all([
              s95Call(browser, 'POST', s95WorkPath, s95Payload),
              s95Call(browserA2, 'POST', s95WorkPath, s95Payload),
            ]);
            const duplicateIds = duplicateCreates.map((result) => result.body.item?.id);
            check(duplicateCreates.map((result) => result.status).sort().join(',') === '200,201'
                && new Set(duplicateIds).size === 1
                && duplicateCreates.some((result) => result.body.replayed === true)
                && duplicateCreates.some((result) => result.body.replayed === false),
              'S95_CONCURRENT_CREATE_NOT_IDEMPOTENT');
            s95OwnerAWorkId = duplicateIds[0];
            const s95OwnerACount = (await client.query(
              'SELECT count(*)::int AS count FROM control_work_items WHERE owner_user_id=$1 AND request_id=$2',
              [s92Admin.id, s95RequestId],
            )).rows[0].count;
            check(s95OwnerACount === 1, 'S95_DUPLICATE_REQUEST_ROW_CREATED');

            const s95ActionUrl = `${s95WorkPath}/${s95OwnerAWorkId}/action`;
            const racedActions = await Promise.all([
              s95Call(browser, 'POST', s95ActionUrl, { revision: 1, action: 'prepare' }),
              s95Call(browserA2, 'POST', s95ActionUrl, { revision: 1, action: 'review' }),
            ]);
            const successfulAction = racedActions.find((result) => result.status === 200);
            const rejectedAction = racedActions.find((result) => result.status === 409);
            check(!!successfulAction && !!rejectedAction
                && successfulAction.body.item.state === 'draft_ready'
                && successfulAction.body.item.revision === 2
                && ['CONTROL_REVISION_CONFLICT', 'CONTROL_WORK_STATE'].includes(rejectedAction.body.error),
              'S95_PARALLEL_ACTION_JUMPED_OR_DUPLICATED_STATE');
            const s95AfterRace = await s95Call(browserA2, 'GET', `${s95WorkPath}/${s95OwnerAWorkId}`);
            check(s95AfterRace.status === 200 && s95AfterRace.body.item.state === 'draft_ready'
                && s95AfterRace.body.item.revision === 2, 'S95_PARALLEL_ACTION_REVISION_NOT_EXACT');
            const s95StaleReview = await s95Call(browserA2, 'POST', s95ActionUrl, { revision: 1, action: 'review' });
            check(s95StaleReview.status === 409 && s95StaleReview.body.error === 'CONTROL_REVISION_CONFLICT',
              'S95_STALE_REVISION_WAS_ACCEPTED');
            const s95CurrentReview = await s95Call(browser, 'POST', s95ActionUrl, { revision: 2, action: 'review' });
            check(s95CurrentReview.status === 200 && s95CurrentReview.body.item.state === 'reviewed'
                && s95CurrentReview.body.item.revision === 3, 'S95_CURRENT_REVISION_REVIEW_FAILED');
            const s95Events = (await client.query(
              'SELECT revision,event,actor_role FROM control_work_events WHERE work_id=$1 AND owner_user_id=$2 ORDER BY revision',
              [s95OwnerAWorkId, s92Admin.id],
            )).rows.map((row) => [row.revision, row.event, row.actor_role]);
            check(JSON.stringify(s95Events) === JSON.stringify([[1, 'created', 'ADMIN'], [2, 'prepared', 'ADMIN'], [3, 'reviewed', 'ADMIN']]),
              'S95_EVENT_HISTORY_DUPLICATED_OR_SKIPPED');
          });

          const s95AdminB = await s92CreateAccount('s95-owner-b', 'ADMIN');
          await withInternalBrowser(s90UiBase, async (browserB) => {
            await browserB.go('/studio');
            await browserB.login(s95AdminB);
            await waitFor(() => browserB.visible('#control-work-section'), 'S95_SECOND_ADMIN_OWNER_SCREEN_MISSING');
            const s95OwnerBCreate = await s95Call(browserB, 'POST', s95WorkPath, s95Payload);
            check(s95OwnerBCreate.status === 201 && s95OwnerBCreate.body.replayed === false
                && s95OwnerBCreate.body.item.id !== s95OwnerAWorkId,
              'S95_REQUEST_ID_NOT_SCOPED_TO_OWNER');
            const s95OwnerBWorkId = s95OwnerBCreate.body.item.id;
            const [s95OwnerAList, s95OwnerBList] = await Promise.all([
              s95Call(browser, 'GET', s95WorkPath), s95Call(browserB, 'GET', s95WorkPath),
            ]);
            check(s95OwnerAList.status === 200 && s95OwnerBList.status === 200
                && s95OwnerAList.body.items.map((item) => item.id).join(',') === s95OwnerAWorkId
                && s95OwnerBList.body.items.map((item) => item.id).join(',') === s95OwnerBWorkId,
              'S95_QUEUE_OWNER_SCOPE_LEAKED');
            const [s95CrossReadA, s95CrossReadB, s95CrossActionA, s95CrossActionB] = await Promise.all([
              s95Call(browser, 'GET', `${s95WorkPath}/${s95OwnerBWorkId}`),
              s95Call(browserB, 'GET', `${s95WorkPath}/${s95OwnerAWorkId}`),
              s95Call(browser, 'POST', `${s95WorkPath}/${s95OwnerBWorkId}/action`, { revision: 1, action: 'stop' }),
              s95Call(browserB, 'POST', `${s95WorkPath}/${s95OwnerAWorkId}/action`, { revision: 3, action: 'stop' }),
            ]);
            check([s95CrossReadA, s95CrossReadB, s95CrossActionA, s95CrossActionB]
                .every((result) => result.status === 404 && result.body.error === 'NOT_FOUND'),
              'S95_CROSS_OWNER_READ_OR_MUTATION_ALLOWED');
            console.log('PASS S95 PostgreSQL/Fastify/two Chromium ADMIN sessions: concurrent same-owner creates replay one item; concurrent prepare/review accepts only the exact queued transition and records one event per revision; a second owner gets an independent same-key item and cannot read or mutate the first owner’s queue.');
          });

          const s96Db = createDb(isolatedDsn(target));
          try {
            const s96WorkService = new ControlWorkService(s96Db.db, {});
            const s96Actor = { userId: s92Admin.id, role: 'ADMIN' };
            const s96CreateCraftSource = async (label) => {
              const id = randomUUID();
              const bytes = Buffer.from(`S96_SYNTHETIC_CRAFT_${label}_${id}`);
              await client.query(
                `INSERT INTO craft_cards(id,specialist_id,category,title,description,mime,data,digest,submitted_at,reviewed_at,status,revision,moderation_revision)
                 VALUES($1,$2,'eigene-innovation',$3,'Synthetic S96 source for internal draft invalidation.','image/jpeg',$4,$5,now(),now(),'approved',1,1)`,
                [id, s66CraftSpecialist, `S96 ${label} source`, bytes, createHash('sha256').update(bytes).digest('hex')],
              );
              return { kind: 'craft', id, revision: 1, reviewRevision: 1 };
            };
            const s96CreateUnikateSource = async (label) => {
              const listing = await s90CreateListing(`S96 ${label}`, 12000, 1);
              return { kind: 'unikate', id: listing.id, revision: listing.revision, reviewRevision: null };
            };
            const s96Cases = [
              { key: 'CRAFT_PREPARE_CHANGE', kind: 'craft', action: 'prepare', withdraw: false },
              { key: 'CRAFT_REVIEW_WITHDRAW', kind: 'craft', action: 'review', withdraw: true },
              { key: 'UNIKATE_PREPARE_CHANGE', kind: 'unikate', action: 'prepare', withdraw: false },
              { key: 'UNIKATE_REVIEW_WITHDRAW', kind: 'unikate', action: 'review', withdraw: true },
            ];
            for (const testCase of s96Cases) {
              const source = testCase.kind === 'craft'
                ? await s96CreateCraftSource(testCase.key)
                : await s96CreateUnikateSource(testCase.key);
              const created = await s96WorkService.create(s96Actor, {
                requestId: randomUUID(), capability: 'content', brief: `S96 ${testCase.key} internal draft.`,
                source, confirmed: true,
              });
              check(created.item.state === 'queued' && created.item.revision === 1,
                `S96_${testCase.key}_SOURCE_WORK_NOT_CREATED`);
              let expectedRevision = 1;
              if (testCase.action === 'review') {
                const prepared = await s96WorkService.action(s96Actor, created.item.id, { revision: 1, action: 'prepare' });
                check(prepared.item.state === 'draft_ready' && prepared.item.revision === 2,
                  `S96_${testCase.key}_INITIAL_DRAFT_NOT_PREPARED`);
                expectedRevision = 2;
              }

              const blocker = new pg.Client({ connectionString: isolatedDsn(target), connectionTimeoutMillis: 3_000, statement_timeout: 15_000 });
              const changer = new pg.Client({ connectionString: isolatedDsn(target), connectionTimeoutMillis: 3_000, statement_timeout: 15_000 });
              let blockerInTransaction = false;
              let actionPromise;
              let changePromise;
              try {
                await blocker.connect();
                await assertSchemaConnection(blocker, target);
                await blocker.query('BEGIN');
                blockerInTransaction = true;
                await blocker.query('SELECT id FROM control_work_items WHERE id=$1 FOR UPDATE', [created.item.id]);
                actionPromise = s96WorkService.action(s96Actor, created.item.id, {
                  revision: expectedRevision, action: testCase.action,
                }).then((value) => ({ value }), (error) => ({ error }));
                await waitFor(async () => (await client.query(
                  "SELECT count(*)::int AS count FROM pg_stat_activity WHERE datname=current_database() AND state='active' AND wait_event_type='Lock' AND query LIKE '%FOR UPDATE OF w%'",
                )).rows[0].count > 0, `S96_${testCase.key}_ACTION_DID_NOT_REACH_LOCK_ORDER`);

                await changer.connect();
                await assertSchemaConnection(changer, target);
                await changer.query('BEGIN');
                const changeSql = testCase.kind === 'craft'
                  ? testCase.withdraw
                    ? "UPDATE craft_cards SET status='hidden',rights_withdrawn_at=now() WHERE id=$1"
                    : 'UPDATE craft_cards SET revision=revision+1 WHERE id=$1'
                  : testCase.withdraw
                    ? "UPDATE unikate_listings SET state='hidden',revision=revision+1,reviewed_at=now(),review_reason='owner_withdrawn',rights_withdrawn_at=now(),updated_at=now() WHERE id=$1"
                    : "UPDATE unikate_listings SET title=title||' revised',state='draft',revision=revision+1,submitted_at=NULL,reviewed_at=NULL,review_reason=NULL,updated_at=now() WHERE id=$1";
                changePromise = (async () => {
                  const result = await changer.query(changeSql, [source.id]);
                  check(result.rowCount === 1, `S96_${testCase.key}_SOURCE_CHANGE_MISSED`);
                  await changer.query('COMMIT');
                  return true;
                })().then((value) => ({ value }), (error) => ({ error }));
                await waitFor(async () => (await client.query(
                  "SELECT count(*)::int AS count FROM pg_stat_activity WHERE datname=current_database() AND state='active' AND wait_event_type='Lock' AND query LIKE $1",
                  [`%${testCase.kind === 'craft' ? 'UPDATE craft_cards SET' : 'UPDATE unikate_listings SET'}%`],
                )).rows[0].count > 0, `S96_${testCase.key}_SOURCE_CHANGE_DID_NOT_WAIT_FOR_PREPARE_OR_REVIEW`);
                const sourceChangeBlockers = await client.query(
                  `SELECT COALESCE(array_agg(blocker.query),ARRAY[]::text[]) AS blocker_queries
                   FROM pg_stat_activity waiting
                   CROSS JOIN LATERAL unnest(pg_blocking_pids(waiting.pid)) AS blocked_by(pid)
                   JOIN pg_stat_activity blocker ON blocker.pid=blocked_by.pid
                   WHERE waiting.datname=current_database() AND waiting.state='active' AND waiting.wait_event_type='Lock'
                     AND waiting.query LIKE $1`,
                  [`%${testCase.kind === 'craft' ? 'UPDATE craft_cards SET' : 'UPDATE unikate_listings SET'}%`],
                );
                check(sourceChangeBlockers.rows[0].blocker_queries.some((query) => query.includes('FOR UPDATE OF w')),
                  `S96_${testCase.key}_SOURCE_CHANGE_NOT_BLOCKED_BY_ACTION_SOURCE_LOCK`);

                await blocker.query('COMMIT');
                blockerInTransaction = false;
                const [actionResult, changeResult] = await Promise.all([actionPromise, changePromise]);
                if (actionResult.error || changeResult.error
                    || actionResult.value.item.state !== (testCase.action === 'prepare' ? 'draft_ready' : 'reviewed')
                    || actionResult.value.item.revision !== expectedRevision + 1) {
                  console.log('S96 safe race diagnostic ' + JSON.stringify({
                    case: testCase.key,
                    actionError: actionResult.error ? { name: actionResult.error.name, status: actionResult.error.status, code: actionResult.error.code } : null,
                    changeError: changeResult.error ? { name: changeResult.error.name, code: changeResult.error.code } : null,
                    item: actionResult.value?.item ? { state: actionResult.value.item.state, revision: actionResult.value.item.revision } : null,
                  }));
                }
                check(!actionResult.error && !changeResult.error
                    && actionResult.value.item.state === (testCase.action === 'prepare' ? 'draft_ready' : 'reviewed')
                    && actionResult.value.item.revision === expectedRevision + 1,
                  `S96_${testCase.key}_ACTION_FAILED_OR_USED_STALE_SOURCE`);
                const finalWork = (await client.query(
                  'SELECT state,revision,brief,result_kind,result_text FROM control_work_items WHERE id=$1 AND owner_user_id=$2',
                  [created.item.id, s92Admin.id],
                )).rows[0];
                const expectedEvents = testCase.action === 'prepare'
                  ? [[1, 'created'], [2, 'prepared'], [3, 'source_invalidated']]
                  : [[1, 'created'], [2, 'prepared'], [3, 'reviewed'], [4, 'source_invalidated']];
                const actualEvents = (await client.query(
                  'SELECT revision,event FROM control_work_events WHERE work_id=$1 AND owner_user_id=$2 ORDER BY revision',
                  [created.item.id, s92Admin.id],
                )).rows.map((row) => [row.revision, row.event]);
                check(finalWork.state === 'blocked' && finalWork.revision === expectedRevision + 2
                    && finalWork.brief === null && finalWork.result_kind === null && finalWork.result_text === null
                    && JSON.stringify(actualEvents) === JSON.stringify(expectedEvents),
                  `S96_${testCase.key}_STALE_DRAFT_OR_RESULT_SURVIVED`);
              } finally {
                if (blockerInTransaction) await blocker.query('ROLLBACK').catch(() => {});
                if (actionPromise) await actionPromise;
                if (changePromise) await changePromise;
                await changer.query('ROLLBACK').catch(() => {});
                await Promise.allSettled([blocker.end(), changer.end()]);
              }
            }
            console.log('PASS S96 PostgreSQL 16: Craft and Unikate sources changed or had rights withdrawn while prepare/review held the source snapshot; source updates waited, then invalidation cleared draft text/results, blocked work, advanced exact revisions and recorded one system event.');
          } finally {
            await s96Db.pool.end();
          }
          const s97Actor = { userId: s66Admin, role: 'ADMIN' };
          const s97Contact = {
            name: 'S97 Synthetic Contact', email: `s97-${suffix}@example.invalid`, phone: '0000000000',
          };
          const s97InquiryId = (await client.query(
            "INSERT INTO inquiries(customer_id,niche_id,status) VALUES($1,$2,'QUOTED') RETURNING id",
            [s62Customer.id, nicheId],
          )).rows[0].id;
          await client.query(
            `INSERT INTO inquiry_details(inquiry_id,tags,region,description,contact_name,contact_email,contact_phone,qualified_at)
             VALUES($1,ARRAY['synthetic'],'S97 synthetic region','S97 synthetic qualified inquiry',$2,$3,$4,now())`,
            [s97InquiryId, s97Contact.name, s97Contact.email, s97Contact.phone],
          );
          const s97InitialQuoteRevision = randomUUID();
          const s97MatchId = (await client.query(
            `INSERT INTO inquiry_matches(inquiry_id,specialist_id,status,quoted_amount_eur,quote_revision)
             VALUES($1,$2,'QUOTED',1234.56,$3) RETURNING id`,
            [s97InquiryId, s62Profile, s97InitialQuoteRevision],
          )).rows[0].id;
          const s97Business = s67Business;
          const s97OriginalSource = (await s97Business.dashboard(s97Actor)).sources.find((source) => source.id === s97InquiryId);
          check(s97OriginalSource?.status === 'QUOTED' && s97OriginalSource.qualified === true
              && s97OriginalSource.quoteCount === 1,
            'S97_QUALIFIED_QUOTED_SOURCE_NOT_FOUND');
          const s97OriginalDraft = await s97Business.create(s97Actor, {
            requestId: randomUUID(), inquiryId: s97InquiryId, sourceVersion: s97OriginalSource.sourceVersion, confirmed: true,
          });
          check(s97OriginalDraft.item.state === 'draft' && s97OriginalDraft.item.revision === 1
              && s97OriginalDraft.item.template.includes('Anfrage ist im internen Datenstand qualifiziert.')
              && s97OriginalDraft.item.template.includes('1 aktuelle Angebotsfassungen')
              && !s97OriginalDraft.item.template.includes(s97Contact.email)
              && !s97OriginalDraft.item.template.includes(s97Contact.phone),
            'S97_QUALIFIED_DRAFT_TEMPLATE_OR_CONTACT_ISOLATION_FAILED');

          const s97ChangedQuoteRevision = randomUUID();
          await client.query(
            'UPDATE inquiry_matches SET quoted_amount_eur=1299.00,quote_revision=$2 WHERE id=$1',
            [s97MatchId, s97ChangedQuoteRevision],
          );
          const s97AfterPrice = await s97Business.dashboard(s97Actor);
          const s97ChangedPriceSource = s97AfterPrice.sources.find((source) => source.id === s97InquiryId);
          const s97StalePriceDraft = s97AfterPrice.followups.find((item) => item.id === s97OriginalDraft.item.id);
          check(s97ChangedPriceSource?.sourceVersion !== s97OriginalSource.sourceVersion
              && s97ChangedPriceSource?.quoteCount === 1
              && s97StalePriceDraft?.state === 'stale' && s97StalePriceDraft.revision === 2
              && s97StalePriceDraft.template === null,
            'S97_PRICE_REVISION_DID_NOT_STALE_AND_CLEAR_OLD_DRAFT');
          const s97StaleRequestId = randomUUID();
          let s97StaleCreateCode = null;
          try {
            await s97Business.create(s97Actor, {
              requestId: s97StaleRequestId, inquiryId: s97InquiryId, sourceVersion: s97OriginalSource.sourceVersion, confirmed: true,
            });
          } catch (error) {
            s97StaleCreateCode = error?.code;
          }
          const s97StaleCreateRows = (await client.query(
            'SELECT count(*)::int AS count FROM control_followups WHERE owner_user_id=$1 AND request_id=$2',
            [s66Admin, s97StaleRequestId],
          )).rows[0].count;
          check(s97StaleCreateCode === 'FOLLOWUP_SOURCE_STALE' && s97StaleCreateRows === 0,
            'S97_STALE_SOURCE_CREATED_A_FOLLOWUP');

          const s97CurrentSource = s97ChangedPriceSource;
          const s97StatusDraft = await s97Business.create(s97Actor, {
            requestId: randomUUID(), inquiryId: s97InquiryId, sourceVersion: s97CurrentSource.sourceVersion, confirmed: true,
          });
          check(s97StatusDraft.item.state === 'draft' && s97StatusDraft.item.revision === 1,
            'S97_CURRENT_PRICE_SNAPSHOT_DRAFT_NOT_CREATED');
          await client.query("UPDATE inquiry_matches SET status='DECLINED' WHERE id=$1", [s97MatchId]);
          const s97AfterStatus = await s97Business.dashboard(s97Actor);
          const s97StatusSource = s97AfterStatus.sources.find((source) => source.id === s97InquiryId);
          const s97StaleStatusDraft = s97AfterStatus.followups.find((item) => item.id === s97StatusDraft.item.id);
          check(s97StatusSource?.sourceVersion !== s97CurrentSource.sourceVersion && s97StatusSource?.quoteCount === 0
              && s97StaleStatusDraft?.state === 'stale' && s97StaleStatusDraft.revision === 2
              && s97StaleStatusDraft.template === null,
            'S97_QUOTE_STATUS_CHANGE_DID_NOT_STALE_AND_CLEAR_DRAFT');
          let s97ReviewCode = null;
          try {
            await s97Business.action(s97Actor, s97StatusDraft.item.id, { revision: 1, action: 'review', confirmed: true });
          } catch (error) {
            s97ReviewCode = error?.code;
          }
          const s97FinalSourceRows = (await client.query(
            `SELECT m.status,m.quote_revision,m.quoted_amount_eur::text AS quoted_amount_eur,
                    d.contact_name,d.contact_email,d.contact_phone
             FROM inquiry_matches m JOIN inquiry_details d ON d.inquiry_id=m.inquiry_id WHERE m.id=$1`,
            [s97MatchId],
          )).rows[0];
          check(s97ReviewCode === 'FOLLOWUP_REVISION_CONFLICT'
              && s97FinalSourceRows.status === 'DECLINED'
              && s97FinalSourceRows.quote_revision === s97ChangedQuoteRevision
              && Number(s97FinalSourceRows.quoted_amount_eur) === 1299
              && s97FinalSourceRows.contact_name === s97Contact.name
              && s97FinalSourceRows.contact_email === s97Contact.email
              && s97FinalSourceRows.contact_phone === s97Contact.phone,
            'S97_STALE_REVIEW_CHANGED_OFFER_OR_CONTACT_DATA');
          console.log('PASS S97 PostgreSQL 16: a qualified synthetic inquiry created an internal quote-count draft; a new price revision invalidated it, a stale source could not create another, and a later quote-status change invalidated the current draft and blocked review without changing quote price/revision or contact fields.');

          const s99Contact = {
            name: 'S99 Synthetic Contact', email: `s99-${suffix}@example.invalid`, phone: '0000000000',
          };
          const s99InquiryId = (await client.query(
            "INSERT INTO inquiries(customer_id,niche_id,status) VALUES($1,$2,'SUBMITTED') RETURNING id",
            [s62Customer.id, nicheId],
          )).rows[0].id;
          await client.query(
            `INSERT INTO inquiry_details(inquiry_id,tags,region,description,contact_name,contact_email,contact_phone)
             VALUES($1,ARRAY['synthetic'],'S99 synthetic region','S99 synthetic inquiry for a private retry test',$2,$3,$4)`,
            [s99InquiryId, s99Contact.name, s99Contact.email, s99Contact.phone],
          );
          const s99Actor = { userId: s92Admin.id, role: 'ADMIN' };
          const s99Source = (await s67Business.dashboard(s99Actor)).sources.find((source) => source.id === s99InquiryId);
          check(s99Source?.status === 'SUBMITTED', 'S99_SYNTHETIC_SOURCE_NOT_AVAILABLE');
          const s99InitialRows = (await client.query(
            'SELECT count(*)::int AS count FROM control_followups WHERE owner_user_id=$1 AND inquiry_id=$2',
            [s92Admin.id, s99InquiryId],
          )).rows[0].count;
          check(s99InitialRows === 0, 'S99_FOLLOWUP_FIXTURE_ALREADY_EXISTS');
          await browser.go('/studio');
          await waitFor(() => browser.visible('#control-followup-create'), 'S99_FOLLOWUP_FORM_NOT_RENDERED');
          const s99InquiryPrefix = s99InquiryId.slice(0, 8);
          await waitFor(() => browser.evaluate(
            `Array.from(document.querySelectorAll('#control-followup-create select[name="inquiry"] option')).some(option=>option.textContent.includes(${JSON.stringify(s99InquiryPrefix)}))`,
          ), 'S99_SYNTHETIC_INQUIRY_NOT_IN_FORM');
          check(browser.controlFollowupTraffic().length === 0, 'S99_FOLLOWUP_TRAFFIC_NOT_EMPTY');
          browser.simulateControlFollowupResponseFailure();
          await browser.evaluate(
            `(()=>{const form=document.getElementById('control-followup-create');const option=Array.from(form.elements.inquiry.options).find(item=>item.textContent.includes(${JSON.stringify(s99InquiryPrefix)}));if(!option)throw Error('source');form.elements.inquiry.value=option.value;form.elements.confirmed.checked=true;const submit=form.querySelector('button[type="submit"]');submit.focus();submit.click();return true})()`,
          );
          const s99NetworkError = 'Keine Verbindung zum Server. Prüfe den aktuellen Stand, bevor du erneut sendest.';
          await waitFor(() => browser.evaluate(
            `(()=>{const status=document.getElementById('message');const submit=document.querySelector('#control-followup-create button[type="submit"]');return status?.textContent===${JSON.stringify(s99NetworkError)}&&!submit?.disabled&&document.activeElement===status})()`,
          ), 'S99_NETWORK_ERROR_OR_FOCUS_NOT_RESTORED');
          const s99Status = await browser.evaluate(
            "(()=>{const n=document.getElementById('message');const b=document.querySelector('#control-followup-create button[type=submit]');return {role:n?.getAttribute('role'),live:n?.getAttribute('aria-live'),atomic:n?.getAttribute('aria-atomic'),tabindex:n?.getAttribute('tabindex'),kind:n?.dataset.kind,busy:b?.getAttribute('aria-busy'),disabled:b?.disabled}})()",
          );
          check(s99Status.role === 'status' && s99Status.live === 'polite' && s99Status.atomic === 'true'
              && s99Status.tabindex === '-1' && s99Status.kind === 'error'
              && s99Status.busy === null && s99Status.disabled === false
              && await browser.axStatusContains(s99NetworkError),
            'S99_ERROR_STATUS_NOT_FOCUSABLE_OR_SUBMIT_NOT_RESTORED');
          await waitFor(() => browser.controlFollowupTraffic().length === 1, 'S99_FIRST_FORM_REQUEST_NOT_OBSERVED');
          const s99AfterLostResponse = (await client.query(
            'SELECT id,state,revision FROM control_followups WHERE owner_user_id=$1 AND inquiry_id=$2',
            [s92Admin.id, s99InquiryId],
          )).rows;
          check(s99AfterLostResponse.length === 1 && s99AfterLostResponse[0].state === 'draft'
              && s99AfterLostResponse[0].revision === 1,
            'S99_MUTATION_DID_NOT_COMMIT_BEFORE_RESPONSE_DROP');
          await new Promise((resolveWait) => setTimeout(resolveWait, 400));
          check(browser.controlFollowupTraffic().length === 1, 'S99_FORM_RETRIED_WITHOUT_EXPLICIT_ACTION');
          await browser.evaluate("document.querySelector('#control-followup-create button[type=submit]')?.click();true");
          await waitFor(() => browser.evaluate(
            "document.getElementById('message')?.textContent==='Interner Folgeentwurf gespeichert.'",
          ), 'S99_EXPLICIT_RETRY_DID_NOT_REPLAY_SUCCESSFULLY');
          await waitFor(() => browser.controlFollowupTraffic().length === 2
            && browser.controlFollowupTraffic()[1].status === 200, 'S99_EXPLICIT_RETRY_NOT_REPLAYED');
          const s99AfterRetry = (await client.query(
            'SELECT id,state,revision FROM control_followups WHERE owner_user_id=$1 AND inquiry_id=$2',
            [s92Admin.id, s99InquiryId],
          )).rows;
          check(s99AfterRetry.length === 1 && s99AfterRetry[0].id === s99AfterLostResponse[0].id
              && s99AfterRetry[0].state === 'draft' && s99AfterRetry[0].revision === 1,
            'S99_EXPLICIT_RETRY_CREATED_DUPLICATE_OR_CHANGED_DRAFT');
          console.log('PASS S99 PostgreSQL/Chromium: the actual Studio follow-up form committed once before its loopback response was dropped; its focused accessible error restored an enabled submit button, no automatic retry occurred, and an explicit retry replayed HTTP 200 without a second row or revision.');

          const s100AdminA = await s92CreateAccount('s100-owner-a', 'ADMIN');
          const s100AdminB = await s92CreateAccount('s100-owner-b', 'ADMIN');
          const s100Canaries = {
            contact: `S100_CONTACT_${suffix}@example.invalid`,
            phone: `S100_PHONE_${suffix}`,
            freeText: `S100_FREE_TEXT_CANARY_${suffix}`,
            secret: `S100_SECRET_CANARY_${suffix}`,
          };
          const s100Evidence = Object.values(s100Canaries).join(' · ');
          for (let index = 0; index < 25; index += 1) {
            await client.query(
              `INSERT INTO pilot_audit(actor_id,event,candidate_id,evidence,created_at)
               VALUES($1,'candidate_feedback',NULL,$2,clock_timestamp()+($3::int*interval '1 second'))`,
              [s100AdminA.id, s100Evidence, index],
            );
          }
          await client.query(
            "INSERT INTO pilot_audit(actor_id,event,candidate_id,evidence) VALUES($1,'pilot_finished',NULL,$2)",
            [s100AdminB.id, `S100_OWNER_B_${s100Canaries.secret}`],
          );
          const s100FixtureCount = (await client.query(
            'SELECT count(*)::int AS count FROM pilot_audit WHERE actor_id=$1', [s100AdminA.id],
          )).rows[0].count;
          check(s100FixtureCount === 25, 'S100_SYNTHETIC_OWNER_FIXTURE_COUNT_WRONG');
          const s100OwnerIndex = (await client.query(
            "SELECT indexdef FROM pg_indexes WHERE schemaname=$1 AND indexname='pilot_audit_owner_recent_idx'",
            [schema],
          )).rows[0]?.indexdef;
          check(typeof s100OwnerIndex === 'string' && s100OwnerIndex.includes('(actor_id, id DESC)'),
            'S100_OWNER_KEYSET_INDEX_MISSING');

          await browser.logout('studio-token');
          await browser.login(s100AdminA);
          await waitFor(() => browser.visible('#control-work-section'), 'S100_ADMIN_A_STUDIO_MISSING');
          const s100SessionOwnerMatches = await browser.evaluate(
            `(()=>{const token=sessionStorage.getItem('studio-token');if(!token)return false;const encoded=token.split('.')[0].replace(/-/g,'+').replace(/_/g,'/');return JSON.parse(atob(encoded)).sub===${JSON.stringify(s100AdminA.id)}})()`,
          );
          check(s100SessionOwnerMatches, 'S100_BROWSER_SESSION_OWNER_MISMATCH');
          const s100Fetch = (session, path) => session.evaluate(
            `(async()=>{const r=await fetch(${JSON.stringify(path)},{headers:{authorization:'Bearer '+sessionStorage.getItem('studio-token')}});return {status:r.status,cache:r.headers.get('cache-control'),body:await r.json()}})()`,
          );
          const s100Overview = await s100Fetch(browser, '/studio/pilot');
          check(s100Overview.status === 200 && !Object.hasOwn(s100Overview.body, 'audit')
              && !Object.values(s100Canaries).some((value) => JSON.stringify(s100Overview.body).includes(value)),
            'S100_OVERVIEW_STILL_EXPOSES_RAW_AUDIT');
          const s100AfterOverviewCount = (await client.query(
            'SELECT count(*)::int AS count FROM pilot_audit WHERE actor_id=$1', [s100AdminA.id],
          )).rows[0].count;
          check(s100AfterOverviewCount === 25, `S100_OVERVIEW_CHANGED_OWNER_AUDIT_COUNT_${s100AfterOverviewCount}`);
          const s100First = await s100Fetch(browser, '/studio/pilot/audit');
          const s100FirstJson = JSON.stringify(s100First.body);
          check(s100First.status === 200 && s100First.cache === 'private, no-store'
              && s100First.body.limit === 20 && s100First.body.events.length === 20
              && typeof s100First.body.nextCursor === 'string'
              && s100First.body.events.every((event) => event.event === 'candidate_feedback'
                && Object.keys(event).sort().join(',') === 'createdAt,event')
              && !Object.values(s100Canaries).some((value) => s100FirstJson.includes(value)),
            'S100_FIRST_PAGE_BOUND_PROJECTION_OR_PRIVACY_FAILED');
          const s100ExpectedCursor = (await client.query(
            'SELECT a.id::text AS id FROM pilot_audit a WHERE a.actor_id=$1 ORDER BY a.id DESC OFFSET 19 LIMIT 1',
            [s100AdminA.id],
          )).rows[0]?.id;
          const s100ExpectedRemaining = (await client.query(
            'SELECT count(*)::int AS count FROM pilot_audit a WHERE a.actor_id=$1 AND a.id<$2::bigint',
            [s100AdminA.id, s100ExpectedCursor],
          )).rows[0].count;
          check(s100ExpectedRemaining === 5, 'S100_OWNER_DATABASE_REMAINDER_NOT_FIVE');
          check(s100First.body.nextCursor === s100ExpectedCursor, 'S100_CURSOR_DID_NOT_MATCH_OWNER_DATABASE_PAGE');
          const s100Second = await s100Fetch(
            browser, `/studio/pilot/audit?cursor=${encodeURIComponent(s100First.body.nextCursor)}`,
          );
          const s100PageTimes = [...s100First.body.events, ...s100Second.body.events].map((event) => event.createdAt);
          check(s100Second.status === 200 && s100Second.body.limit === 20
              && s100Second.body.events.length === 5 && s100Second.body.nextCursor === null,
            'S100_SECOND_PAGE_BOUND_FAILED');
          check(s100Second.body.events.every((event) => event.event === 'candidate_feedback'
              && Object.keys(event).sort().join(',') === 'createdAt,event'),
            'S100_SECOND_PAGE_PROJECTION_OR_OWNER_SCOPE_FAILED');
          check(new Set(s100PageTimes).size === 25, 'S100_KEYSET_PAGES_OVERLAPPED_OR_SKIPPED');
          check(Date.parse(s100First.body.events.at(-1).createdAt) > Date.parse(s100Second.body.events[0].createdAt),
            'S100_KEYSET_PAGE_ORDER_NOT_CONTINUOUS');
          const s100BadCursor = await s100Fetch(browser, '/studio/pilot/audit?cursor=9223372036854775808');
          check(s100BadCursor.status === 400 && s100BadCursor.body.error === 'VALIDATION_FAILED',
            'S100_OVERFLOW_CURSOR_NOT_REJECTED');

          await browser.evaluate("(()=>{const button=Array.from(document.querySelectorAll('button')).find(node=>node.textContent.trim()==='Pilot öffnen');if(!button)throw Error('pilot');button.click();return true})()");
          await waitFor(() => browser.visible('#pilot-audit-history'), 'S100_PILOT_AUDIT_PANEL_MISSING');
          const s100UnloadedUi = await browser.evaluate(
            "(()=>({events:document.querySelectorAll('#pilot-audit-history .pilot-audit-event').length,button:Array.from(document.querySelectorAll('#pilot-audit-history button')).some(node=>node.textContent.trim()==='Auditseite laden')}))()",
          );
          check(s100UnloadedUi.events === 0 && s100UnloadedUi.button, 'S100_AUDIT_DID_NOT_LOAD_ON_DEMAND');
          await browser.evaluate("(()=>{const button=Array.from(document.querySelectorAll('#pilot-audit-history button')).find(node=>node.textContent.trim()==='Auditseite laden');if(!button)throw Error('load');button.click();return true})()");
          await waitFor(() => browser.evaluate(
            "document.querySelectorAll('#pilot-audit-history .pilot-audit-event').length===20",
          ), 'S100_FIRST_UI_PAGE_NOT_RENDERED');
          const s100UiFirst = await browser.evaluate(
            "(()=>({text:document.querySelector('#main')?.innerText||'',more:Array.from(document.querySelectorAll('#pilot-audit-history button')).some(node=>node.textContent.trim()==='Weitere Ereignisse laden')}))()",
          );
          check(s100UiFirst.more && !Object.values(s100Canaries).some((value) => s100UiFirst.text.includes(value)),
            'S100_UI_FIRST_PAGE_LEAKED_OR_MORE_BUTTON_MISSING');
          await browser.evaluate("(()=>{const button=Array.from(document.querySelectorAll('#pilot-audit-history button')).find(node=>node.textContent.trim()==='Weitere Ereignisse laden');if(!button)throw Error('more');button.click();return true})()");
          await waitFor(() => browser.evaluate(
            "document.querySelectorAll('#pilot-audit-history .pilot-audit-event').length===25",
          ), 'S100_SECOND_UI_PAGE_NOT_APPENDED');
          const s100UiComplete = await browser.evaluate(
            "(()=>({text:document.querySelector('#main')?.innerText||'',more:Array.from(document.querySelectorAll('#pilot-audit-history button')).some(node=>node.textContent.trim()==='Weitere Ereignisse laden')}))()",
          );
          check(!s100UiComplete.more && s100UiComplete.text.includes('Feedback dokumentiert')
              && !Object.values(s100Canaries).some((value) => s100UiComplete.text.includes(value)),
            'S100_UI_SECOND_PAGE_OR_PRIVACY_FAILED');

          await withInternalBrowser(s90UiBase, async (browserB) => {
            await browserB.go('/studio');
            await browserB.login(s100AdminB);
            await waitFor(() => browserB.visible('#control-work-section'), 'S100_ADMIN_B_STUDIO_MISSING');
            const s100BPage = await s100Fetch(browserB, '/studio/pilot/audit');
            const s100BJson = JSON.stringify(s100BPage.body);
            check(s100BPage.status === 200 && s100BPage.body.events.length === 1
                && s100BPage.body.events[0].event === 'pilot_finished'
                && Object.keys(s100BPage.body.events[0]).sort().join(',') === 'createdAt,event'
                && !s100BJson.includes(s100Canaries.secret) && !s100BJson.includes('candidate_feedback'),
              'S100_ADMIN_OWNER_ISOLATION_FAILED');
            await browserB.logout('studio-token');
            await browserB.login(s92Specialist);
            const s100Specialist = await s100Fetch(browserB, '/studio/pilot/audit');
            const s100Anonymous = await browserB.evaluate(
              "(async()=>{const r=await fetch('/studio/pilot/audit');return {status:r.status,cache:r.headers.get('cache-control'),body:await r.json()}})()",
            );
            check(s100Specialist.status === 403 && s100Specialist.cache === 'private, no-store'
                && JSON.stringify(s100Specialist.body) === JSON.stringify({ error: 'FORBIDDEN' })
                && s100Anonymous.status === 401 && s100Anonymous.cache === 'private, no-store'
                && JSON.stringify(s100Anonymous.body) === JSON.stringify({ error: 'UNAUTHORIZED' }),
              'S100_NON_ADMIN_OR_ANONYMOUS_AUDIT_ACCESS_NOT_DENIED');
          });
          console.log('PASS S100 PostgreSQL/Fastify/Chromium: the overview no longer returns audit evidence; owner-bound 20-row keyset pages expose only event type/time, a second admin sees only its own event, invalid cursors fail closed, and specialist/anonymous requests receive 403/401. The actual Studio panel loads pages on demand without contact, free-text, or secret canaries.');
          const s101Db = createDb(isolatedDsn(target));
          try {
            const s101Service = new ControlWorkService(s101Db.db, {});
            const s101Actor = { userId: s100AdminA.id, role: 'ADMIN' };
            const s101Created = await s101Service.create(s101Actor, {
              requestId: randomUUID(), capability: 'build', brief: 'S101 synthetic internal build checklist.',
              source: null, confirmed: true,
            });
            const s101Prepared = await s101Service.action(s101Actor, s101Created.item.id, { revision: 1, action: 'prepare' });
            check(s101Prepared.item.state === 'draft_ready' && s101Prepared.item.revision === 2
                && s101Prepared.item.result?.kind === 'local_checklist',
              'S101_SYNTHETIC_DRAFT_NOT_PREPARED');
            const s101Race = await Promise.allSettled([
              s101Service.action(s101Actor, s101Created.item.id, { revision: 2, action: 'pause' }),
              s101Service.action(s101Actor, s101Created.item.id, { revision: 2, action: 'stop' }),
            ]);
            const s101PauseWon = s101Race[0].status === 'fulfilled';
            const s101StopResult = s101Race[1];
            check(s101StopResult.status === 'fulfilled' && s101StopResult.value.item.state === 'stopped'
                && s101StopResult.value.item.brief === null && s101StopResult.value.item.result === null
                && (s101PauseWon || (s101Race[0].status === 'rejected'
                  && s101Race[0].reason?.status === 409 && s101Race[0].reason?.code === 'CONTROL_WORK_STATE')),
              'S101_PARALLEL_PAUSE_STOP_DID_NOT_END_IN_STOPPED_DRAFT');
            const s101Revision = s101StopResult.value.item.revision;
            const s101Replays = await Promise.allSettled([
              s101Service.action(s101Actor, s101Created.item.id, { revision: 1, action: 'prepare' }),
              s101Service.action(s101Actor, s101Created.item.id, { revision: s101Revision, action: 'resume' }),
              s101Service.action(s101Actor, s101Created.item.id, { revision: s101Revision, action: 'stop' }),
            ]);
            check(s101Replays.every((result) => result.status === 'rejected'
                && result.reason?.status === 409 && result.reason?.code === 'CONTROL_WORK_STATE'),
              'S101_STOPPED_DRAFT_REPLAY_WAS_NOT_REJECTED');
            const s101Final = (await client.query(
              'SELECT state,revision,brief,result_kind,result_text,paused_from FROM control_work_items WHERE id=$1 AND owner_user_id=$2',
              [s101Created.item.id, s100AdminA.id],
            )).rows[0];
            const s101Events = (await client.query(
              'SELECT revision,event FROM control_work_events WHERE work_id=$1 AND owner_user_id=$2 ORDER BY revision',
              [s101Created.item.id, s100AdminA.id],
            )).rows.map((row) => [row.revision, row.event]);
            const s101ExpectedEvents = [[1, 'created'], [2, 'prepared'], ...(s101PauseWon ? [[3, 'paused']] : []), [s101Revision, 'stopped']];
            check(s101Final.state === 'stopped' && s101Final.revision === s101Revision
                && s101Final.brief === null && s101Final.result_kind === null && s101Final.result_text === null
                && s101Final.paused_from === null && JSON.stringify(s101Events) === JSON.stringify(s101ExpectedEvents),
              'S101_STOPPED_DRAFT_CHANGED_AFTER_REPLAYS_OR_EVENT_HISTORY_WRONG');
            console.log('PASS S101 PostgreSQL 16: a real synthetic draft raced pause against stop at the same revision; stop succeeded whichever action acquired the lock first, removed the draft, and stale prepare/resume/stop replays left terminal state, exact revision, and event history unchanged.');
          } finally {
            await s101Db.pool.end();
          }
          const s102TabOrder = async (label) => {
            const count = await browser.evaluate(
              "(()=>{const nodes=Array.from(document.querySelectorAll('a[href],button,input,select,textarea,summary,[tabindex]')).filter(node=>{const closed=node.closest('details:not([open])');return node.tabIndex>=0&&!node.matches(':disabled')&&node.getClientRects().length&&getComputedStyle(node).visibility==='visible'&&!(node.matches('input[type=radio]')&&!node.checked)&&!node.closest('[aria-hidden=true]')&&(!closed||(node.matches('summary')&&node.parentElement===closed&&!node.parentElement.parentElement?.closest('details:not([open])')))});if(nodes.some(node=>node.tabIndex>0))return -1;nodes.forEach((node,index)=>node.setAttribute('data-s102-tab-stop',String(index)));return nodes.length;})()",
            );
            check(Number.isInteger(count) && count > 0 && count <= 250, `S102_${label}_FOCUSABLE_INVENTORY_INVALID`);
            await browser.evaluate("document.body.setAttribute('tabindex','-1');document.body.focus();document.body.removeAttribute('tabindex');true");
            for (let index = 0; index < count; index += 1) {
              let focused;
              for (let attempt = 0; attempt < 5; attempt += 1) {
                await browser.keyboard('Tab');
                focused = await browser.evaluate(
                  `(()=>{const describe=node=>node?{order:node.getAttribute('data-s102-tab-stop'),tag:node.tagName,id:node.id,className:typeof node.className==='string'?node.className.slice(0,60):'',text:node.textContent.trim().replace(/\\s+/g,' ').slice(0,80),type:node.type||'',tabIndex:node.tabIndex,disabled:node.matches(':disabled'),inert:!!node.closest('[inert]'),hidden:!!node.closest('[hidden]'),ariaHidden:!!node.closest('[aria-hidden=true]'),display:getComputedStyle(node).display,visibility:getComputedStyle(node).visibility}:null;return {active:describe(document.activeElement),expected:describe(document.querySelector('[data-s102-tab-stop="${index}"]'))}})()`,
                );
                if (focused.active.order === String(index)) break;
                check(index > 0 && focused.active.order === String(index - 1), `S102_${label}_DOM_TAB_ORDER_${index}_${JSON.stringify(focused)}`);
              }
              check(focused.active.order === String(index), `S102_${label}_DOM_TAB_ORDER_${index}_${JSON.stringify(focused)}`);
            }
            await browser.evaluate("document.querySelectorAll('[data-s102-tab-stop]').forEach(node=>node.removeAttribute('data-s102-tab-stop'));true");
            return count;
          };
          await browser.logout('studio-token');
          await browser.evaluate("sessionStorage.removeItem('token');true");
          await browser.go('/');
          await waitFor(() => browser.visible('#entry input[type=email]'), 'S102_APP_LOGIN_NOT_READY');
          await s102TabOrder('APP_LOGIN');
          await browser.evaluate(
            `(()=>{const email=document.querySelector('#entry input[type=email]'),password=document.querySelector('#entry input[type=password]');if(!email||!password)throw Error('form');email.value=${JSON.stringify(s100AdminA.email)};password.value=${JSON.stringify(s100AdminA.password)};email.focus();return true})()`,
          );
          await browser.keyboard('Tab');
          check(await browser.evaluate("document.activeElement.matches('#entry input[type=password]')"), 'S102_APP_LOGIN_PASSWORD_ORDER');
          await browser.keyboard('Tab');
          check(await browser.evaluate("document.activeElement.matches('#entry button[type=submit]')"), 'S102_APP_LOGIN_SUBMIT_ORDER');
          await browser.keyboard('Enter');
          await waitFor(() => browser.visible('#inquiry-list'), 'S102_APP_LOGIN_DID_NOT_REACH_HOME');
          check(await browser.evaluate("document.activeElement.matches('#view h1,#view h2,#view h3')"), 'S102_APP_LOGIN_FOCUS_LOST');
          const s102AppStops = await s102TabOrder('APP_HOME');
          await browser.evaluate("document.body.setAttribute('tabindex','-1');document.body.focus();document.body.removeAttribute('tabindex');true");
          let s102InquiryNavFocused = false;
          for (let index = 0; index < s102AppStops; index += 1) {
            await browser.keyboard('Tab');
            if (await browser.evaluate("document.activeElement.matches('#section-nav [data-nav=inquiries]')")) {
              s102InquiryNavFocused = true;
              break;
            }
          }
          check(s102InquiryNavFocused, 'S102_APP_NAV_NOT_KEYBOARD_REACHABLE');
          await browser.keyboard('Enter');
          await waitFor(() => browser.evaluate("document.activeElement.matches('#inquiry-list h2')"), 'S102_APP_NAVIGATION_FOCUS_LOST');
          await browser.go('/studio');
          await waitFor(() => browser.visible('#main input[type=email]'), 'S102_STUDIO_LOGIN_NOT_READY');
          await s102TabOrder('STUDIO_LOGIN');
          await browser.evaluate(
            `(()=>{const email=document.querySelector('#main input[type=email]'),password=document.querySelector('#main input[type=password]');if(!email||!password)throw Error('form');email.value=${JSON.stringify(s100AdminA.email)};password.value=${JSON.stringify(s100AdminA.password)};email.focus();return true})()`,
          );
          await browser.keyboard('Tab');
          check(await browser.evaluate("document.activeElement.matches('#main input[type=password]')"), 'S102_STUDIO_LOGIN_PASSWORD_ORDER');
          await browser.keyboard('Tab');
          check(await browser.evaluate("document.activeElement.matches('#main button[type=submit]')"), 'S102_STUDIO_LOGIN_SUBMIT_ORDER');
          await browser.keyboard('Enter');
          await waitFor(() => browser.visible('#control-work-section'), 'S102_STUDIO_LOGIN_DID_NOT_REACH_ADMIN');
          check(await browser.evaluate("document.activeElement.matches('#main h1,#main h2,#main h3')"), 'S102_STUDIO_LOGIN_FOCUS_LOST');
          const s102StudioStops = await s102TabOrder('STUDIO_ADMIN');
          await browser.evaluate("document.body.setAttribute('tabindex','-1');document.body.focus();document.body.removeAttribute('tabindex');true");
          let s102PilotNavFocused = false;
          for (let index = 0; index < s102StudioStops; index += 1) {
            await browser.keyboard('Tab');
            if (await browser.evaluate("document.activeElement.matches('button')&&document.activeElement.textContent.trim()==='Pilot öffnen'")) {
              s102PilotNavFocused = true;
              break;
            }
          }
          check(s102PilotNavFocused, 'S102_STUDIO_NAV_NOT_KEYBOARD_REACHABLE');
          await browser.keyboard('Enter');
          await waitFor(() => browser.visible('#pilot-audit-history'), 'S102_STUDIO_NAVIGATION_FAILED');
          check(await browser.evaluate("document.activeElement.matches('#main h1,#main h2,#main h3')"), 'S102_STUDIO_NAVIGATION_FOCUS_LOST');
          const s102Customer = await s92CreateAccount('s102-media-customer', 'CUSTOMER');
          const s102FakeAccount = async (accountRole) => {
            const id = randomUUID();
            const email = `s102-media-${accountRole.toLowerCase()}-${randomUUID()}@example.invalid`;
            const password = randomBytes(24).toString('base64url');
            await client.query('INSERT INTO users(id,email,password_hash,role) VALUES($1,$2,$3,$4)',
              [id, email, await hashPassword(password), accountRole]);
            return { id, email, password, role: accountRole };
          };
          await testCraftQuality({
            db: { query: (sql, params) => client.query(sql, params) },
            base: s90UiBase,
            accounts: [s102Customer, s92Admin],
            fakeAccount: s102FakeAccount,
          });
          console.log('PASS S102 Chromium: actual Tab traversal matches visible DOM order on app/Studio login and authenticated App/Studio screens; keyboard navigation returns focus to destination headings, and the real synthetic Craft preview keyboard-close regression restores focus to its opener.');
          await testContrast(browser, s100AdminA, waitFor);
          await browser.evaluate('sessionStorage.clear();true');
          await browser.go('/');
          await waitFor(() => browser.visible('#entry input[type=email]'), 'S104_APP_LOGIN_MISSING');
          await testReflowLayout(browser, 'APP_LOGIN');
          const s104Customer = await s92CreateAccount('s104-customer', 'CUSTOMER');
          await browser.login(s104Customer);
          await waitFor(() => browser.visible('.atelier-hero'), 'S104_CUSTOMER_HOME_MISSING');
          await testReflowLayout(browser, 'CUSTOMER_HOME');
          await browser.evaluate("(()=>{const radio=document.querySelector('input[name=nicheId]');if(radio&&!radio.checked){radio.checked=true;radio.dispatchEvent(new Event('change',{bubbles:true}));}document.querySelector('.niche-submit')?.click();return true})()");
          await waitFor(() => browser.visible('#inquiry-details'), 'S104_CUSTOMER_DETAILS_FORM_MISSING');
          await testReflowLayout(browser, 'CUSTOMER_DETAILS_FORM');
          await browser.evaluate('sessionStorage.clear();true');
          await browser.go('/');
          await waitFor(() => browser.visible('#entry input[type=email]'), 'S104_ADMIN_LOGIN_MISSING');
          await browser.login(s100AdminA);
          await waitFor(() => browser.visible('.inquiry-list'), 'S104_ADMIN_HOME_MISSING');
          await testReflowLayout(browser, 'ADMIN_HOME');
          await browser.evaluate('sessionStorage.clear();true');
          await browser.go('/studio');
          await waitFor(() => browser.visible('#main input[type=email]'), 'S104_STUDIO_LOGIN_MISSING');
          await testReflowLayout(browser, 'STUDIO_LOGIN');
          await browser.login(s100AdminA);
          await waitFor(() => browser.visible('#control-work-section'), 'S104_STUDIO_ADMIN_MISSING');
          await testReflowLayout(browser, 'STUDIO_ADMIN');
          await browser.evaluate("Array.from(document.querySelectorAll('button')).find(button=>button.textContent.trim()==='Pilot öffnen')?.click();true");
          await waitFor(() => browser.visible('#pilot-audit-history'), 'S104_STUDIO_PILOT_MISSING');
          await testReflowLayout(browser, 'STUDIO_PILOT');
          console.log('PASS S104 Chromium reflow: no clipped forms, controls, or actions at 100%/200% text sizing across 320/390 px portrait and 844 px landscape on App/Studio login, customer, admin, and Pilot views.');
          const s105Title = 'S105 Synthetische Bildprobe';
          const s105Owner = await s92CreateAccount('s105-owner', 'SPECIALIST');
          const s105OwnerLogin = await fetch(`${s90UiBase}/auth/login`, {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ email: s105Owner.email, password: s105Owner.password }),
          });
          check(s105OwnerLogin.status === 200, 'S105_OWNER_LOGIN_FAILED');
          const { token: s105OwnerToken } = await s105OwnerLogin.json();
          const s105PieceResponse = await fetch(`${s90UiBase}/pieces`, {
            method: 'POST',
            headers: { authorization: `Bearer ${s105OwnerToken}`, 'content-type': 'application/json' },
            body: JSON.stringify({
              title: s105Title, details: 'Rein synthetische Bild- und Aktionsprobe.', category: 'Kunst', cents: 18500,
              photo: syntheticJpeg(105).toString('base64'),
            }),
          });
          check(s105PieceResponse.status === 201, 'S105_SYNTHETIC_PIECE_CREATE_FAILED');
          await browser.evaluate('sessionStorage.clear();true');
          await browser.go('/');
          await browser.login(s104Customer);
          await waitFor(() => browser.visible('[data-nav=pieces]'), 'S105_PIECES_NAV_MISSING');
          check(await browser.axNamed('link', 'Speziell'), 'S105_AX_BRAND_LINK_NAME_MISSING');
          check(await browser.axNamed('button', 'Unikate entdecken'), 'S105_AX_ICON_NAV_NAME_MISSING');
          await browser.evaluate("document.querySelector('[data-nav=pieces]')?.click();true");
          await waitFor(() => browser.visible('button.save-piece'), 'S105_FAVORITE_ACTION_MISSING');
          await waitFor(() => browser.axNamed('image', s105Title), 'S105_AX_PIECE_IMAGE_ALT_MISSING');
          const s105AvailableName = 'Merken: ' + s105Title;
          check(await browser.axNamed('button', s105AvailableName), 'S105_AX_FAVORITE_ROLE_OR_NAME_MISSING');
          check(await browser.axState('button', s105AvailableName, 'pressed', false), 'S105_AX_FAVORITE_UNPRESSED_STATE_MISSING');
          await browser.evaluate("document.querySelector('button.save-piece')?.click();true");
          const s105SavedName = 'Aus Merkliste entfernen: ' + s105Title;
          await waitFor(() => browser.axNamed('button', s105SavedName), 'S105_AX_FAVORITE_SAVED_NAME_MISSING');
          check(await browser.axState('button', s105SavedName, 'pressed', true), 'S105_AX_FAVORITE_PRESSED_STATE_MISSING');
          console.log('PASS S105 Chromium AX tree: icon navigation and brand link have names; synthetic piece image has alt text; bookmark remains role=button with action-specific name and pressed=false/true state.');
          await browser.evaluate('sessionStorage.clear();true');
          await browser.go('/');
          await waitFor(() => browser.visible('#entry input[type=email]'), 'S106_LOGIN_FORM_MISSING');
          await browser.evaluate("document.querySelector('#entry button[type=submit]')?.click();true");
          await waitFor(() => browser.evaluate("document.querySelectorAll('#entry input[aria-invalid=true]').length>=2"), 'S106_MULTIPLE_FIELDS_NOT_MARKED');
          const s106LinkedErrors = await browser.evaluate("(()=>{const fields=Array.from(document.querySelectorAll('#entry input[aria-invalid=true]'));const ids=fields.map(input=>input.getAttribute('aria-errormessage'));return {count:fields.length,focused:document.activeElement===fields[0],linked:fields.every(input=>{const id=input.getAttribute('aria-errormessage');const error=id&&document.getElementById(id);return !!id&&input.dataset.a11yError===id&&(input.getAttribute('aria-describedby')||'').split(/\\s+/).includes(id)&&!!error?.textContent.trim()}),unique:new Set(ids).size===fields.length}})()");
          check(s106LinkedErrors.count>=2&&s106LinkedErrors.focused&&s106LinkedErrors.linked&&s106LinkedErrors.unique, 'S106_FIELD_ERRORS_NOT_LINKED_OR_FOCUSED');
          const s106ClearedOne = await browser.evaluate("(()=>{const email=document.querySelector('#entry input[type=email]'),password=document.querySelector('#entry input[type=password]');if(!email||!password)return false;const id=email.getAttribute('aria-errormessage');email.value="+JSON.stringify(s104Customer.email)+";email.dispatchEvent(new Event('input',{bubbles:true}));const passwordId=password.getAttribute('aria-errormessage');return !email.hasAttribute('aria-invalid')&&!email.hasAttribute('aria-errormessage')&&!document.getElementById(id)&&password.getAttribute('aria-invalid')==='true'&&!!passwordId&&(password.getAttribute('aria-describedby')||'').split(/\\s+/).includes(passwordId)&&!!document.getElementById(passwordId)})()");
          check(s106ClearedOne, 'S106_FIELD_ERROR_CLEAR_SCOPE_WRONG');
          console.log('PASS S106 Chromium validation: two invalid login fields each expose a unique aria-errormessage and aria-describedby target; focus lands on the first, and fixing email clears only its own error.');
          const s107CheckMotion = async (path, statusSelector) => {
            const label = path === '/' ? 'APP' : 'STUDIO';
            await browser.setReducedMotion(false);
            await browser.go(path);
            await waitFor(() => browser.evaluate('!!document.querySelector(' + JSON.stringify(statusSelector) + ')'), 'S107_' + label + '_STATUS_REGION_MISSING');
            await waitFor(() => browser.evaluate("getComputedStyle(document.documentElement).colorScheme==='light'"), 'S107_' + label + '_STYLESHEET_NOT_READY');
            const fixtureReady = await browser.evaluate("(()=>{const status=document.querySelector(" + JSON.stringify(statusSelector) + ");if(!status)return false;status.textContent='S107 Fortschritt bleibt sichtbar.';status.dataset.phase='progress';const probe=document.createElement('div');probe.id='s107-motion-probe';probe.style.animationDuration='8s';probe.style.animationIterationCount='infinite';probe.style.transitionDuration='8s';probe.style.scrollBehavior='smooth';document.body.append(probe);return true})()");
            check(fixtureReady, 'S107_' + label + '_FIXTURE_MISSING');
            const before = await browser.evaluate("(()=>{const style=getComputedStyle(document.getElementById('s107-motion-probe'));return {animationDuration:style.animationDuration,animationIterationCount:style.animationIterationCount,transitionDuration:style.transitionDuration,scrollBehavior:style.scrollBehavior}})()");
            check(before.animationDuration === '8s' && before.animationIterationCount === 'infinite' && before.transitionDuration === '8s' && before.scrollBehavior === 'smooth', 'S107_' + label + '_BASE_MOTION_NOT_SET');
            await browser.setReducedMotion(true);
            const after = await browser.evaluate("(()=>{const probe=document.getElementById('s107-motion-probe'),status=document.querySelector(" + JSON.stringify(statusSelector) + ");if(!probe||!status)return null;const style=getComputedStyle(probe);return {animationDuration:style.animationDuration,animationIterationCount:style.animationIterationCount,transitionDuration:style.transitionDuration,scrollBehavior:style.scrollBehavior,statusText:status.textContent,role:status.getAttribute('role'),live:status.getAttribute('aria-live'),phase:status.dataset.phase}})()");
            check(after && Number.parseFloat(after.animationDuration) > 0 && Number.parseFloat(after.animationDuration) <= 0.00002 && after.animationIterationCount === '1' && Number.parseFloat(after.transitionDuration) > 0 && Number.parseFloat(after.transitionDuration) <= 0.00002 && after.scrollBehavior === 'auto', 'S107_' + label + '_MOTION_NOT_REDUCED');
            check(after.statusText === 'S107 Fortschritt bleibt sichtbar.' && after.role === 'status' && after.live === 'polite' && after.phase === 'progress', 'S107_' + label + '_STATUS_LOST');
            await browser.setReducedMotion(false);
          };
          await s107CheckMotion('/', '#msg');
          await s107CheckMotion('/studio', '#message');
          console.log('PASS S107 Chromium reduced-motion: App and Studio emulate prefers-reduced-motion, shorten animation/transition and disable smooth scrolling, while live progress/status text remains intact.');
          const s109LoginResponse = await fetch(`${s90UiBase}/auth/login`, {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ email: s104Customer.email, password: s104Customer.password }),
          });
          check(s109LoginResponse.status === 200, 'S109_CUSTOMER_LOGIN_FAILED');
          const { token: s109CustomerToken } = await s109LoginResponse.json();
          const s109NichesResponse = await fetch(`${s90UiBase}/niches`);
          check(s109NichesResponse.status === 200, 'S109_NICHES_UNAVAILABLE');
          const { niches: s109Niches } = await s109NichesResponse.json();
          check(Array.isArray(s109Niches) && s109Niches.length > 0, 'S109_ACTIVE_NICHE_MISSING');
          await browser.evaluate('sessionStorage.clear();true');
          await browser.go('/');
          await browser.login(s104Customer);
          await waitFor(() => browser.visible('#inquiry-list'), 'S109_CUSTOMER_VIEW_MISSING');
          const s109InitialRows = await browser.evaluate("document.querySelectorAll('#inquiry-list button.row').length");
          check(Number.isInteger(s109InitialRows) && s109InitialRows > 0, 'S109_INITIAL_VIEW_MISSING');
          await browser.offline(true);
          await browser.evaluate("document.querySelector('[data-nav=inquiries]')?.click();true");
          await waitFor(() => browser.evaluate("document.querySelector('#msg')?.textContent.includes('Keine Verbindung zum Server.')"), 'S109_OFFLINE_STATUS_MISSING');
          check(await browser.evaluate("navigator.onLine===false&&document.querySelector('#msg')?.getAttribute('role')==='status'"), 'S109_OFFLINE_STATUS_NOT_ACCESSIBLE');
          const s109InquiryResponse = await fetch(`${s90UiBase}/inquiries`, {
            method: 'POST',
            headers: { authorization: `Bearer ${s109CustomerToken}`, 'content-type': 'application/json' },
            body: JSON.stringify({ nicheId: s109Niches[0].id }),
          });
          check(s109InquiryResponse.status === 201, 'S109_SYNTHETIC_REFRESH_FIXTURE_FAILED');
          const { inquiryId: s109InquiryId } = await s109InquiryResponse.json();
          await browser.offline(false);
          await browser.evaluate("document.querySelector('[data-nav=inquiries]')?.click();true");
          await waitFor(() => browser.evaluate("document.querySelectorAll('#inquiry-list button.row').length===" + (s109InitialRows + 1)), 'S109_RECONNECT_DID_NOT_REFRESH');
          check(await browser.evaluate("document.querySelector('#inquiry-list')?.innerText.includes('Nr. '+" + JSON.stringify(s109InquiryId.slice(0, 8)) + ")"), 'S109_RECONNECTED_VIEW_IS_STALE');
          console.log('PASS S109 loopback Chromium: a read-only inquiry refresh during an actual network outage announces an accessible connection error; after a synthetic server-side change and reconnection, the view reloads the current row without a stale success state.');
        });
      } finally {
        if (s90UiServer.exitCode === null && s90UiServer.signalCode === null) {
          const stopped = new Promise((resolveStop) => s90UiServer.once('exit', resolveStop));
          s90UiServer.kill('SIGTERM');
          await Promise.race([stopped, new Promise((resolveWait) => setTimeout(resolveWait, 5_000))]);
        }
        if (s90UiServer.exitCode === null && s90UiServer.signalCode === null) {
          const killed = new Promise((resolveStop) => s90UiServer.once('exit', resolveStop));
          s90UiServer.kill('SIGKILL');
          await Promise.race([killed, new Promise((resolveWait) => setTimeout(resolveWait, 1_000))]);
        }
        check(s90UiServer.exitCode !== null || s90UiServer.signalCode !== null, 'S90_UI_SERVER_STOP_UNVERIFIED');
      }
      console.log('PASS S90 PostgreSQL-16/Fastify/Chromium: price boundaries are inclusive, availability and approval filters exclude the right rows, invalid cursors fail closed, edits hide the old revision, and the re-approved current revision appears in the real customer filter UI.');
    } finally {
      await s90Api.close();
    }

    // Restore the complete synthetic schema after S89 mutations and re-run the
    // application reads against the restored database, not copied assumptions.
    if (restoredClient) {
      await restoredClient.end();
      restoredClient = undefined;
    }
    const s89ArchivePath = join(root, `s89-${suffix}.dump`);
    const s89Dump = await command(join(bin, 'pg_dump'), [
      '--format=custom', '--no-owner', '--no-privileges', `--schema=${schema}`,
      `--file=${s89ArchivePath}`, `--dbname=${database}`,
    ], { env: pgToolEnv, timeout: 60_000 });
    check(s89Dump.code === 0 && (await stat(s89ArchivePath)).size > 0, 'S89_POST_TEST_DUMP_FAILED');
    const s89Restore = await command(join(bin, 'pg_restore'), [
      '--clean', '--if-exists', '--exit-on-error', '--no-owner', '--no-privileges',
      `--dbname=${restoreDatabase}`, s89ArchivePath,
    ], { env: pgToolEnv, timeout: 60_000 });
    check(s89Restore.code === 0, 'S89_POST_TEST_RESTORE_FAILED');
    restoredClient = new pg.Client({ connectionString: isolatedDsn(restoreTarget), connectionTimeoutMillis: 3_000, statement_timeout: 15_000 });
    await restoredClient.connect();
    await assertSchemaConnection(restoredClient, restoreTarget);
    const s89RestoreDb = createDb(isolatedDsn(restoreTarget));
    try {
      const restoredInspiration = await new CraftInspirationService(s89RestoreDb.db).get(
        { userId: s66Buyer, role: 'CUSTOMER' }, s89Current.inquiryId,
      );
      const restoredFavorites = await new CraftFavoritesService(s89RestoreDb.db).list(
        { userId: s66Buyer, role: 'CUSTOMER' }, 'ids',
      );
      const restoredUiInspiration = await new CraftInspirationService(s89RestoreDb.db).get(
        { userId: s89UiCustomerId, role: 'CUSTOMER' }, s89UiInquiryId,
      );
      check(restoredInspiration.inspiration?.available === false
          && !restoredFavorites.ids.includes(s89CardId)
          && restoredUiInspiration.inspiration?.available === true,
        'S89_RESTORE_RESURRECTED_STALE_ORIGIN_OR_FAVORITE');
    } finally {
      await s89RestoreDb.pool.end();
    }
    console.log('PASS S89 loopback Chromium UI and PostgreSQL restore: the real customer form sends the exact review revision; an old snapshot stays unavailable after withdrawal/re-approval/revision and restore, while a current UI-created origin remains readable.');
  } finally {
    await s89App.close();
  }
  console.log('PASS S89 PostgreSQL 16 and real Fastify API: exact source review snapshots become unavailable after withdrawal/re-approval, legacy snapshotless origins fail closed, favorites stay removed, and a revision-only card update invalidates favorites while approval remains unchanged.');
  await testMaintenanceConcurrency(databaseUrl);
  await testInquiryCustomerIndexPlan();
  completed = true;
} finally {
  if (restoredClient) await restoredClient.end().catch(() => {});
  if (referenceClient) await referenceClient.end().catch(() => {});
  if (privacyDb) await privacyDb.pool.end().catch(() => {});
  if (client) await client.end().catch(() => {});
  if (admin) await admin.end().catch(() => {});
  if (started) {
    const stop = await command(pgCtl, ['-D', dataDir, '-m', 'fast', '-w', 'stop'], { timeout: 30_000 });
    if (stop.code !== 0) throw new Error('S42_POSTGRES_CLEANUP_FAILED');
    const status = await command(pgCtl, ['-D', dataDir, 'status'], { timeout: 5_000 });
    check(status.code !== 0, 'S42_POSTGRES_STILL_RUNNING');
  }
  if (root.startsWith(join(tmpdir(), 'speziell-s42-pg-'))) {
    const owner = await readFile(markerPath, 'utf8');
    check(owner === marker, 'S42_TEMP_OWNER_MARKER_MISMATCH');
    await rm(root, { recursive: true, force: false, maxRetries: 3, retryDelay: 100 });
    try {
      await access(root);
      throw new Error('S42_TEMP_DIRECTORY_CLEANUP_FAILED');
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
  }
}
check(completed, 'S42_POSTGRES_TEST_INCOMPLETE');
