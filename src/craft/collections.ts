import {inTransaction,type DbExecutor} from '../billing/entitlementService.js';
import type {Actor} from '../marketplace/marketplaceService.js';
import {maskContacts} from '../monetization/rules.js';
import {ShowcaseError} from '../showcase/showcaseService.js';
import {discovery,cursorPage,type DiscoveryInput,type CursorRow} from './discovery.js';
import {cursorTime} from '../db/cursor.js';
import {safeCollection} from './profiles.js';
import {moderationActor,checkReason,type ReviewReason} from './moderation.js';
const canModerate=(actor:Actor)=>{if(actor.role!=='ADMIN')throw new ShowcaseError(403,'FORBIDDEN');};
const complete='count(c.id)=g.expected_count AND COALESCE(bool_and(c.status=\'approved\'),false)';
const source=`craft_collections g JOIN specialist_profiles sp ON sp.id=g.specialist_id
 LEFT JOIN craft_collection_items i ON i.collection_id=g.id AND i.specialist_id=g.specialist_id
 LEFT JOIN craft_cards c ON c.id=i.card_id AND c.specialist_id=g.specialist_id`;
export class CraftCollectionService{
  constructor(private readonly db:DbExecutor){}
  async list(actor:Actor,scope:'feed'|'own'|'review',input:DiscoveryInput={}){
    if(scope==='review')canModerate(actor);
    if(scope==='own'&&actor.role!=='SPECIALIST')throw new ShowcaseError(403,'FORBIDDEN');
    const page=discovery(scope,input,'collections');
    const fields=`g.id,g.title,g.description,g.expected_count,g.status,g.submitted_at,sp.company_name,g.specialist_id AS profile_id,
       (${complete}) AS members_ready,
       COALESCE(jsonb_agg(jsonb_build_object('id',c.id,'title',c.title,'description',c.description,'materials',c.materials,'technique',c.technique,'applications',c.applications,'revision',c.revision,'category',c.category,'mime',c.mime,'status',c.status,'company_name',sp.company_name,'profile_id',sp.id) ORDER BY i.position) FILTER(WHERE c.id IS NOT NULL),'[]'::jsonb) AS members`;
    if(scope!=='feed'){
      if(input.category!==undefined)throw new ShowcaseError(400,'VALIDATION_FAILED');
      const where=scope==='own'?'sp.user_id=$1':'TRUE';
      const {rows}=await this.db.query<Record<string,unknown>>(`SELECT ${fields},g.revision,g.rights_withdrawn_at FROM ${source} WHERE ($1::uuid IS NOT NULL) AND ${where} GROUP BY g.id,sp.company_name ORDER BY g.submitted_at DESC,g.id LIMIT 60`,[actor.userId]);
      return {collections:rows.map(safeCollection),nextCursor:null};
    }
    // First prove the whole exact collection is approved. Only then search
    // member metadata. An unpublished member cannot influence an internal feed result.
    const {rows}=await this.db.query<CursorRow>(`WITH visible AS (
      SELECT ${fields},${cursorTime('g.submitted_at')} AS cursor_at,
        concat_ws(' ',g.title,g.description,string_agg(concat_ws(' ',c.title,c.description,c.materials,c.technique,c.applications,c.category),' ')) AS search_text
      FROM ${source} WHERE ($1::uuid IS NOT NULL) AND g.status='approved' AND ($7::uuid IS NULL OR g.specialist_id=$7)
      AND ($4::timestamptz IS NULL OR g.submitted_at<$4::timestamptz OR (g.submitted_at=$4::timestamptz AND g.id>$5::uuid))
      GROUP BY g.id,sp.company_name HAVING ${complete} AND ($2::text IS NULL OR bool_or(c.category=$2))
    ) SELECT id,title,description,expected_count,status,submitted_at,company_name,profile_id,members_ready,members,cursor_at FROM visible
      WHERE NOT EXISTS (SELECT 1 FROM unnest($3::text[]) AS q(term) WHERE strpos(lower(search_text),lower(q.term))=0)
      ORDER BY submitted_at DESC,id LIMIT $6`,[actor.userId,page.category,page.terms,page.time,page.id,page.limit+1,page.specialist]);
    const result=cursorPage(rows,page);return {collections:result.items.map(safeCollection),nextCursor:result.nextCursor};
  }
  async create(actor:Actor,input:{title:string;description:string;cardIds:string[];rights:true}){
    if(actor.role!=='SPECIALIST')throw new ShowcaseError(403,'FORBIDDEN');
    if(!input.rights||input.cardIds.length<2||input.cardIds.length>6||new Set(input.cardIds).size!==input.cardIds.length)throw new ShowcaseError(400,'VALIDATION_FAILED');
    const title=maskContacts(input.title),description=maskContacts(input.description);
    if(title.length<3||title.length>100||description.length<15||description.length>1200)throw new ShowcaseError(400,'VALIDATION_FAILED');
    return inTransaction(this.db,async tx=>{
      await tx.query('SELECT pg_advisory_xact_lock($1)',[1851716080]);
      await moderationActor(tx,actor,'submitted');
      const p=await tx.query<{id:string}>('SELECT id FROM specialist_profiles WHERE user_id=$1',[actor.userId]);
      const owner=p.rows[0]?.id;if(!owner)throw new ShowcaseError(409,'PROFILE_MISSING');
      const cards=await tx.query<{id:string}>('SELECT id FROM craft_cards WHERE specialist_id=$1 AND id=ANY($2::uuid[]) FOR SHARE',[owner,input.cardIds]);
      if(cards.rows.length!==input.cardIds.length)throw new ShowcaseError(404,'NOT_FOUND');
      const q=await tx.query<{total:number;own:number}>('SELECT count(*)::int AS total,count(*) FILTER(WHERE specialist_id=$1)::int AS own FROM craft_collections',[owner]);
      if(q.rows[0]!.own>=4||q.rows[0]!.total>=60)throw new ShowcaseError(409,'COLLECTION_LIMIT');
      const inserted=await tx.query<{id:string}>(`INSERT INTO craft_collections(specialist_id,title,description,expected_count) VALUES($1,$2,$3,$4) RETURNING id`,[owner,title,description,input.cardIds.length]);
      const id=inserted.rows[0]!.id;
      await tx.query(`INSERT INTO craft_collection_items(collection_id,specialist_id,card_id,position)
         SELECT $1,$2,u.card_id,u.position::int FROM unnest($3::uuid[]) WITH ORDINALITY AS u(card_id,position)`,[id,owner,input.cardIds]);
      return {id,status:'pending',revision:1};
    });
  }
  async review(actor:Actor,id:string,approved:boolean,revision:number,reason:ReviewReason){
    canModerate(actor);checkReason(approved,reason);
    return inTransaction(this.db,async tx=>{
      await tx.query('SELECT pg_advisory_xact_lock($1)',[1851716080]);
      const group=(await tx.query<{revision:number;status:string;rights_withdrawn_at:Date|null}>('SELECT revision,status,rights_withdrawn_at FROM craft_collections WHERE id=$1 FOR UPDATE',[id])).rows[0];
      if(!group)throw new ShowcaseError(404,'NOT_FOUND');
      if(group.revision!==revision)throw new ShowcaseError(409,'CRAFT_REVISION_CONFLICT');
      if(approved&&group.rights_withdrawn_at)throw new ShowcaseError(409,'CRAFT_RIGHTS_WITHDRAWN');
      const status=approved?'approved':'hidden';
      if(group.status===status)return {reviewed:true,revision};
      await moderationActor(tx,actor,reason);
      const {rows}=await tx.query<{id:string}>(`UPDATE craft_collections g SET status=$2,reviewed_at=now() WHERE g.id=$1 AND g.status<>$2
        AND ($2='hidden' OR (SELECT ${complete} FROM craft_collection_items i JOIN craft_cards c ON c.id=i.card_id AND c.specialist_id=g.specialist_id WHERE i.collection_id=g.id)) RETURNING id`,[id,status]);
      if(!rows[0])throw new ShowcaseError(409,'COLLECTION_NOT_READY');
      return {reviewed:true,revision:revision+1};
    });
  }
  async withdraw(actor:Actor,id:string,revision:number){
    if(actor.role!=='SPECIALIST')throw new ShowcaseError(403,'FORBIDDEN');
    return inTransaction(this.db,async tx=>{
      await tx.query('SELECT pg_advisory_xact_lock($1)',[1851716080]);
      const group=(await tx.query<{revision:number;rights_withdrawn_at:Date|null}>(`SELECT g.revision,g.rights_withdrawn_at FROM craft_collections g JOIN specialist_profiles sp ON sp.id=g.specialist_id WHERE g.id=$1 AND sp.user_id=$2 FOR UPDATE OF g`,[id,actor.userId])).rows[0];
      if(!group)throw new ShowcaseError(404,'NOT_FOUND');
      if(group.revision!==revision)throw new ShowcaseError(409,'CRAFT_REVISION_CONFLICT');
      await moderationActor(tx,actor,'owner_withdrawn');
      if(!group.rights_withdrawn_at)await tx.query("UPDATE craft_collections SET status='hidden',reviewed_at=now(),rights_withdrawn_at=now() WHERE id=$1",[id]);
      return {withdrawn:true};
    });
  }
  async remove(actor:Actor,id:string){
    if(actor.role!=='SPECIALIST')throw new ShowcaseError(403,'FORBIDDEN');
    return inTransaction(this.db,async tx=>{
      await tx.query('SELECT pg_advisory_xact_lock($1)',[1851716080]);
      await moderationActor(tx,actor,'deleted');
      const {rows}=await tx.query('DELETE FROM craft_collections g USING specialist_profiles sp WHERE g.id=$1 AND g.specialist_id=sp.id AND sp.user_id=$2 RETURNING g.id',[id,actor.userId]);
      if(!rows[0])throw new ShowcaseError(404,'NOT_FOUND');return {deleted:true};
    });
  }
}
