// S42: real PostgreSQL-16 migration-integrity test in a dedicated temporary local cluster.
// The cluster binds only to 127.0.0.1, uses a fresh random data directory and credentials,
// and is stopped and removed by exact owned path. No Docker, ambient DSN, or remote DB.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { access, chmod, cp, mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import pg from 'pg';
import { assertDedicatedEmptyDb, assertSchemaConnection, internalTarget, isolatedDsn, schemaIdentifier } from './internal-fixture-guard.mjs';
import { compareSchemaInventories } from '../dist/db/schemaInventory.js';
import { sortMigrationFiles } from '../dist/db/migrationIntegrity.js';
import { inspectMigrationPreflight } from '../dist/db/migrationPreflight.js';
import { createDb } from '../dist/db/pool.js';
import { createGetAuthUser } from '../dist/routes/core.js';
import { createToken, tokenDigest } from '../dist/auth/auth.js';
import { accountInventory, collectReviewExport, eraseUnusedAccount, retentionInventory } from '../dist/privacy/requests.js';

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

async function runMigrator(script, cwd, databaseUrl) {
  const env = {
    PATH: process.env.PATH ?? '/usr/bin:/bin',
    ...(process.env.HOME ? { HOME: process.env.HOME } : {}),
    TMPDIR: process.env.TMPDIR ?? tmpdir(),
    LANG: process.env.LANG ?? 'C.UTF-8',
    LC_ALL: process.env.LC_ALL ?? 'C.UTF-8',
    NODE_ENV: 'test',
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
