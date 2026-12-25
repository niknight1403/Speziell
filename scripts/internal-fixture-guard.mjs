// Fail closed before any network or database operation.
export class InternalFixtureError extends Error {
  constructor(code){super(code);this.code=code;}
}
const deny=code=>{throw new InternalFixtureError(code);};
const name=/^speziell_internal_test_[a-z0-9_]{8,40}$/;
const role='speziell_internal_test';
export function internalTarget(env) {
  if(env.SPEZIELL_INTERNAL_TEST!=='1') deny('INTERNAL_TEST_OPT_IN_REQUIRED');
  const raw=env.SPEZIELL_INTERNAL_TEST_DATABASE_URL;
  const schema=env.SPEZIELL_INTERNAL_TEST_SCHEMA;
  if(typeof raw!=='string'||typeof schema!=='string'||!name.test(schema)) deny('DEDICATED_TEST_DB_AND_SCHEMA_REQUIRED');
  let url;
  try {url=new URL(raw);} catch {deny('INVALID_INTERNAL_TEST_DSN');}
  // Literal loopback only; no DNS aliases, sockets, tunnels expressed via DSN
  // options, fallback DATABASE_URL, query overrides, or remote hosts.
  if(!['postgres:','postgresql:'].includes(url.protocol)||url.hostname!=='127.0.0.1'||
      !url.port||Number(url.port)<1024||Number(url.port)>65535||url.search||url.hash||
      url.username!==role||!url.password||url.password.length<16||url.password.length>256) deny('UNSAFE_INTERNAL_TEST_DSN');
  const database=url.pathname.slice(1);
  if(!name.test(database)||url.pathname!=='/'+database||database===schema) deny('DEDICATED_TEST_DB_AND_SCHEMA_REQUIRED');
  return {database,schema,role,adminDsn:url.href};
}
export function isolatedDsn(target) {
  // Construct the only allowed search_path ourselves after target validation.
  if(!name.test(target.schema)) deny('INVALID_INTERNAL_SCHEMA');
  const url=new URL(target.adminDsn);
  url.searchParams.set('options','-c search_path='+target.schema);
  return url.href;
}
export function schemaIdentifier(schema) {
  if(!name.test(schema)) deny('INVALID_INTERNAL_SCHEMA');
  return '"'+schema+'"';
}
export async function assertDedicatedEmptyDb(client,target) {
  const identity=(await client.query('SELECT current_database() AS database,current_user AS role')).rows[0];
  if(identity?.database!==target.database||identity?.role!==target.role) deny('INTERNAL_DB_IDENTITY_MISMATCH');
  const result=(await client.query(
    "SELECT (SELECT count(*)::int FROM pg_namespace WHERE nspname NOT IN ('public','information_schema') AND nspname NOT LIKE 'pg_%') AS extra_schemas, "+
    "(SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public') AS public_relations"
  )).rows[0];
  // Refuse existing content rather than clearing or reusing it.
  if(result?.extra_schemas!==0||result?.public_relations!==0) deny('INTERNAL_DB_NOT_EMPTY');
}
export async function assertSchemaConnection(client,target) {
  const result=(await client.query("SELECT current_database() AS database,current_user AS role,current_schema() AS schema,current_setting('search_path') AS path")).rows[0];
  if(result?.database!==target.database||result?.role!==target.role||result?.schema!==target.schema||result?.path!==target.schema) deny('INTERNAL_SCHEMA_ISOLATION_MISMATCH');
}
