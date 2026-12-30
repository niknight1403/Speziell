import { createHash, createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

const derive = (password: string, salt: Buffer) =>
  new Promise<Buffer>((resolve, reject) => scrypt(password, salt, 64, (err, key) => (err ? reject(err) : resolve(key))));

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${(await derive(password, salt)).toString('hex')}`;
}
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  if(typeof password!=='string'||password.length>200||typeof stored!=='string'||stored.length!==161||!/^([0-9a-f]{32}):([0-9a-f]{128})$/i.test(stored))return false;
  const [salt,hash]=stored.split(':') as [string,string];
  const expected=Buffer.from(hash,'hex');
  try{const actual=await derive(password,Buffer.from(salt,'hex'));return timingSafeEqual(expected,actual);}catch{return false;}
}
const MAX_TOKEN_LENGTH=512;
const LIFETIME=12*3600;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const sign=(data:string,secret:string)=>createHmac('sha256',secret).update(data).digest();
export const tokenDigest=(token:string)=>createHash('sha256').update(token,'utf8').digest('hex');

export function createToken(userId:string,secret:string,nowSec=Math.floor(Date.now()/1000)):string{
  if(userId.length!==36||!UUID.test(userId)||!Number.isSafeInteger(nowSec))throw new Error('Invalid session subject/time');
  // Distinct logins in the same second must not share a revocation identity.
  const data=Buffer.from(JSON.stringify({sub:userId,exp:nowSec+LIFETIME,jti:randomBytes(16).toString('base64url')})).toString('base64url');
  return `${data}.${sign(data,secret).toString('base64url')}`;
}
export type Session={userId:string;expiresAtSec:number;digest:string};
export function readSession(token:unknown,secret:string,nowSec=Math.floor(Date.now()/1000)):Session|null{
  if(typeof token!=='string'||token.length>MAX_TOKEN_LENGTH||!Number.isSafeInteger(nowSec))return null;
  const match=/^([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{43})$/.exec(token);
  if(!match||match[0]!==token)return null;
  const data=match[1]!,signature=match[2]!;
  try{
    const received=Buffer.from(signature,'base64url');
    if(received.length!==32||received.toString('base64url')!==signature||!timingSafeEqual(received,sign(data,secret)))return null;
    const bytes=Buffer.from(data,'base64url');
    if(bytes.toString('base64url')!==data)return null;
    const p:unknown=JSON.parse(bytes.toString('utf8'));
    if(!p||typeof p!=='object'||Array.isArray(p))return null;
    const v=p as Record<string,unknown>,keys=Object.keys(v).sort().join(',');
    // Exact legacy sub/exp remains accepted until its originally signed expiry.
    // New tokens have a canonical random 128-bit identifier.
    if(keys!=='exp,sub'&&keys!=='exp,jti,sub')return null;
    if(typeof v.sub!=='string'||v.sub.length!==36||!UUID.test(v.sub)||typeof v.exp!=='number'||!Number.isSafeInteger(v.exp)||
       v.exp<=nowSec||v.exp>nowSec+LIFETIME+60)return null;
    if(keys==='exp,jti,sub'){
      if(typeof v.jti!=='string'||! /^[A-Za-z0-9_-]{22}$/.test(v.jti))return null;
      const nonce=Buffer.from(v.jti,'base64url');
      if(nonce.length!==16||nonce.toString('base64url')!==v.jti)return null;
    }
    const canonical=keys==='exp,sub'?{sub:v.sub,exp:v.exp}:{sub:v.sub,exp:v.exp,jti:v.jti};
    if(!Buffer.from(JSON.stringify(canonical),'utf8').equals(bytes))return null;
    return {userId:v.sub,expiresAtSec:v.exp,digest:tokenDigest(token)};
  }catch{return null;}
}
export function readAuthorization(header:unknown,secret:string,rawHeaders?:readonly string[]):Session|null{
  if(rawHeaders){
    let authorizationCount=0;
    for(let index=0;index<rawHeaders.length;index+=2){
      if(rawHeaders[index]?.toLowerCase()==='authorization')authorizationCount+=1;
    }
    if(authorizationCount>1)return null;
  }
  if(typeof header!=='string'||header.length>MAX_TOKEN_LENGTH+7||!header.startsWith('Bearer '))return null;
  return readSession(header.slice(7),secret);
}
export function readToken(token:string,secret:string,nowSec=Math.floor(Date.now()/1000)):string|null{
  return readSession(token,secret,nowSec)?.userId??null;
}
