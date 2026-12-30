import {createHash} from 'node:crypto';
import {inTransaction, type DbExecutor} from '../billing/entitlementService.js';
import type {Actor} from '../marketplace/marketplaceService.js';
import {ShowcaseError} from '../showcase/showcaseService.js';
import {maskContacts} from '../monetization/rules.js';
import {cleanCraftMedia,decodeMedia} from './media.js';
import {discovery,cursorPage,type DiscoveryInput,type CursorRow} from './discovery.js';
import {cursorTime} from '../db/cursor.js';
import {safeCard} from './profiles.js';
import {moderationActor,checkReason,type ReviewReason} from './moderation.js';
import {containsUnsafeUnicodeControls} from '../text/safeText.js';

export const categories = ['besondere-boeden','fugenlos-stein-marmor','led-licht','wasser-glas','bewegliche-boeden','eigene-innovation'] as const;
export type Category = typeof categories[number];
interface Details { category:Category; title:string; description:string; materials?:string; technique?:string; applications?:string; rights:true }
interface Input extends Details { mime:'image/jpeg'|'video/mp4'; base64:string }
function cleanDetails(input:Details){
  if(!input.rights)throw new ShowcaseError(400,'VALIDATION_FAILED');
  const title=maskContacts(input.title.trim()),description=maskContacts(input.description.trim());
  const normalize=(text:string|undefined,max:number)=>{
    const value=(text??'').trim();
    if(containsUnsafeUnicodeControls(value))throw new ShowcaseError(400,'VALIDATION_FAILED');
    const cleaned=maskContacts(value);if(cleaned.length>max)throw new ShowcaseError(400,'VALIDATION_FAILED');return cleaned;
  };
  if(title.length<3||title.length>100||description.length<15||description.length>1200)throw new ShowcaseError(400,'VALIDATION_FAILED');
  return {category:input.category,title,description,materials:normalize(input.materials,200),technique:normalize(input.technique,240),applications:normalize(input.applications,320)};
}
const OWN = 'sp.user_id=$1';
const COLS = 'c.id,c.category,c.title,c.description,c.materials,c.technique,c.applications,c.revision,c.mime,c.status,c.submitted_at,sp.company_name,sp.id AS profile_id';
const SOURCE = 'craft_cards c JOIN specialist_profiles sp ON sp.id=c.specialist_id';
export const GLOBAL_BYTES = 24 * 1024 * 1024;
export const USER_BYTES = 8 * 1024 * 1024;
export class CraftService {
  constructor(private readonly db:DbExecutor){}
  async list(actor:Actor,scope:'feed'|'own'|'review',input:DiscoveryInput={}) {
    if(scope==='review' && actor.role!=='ADMIN' || scope==='own' && actor.role!=='SPECIALIST') throw new ShowcaseError(403,'FORBIDDEN');
    const page=discovery(scope,input,'cards');
    // Own/admin inventories are bounded by existing quotas. Search and
    // cursors never broaden their scopes, or grant access to hidden cards.
    if(scope!=='feed'){
      const where=scope==='own'?OWN:'TRUE';
      const {rows}=await this.db.query<Record<string,unknown>>(`SELECT ${COLS},c.moderation_revision,c.rights_withdrawn_at FROM ${SOURCE} WHERE ($1::uuid IS NOT NULL) AND ${where} AND ($2::text IS NULL OR c.category=$2) ORDER BY c.submitted_at DESC,c.id LIMIT 60`,[actor.userId,page.category]);
      return {cards:rows.map(safeCard),nextCursor:null};
    }
    const {rows}=await this.db.query<CursorRow>(`SELECT ${COLS},c.moderation_revision,${cursorTime('c.submitted_at')} AS cursor_at FROM ${SOURCE}
      WHERE ($1::uuid IS NOT NULL) AND c.status='approved' AND ($2::text IS NULL OR c.category=$2) AND ($7::uuid IS NULL OR c.specialist_id=$7)
      AND NOT EXISTS (SELECT 1 FROM unnest($3::text[]) AS q(term) WHERE strpos(lower(concat_ws(' ',c.title,c.description,c.materials,c.technique,c.applications,c.category)),lower(q.term))=0)
      AND ($4::timestamptz IS NULL OR c.submitted_at<$4::timestamptz OR (c.submitted_at=$4::timestamptz AND c.id>$5::uuid))
      ORDER BY c.submitted_at DESC,c.id LIMIT $6`,[actor.userId,page.category,page.terms,page.time,page.id,page.limit+1,page.specialist]);
    const result=cursorPage(rows,page);return {cards:result.items.map(safeCard),nextCursor:result.nextCursor};
  }
  async create(actor:Actor,input:Input) {
    if(actor.role!=='SPECIALIST')throw new ShowcaseError(403,'FORBIDDEN');
    const owner=await this.db.query<{id:string}>('SELECT id FROM specialist_profiles WHERE user_id=$1',[actor.userId]);
    const id=owner.rows[0]?.id;
    if(!id)throw new ShowcaseError(409,'PROFILE_MISSING');
    const {category,title,description,materials,technique,applications}=cleanDetails(input);
    const usageSql=`SELECT COALESCE(sum(octet_length(data)) FILTER(WHERE specialist_id=$1),0)::int AS own, COALESCE(sum(octet_length(data)),0)::int AS total,count(*) FILTER(WHERE specialist_id=$1)::int AS count,count(*)::int AS all_count FROM craft_cards`;
    type Usage={own:number;total:number;count:number;all_count:number};
    const checkUsage=(u:Usage,bytes:number)=>{if(u.count>=8||u.all_count>=60||u.own+bytes>USER_BYTES||u.total+bytes>GLOBAL_BYTES)throw new ShowcaseError(409,'CRAFT_LIMIT');};
    checkUsage((await this.db.query<Usage>(usageSql,[id])).rows[0]!,1);
    const data=await cleanCraftMedia(decodeMedia(input.base64),input.mime);
    const digest=createHash('sha256').update(data).digest('hex');
    return inTransaction(this.db,async tx=>{
      // Single global transaction lock bounds storage even across concurrent processes.
      await tx.query('SELECT pg_advisory_xact_lock($1)',[1851716080]);
      await moderationActor(tx,actor,'submitted');
      const same=await tx.query<{id:string}>('SELECT id FROM craft_cards WHERE specialist_id=$1 AND digest=$2',[id,digest]);
      if(same.rows[0])throw new ShowcaseError(409,'CRAFT_DUPLICATE');
      checkUsage((await tx.query<Usage>(usageSql,[id])).rows[0]!,data.length);
      const saved=await tx.query<{id:string}>(`INSERT INTO craft_cards(specialist_id,owner_user_id,category,title,description,mime,data,digest,materials,technique,applications) SELECT id,user_id,$3,$4,$5,$6,$7,$8,$9,$10,$11 FROM specialist_profiles WHERE id=$1 AND user_id=$2 RETURNING id`,[id,actor.userId,category,title,description,input.mime,data,digest,materials,technique,applications]);
      if(!saved.rows[0])throw new ShowcaseError(404,'NOT_FOUND');
      return {id:saved.rows[0].id,status:'pending',revision:1,moderationRevision:1};
    });
  }
  async edit(actor:Actor,id:string,input:Details&{revision:number;moderationRevision:number}) {
    if(actor.role!=='SPECIALIST')throw new ShowcaseError(403,'FORBIDDEN');
    const {category,title,description,materials,technique,applications}=cleanDetails(input);
    return inTransaction(this.db,async tx=>{
      await tx.query('SELECT pg_advisory_xact_lock($1)',[1851716080]);
      await moderationActor(tx,actor,'edited');
      const current=(await tx.query<{revision:number;moderation_revision:number}>(`SELECT c.revision,c.moderation_revision FROM ${SOURCE} WHERE c.id=$2 AND ${OWN} FOR UPDATE OF c`,[actor.userId,id])).rows[0];
      if(!current)throw new ShowcaseError(404,'NOT_FOUND');
      if(current.revision!==input.revision||current.moderation_revision!==input.moderationRevision)throw new ShowcaseError(409,'CRAFT_REVISION_CONFLICT');
      // Same media/digest and ownership. Any new description must be reviewed
      // again; the S32 trigger infers collection withdrawal from status change.
      const row=(await tx.query<{revision:number;moderation_revision:number}>(`UPDATE craft_cards SET category=$2,title=$3,description=$4,materials=$5,technique=$6,applications=$7,
        revision=revision+1,status='pending',reviewed_at=NULL,rights_confirmed_at=now(),rights_withdrawn_at=NULL WHERE id=$1 RETURNING revision,moderation_revision`,[id,category,title,description,materials,technique,applications])).rows[0]!;
      return {id,status:'pending',revision:row.revision,moderationRevision:row.moderation_revision};
    });
  }
  async media(actor:Actor,id:string,revision:number,respond:(file:{mime:string;data:Buffer})=>Promise<void>){
    return inTransaction(this.db,async tx=>{
      // Keep the exact visible revision stable until Fastify finishes or closes
      // the HTTP response; edits and moderation need an incompatible row lock.
      const {rows}=await tx.query<{mime:string;data:Buffer}>(`SELECT c.mime,c.data FROM ${SOURCE} WHERE c.id=$2 AND (${OWN} OR $3::boolean OR c.status='approved') AND c.revision=$4 FOR SHARE OF c`,[actor.userId,id,actor.role==='ADMIN',revision]);
      if(!rows[0])throw new ShowcaseError(404,'NOT_FOUND');
      await respond(rows[0]);
    });
  }
  async mediaAccess(actor:Actor,id:string,revision:number,respond:()=>Promise<void>){
    return inTransaction(this.db,async tx=>{
      // HEAD holds the same revision lock but never selects or transfers bytes.
      const {rows}=await tx.query(`SELECT 1 FROM ${SOURCE} WHERE c.id=$2 AND (${OWN} OR $3::boolean OR c.status='approved') AND c.revision=$4 FOR SHARE OF c`,[actor.userId,id,actor.role==='ADMIN',revision]);
      if(!rows[0])throw new ShowcaseError(404,'NOT_FOUND');
      await respond();
    });
  }
  async review(actor:Actor,id:string,approved:boolean,revision:number,moderationRevision:number,reason:ReviewReason) {
    if(actor.role!=='ADMIN')throw new ShowcaseError(403,'FORBIDDEN');
    checkReason(approved,reason);
    return inTransaction(this.db,async tx=>{
      await tx.query('SELECT pg_advisory_xact_lock($1)',[1851716080]);
      const card=(await tx.query<{revision:number;moderation_revision:number;status:string;rights_withdrawn_at:Date|null}>('SELECT revision,moderation_revision,status,rights_withdrawn_at FROM craft_cards WHERE id=$1 FOR UPDATE',[id])).rows[0];
      if(!card)throw new ShowcaseError(404,'NOT_FOUND');
      if(card.revision!==revision||card.moderation_revision!==moderationRevision)throw new ShowcaseError(409,'CRAFT_REVISION_CONFLICT');
      if(approved&&card.rights_withdrawn_at)throw new ShowcaseError(409,'CRAFT_RIGHTS_WITHDRAWN');
      const status=approved?'approved':'hidden';
      await moderationActor(tx,actor,reason);
      if(card.status!==status)await tx.query('UPDATE craft_cards SET status=$2,reviewed_at=now() WHERE id=$1',[id,status]);
      return {reviewed:true,revision,moderationRevision:card.moderation_revision+(card.status===status?0:1)};
    });
  }
  async withdraw(actor:Actor,id:string,moderationRevision:number){
    if(actor.role!=='SPECIALIST')throw new ShowcaseError(403,'FORBIDDEN');
    return inTransaction(this.db,async tx=>{
      await tx.query('SELECT pg_advisory_xact_lock($1)',[1851716080]);
      const card=(await tx.query<{moderation_revision:number;rights_withdrawn_at:Date|null}>(`SELECT c.moderation_revision,c.rights_withdrawn_at FROM ${SOURCE} WHERE c.id=$2 AND ${OWN} FOR UPDATE OF c`,[actor.userId,id])).rows[0];
      if(!card)throw new ShowcaseError(404,'NOT_FOUND');
      if(card.moderation_revision!==moderationRevision)throw new ShowcaseError(409,'CRAFT_REVISION_CONFLICT');
      await moderationActor(tx,actor,'owner_withdrawn');
      if(!card.rights_withdrawn_at)await tx.query("UPDATE craft_cards SET status='hidden',reviewed_at=now(),rights_withdrawn_at=now() WHERE id=$1",[id]);
      return {withdrawn:true};
    });
  }
  async remove(actor:Actor,id:string) {
    if(actor.role!=='SPECIALIST' && actor.role!=='ADMIN')throw new ShowcaseError(403,'FORBIDDEN');
    return inTransaction(this.db,async tx=>{
      await tx.query('SELECT pg_advisory_xact_lock($1)',[1851716080]);
      await moderationActor(tx,actor,'deleted');
      const {rows}=await tx.query(`DELETE FROM craft_cards c USING specialist_profiles sp WHERE c.specialist_id=sp.id AND c.id=$2 AND (${OWN} OR $3::boolean) RETURNING c.id`,[actor.userId,id,actor.role==='ADMIN']);
      if(!rows[0])throw new ShowcaseError(404,'NOT_FOUND');return {deleted:true};
    });
  }
}
