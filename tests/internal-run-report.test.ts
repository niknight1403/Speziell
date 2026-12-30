import {afterEach,describe,it,expect} from 'vitest';
import {mkdirSync,mkdtempSync,readFileSync,rmSync,statSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildInternalRunReport,parsePostgresTableCounts,parseVitestSummary,writeInternalRunReport} from '../scripts/internal-run-report.mjs';

let tempRoot='';
afterEach(()=>{if(tempRoot){rmSync(tempRoot,{recursive:true,force:true});tempRoot='';}});
function root(){tempRoot=mkdtempSync(join(tmpdir(),'speziell-s121-'));return tempRoot;}

const revision='a'.repeat(40);
function completeChecks(){
  return {
    unit_tests:{status:'passed',counts:{test_files:50,total:359,passed:359,failed:0},stdout:'PASSWORD_CANARY'},
    typecheck:{status:'passed',raw:'TOKEN_CANARY'},
    build:{status:'passed'},
    internal_guards:{status:'passed'},
    postgresql_integrity:{status:'passed',counts:{tables:53,constraints:310},archive:'ARCHIVE_CANARY'},
    full_internal_e2e:{status:'passed',stderr:'RAW_LOG_CANARY'}
  };
}

describe('S121 internal run report',()=>{
  it('counts Vitest files from testResults and exposes only bounded numeric totals',()=>{
    const summary=parseVitestSummary(JSON.stringify({success:true,numTotalTests:359,numPassedTests:359,numFailedTests:0,
      testResults:[{name:'/private/secret-path.test.ts',assertionResults:[{failureMessages:['SECRET_CANARY']}]}]}),0);
    expect(summary).toEqual({status:'passed',counts:{test_files:1,total:359,passed:359,failed:0}});
    expect(JSON.stringify(summary)).not.toContain('SECRET_CANARY');
  });

  it('accepts only one unambiguous S47 table/constraint marker',()=>{
    expect(parsePostgresTableCounts('PASS S47 compared 53 tables and 310 named constraints against the migration catalog.\n'))
      .toEqual({tables:53,constraints:310});
    expect(parsePostgresTableCounts('PASS S47 compared 53 tables and 310 named constraints.\nPASS S47 compared 54 tables and 310 named constraints.\n')).toBeNull();
    expect(parsePostgresTableCounts('53 tables and 310 named constraints')).toBeNull();
  });

  it('aggregates pass, blocked and failed states without treating missing gates as passed',()=>{
    const passed=buildInternalRunReport({revision,working_tree_clean:true,checks:completeChecks(),counts:{migration_files:34}});
    expect(passed.status).toBe('passed');
    expect(passed.counts).toEqual({migration_files:34,unit_test_files:50,unit_tests:359,database_tables:53,database_constraints:310});
    const blocked=buildInternalRunReport({revision,working_tree_clean:true,checks:{...completeChecks(),
      full_internal_e2e:{status:'blocked',failure_code:'INTERNAL_TEST_OPT_IN_REQUIRED'}}});
    expect(blocked.status).toBe('blocked');
    expect(blocked.checks.find(check=>check.id==='full_internal_e2e')).toEqual({id:'full_internal_e2e',status:'blocked',failure_code:'INTERNAL_TEST_OPT_IN_REQUIRED'});
    const notRunChecks=completeChecks();
    delete notRunChecks.full_internal_e2e;
    const notRun=buildInternalRunReport({revision,working_tree_clean:true,checks:notRunChecks});
    expect(notRun.status).toBe('blocked');
    expect(notRun.checks.find(check=>check.id==='full_internal_e2e')).toEqual({id:'full_internal_e2e',status:'not_run'});
    const failed=buildInternalRunReport({revision,working_tree_clean:false,checks:{...completeChecks(),build:{status:'failed',failure_code:'INTERNAL_FAILURE'}}});
    expect(failed.status).toBe('failed');
    expect(failed.working_tree_clean).toBe(false);
  });

  it('rejects malformed revisions and keeps raw data, credentials and archive clues out of JSON',()=>{
    expect(()=>buildInternalRunReport({revision:'NOT_A_REVISION',checks:{}})).toThrow('INTERNAL_RUN_REPORT_INPUT_INVALID');
    const report=buildInternalRunReport({revision,working_tree_clean:true,checks:completeChecks(),counts:{migration_files:34,
      raw:'MIGRATION_RAW_CANARY',credential:'CREDENTIAL_CANARY'}});
    const serialized=JSON.stringify(report);
    for(const canary of ['PASSWORD_CANARY','TOKEN_CANARY','ARCHIVE_CANARY','RAW_LOG_CANARY','MIGRATION_RAW_CANARY','CREDENTIAL_CANARY','secret-path']){
      expect(serialized).not.toContain(canary);
    }
    expect(report.detail_policy).toEqual({raw_logs_included:false,credentials_included:false,archives_included:false});
  });

  it('writes atomically with mode 0600 and re-sanitizes untrusted report fields',async()=>{
    const dir=root();
    const destination=join(dir,'nested','report.json');
    mkdirSync(join(dir,'nested'));
    const rawReport={...buildInternalRunReport({revision,working_tree_clean:true,checks:completeChecks(),counts:{migration_files:34}}),
      secret:'REPORT_OBJECT_CANARY',raw_logs:'LOG_CANARY'};
    const result=await writeInternalRunReport(rawReport,destination);
    expect(result.path).toBe(destination);
    expect(result.report.status).toBe('passed');
    const text=readFileSync(destination,'utf8');
    expect(JSON.parse(text)).toEqual(result.report);
    expect(text).not.toContain('REPORT_OBJECT_CANARY');
    expect(text).not.toContain('LOG_CANARY');
    expect(statSync(destination).mode&0o777).toBe(0o600);
  });

  it('confirms package wiring and default opt-in gating stay explicit',()=>{
    const packageJson=JSON.parse(readFileSync('package.json','utf8'));
    expect(packageJson.scripts['report:internal']).toBe('node scripts/internal-run-report.mjs');
    const runner=readFileSync('scripts/internal-run-report.mjs','utf8');
    expect(runner).toContain("process.env.SPEZIELL_INTERNAL_TEST!=='1'");
    expect(runner).toContain("failure_code:'INTERNAL_TEST_OPT_IN_REQUIRED'");
  });
});
