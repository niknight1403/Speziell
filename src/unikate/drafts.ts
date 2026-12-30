import {z} from 'zod';
import type {DbExecutor} from '../billing/entitlementService.js';
import type {Actor} from '../marketplace/marketplaceService.js';
import {maskContacts} from '../monetization/rules.js';
import {ShowcaseError} from '../showcase/showcaseService.js';

export const unikateCategories=['tische','moebel','leuchten','deko-kunst','keramik-glas','schmuck-textil','garten','sonstiges'] as const;
const mm=z.number().int().min(1).max(10000);
export const draftDetailsSchema=z.object({
  category:z.enum(unikateCategories),title:z.string().trim().min(3).max(100),
  description:z.string().trim().min(15).max(1200),materials:z.string().trim().min(2).max(180),
  dimensions:z.object({widthMm:mm,heightMm:mm,depthMm:mm}).strict().nullable(),
  priceCents:z.number().int().min(1).max(9999999),pieceKind:z.enum(['unique','series']),
  quantityTotal:z.number().int().min(1).max(10),quantityAvailable:z.number().int().min(0).max(10),
  pickup:z.boolean(),shipping:z.boolean(),rights:z.literal(true),
}).strict();
export const revisionSchema=z.number().int().min(1).max(2147483647);
export const createDraftSchema=draftDetailsSchema.extend({clientRequestId:z.string().uuid()}).strict();
export const editDraftSchema=draftDetailsSchema.extend({revision:revisionSchema}).strict();
type DraftDetails=z.infer<typeof draftDetailsSchema>;
type CreateDraft=z.infer<typeof createDraftSchema>;
type EditDraft=z.infer<typeof editDraftSchema>;
export const UNIKATE_LOCK=1851716090;
export const OWNER_DRAFT_LIMIT=12,GLOBAL_DRAFT_LIMIT=120,OWNER_RECEIPT_LIMIT=60,GLOBAL_RECEIPT_LIMIT=1200;
export const COLUMNS='id,category,title,description,materials,width_mm,height_mm,depth_mm,price_cents,piece_kind,quantity_total,quantity_available,pickup,shipping,state,revision,rights_confirmed_at,created_at,updated_at,submitted_at,reviewed_at,review_reason,rights_withdrawn_at,seller_kind,safety_confirmed_at,safety_revision';
export type DraftRow={
  id:string;category:DraftDetails['category'];title:string;description:string;materials:string;
  width_mm:number|null;height_mm:number|null;depth_mm:number|null;price_cents:number;
  piece_kind:DraftDetails['pieceKind'];quantity_total:number;quantity_available:number;pickup:boolean;shipping:boolean;
  state:'draft'|'pending'|'approved'|'hidden';revision:number;rights_confirmed_at:Date;created_at:Date;updated_at:Date;submitted_at:Date|null;reviewed_at:Date|null;review_reason:string|null;rights_withdrawn_at:Date|null;seller_kind:'private'|'business'|null;safety_confirmed_at:Date|null;safety_revision:number|null;media?:{id:string;mime:'image/jpeg'|'video/mp4';bytes:number;createdAt:Date}[];
};
export function safeDraft(row:DraftRow){
  return {id:row.id,category:row.category,title:row.title,description:row.description,materials:row.materials,
    dimensions:row.width_mm===null?null:{widthMm:row.width_mm,heightMm:row.height_mm!,depthMm:row.depth_mm!},priceCents:row.price_cents,
    pieceKind:row.piece_kind,quantityTotal:row.quantity_total,quantityAvailable:row.quantity_available,pickup:row.pickup,shipping:row.shipping,
    state:row.state,revision:row.revision,rightsConfirmedAt:row.rights_confirmed_at,createdAt:row.created_at,updatedAt:row.updated_at,submittedAt:row.submitted_at,reviewedAt:row.reviewed_at,reviewReason:row.review_reason,rightsWithdrawnAt:row.rights_withdrawn_at,sellerKind:row.seller_kind,safetyConfirmedAt:row.safety_confirmed_at,safetyRevision:row.safety_revision,media:row.media??[]};
}
export function requireOwner(actor:Actor){if(actor.role!=='CUSTOMER'&&actor.role!=='SPECIALIST')throw new ShowcaseError(403,'FORBIDDEN');}
function cleanText(text:string,min:number,max:number,multi=false){
  const value=text.trim();
  if((multi?/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/:/[\u0000-\u001f\u007f]/).test(value))throw new ShowcaseError(400,'VALIDATION_FAILED');
  const masked=maskContacts(value);
  if(masked.length<min||masked.length>max)throw new ShowcaseError(400,'VALIDATION_FAILED');
  return masked;
}
export function normalizeDraft(input:DraftDetails){
  const parsed=draftDetailsSchema.safeParse(input);
  if(!parsed.success)throw new ShowcaseError(400,'VALIDATION_FAILED');
  const d=parsed.data;
  if((d.pieceKind==='unique'?d.quantityTotal!==1:d.quantityTotal<2)||d.quantityAvailable>d.quantityTotal||!d.pickup&&!d.shipping)throw new ShowcaseError(400,'VALIDATION_FAILED');
  return {category:d.category,title:cleanText(d.title,3,100),description:cleanText(d.description,15,1200,true),materials:cleanText(d.materials,2,180),
    dimensions:d.dimensions,priceCents:d.priceCents,pieceKind:d.pieceKind,quantityTotal:d.quantityTotal,quantityAvailable:d.quantityAvailable,pickup:d.pickup,shipping:d.shipping,rights:true as const};
}
function values(d:DraftDetails){return [d.category,d.title,d.description,d.materials,d.dimensions?.widthMm??null,d.dimensions?.heightMm??null,d.dimensions?.depthMm??null,d.priceCents,d.pieceKind,d.quantityTotal,d.quantityAvailable,d.pickup,d.shipping];}
function matches(row:DraftRow,d:DraftDetails){
  const {category,title,description,materials,dimensions,priceCents,pieceKind,quantityTotal,quantityAvailable,pickup,shipping}=safeDraft(row);
  return JSON.stringify([category,title,description,materials,dimensions?.widthMm??null,dimensions?.heightMm??null,dimensions?.depthMm??null,priceCents,pieceKind,quantityTotal,quantityAvailable,pickup,shipping])===JSON.stringify(values(d));
}
export const MEDIA_SUMMARY="(SELECT COALESCE(jsonb_agg(jsonb_build_object('id',m.id,'mime',m.mime,'bytes',octet_length(m.data),'createdAt',m.created_at) ORDER BY m.created_at,m.id),'[]'::jsonb) FROM unikate_media m WHERE m.listing_id=l.id AND m.owner_user_id=l.owner_user_id) AS media";
export async function lockedUnikate<T>(db:DbExecutor,work:(tx:DbExecutor)=>Promise<T>){
  if(!db.transaction)throw new ShowcaseError(503,'UNIKATE_UNAVAILABLE');
  return db.transaction(async tx=>{await tx.query('SELECT pg_advisory_xact_lock($1)',[UNIKATE_LOCK]);return work(tx);});
}
export async function auditActor(tx:DbExecutor,actor:Actor,event=''){await tx.query("SELECT set_config('speziell.unikate_actor',$1,true),set_config('speziell.unikate_event',$2,true)",[actor.role,event]);}
export class UnikateDraftService{
  constructor(private readonly db:DbExecutor){}
  private locked<T>(work:(tx:DbExecutor)=>Promise<T>){return lockedUnikate(this.db,work);}
  async list(actor:Actor){
    requireOwner(actor);
    const {rows}=await this.db.query<DraftRow>(`SELECT ${COLUMNS},${MEDIA_SUMMARY} FROM unikate_listings l WHERE owner_user_id=$1 ORDER BY updated_at DESC,id LIMIT $2`,[actor.userId,OWNER_DRAFT_LIMIT]);
    return {drafts:rows.map(safeDraft),limit:OWNER_DRAFT_LIMIT};
  }
  async get(actor:Actor,id:string){
    requireOwner(actor);
    const {rows}=await this.db.query<DraftRow>(`SELECT ${COLUMNS},${MEDIA_SUMMARY} FROM unikate_listings l WHERE id=$1 AND owner_user_id=$2`,[id,actor.userId]);
    if(!rows[0])throw new ShowcaseError(404,'NOT_FOUND');return {draft:safeDraft(rows[0])};
  }
  async create(actor:Actor,input:CreateDraft){
    requireOwner(actor);
    const {clientRequestId,...details}=input,d=normalizeDraft(details);
    return this.locked(async tx=>{
      await auditActor(tx,actor);
      const receipt=(await tx.query<{listing_id:string}>('SELECT listing_id FROM unikate_create_receipts WHERE owner_user_id=$1 AND request_id=$2',[actor.userId,clientRequestId])).rows[0];
      if(receipt){
        const row=(await tx.query<DraftRow>(`SELECT ${COLUMNS},${MEDIA_SUMMARY} FROM unikate_listings l WHERE id=$1 AND owner_user_id=$2`,[receipt.listing_id,actor.userId])).rows[0];
        if(!row||!matches(row,d))throw new ShowcaseError(409,'UNIKATE_REQUEST_CONFLICT');
        return {draft:safeDraft(row),replayed:true};
      }
      const q=(await tx.query<{own:number;total:number;own_receipts:number;total_receipts:number}>(`SELECT
         (SELECT count(*)::int FROM unikate_listings WHERE owner_user_id=$1) AS own,
         (SELECT count(*)::int FROM unikate_listings) AS total,
         (SELECT count(*)::int FROM unikate_create_receipts WHERE owner_user_id=$1) AS own_receipts,
         (SELECT count(*)::int FROM unikate_create_receipts) AS total_receipts`,[actor.userId])).rows[0]!;
      if(q.own>=OWNER_DRAFT_LIMIT||q.total>=GLOBAL_DRAFT_LIMIT||q.own_receipts>=OWNER_RECEIPT_LIMIT||q.total_receipts>=GLOBAL_RECEIPT_LIMIT)throw new ShowcaseError(409,'UNIKATE_LIMIT');
      const row=(await tx.query<DraftRow>(`INSERT INTO unikate_listings(owner_user_id,category,title,description,materials,width_mm,height_mm,depth_mm,price_cents,piece_kind,quantity_total,quantity_available,pickup,shipping)
        SELECT id,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14 FROM users WHERE id=$1 AND role IN ('CUSTOMER','SPECIALIST') RETURNING ${COLUMNS}`,[actor.userId,...values(d)])).rows[0];
      if(!row)throw new ShowcaseError(403,'FORBIDDEN');
      await tx.query('INSERT INTO unikate_create_receipts(owner_user_id,request_id,listing_id) VALUES($1,$2,$3)',[actor.userId,clientRequestId,row.id]);
      await tx.query('INSERT INTO unikate_seller_profiles(owner_user_id) VALUES($1) ON CONFLICT(owner_user_id) DO NOTHING',[actor.userId]);
      return {draft:safeDraft(row),replayed:false};
    });
  }
  async edit(actor:Actor,id:string,input:EditDraft){
    requireOwner(actor);const {revision,...details}=input,d=normalizeDraft(details);
    return this.locked(async tx=>{
      await auditActor(tx,actor);
      const row=(await tx.query<{revision:number}>('SELECT revision FROM unikate_listings WHERE id=$1 AND owner_user_id=$2 FOR UPDATE',[id,actor.userId])).rows[0];
      if(!row)throw new ShowcaseError(404,'NOT_FOUND');
      if(row.revision!==revision)throw new ShowcaseError(409,'UNIKATE_REVISION_CONFLICT');
      const updated=(await tx.query<DraftRow>(`UPDATE unikate_listings SET category=$3,title=$4,description=$5,materials=$6,width_mm=$7,height_mm=$8,depth_mm=$9,price_cents=$10,piece_kind=$11,quantity_total=$12,quantity_available=$13,pickup=$14,shipping=$15,revision=revision+1,rights_confirmed_at=now(),updated_at=now(),state='draft',submitted_at=NULL,reviewed_at=NULL,review_reason=NULL,rights_withdrawn_at=NULL WHERE id=$1 AND owner_user_id=$2 RETURNING ${COLUMNS}`,[id,actor.userId,...values(d)])).rows[0]!;
      return {draft:safeDraft(updated)};
    });
  }
  async remove(actor:Actor,id:string,revision:number){
    requireOwner(actor);
    return this.locked(async tx=>{
      await auditActor(tx,actor);
      const row=(await tx.query<{revision:number}>('SELECT revision FROM unikate_listings WHERE id=$1 AND owner_user_id=$2 FOR UPDATE',[id,actor.userId])).rows[0];
      if(!row)throw new ShowcaseError(404,'NOT_FOUND');
      if(row.revision!==revision)throw new ShowcaseError(409,'UNIKATE_REVISION_CONFLICT');
      await tx.query('DELETE FROM unikate_listings WHERE id=$1 AND owner_user_id=$2',[id,actor.userId]);
      return {deleted:true};
    });
  }
}
