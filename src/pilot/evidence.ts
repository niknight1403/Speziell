import { elapsedDay,pilotPlan,type PilotMetrics,type PilotState } from './plan.js';

const METRICS=['candidates','optedIn','approved','feedback','profiles','inquiries','offers'] as const;
const STAGES=['candidate','opted_in','approved','feedback','active','withdrawn'] as const;
const EVENTS=['control_start','control_pause','control_resume','pilot_finished','plan_reconciled',
  'legal_attested','legal_revoked','legal_notice_revision_invalidated','candidate_imported',
  'candidate_opt_in','candidate_approve','candidate_feedback','candidate_activate','candidate_withdraw',
  'inquiry_linked','decision_continue','decision_revise','decision_stop'] as const;
export type EvidencePilot={
  state:PilotState;started_at:Date|null;ends_at:Date|null;legal_verified_at:Date|null;
  legal_notice_revision:string|null;current_notice_revision:string|null;
  last_tick_at:Date|null;snapshot:Record<string,unknown>;decision:string|null;now:Date;
};
/** Compact deterministic JSON with recursively sorted keys; not a signature. */
export function canonicalJson(value:unknown):string{
  if(value===null||typeof value==='string'||typeof value==='boolean')return JSON.stringify(value);
  if(typeof value==='number'&&Number.isFinite(value))return JSON.stringify(value);
  if(Array.isArray(value))return '['+value.map(canonicalJson).join(',')+']';
  if(value&&typeof value==='object')return '{'+Object.keys(value).sort().map(key=>JSON.stringify(key)+':'+canonicalJson((value as Record<string,unknown>)[key])).join(',')+'}';
  throw new Error('Invalid canonical value');
}
function metricProjection(input:unknown):PilotMetrics{
  if(!input||typeof input!=='object')throw new Error('Invalid metrics');
  return Object.fromEntries(METRICS.map(key=>{
    const value=(input as Record<string,unknown>)[key];
    if(typeof value!=='number'||!Number.isSafeInteger(value)||value<0)throw new Error('Invalid metric');
    return [key,value];
  })) as unknown as PilotMetrics;
}
const iso=(value:Date|null)=>value?value.toISOString():null;

export function pilotEvidencePayload(p:EvidencePilot,measure: PilotMetrics,stages:Array<{status:string;count:number}>,events:Array<{event:string;count:number;latest:Date}>){
  const expired=(p.state==='running'||p.state==='paused')&&Boolean(p.ends_at&&p.ends_at<=p.now);
  const effectiveState:PilotState=expired?'finished':p.state;
  const legalNow=Boolean(p.legal_verified_at&&p.current_notice_revision&&p.legal_notice_revision===p.current_notice_revision);
  const frozen=p.state==='finished'&&p.snapshot.state==='finished';
  const liveMetrics=metricProjection(measure);
  const metrics=frozen?metricProjection(p.snapshot.metrics):liveMetrics;
  const day=frozen?p.snapshot.day:elapsedDay(p.started_at,p.now);
  const legalAtMeasurement=frozen?p.snapshot.legal:legalNow;
  if(typeof day!=='number'||!Number.isInteger(day)||day<0||day>14||typeof legalAtMeasurement!=='boolean')throw new Error('Invalid snapshot');
  const definedTasks=pilotPlan(day,effectiveState,legalAtMeasurement,metrics);
  // Keep the historical task outcomes, without trusting arbitrary strings
  // embedded in JSONB. Use the fixed task descriptions and allowed statuses.
  const tasks=frozen?definedTasks.map(def=>{
    const raw=Array.isArray(p.snapshot.tasks)?p.snapshot.tasks.find(x=>x&&x.id===def.id):null;
    if(!raw||!['complete','missed','blocked','paused','planned','overdue','ready'].includes(raw.status)||
      ![raw.from,raw.to,raw.completed,raw.target].every(v=>Number.isSafeInteger(v)&&v>=0))throw new Error('Invalid historical task');
    return {...def,from:raw.from,to:raw.to,completed:raw.completed,target:raw.target,status:raw.status,
      reason:raw.reason==='Rechtliches Gate zum Abgleich nicht freigegeben'?raw.reason:null};
  }):definedTasks;
  let reconciliation='not_reconciled';
  if(expired)reconciliation='expiry_pending';
  else if(frozen)reconciliation='frozen_final';
  else if(p.last_tick_at){
    const live={state:effectiveState,day,legal:legalAtMeasurement,metrics,tasks,budgetCents:0};
    reconciliation=canonicalJson(p.snapshot)===canonicalJson(live)?'current':'changes_pending';
  }
  const candidateStages=Object.fromEntries(STAGES.map(status=>[status,stages.find(x=>x.status===status)?.count??0]));
  const auditEvents=Object.fromEntries(EVENTS.map(event=>[event,events.find(x=>x.event===event)?.count??0]));
  const otherAuditCount=events.filter(x=>!(EVENTS as readonly string[]).includes(x.event)).reduce((n,x)=>n+x.count,0);
  const latestAudit=events.reduce<Date|null>((last,x)=>!last||x.latest>last?x.latest:last,null);
  // Only explicit allowlisted keys, enums, numeric counts and own DB timestamps.
  // Never serialize the raw snapshot, candidate records, IDs, free-form evidence or actor details.
  return {
    schemaVersion:'speziell-pilot-evidence-v1',
    capturedAt:p.now.toISOString(),consistency:'postgresql-repeatable-read-read-only',
    region:{name:'Heinsberg',postalCode:'52525',radiusKm:30,durationDays:14},
    status:{stored:p.state,effective:effectiveState,day,startedAt:iso(p.started_at),endsAt:iso(p.ends_at),
      lastReconciledAt:iso(p.last_tick_at),reconciliation,decision:['continue','revise','stop'].includes(p.decision??'')?p.decision:null},
    measurement:{basis:frozen?'frozen_final_snapshot':'live_read_snapshot',
      asOf:iso(frozen?p.last_tick_at:p.now),legalAtMeasurement,
      // Current criteria only; frozen snapshots retain the definition from their own historic reconcile.
      criteria:frozen?'historical_snapshot_definition':'S26-region-and-matching-ready'},
    gate:{noticesConfigured:Boolean(p.current_notice_revision),operatorAttested:Boolean(p.legal_verified_at),currentLegal:legalNow,
      canApproveOutreach:effectiveState==='running'&&legalNow},
    metrics,tasks,currentCandidateStages:candidateStages,
    audit:{counts:auditEvents,otherCount:otherAuditCount,lastEventAt:iso(latestAudit)},
    safeguards:{budgetCents:0,automatedOutreachImplemented:false,automatedPaymentsImplemented:false,
      externalManualActivity:'not_tracked',consentCounts:'operator_documentation_not_external_verification',
      inquiryRegionBasis:'declared_heinsberg_or_52525_and_operator_evidence_not_geocoded',
      integrity:'sha256_consistency_not_authenticity_signature'}
  };
}
