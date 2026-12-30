import type {DbExecutor} from '../billing/entitlementService.js';
import type {Actor} from '../marketplace/marketplaceService.js';
import {ShowcaseError} from '../showcase/showcaseService.js';
export const denialReasons=['rights_unverified','privacy','quality','other'] as const;
export type ReviewReason='reviewed'|typeof denialReasons[number];
export async function moderationActor(tx:DbExecutor,actor:Actor,reason:string){
  await tx.query("SELECT set_config('speziell.craft_actor',$1,true),set_config('speziell.craft_actor_user_id',$2,true),set_config('speziell.craft_reason',$3,true)",[actor.role,actor.userId,reason]);
}
export function checkReason(approved:boolean,reason:ReviewReason){
  if(approved ? reason!=='reviewed' : !denialReasons.includes(reason as typeof denialReasons[number]))throw new ShowcaseError(400,'VALIDATION_FAILED');
}
export class CraftModerationService {
  constructor(private readonly db:DbExecutor){}
  async recent(actor:Actor,scope:'own'|'review'){
    if(scope==='review'?actor.role!=='ADMIN':actor.role!=='SPECIALIST')throw new ShowcaseError(403,'FORBIDDEN');
    const {rows}=await this.db.query(`SELECT e.entity_type,e.entity_id,e.revision,e.event,e.actor_role,e.reason,e.status,e.created_at
      FROM craft_moderation_events e JOIN specialist_profiles sp ON sp.id=e.specialist_id
      WHERE sp.user_id=$1 OR $2::boolean ORDER BY e.created_at DESC,e.id LIMIT 101`,[actor.userId,scope==='review']);
    return {events:rows.slice(0,100),more:rows.length>100};
  }
  async history(actor:Actor,kind:'card'|'collection',id:string){
    if(actor.role!=='SPECIALIST'&&actor.role!=='ADMIN')throw new ShowcaseError(403,'FORBIDDEN');
    const {rows}=await this.db.query(`SELECT e.entity_type,e.entity_id,e.revision,e.event,e.actor_role,e.reason,e.status,e.created_at
      FROM craft_moderation_events e JOIN specialist_profiles sp ON sp.id=e.specialist_id
      WHERE e.entity_type=$2 AND e.entity_id=$3 AND (sp.user_id=$1 OR $4::boolean)
      ORDER BY e.created_at DESC,e.id LIMIT 101`,[actor.userId,kind,id,actor.role==='ADMIN']);
    if(!rows.length){
      // A migrated existing card may have no events. Do not fabricate a pre-migration history.
      const table=kind==='card'?'craft_cards':'craft_collections';
      const visible=await this.db.query(`SELECT 1 FROM ${table} c JOIN specialist_profiles sp ON sp.id=c.specialist_id
        WHERE c.id=$2 AND (sp.user_id=$1 OR $3::boolean)`,[actor.userId,id,actor.role==='ADMIN']);
      if(!visible.rows[0])throw new ShowcaseError(404,'NOT_FOUND');
    }
    return {events:rows.slice(0,100),more:rows.length>100};
  }
}
