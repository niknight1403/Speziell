import {randomUUID} from 'node:crypto';
import {request} from 'node:http';
import {z} from 'zod';
import {configuredCapabilities,externalCapabilities,type CapabilityId,type IntegrationEnv} from './registry.js';
import {normalizedBrief} from './work.js';
import {safeText} from '../text/safeText.js';
// A trusted, operator-approved same-machine process is the only allowed transport.
// Direct literal IPv4 avoids DNS, proxy, redirects, rebinding and arbitrary hosts.
// External HTTPS endpoints remain configured/unverified until a separate reviewed transport exists.
export type AdapterReason='LOCAL_APPROVAL_REQUIRED'|'UNSUPPORTED_ENDPOINT'|'NOT_CONFIGURED'|'INVALID_CONTRACT'|'RESPONSE_LIMIT'|'TIMEOUT'|'UNAVAILABLE'|'PRIVATE_RESPONSE';
export class AdapterFailure extends Error{constructor(readonly reason:AdapterReason){super(reason);}}
const protocol='speziell-capability-v1';
const base=z.object({protocol:z.literal(protocol),nonce:z.string().uuid(),capability:z.enum(['content','engineering','build','routing','revenue']),costCents:z.literal(0),sideEffects:z.literal(false),privateLocal:z.literal(true)});
const health=base.extend({status:z.literal('ready'),operation:z.literal('prepare_only')}).strict();
const result=base.extend({status:z.literal('draft_ready'),operation:z.literal('prepare_only'),requestId:z.string().regex(/^[a-f0-9]{64}$/),draft:safeText(10,1500,true)}).strict();
export function adapterConfig(id:CapabilityId,env:IntegrationEnv){
  const entry=externalCapabilities.find(x=>x.id===id)!;const p=entry.prefix;
  if(configuredCapabilities(env).find(x=>x.id===id)?.status!=='configured_unverified')throw new AdapterFailure('NOT_CONFIGURED');
  if(env[p+'_LOCAL_APPROVED']!=='true')throw new AdapterFailure('LOCAL_APPROVAL_REQUIRED');
  const raw=env[p+'_ENDPOINT']!;
  // No percent encoding, traversal, credentials, query, trailing slash or implicit port.
  const m=/^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})(\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*)$/.exec(raw);
  if(!m||Number(m[1])<1024||Number(m[1])>65535)throw new AdapterFailure('UNSUPPORTED_ENDPOINT');
  return {port:Number(m[1]),path:m[2]!,token:env[p+'_TOKEN']!};
}
export function adapterAvailable(id:CapabilityId,env:IntegrationEnv){try{adapterConfig(id,env);return true;}catch{return false;}}
async function call(config:ReturnType<typeof adapterConfig>,payload:object):Promise<unknown>{
  const data=Buffer.from(JSON.stringify(payload));
  if(data.length>4096)throw new AdapterFailure('RESPONSE_LIMIT');
  return new Promise((resolve,reject)=>{
    const req=request({hostname:'127.0.0.1',port:config.port,path:config.path,method:'POST',agent:false,headers:{authorization:'Bearer '+config.token,'content-type':'application/json','content-length':data.length,accept:'application/json','accept-encoding':'identity'}},res=>{
      if(res.statusCode!==200||!/^application\/json(?:\s*;|$)/i.test(String(res.headers['content-type']??''))||res.headers['content-encoding']){reject(new AdapterFailure('INVALID_CONTRACT'));res.destroy();return;}
      if(Number(res.headers['content-length']??0)>8192){reject(new AdapterFailure('RESPONSE_LIMIT'));res.destroy();return;}
      const chunks:Buffer[]=[];let size=0;
      res.on('data',(chunk:Buffer)=>{size+=chunk.length;if(size>8192){reject(new AdapterFailure('RESPONSE_LIMIT'));res.destroy();}else chunks.push(chunk);});
      res.on('end',()=>{try{resolve(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks))));}catch{reject(new AdapterFailure('INVALID_CONTRACT'));}});
      res.on('error',()=>reject(new AdapterFailure('UNAVAILABLE')));
      res.on('aborted',()=>reject(new AdapterFailure('UNAVAILABLE')));
    });
    const timer=setTimeout(()=>{reject(new AdapterFailure('TIMEOUT'));req.destroy();},2500);
    req.on('close',()=>clearTimeout(timer));req.on('error',()=>reject(new AdapterFailure('UNAVAILABLE')));req.end(data);
  });
}
export async function prepareWithAdapter(id:CapabilityId,env:IntegrationEnv,brief:string,requestId:string){
  const config=adapterConfig(id,env);normalizedBrief(brief);
  if(brief.includes(config.token))throw new AdapterFailure('PRIVATE_RESPONSE');
  const nonce=randomUUID(),common={protocol,capability:id,nonce,costPolicy:'strict-free',maxCostCents:0,privateLocal:true,sideEffects:false};
  const h=health.safeParse(await call(config,{...common,operation:'health'}));
  if(!h.success||h.data.nonce!==nonce||h.data.capability!==id)throw new AdapterFailure('INVALID_CONTRACT');
  const jobNonce=randomUUID();
  const r=result.safeParse(await call(config,{...common,nonce:jobNonce,operation:'prepare_only',requestId,brief}));
  if(!r.success||r.data.nonce!==jobNonce||r.data.capability!==id||r.data.requestId!==requestId)throw new AdapterFailure('INVALID_CONTRACT');
  // Untrusted output is rendered as reviewable text only. Never executed, never a build or revenue receipt.
  try{if(r.data.draft.includes(config.token)||r.data.draft.split('\n').some(line=>normalizedBrief(line)!==line.trim()))throw new Error();}catch{throw new AdapterFailure('PRIVATE_RESPONSE');}
  return r.data.draft;
}
