import {createHash} from 'node:crypto';
import {z} from 'zod';
import type {DbExecutor} from '../billing/entitlementService.js';
import type {Actor} from '../marketplace/marketplaceService.js';
import {ShowcaseError} from '../showcase/showcaseService.js';
import {maskContacts} from '../monetization/rules.js';
import {cursorTime} from '../craft/discovery.js';
import {safeMerchantLabel,safeRegion} from '../craft/profiles.js';
import {COLUMNS,MEDIA_SUMMARY,safeDraft,requireOwner,lockedUnikate,unikateCategories,type DraftRow} from './drafts.js';

const digits=z.string().regex(/^(?:0|[1-9][0-9]{0,6})$/).transform(Number).pipe(z.number().int().min(0).max(9999999));
export const catalogSchema=z.object({category:z.enum(unikateCategories).optional(),q:z.string().max(100).optional(),min:digits.optional(),max:digits.optional(),
  available:z.enum(['1']).optional(),seller:z.string().uuid().optional(),limit:z.string().regex(/^(?:[1-9]|1[0-9]|2[0-4])$/).transform(Number).optional(),cursor:z.string().max(350).optional()}).strict();
export const sellerSchema=z.object({label:z.string().trim().min(3).max(60),region:z.string().trim().max(80),confirmed:z.literal(true)}).strict();
type CatalogInput=z.infer<typeof catalogSchema>;
type SellerInput=z.infer<typeof sellerSchema>;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const timePattern=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const invalid=()=>new ShowcaseError(400,'UNIKATE_CURSOR_INVALID');
function validTime(value:unknown):value is string{
  if(typeof value!=='string'||!timePattern.test(value))return false;
  const d=new Date(value);return Number.isFinite(d.getTime())&&d.toISOString().slice(0,19)===value.slice(0,19);
}
export function catalogPage(input:CatalogInput){
  const q=input.q??'';
  if(/[\u0000-\u001f\u007f]/.test(q)||q.length>100)throw new ShowcaseError(400,'VALIDATION_FAILED');
  const terms=[...new Set(q.normalize('NFC').trim().toLocaleLowerCase('de-DE').split(/\s+/).filter(Boolean))].sort();
  if(terms.length>6||input.min!==undefined&&input.max!==undefined&&input.min>input.max)throw new ShowcaseError(400,'VALIDATION_FAILED');
  const category=input.category??null,min=input.min??null,max=input.max??null,available=input.available==='1',seller=input.seller??null,limit=input.limit??6;
  const filter=createHash('sha256').update(JSON.stringify(['unikate',terms,category,min,max,available,seller])).digest('hex').slice(0,24);
  let time:string|null=null,id:string|null=null;
  if(input.cursor!==undefined){
    const c=input.cursor;if(!/^[A-Za-z0-9_-]+$/.test(c)||c.length>350)throw invalid();
    try{const b=Buffer.from(c,'base64url');if(b.toString('base64url')!==c)throw invalid();const x=JSON.parse(b.toString('utf8'));
      if(!Array.isArray(x)||x.length!==4||x[0]!==1||!validTime(x[1])||typeof x[2]!=='string'||!uuid.test(x[2])||x[3]!==filter)throw invalid();
      time=x[1];id=x[2];
    }catch{throw invalid();}
  }
  return {terms,category,min,max,available,seller,limit,filter,time,id};
}
type CatalogRow=DraftRow&{seller_id:string;seller_label:string;seller_region:string;mine:boolean;saved:boolean;cursor_at?:string};
const PREFIXED=COLUMNS.split(',').map(c=>'l.'+c).join(',');
const FIELDS=PREFIXED+', '+MEDIA_SUMMARY+", p.id AS seller_id,p.display_label AS seller_label,p.region AS seller_region,l.owner_user_id=$1 AS mine,EXISTS(SELECT 1 FROM unikate_favorites f WHERE f.user_id=$1 AND f.listing_id=l.id) AS saved";
const SOURCE='unikate_listings l JOIN unikate_seller_profiles p ON p.owner_user_id=l.owner_user_id';
export function safeCatalog(row:CatalogRow){
  const {id,category,title,description,materials,dimensions,priceCents,pieceKind,quantityTotal,quantityAvailable,pickup,shipping,state,revision,media}=safeDraft(row);
  return {id,category,title,description,materials,dimensions,priceCents,pieceKind,quantityTotal,quantityAvailable,pickup,shipping,state,revision,media,
    seller:{id:row.seller_id,label:safeMerchantLabel(row.seller_label,'Anbieter im internen Test'),region:row.seller_region?safeRegion(row.seller_region):''},mine:row.mine,saved:row.saved};
}
export class UnikateCatalogService{
  constructor(private readonly db:DbExecutor){}
  async list(actor:Actor,input:CatalogInput={}){
    requireOwner(actor);const p=catalogPage(input);
    const {rows}=await this.db.query<CatalogRow>(`SELECT ${FIELDS},${cursorTime('l.updated_at')} AS cursor_at FROM ${SOURCE}
      WHERE l.state='approved' AND ($2::text IS NULL OR l.category=$2)
      AND NOT EXISTS(SELECT 1 FROM unnest($3::text[]) AS q(term) WHERE strpos(lower(concat_ws(' ',l.title,l.description,l.materials,l.category)),lower(q.term))=0)
      AND ($4::integer IS NULL OR l.price_cents>=$4) AND ($5::integer IS NULL OR l.price_cents<=$5)
      AND (NOT $6::boolean OR l.quantity_available>0) AND ($7::uuid IS NULL OR p.id=$7)
      AND ($8::timestamptz IS NULL OR l.updated_at<$8 OR (l.updated_at=$8 AND l.id>$9::uuid))
      ORDER BY l.updated_at DESC,l.id LIMIT $10`,[actor.userId,p.category,p.terms,p.min,p.max,p.available,p.seller,p.time,p.id,p.limit+1]);
    const shown=rows.slice(0,p.limit),last=shown.at(-1),more=rows.length>p.limit;
    const nextCursor=more&&last?Buffer.from(JSON.stringify([1,last.cursor_at,last.id,p.filter])).toString('base64url'):null;
    return {listings:shown.map(safeCatalog),more,nextCursor};
  }
  async detail(actor:Actor,id:string){
    requireOwner(actor);const {rows}=await this.db.query<CatalogRow>(`SELECT ${FIELDS} FROM ${SOURCE} WHERE l.state='approved' AND l.id=$2`,[actor.userId,id]);
    if(!rows[0])throw new ShowcaseError(404,'NOT_FOUND');return {listing:safeCatalog(rows[0])};
  }
  async seller(actor:Actor,id:string){
    requireOwner(actor);
    const {rows}=await this.db.query<{id:string;display_label:string;region:string;count:number}>(`SELECT p.id,p.display_label,p.region,count(l.id)::int AS count FROM unikate_seller_profiles p JOIN unikate_listings l ON l.owner_user_id=p.owner_user_id AND l.state='approved' WHERE p.id=$1 GROUP BY p.id`,[id]);
    const r=rows[0];if(!r)throw new ShowcaseError(404,'NOT_FOUND');
    return {seller:{id:r.id,label:safeMerchantLabel(r.display_label,'Anbieter im internen Test'),region:r.region?safeRegion(r.region):'',count:r.count}};
  }
  async ownSeller(actor:Actor){
    requireOwner(actor);const r=(await this.db.query<{id:string;display_label:string;region:string}>('SELECT id,display_label,region FROM unikate_seller_profiles WHERE owner_user_id=$1',[actor.userId])).rows[0];
    return {profile:r?{id:r.id,label:r.display_label,region:r.region}:null};
  }
  async editSeller(actor:Actor,input:SellerInput){
    requireOwner(actor);
    const label=input.label.trim(),region=input.region.trim();
    if(!/^[\p{L}\p{M}\d .’'\-]+$/u.test(label)||maskContacts(label)!==label||region&&(!/^[\p{L}\p{M} .’'\-]+$/u.test(region)||maskContacts(region)!==region))throw new ShowcaseError(400,'VALIDATION_FAILED');
    const r=(await this.db.query<{id:string;display_label:string;region:string}>(`INSERT INTO unikate_seller_profiles(owner_user_id,display_label,region) VALUES($1,$2,$3)
       ON CONFLICT(owner_user_id) DO UPDATE SET display_label=excluded.display_label,region=excluded.region,updated_at=now() RETURNING id,display_label,region`,[actor.userId,label,region])).rows[0]!;
    return {profile:{id:r.id,label:r.display_label,region:r.region}};
  }
  async favorites(actor:Actor){
    requireOwner(actor);
    const {rows}=await this.db.query<CatalogRow>(`SELECT ${FIELDS} FROM ${SOURCE} JOIN unikate_favorites f0 ON f0.listing_id=l.id AND f0.user_id=$1 WHERE l.state='approved' ORDER BY f0.saved_at DESC,l.id LIMIT 120`,[actor.userId]);
    return {listings:rows.map(safeCatalog),more:false,nextCursor:null};
  }
  async favorite(actor:Actor,id:string,saved:boolean){
    requireOwner(actor);
    return lockedUnikate(this.db,async tx=>{
      if(saved){
        const {rows}=await tx.query("SELECT id FROM unikate_listings WHERE id=$1 AND state='approved' FOR SHARE",[id]);
        if(!rows.length)throw new ShowcaseError(404,'NOT_FOUND');
        await tx.query('INSERT INTO unikate_favorites(user_id,listing_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[actor.userId,id]);
      }else await tx.query('DELETE FROM unikate_favorites WHERE user_id=$1 AND listing_id=$2',[actor.userId,id]);
      return {saved};
    });
  }
}
