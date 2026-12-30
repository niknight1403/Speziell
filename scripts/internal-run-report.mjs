import {execFileSync,spawn} from 'node:child_process';
import {lstat,mkdir,readdir,rename,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {basename,dirname,join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const CHECK_IDS=['unit_tests','typecheck','build','internal_guards','postgresql_integrity','full_internal_e2e'];
const STATUSES=new Set(['passed','failed','blocked','not_run']);
const SAFE_FAILURE_CODES=new Set([
  'INTERNAL_TEST_OPT_IN_REQUIRED','DEDICATED_TEST_DB_AND_SCHEMA_REQUIRED','INVALID_INTERNAL_TEST_DSN',
  'UNSAFE_INTERNAL_TEST_DSN','INVALID_INTERNAL_SCHEMA','INTERNAL_DB_IDENTITY_MISMATCH',
  'INTERNAL_DB_NOT_EMPTY','INTERNAL_SCHEMA_ISOLATION_MISMATCH','INTERNAL_NETWORK_NON_LOOPBACK_BLOCKED',
  'S113_ONLY_CHECKPOINT','COMMAND_TIMEOUT','COMMAND_OUTPUT_LIMIT','UNIT_TEST_SUMMARY_INVALID',
  'INTERNAL_GUARD_FAILED','POSTGRES_INTEGRITY_FAILED','FULL_E2E_COMPLETION_MARKERS_MISSING','INTERNAL_FAILURE'
]);
const MAX_OUTPUT_BYTES=4*1024*1024;

function safeInteger(value){return Number.isSafeInteger(value)&&value>=0?value:null;}

function sanitizeCheck(id,raw){
  const candidate=raw&&typeof raw==='object'&&!Array.isArray(raw)?raw:{};
  const status=STATUSES.has(candidate.status)?candidate.status:'not_run';
  const result={id,status};
  if(status!=='passed'&&typeof candidate.failure_code==='string'&&SAFE_FAILURE_CODES.has(candidate.failure_code)){
    result.failure_code=candidate.failure_code;
  }
  if(id==='unit_tests'){
    const source=candidate.counts&&typeof candidate.counts==='object'?candidate.counts:{};
    result.counts={
      test_files:safeInteger(source.test_files),
      total:safeInteger(source.total),
      passed:safeInteger(source.passed),
      failed:safeInteger(source.failed)
    };
  }
  if(id==='postgresql_integrity'){
    const source=candidate.counts&&typeof candidate.counts==='object'?candidate.counts:{};
    result.counts={tables:safeInteger(source.tables),constraints:safeInteger(source.constraints)};
  }
  return result;
}

export function buildInternalRunReport(input){
  if(!input||typeof input!=='object'||typeof input.revision!=='string'||!/^[a-f0-9]{40}$/.test(input.revision))throw new Error('INTERNAL_RUN_REPORT_INPUT_INVALID');
  const sourceChecks=input.checks&&typeof input.checks==='object'&&!Array.isArray(input.checks)?input.checks:{};
  const checks=CHECK_IDS.map(id=>sanitizeCheck(id,sourceChecks[id]));
  const unit=checks.find(check=>check.id==='unit_tests');
  const postgresql=checks.find(check=>check.id==='postgresql_integrity');
  const migrationFiles=safeInteger(input.counts?.migration_files);
  const status=checks.some(check=>check.status==='failed')?'failed'
    :checks.every(check=>check.status==='passed')?'passed':'blocked';
  return {
    schema:1,
    revision:input.revision,
    working_tree_clean:input.working_tree_clean===true,
    status,
    checks,
    counts:{
      migration_files:migrationFiles,
      unit_test_files:unit?.counts?.test_files??null,
      unit_tests:unit?.counts?.total??null,
      database_tables:postgresql?.counts?.tables??null,
      database_constraints:postgresql?.counts?.constraints??null
    },
    detail_policy:{raw_logs_included:false,credentials_included:false,archives_included:false}
  };
}

export function parseVitestSummary(stdout,exitCode){
  let data=null;
  try{data=JSON.parse(stdout);}catch{}
  const valid=!!data&&typeof data==='object'&&!Array.isArray(data)&&Array.isArray(data.testResults)
    &&['numTotalTests','numPassedTests','numFailedTests'].every(key=>safeInteger(data[key])!==null);
  if(!valid)return {status:'failed',failure_code:'UNIT_TEST_SUMMARY_INVALID',counts:{test_files:null,total:null,passed:null,failed:null}};
  const counts={test_files:data.testResults.length,total:data.numTotalTests,passed:data.numPassedTests,failed:data.numFailedTests};
  const status=exitCode===0&&data.success===true&&counts.failed===0?'passed':'failed';
  return {status,...(status==='failed'?{failure_code:'INTERNAL_FAILURE'}:{}),counts};
}

export function parsePostgresTableCounts(output){
  const matches=[...String(output??'').matchAll(/^PASS S47 compared ([0-9]+) tables and ([0-9]+) named constraints\b/gm)];
  if(!matches.length)return null;
  const pairs=new Set(matches.map(match=>`${match[1]}:${match[2]}`));
  if(pairs.size!==1)return null;
  return {tables:Number(matches[0][1]),constraints:Number(matches[0][2])};
}

function parseFailureCode(output){
  const match=/INTERNAL_TEST_FAILURE:([A-Z0-9_]+)/.exec(String(output??''));
  if(!match)return 'INTERNAL_FAILURE';
  return SAFE_FAILURE_CODES.has(match[1])?match[1]:'INTERNAL_FAILURE';
}

function runProcess(command,args,{timeout=180_000,cwd=process.cwd(),env=process.env}={}){
  return new Promise(resolveRun=>{
    let child;
    try{child=spawn(command,args,{cwd,env,stdio:['ignore','pipe','pipe']});}
    catch{return resolveRun({exit_code:null,stdout:'',stderr:'',failure_code:'INTERNAL_FAILURE'});}
    const stdout=[];const stderr=[];let bytes=0;let outputLimit=false;let timedOut=false;let settled=false;let timer;
    const finish=result=>{if(settled)return;settled=true;clearTimeout(timer);resolveRun(result);};
    const collect=target=>chunk=>{
      bytes+=chunk.length;
      if(bytes>MAX_OUTPUT_BYTES){outputLimit=true;child.kill('SIGKILL');return;}
      target.push(chunk);
    };
    child.stdout.on('data',collect(stdout));child.stderr.on('data',collect(stderr));
    child.once('error',()=>finish({exit_code:null,stdout:'',stderr:'',failure_code:'INTERNAL_FAILURE'}));
    child.once('close',code=>finish({exit_code:code,stdout:Buffer.concat(stdout).toString('utf8'),stderr:Buffer.concat(stderr).toString('utf8'),
      ...(outputLimit?{failure_code:'COMMAND_OUTPUT_LIMIT'}:{}),...(timedOut?{failure_code:'COMMAND_TIMEOUT'}:{})}));
    timer=setTimeout(()=>{timedOut=true;child.kill('SIGKILL');},timeout);
  });
}

function simpleCheck(id,result){
  const passed=result.exit_code===0&&!result.failure_code;
  return {id,status:passed?'passed':'failed',...(!passed?{failure_code:result.failure_code??'INTERNAL_FAILURE'}:{})};
}

async function countMigrations(root){
  try{return (await readdir(join(root,'migrations'))).filter(name=>name.endsWith('.sql')).length;}
  catch{return null;}
}

function gitState(root){
  const revision=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();
  const dirty=execFileSync('git',['status','--porcelain'],{cwd:root,encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim().length>0;
  return {revision,working_tree_clean:!dirty};
}

async function runReport(root){
  const git=gitState(root);
  const npm=process.platform==='win32'?'npm.cmd':'npm';
  const vitest=await runProcess(process.execPath,['node_modules/vitest/vitest.mjs','run','--reporter=json'],{cwd:root});
  const unit=parseVitestSummary(vitest.stdout,vitest.exit_code);
  if(vitest.failure_code)unit.failure_code=vitest.failure_code;
  const typecheck=simpleCheck('typecheck',await runProcess(npm,['run','typecheck'],{cwd:root}));
  const build=simpleCheck('build',await runProcess(npm,['run','build'],{cwd:root}));
  const guards=simpleCheck('internal_guards',await runProcess(process.execPath,['scripts/test-internal-guards.mjs'],{cwd:root}));
  const pgRun=await runProcess(process.execPath,['--import=./scripts/internal-network-preload.mjs','scripts/test-migration-integrity-postgres.mjs'],{cwd:root,timeout:240_000});
  const pgCounts=parsePostgresTableCounts(pgRun.stdout);
  const pgPassed=pgRun.exit_code===0&&pgCounts!==null;
  const postgresql={id:'postgresql_integrity',status:pgPassed?'passed':'failed',
    counts:pgCounts??{tables:null,constraints:null},...(!pgPassed?{failure_code:pgRun.failure_code??'POSTGRES_INTEGRITY_FAILED'}:{})};
  let fullE2e;
  if(process.env.SPEZIELL_INTERNAL_TEST_S113_ONLY==='1'){
    fullE2e={id:'full_internal_e2e',status:'blocked',failure_code:'S113_ONLY_CHECKPOINT'};
  }else if(process.env.SPEZIELL_INTERNAL_TEST!=='1'){
    fullE2e={id:'full_internal_e2e',status:'blocked',failure_code:'INTERNAL_TEST_OPT_IN_REQUIRED'};
  }else{
    const e2e=await runProcess(npm,['run','test:internal'],{cwd:root,timeout:600_000});
    const output=e2e.stdout+'\n'+e2e.stderr;
    const complete=e2e.exit_code===0&&output.includes('PASS S29 actual pg_restore single transaction')
      &&output.includes('PASS own schema marker checked and only this fixture schema removed; dedicated DB empty.');
    fullE2e=complete?{id:'full_internal_e2e',status:'passed'}:{id:'full_internal_e2e',status:parseFailureCode(output)==='INTERNAL_TEST_OPT_IN_REQUIRED'?'blocked':'failed',
      failure_code:e2e.failure_code??parseFailureCode(output)};
  }
  const report=buildInternalRunReport({revision:git.revision,working_tree_clean:git.working_tree_clean,
    checks:{unit_tests:unit,typecheck,build,internal_guards:guards,postgresql_integrity:postgresql,full_internal_e2e:fullE2e},
    counts:{migration_files:await countMigrations(root)}});
  return report;
}

export async function writeInternalRunReport(report,outputPath){
  if(!report||report.schema!==1||!Array.isArray(report.checks))throw new Error('INTERNAL_RUN_REPORT_INPUT_INVALID');
  const safeReport=buildInternalRunReport({revision:report.revision,working_tree_clean:report.working_tree_clean,
    checks:Object.fromEntries(report.checks.filter(check=>check&&typeof check.id==='string').map(check=>[check.id,check])),
    counts:{migration_files:report.counts?.migration_files}});
  const output=resolve(outputPath);
  const directory=dirname(output);
  await mkdir(directory,{recursive:true});
  try{
    const existing=await lstat(output);
    if(existing.isSymbolicLink()||!existing.isFile())throw new Error('INTERNAL_RUN_REPORT_PATH_INVALID');
  }catch(error){if(error?.message==='INTERNAL_RUN_REPORT_PATH_INVALID')throw error;if(error?.code!=='ENOENT')throw new Error('INTERNAL_RUN_REPORT_PATH_INVALID');}
  const temporary=join(directory,`.internal-run-report-${process.pid}.tmp`);
  try{
    await writeFile(temporary,JSON.stringify(safeReport,null,2)+'\n',{mode:0o600,flag:'wx'});
    await rename(temporary,output);
  }catch{await rm(temporary,{force:true}).catch(()=>{});throw new Error('INTERNAL_RUN_REPORT_WRITE_FAILED');}
  return {path:output,report:safeReport};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const args=process.argv.slice(2);
  let output=join(tmpdir(),'speziell-internal-run-report.json');
  if(args.length){
    if(args.length!==2||args[0]!=='--out')throw new Error('INTERNAL_RUN_REPORT_USAGE');
    output=args[1];
  }
  const report=await runReport(process.cwd());
  const written=await writeInternalRunReport(report,output);
  console.log(`INTERNAL_RUN_REPORT status=${written.report.status} revision=${written.report.revision} file=${basename(written.path)}`);
  if(written.report.status!=='passed')process.exitCode=1;
}
