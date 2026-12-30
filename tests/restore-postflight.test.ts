import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const restore = readFileSync(new URL('../scripts/internal-backup-restore.mjs', import.meta.url), 'utf8');
const runner = readFileSync(new URL('../scripts/internal-test.mjs', import.meta.url), 'utf8');
const migrationRunner = readFileSync(new URL('../scripts/test-migration-integrity-postgres.mjs', import.meta.url), 'utf8');
const runtimeStart = restore.indexOf("phase='RESTORED_RUNTIME'");
const browserStart = restore.indexOf("phase='RESTORED_CUSTOMER_BROWSER'", runtimeStart);
const runtime = restore.slice(runtimeStart, browserStart);
const startRestored = runner.slice(runner.indexOf('const startRestored=async restoredTarget=>'), runner.indexOf('await testBackupRestore({', runner.indexOf('const startRestored=async restoredTarget=>')));

describe('S126–S129 Operational-Postflight', () => {
  it('bindet tatsächliche Readiness-, Rollen- und No-store-Prüfungen an den restaurierten Loopback-Server', () => {
    expect(runtimeStart).toBeGreaterThanOrEqual(0);
    expect(browserStart).toBeGreaterThan(runtimeStart);
    expect(runtime).toContain('restoredServer=await startRestored(pair.restore)');
    expect(runtime).toContain('const base=restoredServer.base');
    expect(runtime).toContain('fetch(base+path');
    expect(runtime).toContain("call('GET','/health/ready',null,undefined,200,'no-store')");
    expect(runtime).toContain("check(health.status==='ok','S126_RESTORED_APP_NOT_READY')");
    expect(runtime).toContain("res.headers.get('cache-control')===cache");
    expect(runtime).toContain("call('GET','/me',sessionProof.validToken)");
    expect(runtime).toContain("call('GET','/leads/'+thread.inquiry_id+'/contact',st,undefined,403)");
  });

  it('startet den restaurierten Server nur mit isolierter DB-URL und Loopback-Bindung', () => {
    expect(startRestored).toContain('DATABASE_URL:isolatedDsn(verified)');
    expect(startRestored).toContain("BIND_HOST:'127.0.0.1'");
    expect(startRestored).toContain("restoredBase='http://127.0.0.1:'+restoredPort");
    expect(startRestored).toContain("r.headers.get('cache-control')==='no-store'");
  });

  it('prüft restaurierte JPEG-Bytes, Digest, sichere Metadaten und GPS-Canary-Abwesenheit', () => {
    expect(restore).toContain("const GPS_CANARY=Buffer.from(['GPS','GEHEIM'].join('-'),'latin1')");
    expect(restore).toContain('sha(x.data)===x.jpeg_sha256&&!x.data.includes(GPS_CANARY)');
    expect(runtime).toContain('SELECT v.image_key,f.data,f.jpeg_sha256');
    expect(runtime).toContain('mediaBytes.equals(image.data)');
    expect(runtime).toContain("imageResponse.headers.get('content-disposition')==='inline; filename=\"speziell-bild.jpg\"'");
    expect(runtime).toContain('S127_RESTORED_MEDIA_BYTES_METADATA_MISMATCH');
    const logLines=(restore.match(/console\.log\([^\n]*/g)??[]).join('\n');
    expect(logLines).not.toMatch(/image\.data|mediaBytes|imageResponse/);
  });

  it('führt den realen PostgreSQL-Stall-, Timeout- und Recovery-Check vor späteren Integrationsstufen aus', () => {
    expect(migrationRunner).toContain("statement_timeout: 250");
    expect(migrationRunner).toContain("pool.query('SELECT pg_sleep(1.5)')");
    expect(migrationRunner).toContain("timeoutCode === '57014'");
    expect(migrationRunner).toContain("pool.waitingCount === 1");
    expect(migrationRunner).toContain("base + '/health/live'");
    expect(migrationRunner).toContain('S129_LIVENESS_FAILED_DURING_DATABASE_STALL');
    expect(migrationRunner).toContain("pool.totalCount === 1 && pool.idleCount === 1 && pool.waitingCount === 0");
    expect(migrationRunner).toContain('PASS S128 real PostgreSQL statement-timeout');
    expect(migrationRunner).toContain('PASS S129 process liveness stays 200');
    const check = migrationRunner.indexOf('await testPoolTimeoutRecovery(databaseUrl)');
    const firstMigration = migrationRunner.indexOf('const migrationDirectory = join(workspace, \'migrations\')');
    expect(check).toBeGreaterThanOrEqual(0);
    expect(check).toBeLessThan(firstMigration);
  });
});
