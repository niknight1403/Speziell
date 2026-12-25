// Private operator CLI. Never an HTTP endpoint. Dry-run is the default.
import pg from 'pg';
import {open,realpath,stat,unlink} from 'node:fs/promises';
import {resolve,dirname,basename,relative,isAbsolute,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {accountInventory,collectReviewExport,eraseUnusedAccount,retentionInventory,cutoffDate,isAccountId,PrivacyRequestError} from '../dist/privacy/requests.js';

const usage='npm run privacy -- [inventory|export|erase-unused] --user-id UUID [--execute --confirm-user UUID --verified-request TICKET --output /private/review.json] [--confirm-erase ERASE-UNUSED --policy-reviewed] | retention --before YYYY-MM-DD';
function fail(code){throw new PrivacyRequestError(code);}
function parse(argv){
  const [first,...rest]=argv;
  const command=first&&!first.startsWith('--')?first:'inventory';
  const args=command===first?rest:argv;
  if (!['inventory','export','erase-unused','retention'].includes(command)) fail('UNKNOWN_COMMAND');
  const opts={};
  const switches=new Set(['--execute','--policy-reviewed']);
  const values=new Set(['--user-id','--confirm-user','--verified-request','--output','--confirm-erase','--before']);
  for(let i=0;i<args.length;i++){
    const k=args[i];
    if(k in opts) fail('DUPLICATE_OPTION');
    if(switches.has(k)) opts[k]=true;
    else if(values.has(k)&&args[i+1]&&!args[i+1].startsWith('--')) opts[k]=args[++i];
    else fail('UNKNOWN_OR_MISSING_OPTION');
  }
  const allowed={
    inventory:['--user-id'],
    export:['--user-id','--execute','--confirm-user','--verified-request','--output'],
    'erase-unused':['--user-id','--execute','--confirm-user','--verified-request','--confirm-erase','--policy-reviewed'],
    retention:['--before'],
  };
  if(Object.keys(opts).some(k=>!allowed[command].includes(k))) fail('OPTION_NOT_ALLOWED');
  if(command==='retention') return {command,cutoff:cutoffDate(opts['--before']??'')};
  const userId=opts['--user-id'];
  if(typeof userId!=='string'||!isAccountId(userId)) fail('INVALID_ACCOUNT_ID');
  const execute=opts['--execute']===true;
  if(execute){
    if(opts['--confirm-user']!==userId) fail('EXACT_ACCOUNT_CONFIRMATION_REQUIRED');
    if(!/^[A-Za-z0-9._-]{8,80}$/.test(opts['--verified-request']??'')) fail('VERIFIED_REQUEST_REFERENCE_REQUIRED');
    if(command==='export'&&!opts['--output']) fail('PRIVATE_OUTPUT_REQUIRED');
    if(command==='erase-unused'&&(opts['--confirm-erase']!=='ERASE-UNUSED'||opts['--policy-reviewed']!==true)) fail('EXPLICIT_ERASURE_AND_POLICY_REVIEW_REQUIRED');
  } else if(Object.keys(opts).some(k=>k!=='--user-id')) fail('USE_EXECUTE_FOR_MUTATION_OR_EXPORT');
  return {command,userId,execute,requestRef:opts['--verified-request'],output:opts['--output']};
}
async function privateOutput(requested){
  if(typeof requested!=='string'||!isAbsolute(requested)||basename(requested)==='.'||basename(requested)==='..') fail('PRIVATE_OUTPUT_REQUIRED');
  const parent=await realpath(dirname(requested));
  const repo=await realpath(fileURLToPath(new URL('../',import.meta.url)));
  const rel=relative(repo,parent);
  if(rel===''||(!rel.startsWith('..'+sep)&&rel!=='..'&&!isAbsolute(rel))) fail('OUTPUT_MUST_BE_OUTSIDE_REPO');
  const info=await stat(parent);
  if(!info.isDirectory()||(process.getuid&&info.uid!==process.getuid())||(info.mode&0o077)!==0) fail('OUTPUT_DIRECTORY_MUST_BE_PRIVATE');
  return resolve(parent,basename(requested));
}
async function writePrivateNew(path,data){
  let handle;
  try {
    handle=await open(path,'wx',0o600); // atomic exclusive create, rejects existing files / symlinks
    await handle.writeFile(JSON.stringify(data,null,2)+'\n','utf8');
    await handle.sync();
    await handle.close();
    handle=undefined;
  } catch(err) {
    if(handle){await handle.close().catch(()=>{});await unlink(path).catch(()=>{});}
    throw err;
  }
}
let client,transaction=false;
try{
  if(process.argv.slice(2).includes('--help')) { console.log(usage); process.exit(0); }
  const args=parse(process.argv.slice(2));
  const destination=args.execute&&args.command==='export'?await privateOutput(args.output):null;
  if(!process.env.DATABASE_URL) fail('DATABASE_URL_REQUIRED');
  client=new pg.Client({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:5000,statement_timeout:15000});
  await client.connect();
  const erase=args.command==='erase-unused'&&args.execute;
  await client.query(erase?'BEGIN ISOLATION LEVEL SERIALIZABLE':'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  transaction=true;
  const db={query:async(sql,params)=>{const r=await client.query(sql,params);return {rows:r.rows,rowCount:r.rowCount};}};
  let result;
  if(args.command==='retention') result=await retentionInventory(db,args.cutoff);
  else if(erase) result=await eraseUnusedAccount(db,args.userId);
  else if(args.command==='export'&&args.execute) result={...await collectReviewExport(db,args.userId),verifiedRequestReference:args.requestRef};
  else result={dryRun:true,requestedMode:args.command,...await accountInventory(db,args.userId)};
  await client.query('COMMIT');
  transaction=false;
  if(destination) {
    await writePrivateNew(destination,result);
    console.log(JSON.stringify({createdPrivateReviewExport:true,reviewRequired:true,verifiedRequestReference:args.requestRef}));
  } else console.log(JSON.stringify(erase?{...result,verifiedRequestReference:args.requestRef}:result,null,2));
}catch(err){
  if(transaction&&client) await client.query('ROLLBACK').catch(()=>{});
  // Do not print connection strings, SQL, database errors, identifiers beyond
  // explicit operator inputs, or data fragments from an export.
  console.error(err instanceof PrivacyRequestError?err.code:'PRIVACY_OPERATION_FAILED');
  process.exitCode=1;
}finally{if(client) await client.end().catch(()=>{});}
