import {z} from 'zod';
import type {DbExecutor} from '../billing/entitlementService.js';
import type {Actor} from '../marketplace/marketplaceService.js';
import {ShowcaseError} from '../showcase/showcaseService.js';
import {maskContacts} from '../monetization/rules.js';
import {requireOwner,lockedUnikate,revisionSchema} from './drafts.js';
import {containsUnsafeUnicodeControls,safeText} from '../text/safeText.js';

export const inquirySchema=z.object({listingId:z.string().uuid(),revision:revisionSchema,clientRequestId:z.string().uuid(),message:safeText(10,600,true),confirmed:z.literal(true)}).strict();
export const contactSchema=z.object({granted:z.literal(true),name:safeText(0,80),email:z.string().trim().email().max(254).refine(v=>!containsUnsafeUnicodeControls(v)),phone:safeText(0,40).refine(v=>!v||/^[+\d ()/-]+$/.test(v)),confirmed:z.literal(true)}).strict();
type InquiryInput=z.infer<typeof inquirySchema>;
type ContactInput=z.infer<typeof contactSchema>;
type InquiryRow={id:string;buyer_user_id:string;seller_user_id:string;listing_id:string|null;original_listing_id:string;listing_revision:number;reference_price_cents:number;message:string;state:'open'|'withdrawn';created_at:Date;withdrawn_at:Date|null;contact_name:string|null;contact_email:string|null;contact_phone:string|null;contact_granted_at:Date|null;contact_revoked_at:Date|null;current_title:string|null;current_available:number|null};
const FIELDS="i.id,i.buyer_user_id,i.seller_user_id,i.listing_id,i.original_listing_id,i.listing_revision,i.reference_price_cents,i.message,i.state,i.created_at,i.withdrawn_at,i.contact_name,i.contact_email,i.contact_phone,i.contact_granted_at,i.contact_revoked_at,l.title AS current_title,l.quantity_available AS current_available";
const SOURCE="unikate_inquiries i LEFT JOIN unikate_listings l ON l.id=i.listing_id AND l.owner_user_id=i.seller_user_id AND l.state='approved' AND l.revision=i.listing_revision";
function output(row:InquiryRow,actor:Actor){
  const direction=row.buyer_user_id===actor.userId?'buyer':'seller';
  const listingAvailable=row.current_title!==null&&Number(row.current_available)>0;
  const granted=!!row.contact_granted_at&&!row.contact_revoked_at&&row.state==='open'&&listingAvailable;
  return {id:row.id,direction,listingId:row.current_title===null?null:row.listing_id,listingTitle:row.current_title,listingRevision:row.listing_revision,
    referencePriceCents:row.reference_price_cents,message:row.message,state:row.state,createdAt:row.created_at,withdrawnAt:row.withdrawn_at,
    listingAvailable,contactGranted:granted,contact:granted?{name:row.contact_name,email:row.contact_email,phone:row.contact_phone}:null,
    contactRevoked:!!row.contact_revoked_at};
}
async function lookup(db:DbExecutor,id:string,actor:Actor){
  const r=(await db.query<InquiryRow>(`SELECT ${FIELDS} FROM ${SOURCE} WHERE i.id=$1 AND (i.buyer_user_id=$2 OR i.seller_user_id=$2)`,[id,actor.userId])).rows[0];
  if(!r)throw new ShowcaseError(404,'NOT_FOUND');return r;
}
export class UnikateInquiryService{
  constructor(private readonly db:DbExecutor){}
  async create(actor:Actor,input:InquiryInput){
    requireOwner(actor);
    const message=maskContacts(input.message.trim()),listingId=input.listingId.toLowerCase(),clientRequestId=input.clientRequestId.toLowerCase();
    if(message.length<10||message.length>600||containsUnsafeUnicodeControls(message,true))throw new ShowcaseError(400,'VALIDATION_FAILED');
    return lockedUnikate(this.db,async tx=>{
      const old=(await tx.query<{id:string;original_listing_id:string;listing_revision:number;message:string;state:string}>('SELECT id,original_listing_id,listing_revision,message,state FROM unikate_inquiries WHERE buyer_user_id=$1 AND client_request_id=$2',[actor.userId,clientRequestId])).rows[0];
      if(old){if(old.original_listing_id!==listingId||old.listing_revision!==input.revision||old.message!==message||old.state!=='open')throw new ShowcaseError(409,'UNIKATE_INQUIRY_CONFLICT');return {inquiry:output(await lookup(tx,old.id,actor),actor),replayed:true};}
      const listing=(await tx.query<{owner_user_id:string;price_cents:number;quantity_available:number}>("SELECT owner_user_id,price_cents,quantity_available FROM unikate_listings WHERE id=$1 AND state='approved' AND revision=$2 FOR SHARE",[listingId,input.revision])).rows[0];
      if(!listing||listing.quantity_available===0)throw new ShowcaseError(409,'UNIKATE_UNAVAILABLE');
      if(listing.owner_user_id===actor.userId)throw new ShowcaseError(403,'FORBIDDEN');
      const q=(await tx.query<{own:number;seller:number;total:number;duplicate:boolean}>(`SELECT count(*) FILTER(WHERE buyer_user_id=$1)::int AS own,count(*) FILTER(WHERE seller_user_id=$2)::int AS seller,count(*)::int AS total,
        COALESCE(bool_or(buyer_user_id=$1 AND original_listing_id=$3 AND listing_revision=$4 AND state='open'),false) AS duplicate FROM unikate_inquiries`,[actor.userId,listing.owner_user_id,listingId,input.revision])).rows[0]!;
      if(q.duplicate)throw new ShowcaseError(409,'UNIKATE_INQUIRY_CONFLICT');
      if(q.own>=30||q.seller>=90||q.total>=300)throw new ShowcaseError(409,'UNIKATE_INQUIRY_LIMIT');
      const row=(await tx.query<{id:string}>(`INSERT INTO unikate_inquiries(buyer_user_id,seller_user_id,listing_id,original_listing_id,listing_revision,reference_price_cents,client_request_id,message)
        VALUES($1,$2,$3,$3,$4,$5,$6,$7) RETURNING id`,[actor.userId,listing.owner_user_id,listingId,input.revision,listing.price_cents,clientRequestId,message])).rows[0]!;
      return {inquiry:output(await lookup(tx,row.id,actor),actor),replayed:false};
    });
  }
  async list(actor:Actor){
    requireOwner(actor);
    const {rows}=await this.db.query<InquiryRow>(`SELECT ${FIELDS} FROM ${SOURCE} WHERE i.buyer_user_id=$1 OR i.seller_user_id=$1 ORDER BY i.created_at DESC,i.id LIMIT 120`,[actor.userId]);
    return {inquiries:rows.map(row=>output(row,actor))};
  }
  async get(actor:Actor,id:string){requireOwner(actor);return {inquiry:output(await lookup(this.db,id,actor),actor)};}
  async grant(actor:Actor,id:string,input:ContactInput){
    requireOwner(actor);
    if([input.name,input.email,input.phone].some(value=>containsUnsafeUnicodeControls(value)))throw new ShowcaseError(400,'VALIDATION_FAILED');
    return lockedUnikate(this.db,async tx=>{
      const row=await lookup(tx,id,actor);
      if(row.buyer_user_id!==actor.userId)throw new ShowcaseError(403,'FORBIDDEN');
      if(row.state!=='open'||row.current_title===null||Number(row.current_available)<=0)throw new ShowcaseError(409,'UNIKATE_UNAVAILABLE');
      if(row.contact_granted_at&&!row.contact_revoked_at&&row.contact_name===(input.name||null)&&row.contact_email===input.email&&row.contact_phone===(input.phone||null))return {granted:true};
      await tx.query(`UPDATE unikate_inquiries SET contact_name=$3,contact_email=$4,contact_phone=$5,contact_granted_at=now(),contact_revoked_at=NULL WHERE id=$1 AND buyer_user_id=$2`,[id,actor.userId,input.name||null,input.email,input.phone||null]);
      return {granted:true};
    });
  }
  async revoke(actor:Actor,id:string){
    requireOwner(actor);
    return lockedUnikate(this.db,async tx=>{
      const row=await lookup(tx,id,actor);if(row.buyer_user_id!==actor.userId)throw new ShowcaseError(403,'FORBIDDEN');
      await tx.query(`UPDATE unikate_inquiries SET contact_name=NULL,contact_email=NULL,contact_phone=NULL,contact_revoked_at=now() WHERE id=$1 AND buyer_user_id=$2 AND contact_granted_at IS NOT NULL AND contact_revoked_at IS NULL`,[id,actor.userId]);
      return {granted:false};
    });
  }
  async withdraw(actor:Actor,id:string){
    requireOwner(actor);
    return lockedUnikate(this.db,async tx=>{
      const row=await lookup(tx,id,actor);if(row.buyer_user_id!==actor.userId)throw new ShowcaseError(403,'FORBIDDEN');
      if(row.state==='open')await tx.query(`UPDATE unikate_inquiries SET state='withdrawn',withdrawn_at=now(),contact_name=NULL,contact_email=NULL,contact_phone=NULL,
         contact_revoked_at=CASE WHEN contact_granted_at IS NOT NULL AND contact_revoked_at IS NULL THEN now() ELSE contact_revoked_at END WHERE id=$1 AND buyer_user_id=$2`,[id,actor.userId]);
      return {withdrawn:true};
    });
  }
}
