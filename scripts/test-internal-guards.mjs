import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {internalTarget,isolatedDsn,schemaIdentifier} from './internal-fixture-guard.mjs';
import {chromePath} from './internal-browser.mjs';
// Synthetic parser inputs only. No connection is attempted by these tests.
const parserOnly=randomBytes(24).toString('hex');
const env={SPEZIELL_INTERNAL_TEST:'1',
  SPEZIELL_INTERNAL_TEST_DATABASE_URL:'postgres://speziell_internal_test:'+parserOnly+'@127.0.0.1:55433/speziell_internal_test_fixturedb',
  SPEZIELL_INTERNAL_TEST_SCHEMA:'speziell_internal_test_fixtureschema'};
const valid=internalTarget(env);
assert.equal(valid.database,'speziell_internal_test_fixturedb');
assert.equal(new URL(isolatedDsn(valid)).searchParams.get('options'),'-c search_path=speziell_internal_test_fixtureschema');
assert.equal(schemaIdentifier(valid.schema),'"speziell_internal_test_fixtureschema"');
assert.equal(chromePath({CHROME_BIN:'/opt/chromium'},()=>{throw new Error('explicit path must win');}),'/opt/chromium');
const browserCandidates=[];
assert.equal(chromePath({},(_command,args)=>{browserCandidates.push(args[0]);if(args[0]==='chromium')return '/usr/bin/chromium\n';throw new Error('binary not installed');}),'/usr/bin/chromium');
assert.deepEqual(browserCandidates,['google-chrome','chromium']);
assert.throws(()=>chromePath({},()=>{throw new Error('binary not installed');}),err=>err.message==='CHROME_NOT_FOUND');
const cases=[
  [{...env,SPEZIELL_INTERNAL_TEST:undefined},'INTERNAL_TEST_OPT_IN_REQUIRED'],
  [{...env,SPEZIELL_INTERNAL_TEST:'true'},'INTERNAL_TEST_OPT_IN_REQUIRED'],
  [{...env,SPEZIELL_INTERNAL_TEST_DATABASE_URL:undefined,DATABASE_URL:env.SPEZIELL_INTERNAL_TEST_DATABASE_URL},'DEDICATED_TEST_DB_AND_SCHEMA_REQUIRED'],
  [{...env,SPEZIELL_INTERNAL_TEST_SCHEMA:'public'},'DEDICATED_TEST_DB_AND_SCHEMA_REQUIRED'],
  [{...env,SPEZIELL_INTERNAL_TEST_SCHEMA:'speziell_internal_test_fixturedb'},'DEDICATED_TEST_DB_AND_SCHEMA_REQUIRED'],
  [{...env,SPEZIELL_INTERNAL_TEST_SCHEMA:'speziell_internal_test_x";DROP TABLE users;--'},'DEDICATED_TEST_DB_AND_SCHEMA_REQUIRED'],
  [{...env,SPEZIELL_INTERNAL_TEST_DATABASE_URL:env.SPEZIELL_INTERNAL_TEST_DATABASE_URL.replace('127.0.0.1','localhost')},'UNSAFE_INTERNAL_TEST_DSN'],
  [{...env,SPEZIELL_INTERNAL_TEST_DATABASE_URL:env.SPEZIELL_INTERNAL_TEST_DATABASE_URL.replace('127.0.0.1','127.0.0.1.example.org')},'UNSAFE_INTERNAL_TEST_DSN'],
  [{...env,SPEZIELL_INTERNAL_TEST_DATABASE_URL:env.SPEZIELL_INTERNAL_TEST_DATABASE_URL.replace('127.0.0.1','railway.example.org')},'UNSAFE_INTERNAL_TEST_DSN'],
  [{...env,SPEZIELL_INTERNAL_TEST_DATABASE_URL:env.SPEZIELL_INTERNAL_TEST_DATABASE_URL.replace('speziell_internal_test_fixturedb','speziell')},'DEDICATED_TEST_DB_AND_SCHEMA_REQUIRED'],
  [{...env,SPEZIELL_INTERNAL_TEST_DATABASE_URL:env.SPEZIELL_INTERNAL_TEST_DATABASE_URL.replace('speziell_internal_test:','speziell:')},'UNSAFE_INTERNAL_TEST_DSN'],
  [{...env,SPEZIELL_INTERNAL_TEST_DATABASE_URL:env.SPEZIELL_INTERNAL_TEST_DATABASE_URL.replace(':55433','')},'UNSAFE_INTERNAL_TEST_DSN'],
  [{...env,SPEZIELL_INTERNAL_TEST_DATABASE_URL:env.SPEZIELL_INTERNAL_TEST_DATABASE_URL+'?host=remote.example.org'},'UNSAFE_INTERNAL_TEST_DSN'],
  [{...env,SPEZIELL_INTERNAL_TEST_DATABASE_URL:env.SPEZIELL_INTERNAL_TEST_DATABASE_URL+'?options=-c%20search_path=public'},'UNSAFE_INTERNAL_TEST_DSN'],
  [{...env,SPEZIELL_INTERNAL_TEST_DATABASE_URL:env.SPEZIELL_INTERNAL_TEST_DATABASE_URL+'#remote'},'UNSAFE_INTERNAL_TEST_DSN'],
  [{...env,SPEZIELL_INTERNAL_TEST_DATABASE_URL:env.SPEZIELL_INTERNAL_TEST_DATABASE_URL.replace(parserOnly,'short')},'UNSAFE_INTERNAL_TEST_DSN'],
];
for(const [input,code] of cases) assert.throws(()=>internalTarget(input),err=>err.code===code);
console.log('PASS '+cases.length+' fail-closed internal DSN/schema/opt-in parser controls (zero network calls).');
