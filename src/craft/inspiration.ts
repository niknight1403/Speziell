import type {DbExecutor} from '../billing/entitlementService.js';
import type {Actor} from '../marketplace/marketplaceService.js';
import {maskContacts} from '../monetization/rules.js';
import {ShowcaseError} from '../showcase/showcaseService.js';
import {containsUnsafeUnicodeControls} from '../text/safeText.js';

type Source={cardId:string;revision:number;moderationRevision:number;clientRequestId:string;intent:string;confirmed:true};
const requireCustomer=(actor:Actor)=>{if(actor.role!=='CUSTOMER')throw new ShowcaseError(403,'FORBIDDEN');};
export class CraftInspirationService{
  constructor(private readonly db:DbExecutor){}
  async create(actor:Actor,nicheId:string,source:Source){
    requireCustomer(actor);
    const intent=maskContacts(source.intent.trim()),cardId=source.cardId.toLowerCase(),clientRequestId=source.clientRequestId.toLowerCase();
    nicheId=nicheId.toLowerCase();
    if(!source.confirmed||!Number.isSafeInteger(source.revision)||source.revision<1||!Number.isSafeInteger(source.moderationRevision)||source.moderationRevision<1||intent.length<10||intent.length>500||containsUnsafeUnicodeControls(intent,true))throw new ShowcaseError(400,'VALIDATION_FAILED');
    // Do not create an inquiry without atomic provenance. Existing production
    // PostgreSQL executor supports this; no partial success on other executors.
    if(!this.db.transaction)throw new ShowcaseError(503,'CRAFT_INSPIRATION_UNAVAILABLE');
    return this.db.transaction(async tx=>{
      // Same lock as owner edit, review, delete and favorites; exact current
      // approval is checked before any inquiry/metadata is inserted.
      await tx.query('SELECT pg_advisory_xact_lock($1)',[1851716080]);
      const existing=(await tx.query<{id:string;niche_id:string;original_card_id:string;source_revision:number;source_moderation_revision:number|null;source_intent:string;revoked_at:string|null}>(`SELECT i.id,i.niche_id,o.original_card_id,o.source_revision,o.source_moderation_revision,o.source_intent,o.revoked_at
        FROM inquiry_craft_origins o JOIN inquiries i ON i.id=o.inquiry_id AND i.customer_id=o.customer_id WHERE o.customer_id=$1 AND o.client_request_id=$2`,[actor.userId,clientRequestId])).rows[0];
      if(existing){
        if(existing.revoked_at||existing.niche_id!==nicheId||existing.original_card_id!==cardId||existing.source_revision!==source.revision||existing.source_moderation_revision!==source.moderationRevision||existing.source_intent!==intent)throw new ShowcaseError(409,'CRAFT_INSPIRATION_CONFLICT');
        return {inquiryId:existing.id,replayed:true};
      }
      const card=(await tx.query<{category:string}>('SELECT category FROM craft_cards WHERE id=$1 AND revision=$2 AND moderation_revision=$3 AND status=\'approved\' AND rights_withdrawn_at IS NULL FOR SHARE',[cardId,source.revision,source.moderationRevision])).rows[0];
      if(!card)throw new ShowcaseError(409,'CRAFT_INSPIRATION_UNAVAILABLE');
      // Exactly the existing create flow: default SUBMITTED niche inquiry.
      // No match, contact grant, credits, payment or specialist ID is created.
      const row=(await tx.query<{id:string}>('INSERT INTO inquiries (customer_id,niche_id) SELECT $1::uuid,id FROM niches WHERE id=$2 AND is_active=TRUE RETURNING id',[actor.userId,nicheId])).rows[0];
      if(!row)throw new ShowcaseError(404,'NOT_FOUND');
      await tx.query(`INSERT INTO inquiry_craft_origins(inquiry_id,customer_id,client_request_id,original_card_id,card_id,source_revision,source_moderation_revision,source_category,source_intent)
        VALUES($1,$2,$3,$4,$4,$5,$6,$7,$8)`,[row.id,actor.userId,clientRequestId,cardId,source.revision,source.moderationRevision,card.category,intent]);
      return {inquiryId:row.id,replayed:false};
    });
  }
  async get(actor:Actor,id:string){
    requireCustomer(actor);
    const row=(await this.db.query<{has_origin:boolean;source_revision:number|null;source_category:string|null;source_intent:string|null;current_title:string|null}>(`SELECT (o.inquiry_id IS NOT NULL) AS has_origin,o.source_revision,o.source_category,o.source_intent,c.title AS current_title
      FROM inquiries i LEFT JOIN inquiry_craft_origins o ON o.inquiry_id=i.id AND o.customer_id=i.customer_id AND o.revoked_at IS NULL
      LEFT JOIN craft_cards c ON c.id=o.card_id AND c.revision=o.source_revision AND c.moderation_revision=o.source_moderation_revision AND c.status='approved' AND c.rights_withdrawn_at IS NULL
      WHERE i.id=$1 AND i.customer_id=$2`,[id,actor.userId])).rows[0];
    if(!row)throw new ShowcaseError(404,'NOT_FOUND');
    if(!row.has_origin)return {inspiration:null};
    // A withdrawn/edited/deleted source yields only the customer's own intent
    // and generic category/version, never its hidden title/media or owner.
    return {inspiration:{revision:row.source_revision,category:row.source_category,intent:row.source_intent,available:row.current_title!==null,title:row.current_title===null?null:maskContacts(row.current_title)}};
  }
  async remove(actor:Actor,id:string){
    requireCustomer(actor);
    if(!this.db.transaction)throw new ShowcaseError(503,'CRAFT_INSPIRATION_UNAVAILABLE');
    return this.db.transaction(async tx=>{
      await tx.query('SELECT pg_advisory_xact_lock($1)',[1851716080]);
      const row=await tx.query('SELECT id FROM inquiries WHERE id=$1 AND customer_id=$2',[id,actor.userId]);
      if(!row.rows[0])throw new ShowcaseError(404,'NOT_FOUND');
      await tx.query(`UPDATE inquiry_craft_origins SET revoked_at=now(),source_intent='',card_id=NULL WHERE inquiry_id=$1 AND customer_id=$2 AND revoked_at IS NULL`,[id,actor.userId]);
      return {removed:true};
    });
  }
}
