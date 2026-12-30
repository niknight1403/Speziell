import {z} from 'zod';
import type {Actor} from '../marketplace/marketplaceService.js';
import type {DbExecutor} from '../billing/entitlementService.js';
import {ShowcaseError} from '../showcase/showcaseService.js';
import {legalStatus,readLegalConfig,publicSignupAllowed} from '../legal/config.js';
import {configuredCapabilities,localCapabilities,type IntegrationEnv} from './registry.js';
const count=z.number().int().nonnegative();
const metrics=z.object({
  craftPending:count,craftApproved:count,collectionsPending:count,collectionsApproved:count,
  unikateDraft:count,unikatePending:count,unikateApproved:count,unikateHidden:count,unikateReportsOpen:count,
  unikateInquiriesCurrent:count,unikateInquiriesHistory:count,
  craftInquiriesSubmitted:count,craftInquiriesQuoted:count,craftInquiriesBooked:count,craftInquiriesCompleted:count,
  pilotCandidates:count,pilotOptedIn:count,pilotActive:count,
}).strict();
const rowSchema=z.object({observed_at:z.date(),metrics,pilot_state:z.enum(['ready','running','paused','finished'])}).strict();
export const OVERVIEW_SQL=`SELECT statement_timestamp() AS observed_at,
  jsonb_build_object(
    'craftPending',(SELECT count(*)::int FROM craft_cards WHERE status='pending'),
    'craftApproved',(SELECT count(*)::int FROM craft_cards WHERE status='approved' AND rights_withdrawn_at IS NULL),
    'collectionsPending',(SELECT count(*)::int FROM craft_collections WHERE status='pending'),
    'collectionsApproved',(SELECT count(*)::int FROM craft_collections WHERE status='approved' AND rights_withdrawn_at IS NULL),
    'unikateDraft',(SELECT count(*)::int FROM unikate_listings WHERE state='draft'),
    'unikatePending',(SELECT count(*)::int FROM unikate_listings WHERE state='pending'),
    'unikateApproved',(SELECT count(*)::int FROM unikate_listings WHERE state='approved'),
    'unikateHidden',(SELECT count(*)::int FROM unikate_listings WHERE state='hidden'),
    'unikateReportsOpen',(SELECT count(*)::int FROM unikate_reports WHERE status='open'),
    'unikateInquiriesCurrent',(SELECT count(*)::int FROM unikate_inquiries i JOIN unikate_listings l ON l.id=i.listing_id AND l.owner_user_id=i.seller_user_id AND l.revision=i.listing_revision AND l.state='approved' AND l.quantity_available>0 WHERE i.state='open'),
    'unikateInquiriesHistory',(SELECT count(*)::int FROM unikate_inquiries),
    'craftInquiriesSubmitted',(SELECT count(*)::int FROM inquiries WHERE status='SUBMITTED'),
    'craftInquiriesQuoted',(SELECT count(*)::int FROM inquiries WHERE status='QUOTED'),
    'craftInquiriesBooked',(SELECT count(*)::int FROM inquiries WHERE status='BOOKED'),
    'craftInquiriesCompleted',(SELECT count(*)::int FROM inquiries WHERE status='COMPLETED'),
    'pilotCandidates',(SELECT count(*)::int FROM pilot_candidates WHERE status='candidate'),
    'pilotOptedIn',(SELECT count(*)::int FROM pilot_candidates WHERE status IN ('opted_in','approved','feedback','active')),
    'pilotActive',(SELECT count(*)::int FROM pilot_candidates WHERE status='active')
  ) AS metrics,
  (SELECT state FROM speziell_pilot WHERE id=1) AS pilot_state`;
export class ControlCenterOverview{
  constructor(private readonly db:DbExecutor,private readonly env:IntegrationEnv){}
  async get(actor:Actor){
    if(actor.role!=='ADMIN')throw new ShowcaseError(403,'FORBIDDEN');
    const result=await this.db.query(OVERVIEW_SQL);
    const parsed=rowSchema.safeParse(result.rows[0]);
    if(!parsed.success)throw new ShowcaseError(503,'CONTROL_CENTER_UNAVAILABLE');
    const row=parsed.data,legal=readLegalConfig(this.env,row.observed_at);
    return {observedAt:row.observed_at,scope:'internal_operator' as const,source:'local_database' as const,
      metrics:row.metrics,pilotState:row.pilot_state,capabilities:[...localCapabilities(),...configuredCapabilities(this.env)],
      legal:{...legalStatus(legal),publicSignupAllowed:publicSignupAllowed(legal,this.env)},
      controls:{readOnly:true,externalActionsEnabled:false,costPolicy:'strict-free',liveCapacityVerified:false,privateRouting:'local_only'}};
  }
}
