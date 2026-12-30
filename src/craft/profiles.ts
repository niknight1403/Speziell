import type {DbExecutor} from '../billing/entitlementService.js';
import type {Actor} from '../marketplace/marketplaceService.js';
import {maskContacts} from '../monetization/rules.js';
import {ShowcaseError} from '../showcase/showcaseService.js';

// Only the self-reported business label and broad region may leave the
// private profile; never expose account IDs, street, exact coordinates,
// contact fields, payment data, unapproved works or supposed credentials.
export function safeMerchantLabel(value:unknown,fallback='Betrieb'){
  return typeof value==='string'?(maskContacts(value).trim()||fallback):fallback;
}
export function safeRegion(value:unknown){
  const text=typeof value==='string'?value.trim():'';
  return text.length<=80&&/^[\p{L}\p{M} .’'\-]+$/u.test(text)&&maskContacts(text)===text?text:'Region nicht angegeben';
}
export function safeCard<T extends Record<string,unknown>>(row:T):T{
  return {...row,company_name:safeMerchantLabel(row.company_name)};
}
export function safeCollection<T extends Record<string,unknown>>(row:T):T{
  return {...safeCard(row),members:Array.isArray(row.members)?row.members.map(member=>safeCard(member)):[]};
}
export class CraftProfileService{
  constructor(private readonly db:DbExecutor){}
  async get(actor:Actor,id:string){
    const {rows}=await this.db.query<{id:string;company_name:string;city:string;card_count:number;collection_count:number;categories:string[]}>(`SELECT sp.id,sp.company_name,sp.city,count(c.id)::int AS card_count,
      array_agg(DISTINCT c.category ORDER BY c.category) AS categories,
      (SELECT count(*)::int FROM craft_collections g WHERE g.specialist_id=sp.id AND g.status='approved'
        AND (SELECT count(m.id)=g.expected_count AND COALESCE(bool_and(m.status='approved'),false)
          FROM craft_collection_items i JOIN craft_cards m ON m.id=i.card_id AND m.specialist_id=g.specialist_id WHERE i.collection_id=g.id)) AS collection_count
      FROM specialist_profiles sp JOIN craft_cards c ON c.specialist_id=sp.id AND c.status='approved'
      WHERE ($1::uuid IS NOT NULL) AND sp.id=$2 GROUP BY sp.id`,[actor.userId,id]);
    const row=rows[0];if(!row)throw new ShowcaseError(404,'NOT_FOUND');
    return {profile:{id:row.id,company_name:safeMerchantLabel(row.company_name),region:safeRegion(row.city),card_count:row.card_count,collection_count:row.collection_count,categories:row.categories}};
  }
}
