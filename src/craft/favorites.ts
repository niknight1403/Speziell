import {inTransaction,type DbExecutor} from '../billing/entitlementService.js';
import type {Actor} from '../marketplace/marketplaceService.js';
import {ShowcaseError} from '../showcase/showcaseService.js';
import {safeCard} from './profiles.js';

export class CraftFavoritesService{
  constructor(private readonly db:DbExecutor){}
  async list(actor:Actor,view:'ids'|'cards'){
    const source="craft_favorites f JOIN craft_cards c ON c.id=f.card_id AND c.status='approved'";
    if(view==='ids'){
      const {rows}=await this.db.query<{id:string}>(`SELECT c.id FROM ${source} WHERE f.user_id=$1 ORDER BY f.saved_at DESC,c.id LIMIT 60`,[actor.userId]);
      return {ids:rows.map(r=>r.id)};
    }
    const {rows}=await this.db.query<Record<string,unknown>>(`SELECT c.id,c.category,c.title,c.description,c.materials,c.technique,c.applications,c.revision,c.mime,c.status,c.submitted_at,sp.company_name,sp.id AS profile_id,f.saved_at FROM ${source}
      JOIN specialist_profiles sp ON sp.id=c.specialist_id WHERE f.user_id=$1 ORDER BY f.saved_at DESC,c.id LIMIT 60`,[actor.userId]);
    return {cards:rows.map(safeCard)};
  }
  async set(actor:Actor,id:string,saved:boolean){
    return inTransaction(this.db,async tx=>{
      // Same lock as card review/edit/delete. A stale card cannot be saved
      // after its synchronous withdrawal; a later approval never re-saves it.
      await tx.query('SELECT pg_advisory_xact_lock($1)',[1851716080]);
      if(saved){
        const row=await tx.query('SELECT id FROM craft_cards WHERE id=$1 AND status=\'approved\' FOR SHARE',[id]);
        if(!row.rows.length)throw new ShowcaseError(404,'NOT_FOUND');
        await tx.query('INSERT INTO craft_favorites(user_id,card_id) VALUES($1,$2) ON CONFLICT(user_id,card_id) DO NOTHING',[actor.userId,id]);
      }else await tx.query('DELETE FROM craft_favorites WHERE user_id=$1 AND card_id=$2',[actor.userId,id]);
      return {saved};
    });
  }
}
