import {createHash} from 'node:crypto';
import {z} from 'zod';
import type {DbExecutor} from '../billing/entitlementService.js';
import type {Actor} from '../marketplace/marketplaceService.js';
import {ShowcaseError} from '../showcase/showcaseService.js';
import {MAX_INPUT,cleanCraftMedia,decodeMedia} from '../craft/media.js';
import {COLUMNS,MEDIA_SUMMARY,safeDraft,requireOwner,auditActor,lockedUnikate,revisionSchema,type DraftRow} from './drafts.js';

export const uploadSchema=z.object({revision:revisionSchema,rights:z.literal(true),mime:z.enum(['image/jpeg','video/mp4']),base64:z.string().max(Math.ceil(MAX_INPUT/3)*4)}).strict();
export const submitSchema=z.object({revision:revisionSchema,rights:z.literal(true),safety:z.literal(true),sellerKind:z.enum(['private','business'])}).strict();
const reasons=['rights_unverified','privacy','quality','other','safety','restricted','misleading'] as const;
export const reviewSchema=z.object({revision:revisionSchema,approved:z.boolean(),reason:z.enum(['reviewed',...reasons])}).strict();
type Upload=z.infer<typeof uploadSchema>;
type Review=z.infer<typeof reviewSchema>;
type State={revision:number;state:DraftRow['state'];rights_withdrawn_at:Date|null;safety_revision:number|null};
const OWNER_BYTES=8*1024*1024,GLOBAL_BYTES=24*1024*1024,LISTING_MEDIA=3;
const MEDIA_ACCESS="(l.owner_user_id=$1 OR ($3::boolean AND l.state<>'draft' AND l.rights_withdrawn_at IS NULL) OR l.state='approved') AND l.revision=$4";
function requireAdmin(actor:Actor){if(actor.role!=='ADMIN')throw new ShowcaseError(403,'FORBIDDEN');}
async function ownerRow(tx:DbExecutor,actor:Actor,id:string,revision:number,lock=true){
  const row=(await tx.query<State>('SELECT revision,state,rights_withdrawn_at,safety_revision FROM unikate_listings WHERE id=$1 AND owner_user_id=$2'+(lock?' FOR UPDATE':''),[id,actor.userId])).rows[0];
  if(!row)throw new ShowcaseError(404,'NOT_FOUND');
  if(row.revision!==revision)throw new ShowcaseError(409,'UNIKATE_REVISION_CONFLICT');
  return row;
}
async function assertMedia(tx:DbExecutor,id:string,owner?:string){
  const row=(await tx.query<{n:number}>('SELECT count(*)::int AS n FROM unikate_media WHERE listing_id=$1 AND ($2::uuid IS NULL OR owner_user_id=$2)',[id,owner??null])).rows[0]!;
  if(row.n<1)throw new ShowcaseError(409,'UNIKATE_MEDIA_REQUIRED');
}
export class UnikateMediaReviewService{
  constructor(private readonly db:DbExecutor){}
  async upload(actor:Actor,id:string,input:Upload){
    requireOwner(actor);
    const pre=await ownerRow(this.db,actor,id,input.revision,false);
    if(pre.rights_withdrawn_at)throw new ShowcaseError(409,'UNIKATE_RIGHTS_WITHDRAWN');
    const data=await cleanCraftMedia(decodeMedia(input.base64),input.mime),digest=createHash('sha256').update(data).digest('hex');
    return lockedUnikate(this.db,async tx=>{
      await auditActor(tx,actor);
      const row=await ownerRow(tx,actor,id,input.revision);
      if(row.rights_withdrawn_at)throw new ShowcaseError(409,'UNIKATE_RIGHTS_WITHDRAWN');
      const q=(await tx.query<{count:number;own:number;total:number;duplicate:boolean}>(`SELECT count(*) FILTER(WHERE listing_id=$1)::int AS count,
        COALESCE(sum(octet_length(data)) FILTER(WHERE owner_user_id=$2),0)::int AS own,
        COALESCE(sum(octet_length(data)),0)::int AS total,
        COALESCE(bool_or(listing_id=$1 AND digest=$3),false) AS duplicate FROM unikate_media`,[id,actor.userId,digest])).rows[0]!;
      if(q.duplicate)throw new ShowcaseError(409,'UNIKATE_MEDIA_DUPLICATE');
      if(q.count>=LISTING_MEDIA||q.own+data.length>OWNER_BYTES||q.total+data.length>GLOBAL_BYTES)throw new ShowcaseError(409,'UNIKATE_MEDIA_LIMIT');
      await auditActor(tx,actor,'media_changed');
      const result=(await tx.query<{id:string}>(`INSERT INTO unikate_media(listing_id,owner_user_id,mime,data,digest) VALUES($1,$2,$3,$4,$5) RETURNING id`,[id,actor.userId,input.mime,data,digest])).rows[0]!;
      return {id:result.id,revision:row.revision+1};
    });
  }
  async removeMedia(actor:Actor,id:string,mediaId:string,revision:number){
    requireOwner(actor);
    return lockedUnikate(this.db,async tx=>{
      await auditActor(tx,actor);
      const row=await ownerRow(tx,actor,id,revision);
      await auditActor(tx,actor,'media_changed');
      const deleted=await tx.query('DELETE FROM unikate_media WHERE id=$1 AND listing_id=$2 AND owner_user_id=$3 RETURNING id',[mediaId,id,actor.userId]);
      if(!deleted.rows.length)throw new ShowcaseError(404,'NOT_FOUND');
      return {deleted:true,revision:row.revision+1};
    });
  }
  async submit(actor:Actor,id:string,input:z.infer<typeof submitSchema>){
    const {revision,sellerKind}=input;
    requireOwner(actor);
    return lockedUnikate(this.db,async tx=>{
      await auditActor(tx,actor);
      const row=await ownerRow(tx,actor,id,revision);
      if(row.rights_withdrawn_at)throw new ShowcaseError(409,'UNIKATE_RIGHTS_WITHDRAWN');
      if(row.state!=='draft')throw new ShowcaseError(409,'UNIKATE_NOT_READY');
      await assertMedia(tx,id,actor.userId);
      await tx.query("UPDATE unikate_listings SET state='pending',revision=revision+1,rights_confirmed_at=now(),submitted_at=now(),updated_at=now(),seller_kind=$2,safety_confirmed_at=now(),safety_revision=revision+1 WHERE id=$1",[id,sellerKind]);
      return {state:'pending',revision:row.revision+1};
    });
  }
  async withdraw(actor:Actor,id:string,revision:number){
    requireOwner(actor);
    return lockedUnikate(this.db,async tx=>{
      await auditActor(tx,actor);
      const row=await ownerRow(tx,actor,id,revision);
      if(row.rights_withdrawn_at)return {state:'hidden',revision:row.revision};
      await tx.query("UPDATE unikate_listings SET state='hidden',revision=revision+1,rights_withdrawn_at=now(),reviewed_at=now(),review_reason='owner_withdrawn',updated_at=now() WHERE id=$1",[id]);
      return {state:'hidden',revision:row.revision+1};
    });
  }
  async review(actor:Actor,id:string,input:Review){
    requireAdmin(actor);
    if(input.approved?input.reason!=='reviewed':input.reason==='reviewed')throw new ShowcaseError(400,'VALIDATION_FAILED');
    return lockedUnikate(this.db,async tx=>{
      await auditActor(tx,actor);
      const row=(await tx.query<State>('SELECT revision,state,rights_withdrawn_at,safety_revision FROM unikate_listings WHERE id=$1 FOR UPDATE',[id])).rows[0];
      if(!row||row.state==='draft')throw new ShowcaseError(404,'NOT_FOUND');
      if(row.revision!==input.revision)throw new ShowcaseError(409,'UNIKATE_REVISION_CONFLICT');
      if(row.rights_withdrawn_at)throw new ShowcaseError(409,'UNIKATE_RIGHTS_WITHDRAWN');
      if(input.approved?row.state!=='pending':!['pending','approved'].includes(row.state))throw new ShowcaseError(409,'UNIKATE_NOT_READY');
      if(input.approved){if(row.safety_revision!==row.revision)throw new ShowcaseError(409,'UNIKATE_SAFETY_REQUIRED');await assertMedia(tx,id);}
      const state=input.approved?'approved':'hidden';
      await tx.query('UPDATE unikate_listings SET state=$2,revision=revision+1,reviewed_at=now(),review_reason=$3,updated_at=now() WHERE id=$1',[id,state,input.reason]);
      return {state,revision:row.revision+1};
    });
  }
  async reviewList(actor:Actor){
    requireAdmin(actor);
    const {rows}=await this.db.query<DraftRow>(`SELECT ${COLUMNS},${MEDIA_SUMMARY} FROM unikate_listings l WHERE state IN ('pending','approved','hidden') AND rights_withdrawn_at IS NULL ORDER BY updated_at DESC,id LIMIT 120`);
    return {listings:rows.map(safeDraft)};
  }
  async media(actor:Actor,id:string,revision:number){
    const row=(await this.db.query<{mime:string;data:Buffer}>(`SELECT m.mime,m.data FROM unikate_media m JOIN unikate_listings l ON l.id=m.listing_id AND l.owner_user_id=m.owner_user_id WHERE m.id=$2 AND ${MEDIA_ACCESS}`,[actor.userId,id,actor.role==='ADMIN',revision])).rows[0];
    if(!row)throw new ShowcaseError(404,'NOT_FOUND');return row;
  }
  async mediaAccess(actor:Actor,id:string,revision:number){
    const {rows}=await this.db.query(`SELECT 1 FROM unikate_media m JOIN unikate_listings l ON l.id=m.listing_id AND l.owner_user_id=m.owner_user_id WHERE m.id=$2 AND ${MEDIA_ACCESS}`,[actor.userId,id,actor.role==='ADMIN',revision]);
    if(!rows[0])throw new ShowcaseError(404,'NOT_FOUND');
  }
}
