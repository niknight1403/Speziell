import {z} from 'zod';
import type {DbExecutor} from '../billing/entitlementService.js';
import type {Actor} from '../marketplace/marketplaceService.js';
import {ShowcaseError} from '../showcase/showcaseService.js';
import {auditActor,lockedUnikate,requireOwner,revisionSchema} from './drafts.js';
const reasons=['safety','restricted','rights_unverified','privacy','misleading','other'] as const;
export const reportSchema=z.object({listingId:z.string().uuid(),revision:revisionSchema,reason:z.enum(reasons),confirmed:z.literal(true)}).strict();
export const resolveReportSchema=z.object({action:z.enum(['reviewed','hide'])}).strict();
type Report=z.infer<typeof reportSchema>;
type ReportRow={id:string;original_listing_id:string;listing_revision:number;reason:Report['reason'];status:'open'|'reviewed'|'hidden';created_at:Date;resolved_at:Date|null;title:string|null};
const columns='r.id,r.original_listing_id,r.listing_revision,r.reason,r.status,r.created_at,r.resolved_at,l.title';
const currentJoin="LEFT JOIN unikate_listings l ON l.id=r.listing_id AND l.state='approved' AND l.revision=r.listing_revision";
const safe=(r:ReportRow)=>({id:r.id,listingId:r.original_listing_id,revision:r.listing_revision,reason:r.reason,status:r.status,createdAt:r.created_at,resolvedAt:r.resolved_at,listingTitle:r.title??null});
function admin(actor:Actor){if(actor.role!=='ADMIN')throw new ShowcaseError(403,'FORBIDDEN');}
export class UnikateModerationService{
  constructor(private readonly db:DbExecutor){}
  async history(actor:Actor){
    requireOwner(actor);
    const {rows}=await this.db.query('SELECT listing_id AS "listingId",revision,event,actor_role AS "actorRole",reason,created_at AS "createdAt" FROM unikate_audit_events WHERE owner_user_id=$1 ORDER BY created_at DESC,id LIMIT 100',[actor.userId]);
    return {events:rows};
  }
  async list(actor:Actor){
    if(actor.role==='ADMIN'){
      const {rows}=await this.db.query<ReportRow>(`SELECT ${columns} FROM unikate_reports r ${currentJoin} ORDER BY (r.status='open') DESC,r.created_at DESC,r.id LIMIT 100`);
      return {reports:rows.map(safe)};
    }
    requireOwner(actor);
    const {rows}=await this.db.query<ReportRow>(`SELECT ${columns} FROM unikate_reports r ${currentJoin} WHERE r.reporter_user_id=$1 ORDER BY r.created_at DESC,r.id LIMIT 30`,[actor.userId]);
    return {reports:rows.map(safe)};
  }
  async create(actor:Actor,input:Report){
    requireOwner(actor);
    return lockedUnikate(this.db,async tx=>{
      const existing=(await tx.query<ReportRow>(`SELECT ${columns} FROM unikate_reports r ${currentJoin} WHERE r.reporter_user_id=$1 AND r.original_listing_id=$2 AND r.listing_revision=$3`,[actor.userId,input.listingId,input.revision])).rows[0];
      if(existing){if(existing.reason!==input.reason)throw new ShowcaseError(409,'UNIKATE_REPORT_CONFLICT');return {report:safe(existing),replayed:true};}
      const row=(await tx.query<{owner_user_id:string;state:string;revision:number}>('SELECT owner_user_id,state,revision FROM unikate_listings WHERE id=$1 FOR UPDATE',[input.listingId])).rows[0];
      if(!row||row.state!=='approved')throw new ShowcaseError(404,'NOT_FOUND');
      if(row.owner_user_id===actor.userId)throw new ShowcaseError(403,'FORBIDDEN');
      if(row.revision!==input.revision)throw new ShowcaseError(409,'UNIKATE_REVISION_CONFLICT');
      const count=(await tx.query<{own:number;total:number}>('SELECT count(*) FILTER(WHERE reporter_user_id=$1)::int AS own,count(*)::int AS total FROM unikate_reports',[actor.userId])).rows[0]!;
      if(count.own>=30||count.total>=500)throw new ShowcaseError(409,'UNIKATE_REPORT_LIMIT');
      const created=(await tx.query<{id:string}>(`INSERT INTO unikate_reports(reporter_user_id,listing_id,original_listing_id,listing_revision,reason) VALUES($1,$2,$2,$3,$4) RETURNING id`,[actor.userId,input.listingId,input.revision,input.reason])).rows[0]!;
      const report=(await tx.query<ReportRow>(`SELECT ${columns} FROM unikate_reports r ${currentJoin} WHERE r.id=$1`,[created.id])).rows[0]!;
      return {report:safe(report),replayed:false};
    });
  }
  async resolve(actor:Actor,id:string,action:'reviewed'|'hide'){
    admin(actor);
    return lockedUnikate(this.db,async tx=>{
      const row=(await tx.query<{listing_id:string|null;listing_revision:number;reason:Report['reason'];status:ReportRow['status']}>('SELECT listing_id,listing_revision,reason,status FROM unikate_reports WHERE id=$1 FOR UPDATE',[id])).rows[0];
      if(!row)throw new ShowcaseError(404,'NOT_FOUND');
      if(row.status!=='open')throw new ShowcaseError(409,'UNIKATE_REPORT_RESOLVED');
      if(action==='hide'){
        await auditActor(tx,actor);
        const changed=await tx.query("UPDATE unikate_listings SET state='hidden',revision=revision+1,reviewed_at=now(),review_reason=$3,updated_at=now() WHERE id=$1 AND state='approved' AND revision=$2 RETURNING id",[row.listing_id,row.listing_revision,row.reason]);
        if(!changed.rows.length)throw new ShowcaseError(409,'UNIKATE_REVISION_CONFLICT');
      }
      await tx.query('UPDATE unikate_reports SET status=$2,resolved_at=now() WHERE id=$1',[id,action==='hide'?'hidden':'reviewed']);
      return {status:action==='hide'?'hidden':'reviewed'};
    });
  }
}
