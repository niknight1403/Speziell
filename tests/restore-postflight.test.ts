import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const restore = readFileSync(new URL('../scripts/internal-backup-restore.mjs', import.meta.url), 'utf8');
const runner = readFileSync(new URL('../scripts/internal-test.mjs', import.meta.url), 'utf8');
const runtimeStart = restore.indexOf("phase='RESTORED_RUNTIME'");
const browserStart = restore.indexOf("phase='RESTORED_CUSTOMER_BROWSER'", runtimeStart);
const runtime = restore.slice(runtimeStart, browserStart);
const startRestored = runner.slice(runner.indexOf('const startRestored=async restoredTarget=>'), runner.indexOf('await testBackupRestore({', runner.indexOf('const startRestored=async restoredTarget=>')));

describe('S126 Restore-Postflight', () => {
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
});
