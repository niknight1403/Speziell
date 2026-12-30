import {createHash} from 'node:crypto';
import type {Category} from './service.js';
import {ShowcaseError} from '../showcase/showcaseService.js';
import {isUtcMicrosecondTimestamp} from '../db/cursor.js';
import {containsUnsafeUnicodeControls} from '../text/safeText.js';
export type Scope='feed'|'own'|'review';
export type DiscoveryInput={category?:Category;q?:string;limit?:number;cursor?:string;specialist?:string};
export type CursorRow=Record<string,unknown>&{id:string;cursor_at:string};
const invalid=()=>new ShowcaseError(400,'CRAFT_CURSOR_INVALID');
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function discovery(scope:Scope,input:DiscoveryInput,kind:'cards'|'collections'){
  if(scope!=='feed'&&(input.q!==undefined||input.limit!==undefined||input.cursor!==undefined||input.specialist!==undefined))throw new ShowcaseError(400,'VALIDATION_FAILED');
  const raw=input.q??'';
  if(raw.length>100||containsUnsafeUnicodeControls(raw))throw new ShowcaseError(400,'VALIDATION_FAILED');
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
      if(!Array.isArray(v)||v.length!==4||v[0]!==1||!isUtcMicrosecondTimestamp(v[1])||typeof v[2]!=='string'||!uuid.test(v[2])||v[3]!==filter)throw invalid();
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
