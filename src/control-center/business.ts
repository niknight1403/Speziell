import {z} from 'zod';
import type {DbExecutor} from '../billing/entitlementService.js';
import type {Actor} from '../marketplace/marketplaceService.js';
import {ShowcaseError} from '../showcase/showcaseService.js';
const money=z.number().int().min(0).max(100_000_000),clients=z.number().int().min(0).max(1000),minutes=z.number().int().min(0).max(100_000);
export const scenarioSchema=z.object({activeClients:clients,newClients:clients,monthlyPriceCents:money,setupPriceCents:money,monthlyVariableCents:money,setupVariableCents:money,fixedMonthlyCents:money,monthlyMinutesPerClient:minutes,setupMinutesPerNew:minutes,availableMinutes:minutes,targetContributionCents:money}).strict().refine(x=>x.newClients<=x.activeClients);
export function calculateScenario(x:z.infer<typeof scenarioSchema>){
  // Bounded integer products remain well within Number.MAX_SAFE_INTEGER.
  const recurring=x.activeClients*x.monthlyPriceCents,setup=x.newClients*x.setupPriceCents,variable=x.activeClients*x.monthlyVariableCents+x.newClients*x.setupVariableCents;
  const turnover=recurring+setup,costs=variable+x.fixedMonthlyCents,contribution=turnover-costs,workMinutes=x.activeClients*x.monthlyMinutesPerClient+x.newClients*x.setupMinutesPerNew;
  const unit=x.monthlyPriceCents-x.monthlyVariableCents,requiredClients=x.fixedMonthlyCents+x.targetContributionCents===0?0:unit>0?Math.ceil((x.fixedMonthlyCents+x.targetContributionCents)/unit):null;
  return {scope:'scenario_only',recurringCents:recurring,setupCents:setup,turnoverCents:turnover,costsCents:costs,contributionCents:contribution,workMinutes,availableMinutes:x.availableMinutes,capacityExceeded:workMinutes>x.availableMinutes,recurringContributionCents:x.activeClients*unit-x.fixedMonthlyCents,requiredRecurringClients:requiredClients,requiredRecurringMinutes:requiredClients===null?null:requiredClients*x.monthlyMinutesPerClient,requiredRecurringCapacityExceeded:requiredClients===null?null:requiredClients*x.monthlyMinutesPerClient>x.availableMinutes,contributionMarginBps:turnover>0?Math.floor(contribution*10000/turnover):null,contributionPerHourCents:workMinutes>0?Math.floor(contribution*60/workMinutes):null};
}
const openStatus=z.enum(['SUBMITTED','MATCHED','QUOTED']),version=z.string().regex(/^[0-9a-f]{64}$/),uuid=z.string().uuid();
export const followupCreateSchema=z.object({requestId:uuid,inquiryId:uuid,sourceVersion:version,confirmed:z.literal(true)}).strict();
export const followupActionSchema=z.object({revision:z.number().int().min(1).max(3),action:z.enum(['review','stop']),confirmed:z.literal(true)}).strict();
type Source={id:string;status:z.infer<typeof openStatus>;niche:string;qualified:boolean;quote_count:number;source_version:string;updated_at:Date};
type Followup={id:string;inquiry_id:string;source_version:string;source_status:Source['status'];source_qualified:boolean;source_quotes:number;state:'draft'|'reviewed'|'stopped'|'stale';revision:number;created_at:Date;updated_at:Date};
const SOURCE_SQL=`SELECT i.id,i.status,n.slug AS niche,(d.qualified_at IS NOT NULL) AS qualified,COALESCE(m.quote_count,0)::int AS quote_count,i.updated_at,
 encode(sha256(convert_to(jsonb_build_array(i.status,i.updated_at,i.niche_id,d.qualified_at,COALESCE(m.signature,'[]'::jsonb))::text,'UTF8')),'hex') AS source_version
 FROM inquiries i JOIN niches n ON n.id=i.niche_id LEFT JOIN inquiry_details d ON d.inquiry_id=i.id
 LEFT JOIN LATERAL (SELECT count(*) FILTER(WHERE m.status='QUOTED' AND m.quote_revision IS NOT NULL AND m.quoted_amount_eur>0)::int AS quote_count,
 jsonb_agg(jsonb_build_array(m.id,m.status,m.quote_revision,m.quoted_amount_eur) ORDER BY m.id) AS signature FROM inquiry_matches m WHERE m.inquiry_id=i.id) m ON true
 WHERE i.status IN ('SUBMITTED','MATCHED','QUOTED')`;
const FIELDS='id,inquiry_id,source_version,source_status,source_qualified,source_quotes,state,revision,created_at,updated_at';
const steps={SUBMITTED:'Anfrage intern prüfen. Fehlende Angaben und Eignung klären, bevor eine Vermittlung erwogen wird.',MATCHED:'Passende Fachbetriebe und ausstehende Rückmeldungen prüfen. Keine Zusage oder Kontaktweitergabe ableiten.',QUOTED:'Aktuelle Angebotsfassungen, vollständigen Leistungsumfang und offene Rückfragen prüfen. Keine Annahme oder Preisänderung auslösen.'} as const;
export function followupTemplate(status:Source['status'],qualified:boolean,quotes:number){return `${steps[status]} ${qualified?'Anfrage ist im internen Datenstand qualifiziert.':'Qualifikation ist noch nicht bestätigt.'} ${quotes} aktuelle Angebotsfassungen mit ausgewiesenem Preis. Nur interner Prüfentwurf; keine Nachricht, kein Angebot versenden, keine Freigabe zur Kontaktaufnahme.`;}
function show(row:Followup){return {id:row.id,inquiryId:row.inquiry_id,sourceVersion:row.source_version,sourceStatus:row.source_status,state:row.state,revision:row.revision,createdAt:row.created_at,updatedAt:row.updated_at,template:row.state==='draft'||row.state==='reviewed'?followupTemplate(row.source_status,row.source_qualified,row.source_quotes):null};}
const admin=(actor:Actor)=>{if(actor.role!=='ADMIN')throw new ShowcaseError(403,'FORBIDDEN');};
async function lockSource(db:DbExecutor,id:string){
  // Follow the existing workflow order: source inquiry then details and matches, then draft row.
  await db.query('SELECT id FROM inquiries WHERE id=$1 FOR UPDATE',[id]);
  await db.query('SELECT inquiry_id FROM inquiry_details WHERE inquiry_id=$1 FOR SHARE',[id]);
  await db.query('SELECT id FROM inquiry_matches WHERE inquiry_id=$1 ORDER BY id FOR SHARE',[id]);
  return (await db.query<Source>(SOURCE_SQL+' AND i.id=$1',[id])).rows[0];
}
export const KPI_SQL=`SELECT statement_timestamp() AS "observedAt",
 (SELECT count(*)::int FROM inquiries) AS "inquiriesTotal",
 (SELECT count(*)::int FROM inquiries i JOIN inquiry_details d ON d.inquiry_id=i.id WHERE d.qualified_at IS NOT NULL AND i.status<>'CANCELED') AS "qualifiedCurrent",
 (SELECT count(*)::int FROM inquiries WHERE status='SUBMITTED') AS submitted,
 (SELECT count(*)::int FROM inquiries WHERE status='MATCHED') AS matched,
 (SELECT count(*)::int FROM inquiries i WHERE i.status='QUOTED' AND EXISTS(SELECT 1 FROM inquiry_matches m WHERE i.id=m.inquiry_id AND m.status='QUOTED' AND m.quote_revision IS NOT NULL AND m.quoted_amount_eur>0)) AS "openWithQuote",
 (SELECT count(*)::int FROM inquiries WHERE status='BOOKED') AS booked,
 (SELECT count(*)::int FROM inquiries WHERE status='COMPLETED') AS completed,
 (SELECT count(*)::int FROM pilot_inquiries) AS "linkedPilotInquiries",
 (SELECT COALESCE(sum(m.quoted_amount_eur*100),0)::numeric(24,0)::text FROM inquiry_matches m JOIN inquiries i ON i.id=m.inquiry_id WHERE i.status IN ('BOOKED','COMPLETED') AND m.status='ACCEPTED' AND m.quoted_amount_eur>0) AS "acceptedOrderValueCents",
 (SELECT count(*)::int FROM inquiry_matches m JOIN inquiries i ON i.id=m.inquiry_id WHERE i.status IN ('BOOKED','COMPLETED') AND m.status='ACCEPTED' AND m.quoted_amount_eur>0) AS "acceptedPricedOrders"`;
export class ControlBusiness{
 constructor(private readonly db:DbExecutor){}
 async dashboard(actor:Actor){admin(actor);if(!this.db.transaction)throw new ShowcaseError(503,'CONTROL_BUSINESS_UNAVAILABLE');return this.db.transaction(async tx=>{
  await tx.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const snapshot=(await tx.query(KPI_SQL)).rows[0];
  const sources=(await tx.query<Source>(SOURCE_SQL+' ORDER BY i.updated_at DESC,i.id LIMIT 50')).rows.map(r=>({id:r.id,status:r.status,niche:r.niche,qualified:r.qualified,quoteCount:r.quote_count,sourceVersion:r.source_version,updatedAt:r.updated_at}));
  const followups=(await tx.query<Followup>(`SELECT ${FIELDS} FROM control_followups WHERE owner_user_id=$1 ORDER BY updated_at DESC,id LIMIT 50`,[actor.userId])).rows.map(show);
  return {snapshot,sources,followups,scope:'internal_database_snapshot',actualPlatformRevenueCents:null,livePaymentsVerified:false,followupLimit:50};
 });}
 async create(actor:Actor,v:z.infer<typeof followupCreateSchema>){
  admin(actor);if(!this.db.transaction)throw new ShowcaseError(503,'CONTROL_BUSINESS_UNAVAILABLE');
  const requestId=v.requestId.toLowerCase(),inquiryId=v.inquiryId.toLowerCase();
  return this.db.transaction(async tx=>{
   const source=await lockSource(tx,inquiryId);
   await tx.query('SELECT pg_advisory_xact_lock($1)',[1851716092]);
   const prior=(await tx.query<Followup>(`SELECT ${FIELDS} FROM control_followups WHERE owner_user_id=$1 AND request_id=$2`,[actor.userId,requestId])).rows[0];
   if(prior){if(prior.inquiry_id!==inquiryId||prior.source_version!==v.sourceVersion)throw new ShowcaseError(409,'FOLLOWUP_REQUEST_CONFLICT');return {item:show(prior),replayed:true};}
   if(!source||source.source_version!==v.sourceVersion)throw new ShowcaseError(409,'FOLLOWUP_SOURCE_STALE');
   const existing=(await tx.query<Followup>(`SELECT ${FIELDS} FROM control_followups WHERE owner_user_id=$1 AND inquiry_id=$2 AND source_version=$3`,[actor.userId,inquiryId,v.sourceVersion])).rows[0];
   if(existing)throw new ShowcaseError(409,'FOLLOWUP_ALREADY_EXISTS');
   const limits=(await tx.query<{own:number;total:number}>('SELECT count(*) FILTER(WHERE owner_user_id=$1)::int AS own,count(*)::int AS total FROM control_followups',[actor.userId])).rows[0]!;
   if(limits.own>=50||limits.total>=250)throw new ShowcaseError(409,'FOLLOWUP_LIMIT');
   const row=(await tx.query<Followup>(`INSERT INTO control_followups(owner_user_id,inquiry_id,request_id,source_version,source_status,source_qualified,source_quotes) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING ${FIELDS}`,[actor.userId,inquiryId,requestId,source.source_version,source.status,source.qualified,source.quote_count])).rows[0]!;
   return {item:show(row),replayed:false};
  });
 }
 async action(actor:Actor,id:string,v:z.infer<typeof followupActionSchema>){admin(actor);if(!this.db.transaction)throw new ShowcaseError(503,'CONTROL_BUSINESS_UNAVAILABLE');return this.db.transaction(async tx=>{
   const get=async(lock=false)=>(await tx.query<Followup>(`SELECT ${FIELDS} FROM control_followups WHERE id=$1 AND owner_user_id=$2${lock?' FOR UPDATE':''}`,[id,actor.userId])).rows[0];
   const first=await get();if(!first)throw new ShowcaseError(404,'NOT_FOUND');
   const source=await lockSource(tx,first.inquiry_id),row=await get(true);
   if(!row)throw new ShowcaseError(404,'NOT_FOUND');
   if(row.revision!==v.revision||row.state==='stopped'||row.state==='stale'||v.action==='review'&&row.state!=='draft')throw new ShowcaseError(409,'FOLLOWUP_REVISION_CONFLICT');
   if(!source||source.source_version!==row.source_version)throw new ShowcaseError(409,'FOLLOWUP_SOURCE_STALE');
   const changed=(await tx.query<Followup>(`UPDATE control_followups SET state=$3,revision=revision+1,updated_at=clock_timestamp() WHERE id=$1 AND owner_user_id=$2 RETURNING ${FIELDS}`,[id,actor.userId,v.action==='review'?'reviewed':'stopped'])).rows[0]!;
   return {item:show(changed)};
 });}
}
