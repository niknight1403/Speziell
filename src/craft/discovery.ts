import {createHash} from 'node:crypto';
import type {Category} from './service.js';
import {ShowcaseError} from '../showcase/showcaseService.js';
export type Scope='feed'|'own'|'review';
export type DiscoveryInput={category?:Category;q?:string;limit?:number;cursor?:string;specialist?:string};
export type CursorRow=Record<string,unknown>&{id:string;cursor_at:string};
const invalid=()=>new ShowcaseError(400,'CRAFT_CURSOR_INVALID');
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const instant=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
function validTimestamp(value:unknown):value is string{
  if(typeof value!=='string'||!instant.test(value))return false;
  const d=new Date(value);return Number.isFinite(d.getTime())&&d.toISOString().slice(0,19)===value.slice(0,19);
}
export function discovery(scope:Scope,input:DiscoveryInput,kind:'cards'|'collections'){
  if(scope!=='feed'&&(input.q!==undefined||input.limit!==undefined||input.cursor!==undefined||input.specialist!==undefined))throw new ShowcaseError(400,'VALIDATION_FAILED');
  const raw=input.q??'';
  if(raw.length>100||/[\u0000-\u001f\u007f]/.test(raw))throw new ShowcaseError(400,'VALIDATION_FAILED');
  const terms=[...new Set(raw.normalize('NFC').trim().toLocaleLowerCase('de-DE').split(/\s+/).filter(Boolean))].sort();
  if(terms.length>6)throw new ShowcaseError(400,'VALIDATION_FAILED');
  const limit=input.limit??6;if(!Number.isInteger(limit)||limit<1||limit>24)throw new ShowcaseError(400,'VALIDATION_FAILED');
  // Cursor only carries position and hash of the normalized filters. It is not
  // an authorization token: every page applies approved/owner checks anew.
  const category=input.category??null,specialist=input.specialist??null;
  if(specialist!==null&&!uuid.test(specialist))throw new ShowcaseError(400,'VALIDATION_FAILED');
  const filter=createHash('sha256').update(JSON.stringify([kind,category,terms,specialist])).digest('hex').slice(0,24);
  let time:string|null=null,id:string|null=null;
  if(input.cursor!==undefined){
    const cursor=input.cursor;
    if(cursor.length>350||!/^[-_A-Za-z0-9]+$/.test(cursor))throw invalid();
    try{
      const bytes=Buffer.from(cursor,'base64url');if(bytes.toString('base64url')!==cursor)throw invalid();
      const v:unknown=JSON.parse(bytes.toString('utf8'));
      if(!Array.isArray(v)||v.length!==4||v[0]!==1||!validTimestamp(v[1])||typeof v[2]!=='string'||!uuid.test(v[2])||v[3]!==filter)throw invalid();
      time=v[1];id=v[2];
    }catch{throw invalid();}
  }
  return {category,terms,limit,time,id,filter,specialist};
}
export function cursorPage(rows:CursorRow[],page:ReturnType<typeof discovery>){
  const visible=rows.slice(0,page.limit),last=visible[visible.length-1];
  const nextCursor=rows.length>page.limit&&last?Buffer.from(JSON.stringify([1,last.cursor_at,last.id,page.filter])).toString('base64url'):null;
  return {items:visible.map(({cursor_at,...value})=>value),nextCursor};
}
// to_char preserves full PostgreSQL microseconds; JavaScript Date rounds them.
export const cursorTime=(column:string)=>`to_char(${column} AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
