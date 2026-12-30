import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {cleanupOwnedFixture} from './internal-test-cleanup.mjs';
import {formatInternalCleanupFailure} from './internal-test-report.mjs';

const target={database:'speziell_internal_test_s118_database',role:'speziell_internal_test',schema:'speziell_internal_test_s118_schema'};
const marker=randomUUID();
const exactDrop=`DROP SCHEMA "${target.schema}" CASCADE`;
const makeAdmin=(failDrop=false)=>{
  const queries=[];
  let closed=false,dropped=false;
  return {
    queries,
    get closed(){return closed;},
    get dropped(){return dropped;},
    async query(sql){
      queries.push(sql);
      if(sql==='SELECT current_database() AS database,current_user AS role')
        return {rows:[{database:target.database,role:target.role}]};
      if(sql===`SELECT run_id::text FROM "${target.schema}".internal_fixture_run`)
        return {rows:[{run_id:marker}]};
      if(sql===exactDrop){
        if(failDrop)throw new Error('S118_INJECTED_DROP_FAILURE_CANARY');
        dropped=true;
        return {rows:[]};
      }
      if(sql.includes('pg_namespace'))return {rows:[{extra_schemas:0,public_relations:0}]};
      throw new Error('S118_UNEXPECTED_QUERY');
    },
    async end(){closed=true;},
  };
};

const successfulAdmin=makeAdmin();
const success=await cleanupOwnedFixture({
  stopServer:async()=>{},db:{end:async()=>{}},admin:successfulAdmin,target,marker,created:true,
});
assert.deepEqual(success,{ok:true,schemaRemoved:true});
assert.equal(successfulAdmin.dropped,true);
assert.equal(successfulAdmin.closed,true);
assert.equal(successfulAdmin.queries.filter(query=>query.startsWith('DROP SCHEMA ')).join(','),exactDrop);

let stopFailureAdminClosed=false;
const stopFailureAdmin={
  queries:[],
  async query(sql){this.queries.push(sql);throw new Error('S118_UNEXPECTED_QUERY');},
  async end(){stopFailureAdminClosed=true;},
};
const stopFailure=await cleanupOwnedFixture({
  stopServer:async()=>{throw new Error('S118_INJECTED_SERVER_STOP_FAILURE');},
  db:{end:async()=>{}},admin:stopFailureAdmin,target,marker,created:true,
});
assert.deepEqual(stopFailure,{ok:false,schemaRemoved:false});
assert.deepEqual(stopFailureAdmin.queries,[]);
assert.equal(stopFailureAdminClosed,true);

const cleanupUrl=new URL('./internal-test-cleanup.mjs',import.meta.url).href;
const reportUrl=new URL('./internal-test-report.mjs',import.meta.url).href;
const failureCanary='S118_INJECTED_DROP_FAILURE_CANARY';
const childScript=`
  import {cleanupOwnedFixture} from ${JSON.stringify(cleanupUrl)};
  import {formatInternalCleanupFailure} from ${JSON.stringify(reportUrl)};
  const marker=process.env.S118_MARKER;
  const target={database:'speziell_internal_test_s118_database',role:'speziell_internal_test',schema:'speziell_internal_test_s118_schema'};
  const queries=[];
  const admin={
    async query(sql){
      queries.push(sql);
      if(sql==='SELECT current_database() AS database,current_user AS role')return {rows:[{database:target.database,role:target.role}]};
      if(sql===\`SELECT run_id::text FROM "\${target.schema}".internal_fixture_run\`)return {rows:[{run_id:marker}]};
      if(sql===\`DROP SCHEMA "\${target.schema}" CASCADE\`)throw new Error(process.env.S118_FAILURE_CANARY);
      throw new Error('S118_UNEXPECTED_QUERY');
    },
    async end(){},
  };
  const result=await cleanupOwnedFixture({stopServer:async()=>{},db:{end:async()=>{}},admin,target,marker,created:true});
  process.stdout.write(JSON.stringify(queries)+'\\n');
  if(!result.ok){process.stderr.write(formatInternalCleanupFailure(marker)+'\\n');process.exitCode=1;}
  else process.stderr.write('S118_UNEXPECTED_CLEANUP_SUCCESS\\n');
`;
const child=spawnSync(process.execPath,['--input-type=module','--eval',childScript],{
  encoding:'utf8',
  env:{PATH:process.env.PATH??'',HOME:process.env.HOME??'',S118_MARKER:marker,S118_FAILURE_CANARY:failureCanary},
});
assert.equal(child.error,undefined);
assert.equal(child.status,1,'S118_INJECTED_CLEANUP_FAILURE_WAS_GREEN');
assert.equal(child.stderr.trim(),formatInternalCleanupFailure(marker),'S118_CLEANUP_FAILURE_DID_NOT_IDENTIFY_OWN_MARKER');
assert.ok(!`${child.stdout}${child.stderr}`.includes(failureCanary),'S118_CLEANUP_FAILURE_LEAKED_RAW_ERROR');
const failedQueries=JSON.parse(child.stdout.trim());
assert.deepEqual(failedQueries,[
  'SELECT current_database() AS database,current_user AS role',
  `SELECT run_id::text FROM "${target.schema}".internal_fixture_run`,
  exactDrop,
]);
assert.equal(failedQueries.filter(query=>query.startsWith('DROP SCHEMA ')).join(','),exactDrop);
assert.ok(failedQueries.every(query=>!query.startsWith('DROP DATABASE ')),'S118_DATABASE_WIDE_DELETE_ATTEMPTED');
assert.equal(formatInternalCleanupFailure('S118_NOT_A_UUID'),'INTERNAL_TEST_CLEANUP_UNVERIFIED marker=UNKNOWN');

const dockerWrapper=await readFile(new URL('./internal-test-docker.sh',import.meta.url),'utf8');
const internalRunner=await readFile(new URL('./internal-test.mjs',import.meta.url),'utf8');
const destructiveDockerLines=dockerWrapper.split(/\r?\n/).filter(line=>/\bdocker_local\s+(?:stop|rm)\b/.test(line));
assert.equal(destructiveDockerLines.length,2,'S118_DOCKER_CLEANUP_SCOPE_CHANGED');
assert.ok(destructiveDockerLines.every(line=>line.includes('"$own"')),'S118_DOCKER_CLEANUP_NOT_EXACT_OWN_ID');
assert.match(dockerWrapper,/cleanup_failure\s+INTERNAL_CONTAINER_CLEANUP_UNVERIFIED/);
assert.match(internalRunner,/cleanupOwnedFixture\(\{stopServer:\(\)=>stopChild\(server\),db,admin,target,marker,created\}\)/);
assert.match(internalRunner,/if\(!cleanup\.ok\)error=formatInternalCleanupFailure\(marker\)/);
console.log('PASS S118 injected schema cleanup failure exits nonzero with its own marker; shutdown failure blocks schema deletion; runner wiring and DB/container cleanup stay exact-owner scoped.');
