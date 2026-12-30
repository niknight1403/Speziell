import { createHash } from 'node:crypto';
import { canonicalJson,pilotEvidencePayload, type EvidencePilot } from './evidence.js';
import { legalRevision, readLegalConfig } from '../legal/config.js';
import type { DbExecutor } from '../billing/entitlementService.js';
import { candidateKeys, elapsedDay, pilotPlan, normalizeCompanyName, withinPilotRadius, type PilotMetrics, type PilotState } from './plan.js';

type CandidateStatus = 'candidate' | 'opted_in' | 'approved' | 'feedback' | 'active' | 'withdrawn';
type Action = 'opt_in' | 'approve' | 'feedback' | 'activate' | 'withdraw';
type CandidateInput = { name: string; city: string; niche: 'mikrozement' | 'sonderanfertigung'; sourceUrl: string; evidence: string; status: 'candidate' };
type Candidate = {
  id: string; name: string; city: string; niche: string; source_url: string; evidence: string; status: CandidateStatus;
  profile_id: string | null;
};
type ProfileEvidence = { name: string; company_name: string; latitude: number; longitude: number };
const verifiedProfile = (p: ProfileEvidence) => normalizeCompanyName(p.name)===normalizeCompanyName(p.company_name) && withinPilotRadius(p.latitude,p.longitude);
type Pilot = {
  state: PilotState; started_at: Date | null; ends_at: Date | null; legal_verified_at: Date | null;
  legal_evidence: string | null; legal_notice_revision: string | null; current_notice_revision: string | null; last_tick_at: Date | null; snapshot: Record<string, unknown>;
  decision: string | null; decision_evidence: string | null;
};
export class PilotError extends Error {
  constructor(public readonly status: number, public readonly code: string) { super(code); }
}
const conflict = (code: string): never => { throw new PilotError(409, code); };
const AUDIT_PAGE_SIZE=20;

export class PilotService {
  constructor(private readonly db: DbExecutor, private readonly noticeRevision: ()=>string|null = ()=>legalRevision(readLegalConfig(process.env))) {}
  private async locked<T>(work: (tx: DbExecutor, pilot: Pilot, now: Date) => Promise<T>): Promise<T> {
    if (!this.db.transaction) throw new Error('Pilot requires transaction support');
    return this.db.transaction(async tx => {
      const row = (await tx.query<Pilot & { now: Date }>('SELECT *, clock_timestamp() AS now FROM speziell_pilot WHERE id=1 FOR UPDATE')).rows[0];
      if (!row) throw new Error('Pilot migration missing');
      row.current_notice_revision=this.noticeRevision();
      if (row.state!=='finished' && row.legal_notice_revision && row.legal_notice_revision!==row.current_notice_revision) {
        row.legal_notice_revision=null;
        await tx.query('UPDATE speziell_pilot SET legal_notice_revision=NULL WHERE id=1');
        await this.audit(tx,null,'legal_notice_revision_invalidated');
      }
      if ((row.state === 'running' || row.state === 'paused') && row.ends_at && row.ends_at <= row.now) {
        row.state = 'finished';
        await tx.query("UPDATE speziell_pilot SET state='finished' WHERE id=1");
        await this.audit(tx, null, 'pilot_finished');
      }
      return work(tx, row, row.now);
    });
  }
  private async audit(tx: DbExecutor, actor: string | null, event: string, evidence?: string, candidateId?: string) {
    await tx.query('INSERT INTO pilot_audit (actor_id,event,evidence,candidate_id) VALUES ($1,$2,$3,$4)',
      [actor, event, evidence ?? null, candidateId ?? null]);
  }
  private requireRunning(p: Pilot) { if (p.state !== 'running') conflict('PILOT_NOT_RUNNING'); }
  private effectiveLegal(p: Pilot) { return Boolean(p.legal_verified_at && p.current_notice_revision && p.legal_notice_revision===p.current_notice_revision); }
  private requireLegal(p: Pilot) {
    if (!p.current_notice_revision) conflict('PILOT_LEGAL_NOTICES_REQUIRED');
    if (!this.effectiveLegal(p)) conflict('PILOT_LEGAL_REQUIRED');
  }
  private async measure(tx: DbExecutor, p: Pilot): Promise<PilotMetrics> {
    // Candidate evidence is private research; it is never counted as a registration or contact.
    const counts = (await tx.query<Pick<PilotMetrics,'candidates'|'optedIn'|'approved'|'feedback'>>(
      "SELECT count(*)::int AS candidates, count(*) FILTER (WHERE c.status IN ('opted_in','approved','feedback','active'))::int AS \"optedIn\", count(*) FILTER (WHERE c.status IN ('approved','feedback','active'))::int AS approved, count(*) FILTER (WHERE c.feedback_at IS NOT NULL AND c.status <> 'withdrawn')::int AS feedback FROM pilot_candidates c")).rows[0];
    const active = (await tx.query<ProfileEvidence>("SELECT c.name,sp.company_name,sp.latitude,sp.longitude FROM pilot_candidates c JOIN specialist_profiles sp ON sp.id=c.profile_id JOIN specialist_niches sn ON sn.specialist_id=sp.id JOIN niches n ON n.id=sn.niche_id JOIN specialist_niche_readiness r ON r.specialist_niche_id=sn.id AND r.ready WHERE c.status='active' AND n.slug=c.niche AND sn.is_enabled AND n.is_active")).rows;
    const profiles=active.filter(verifiedProfile).length;
    const linked = (await tx.query<Pick<PilotMetrics,'inquiries'|'offers'>>(
      "SELECT count(*)::int AS inquiries, (SELECT count(DISTINCT i2.id)::int FROM inquiry_matches m JOIN pilot_inquiries pi2 ON pi2.inquiry_id=m.inquiry_id JOIN inquiries i2 ON i2.id=pi2.inquiry_id JOIN inquiry_details d2 ON d2.inquiry_id=i2.id JOIN niches n2 ON n2.id=i2.niche_id WHERE pi2.linked_at >= $1 AND pi2.linked_at < $2 AND i2.created_at >= $1 AND i2.created_at < $2 AND d2.qualified_at >= $1 AND d2.qualified_at < $2 AND i2.status <> 'CANCELED' AND d2.region IN ('heinsberg','52525') AND (n2.slug IN ('mikrozement','sonderanfertigung') OR d2.tags && ARRAY['mikrozement','sonderanfertigung']) AND m.quote_revision IS NOT NULL AND m.status IN ('QUOTED','ACCEPTED') AND m.quoted_amount_eur > 0 AND EXISTS (SELECT 1 FROM inquiry_status_history h WHERE h.inquiry_id=i2.id AND h.to_status='QUOTED' AND h.changed_at >= $1 AND h.changed_at < $2)) AS offers FROM pilot_inquiries pi JOIN inquiry_details d ON d.inquiry_id=pi.inquiry_id JOIN inquiries i ON i.id=pi.inquiry_id JOIN niches n ON n.id=i.niche_id WHERE pi.linked_at >= $1 AND pi.linked_at < $2 AND i.created_at >= $1 AND i.created_at < $2 AND d.qualified_at >= $1 AND d.qualified_at < $2 AND i.status <> 'CANCELED' AND d.region IN ('heinsberg','52525') AND (n.slug IN ('mikrozement','sonderanfertigung') OR d.tags && ARRAY['mikrozement','sonderanfertigung'])",
      [p.started_at, p.ends_at])).rows[0];
    return { ...counts, profiles, ...linked };
  }
  private async reconcile(tx: DbExecutor, p: Pilot, now: Date) {
    // Freeze first final observation to avoid rewriting the retrospective result indefinitely.
    if (p.state === 'finished' && p.snapshot.state === 'finished') return p.snapshot;
    const day = elapsedDay(p.started_at, now);
    const metrics = await this.measure(tx, p);
    const legal = this.effectiveLegal(p);
    const tasks = pilotPlan(day, p.state, legal, metrics);
    const snapshot = { state: p.state, day, legal, metrics, tasks, budgetCents: 0 };
    if (JSON.stringify(p.snapshot) !== JSON.stringify(snapshot)) {
      // jsonb key order is not guaranteed; the SQL comparison is authoritative.
      const result = await tx.query('UPDATE speziell_pilot SET snapshot=$1::jsonb,last_tick_at=$2 WHERE id=1 AND snapshot IS DISTINCT FROM $1::jsonb RETURNING id',
        [JSON.stringify(snapshot), now]);
      if (result.rowCount) await this.audit(tx, null, 'plan_reconciled');
    }
    await tx.query('UPDATE speziell_pilot SET last_tick_at=$1 WHERE id=1', [now]);
    return snapshot;
  }
  async tick() { return this.locked(async (tx,p,now) => {
    if (p.state === 'running' || p.state === 'finished') await this.reconcile(tx,p,now);
  }); }
  async overview() {
    return this.locked(async (tx,p,now) => {
      const plan = await this.reconcile(tx,p,now);
      const candidates = (await tx.query<Candidate>('SELECT id,name,city,niche,source_url,evidence,status,profile_id FROM pilot_candidates ORDER BY created_at,id LIMIT 200')).rows;
      const linked = (await tx.query('SELECT pi.inquiry_id,i.status,d.region,d.qualified_at,pi.linked_at FROM pilot_inquiries pi JOIN inquiry_details d ON d.inquiry_id=pi.inquiry_id JOIN inquiries i ON i.id=pi.inquiry_id ORDER BY pi.linked_at DESC LIMIT 200')).rows;
      const availableInquiries = (await tx.query("SELECT i.id,d.region,d.qualified_at FROM inquiries i JOIN inquiry_details d ON d.inquiry_id=i.id JOIN niches n ON n.id=i.niche_id WHERE i.created_at >= $1 AND i.created_at < $2 AND d.qualified_at >= $1 AND d.qualified_at < $2 AND i.status <> 'CANCELED' AND d.region IN ('heinsberg','52525') AND (n.slug IN ('mikrozement','sonderanfertigung') OR d.tags && ARRAY['mikrozement','sonderanfertigung']) AND NOT EXISTS (SELECT 1 FROM pilot_inquiries pi WHERE pi.inquiry_id=i.id) ORDER BY d.qualified_at DESC LIMIT 100",[p.started_at,p.ends_at])).rows;
      const matchingProfiles = (await tx.query("SELECT DISTINCT c.id AS candidate_id,sp.id AS profile_id,sp.company_name,sp.city,sp.postal_code FROM pilot_candidates c JOIN specialist_profiles sp ON lower(trim(sp.company_name))=lower(trim(c.name)) JOIN specialist_niches sn ON sn.specialist_id=sp.id JOIN niches n ON n.id=sn.niche_id JOIN specialist_niche_readiness r ON r.specialist_niche_id=sn.id AND r.ready WHERE c.status='feedback' AND n.slug=c.niche AND sn.is_enabled AND n.is_active LIMIT 200")).rows;
      return { region: 'Heinsberg', postalCode: '52525', radiusKm: 30, durationDays: 14, start: p.started_at, end: p.ends_at,
        lastTickAt: p.state==='finished' && p.snapshot.state==='finished' ? p.last_tick_at : now, legalEvidence: p.legal_evidence, legalVerified: this.effectiveLegal(p), legalAttested: Boolean(p.legal_verified_at), legalNoticesConfigured: Boolean(p.current_notice_revision),
        canApproveOutreach: p.state === 'running' && this.effectiveLegal(p),
        plan, decision: p.decision, decisionEvidence: p.decision_evidence,
        candidates, linked, availableInquiries, matchingProfiles };
    });
  }
  async auditPage(actorId:string,cursor?:string){
    const cursorClause=cursor?' AND a.id<$2::bigint':'';
    const values=cursor?[actorId,cursor]:[actorId];
    const {rows}=await this.db.query<{id:string;event:string;createdAt:Date}>(
      `SELECT a.id::text AS id,a.event,a.created_at AS "createdAt" FROM pilot_audit a WHERE a.actor_id=$1${cursorClause} ORDER BY a.id DESC LIMIT ${AUDIT_PAGE_SIZE+1}`,
      values,
    );
    const page=rows.slice(0,AUDIT_PAGE_SIZE);
    return {events:page.map(({event,createdAt})=>({event,createdAt})),nextCursor:rows.length>AUDIT_PAGE_SIZE?page.at(-1)!.id:null,limit:AUDIT_PAGE_SIZE};
  }
  /** A true read-only MVCC snapshot. Unlike dashboard GET, this never reconciles or audits. */
  async evidence(){
    if(!this.db.transaction)throw new Error('Pilot evidence requires transactions');
    return this.db.transaction(async tx=>{
      await tx.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const isolation=(await tx.query<{read_only:string;isolation:string}>(
        "SELECT current_setting('transaction_read_only') AS read_only,current_setting('transaction_isolation') AS isolation")).rows[0];
      if(isolation?.read_only!=='on'||isolation.isolation!=='repeatable read')throw new Error('Pilot evidence snapshot isolation missing');
      const row=(await tx.query<Pilot & {now:Date}>(
        'SELECT state,started_at,ends_at,legal_verified_at,legal_notice_revision,last_tick_at,snapshot,decision,clock_timestamp() AS now FROM speziell_pilot WHERE id=1')).rows[0];
      if(!row)throw new Error('Pilot migration missing');
      row.current_notice_revision=this.noticeRevision();
      const metrics=await this.measure(tx,row);
      const stages=(await tx.query<{status:string;count:number}>('SELECT status,count(*)::int AS count FROM pilot_candidates GROUP BY status')).rows;
      const events=(await tx.query<{event:string;count:number;latest:Date}>('SELECT event,count(*)::int AS count,max(created_at) AS latest FROM pilot_audit GROUP BY event')).rows;
      const report=pilotEvidencePayload(row as EvidencePilot,metrics,stages,events);
      return {report,sha256:createHash('sha256').update(canonicalJson(report),'utf8').digest('hex'),canonicalization:'sorted-keys-utf8-compact-json-v1'};
    });
  }
  async control(actor: string, action: 'start'|'pause'|'resume') {
    return this.locked(async (tx,p,now) => {
      const expected = { start: 'ready', pause: 'running', resume: 'paused' };
      if (p.state !== expected[action]) conflict('PILOT_INVALID_TRANSITION');
      if (action === 'start') {
        p.started_at = now;
        p.ends_at = new Date(now.getTime() + 14 * 86_400_000);
        await tx.query("UPDATE speziell_pilot SET state='running',started_at=$1,ends_at=$2 WHERE id=1", [p.started_at,p.ends_at]);
      } else await tx.query('UPDATE speziell_pilot SET state=$1 WHERE id=1', [action === 'pause' ? 'paused' : 'running']);
      p.state = action === 'pause' ? 'paused' : 'running';
      await this.audit(tx,actor,'control_'+action);
      return this.reconcile(tx,p,now);
    });
  }
  async legal(actor: string, verified: boolean, evidence: string) {
    return this.locked(async (tx,p,now) => {
      if (p.state === 'finished') conflict('PILOT_FINISHED');
      if (verified && !p.current_notice_revision) conflict('PILOT_LEGAL_NOTICES_REQUIRED');
      p.legal_verified_at = verified ? now : null;
      p.legal_notice_revision=verified ? p.current_notice_revision : null;
      await tx.query('UPDATE speziell_pilot SET legal_verified_at=$1,legal_verified_by=$2,legal_evidence=$3,legal_notice_revision=$4 WHERE id=1',
        [p.legal_verified_at, verified ? actor : null, evidence, p.legal_notice_revision]);
      // Revoke existing outreach approvals: fresh review required after gate restoration.
      if (!verified) await tx.query("UPDATE pilot_candidates SET status='opted_in',approved_at=NULL,profile_id=NULL,updated_at=$1 WHERE status IN ('approved','feedback','active')", [now]);
      await this.audit(tx,actor,verified ? 'legal_attested' : 'legal_revoked',evidence);
      return this.reconcile(tx,p,now);
    });
  }
  async importCandidates(actor: string, candidates: CandidateInput[]) {
    const normalized = candidates.map(c => {
      try { return { ...c, ...candidateKeys(c.name,c.sourceUrl) }; }
      catch { throw new PilotError(400,'PILOT_INVALID_SOURCE'); }
    });
    return this.locked(async (tx,p,now) => {
      if (p.state === 'finished') conflict('PILOT_FINISHED');
      const count = (await tx.query<{ n: number }>('SELECT count(*)::int AS n FROM pilot_candidates')).rows[0].n;
      let added = 0;
      for (const c of normalized) {
        const result = await tx.query<{ id: string }>(
          'INSERT INTO pilot_candidates (name,city,niche,source_url,evidence,name_key,url_key) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING RETURNING id',
          [c.name,c.city,c.niche,c.sourceUrl,c.evidence,c.nameKey,c.urlKey]);
        if (result.rows[0]) { added++; if (count+added>200) conflict('PILOT_CANDIDATE_LIMIT'); await this.audit(tx,actor,'candidate_imported',undefined,result.rows[0].id); }
      }
      await this.reconcile(tx,p,now);
      return { added, duplicates: candidates.length - added };
    });
  }
  async candidateAction(actor: string, id: string, action: Action, evidence: string, profileId?: string) {
    return this.locked(async (tx,p,now) => {
      if (action !== 'withdraw') this.requireRunning(p);
      const c = (await tx.query<Candidate>('SELECT * FROM pilot_candidates WHERE id=$1 FOR UPDATE',[id])).rows[0];
      if (!c) throw new PilotError(404,'NOT_FOUND');
      const expected = { opt_in:'candidate', approve:'opted_in', feedback:'approved', activate:'feedback' };
      if (action === 'withdraw') {
        if (c.status === 'withdrawn') conflict('PILOT_INVALID_TRANSITION');
        await tx.query("UPDATE pilot_candidates SET status='withdrawn',profile_id=NULL,updated_at=$2 WHERE id=$1",[id,now]);
      } else {
        if (c.status !== expected[action]) conflict('PILOT_INVALID_TRANSITION');
        if (action !== 'opt_in') this.requireLegal(p);
        if (action === 'opt_in') await tx.query("UPDATE pilot_candidates SET status='opted_in',consent_at=$2,updated_at=$2 WHERE id=$1",[id,now]);
        if (action === 'approve') await tx.query("UPDATE pilot_candidates SET status='approved',approved_at=$2,updated_at=$2 WHERE id=$1",[id,now]);
        if (action === 'feedback') await tx.query("UPDATE pilot_candidates SET status='feedback',feedback_at=$2,updated_at=$2 WHERE id=$1",[id,now]);
        if (action === 'activate') {
          if (!profileId) throw new PilotError(400,'VALIDATION_FAILED');
          const exists = (await tx.query<Omit<ProfileEvidence,'name'>>(
            'SELECT sp.company_name,sp.latitude,sp.longitude FROM specialist_profiles sp JOIN specialist_niches sn ON sn.specialist_id=sp.id JOIN niches n ON n.id=sn.niche_id JOIN specialist_niche_readiness r ON r.specialist_niche_id=sn.id AND r.ready WHERE sp.id=$1 AND n.slug=$2 AND n.is_active AND sn.is_enabled AND NOT EXISTS (SELECT 1 FROM pilot_candidates WHERE profile_id=$1)',[profileId,c.niche])).rows[0];
          if (!exists || !verifiedProfile({...exists,name:c.name})) conflict('PILOT_PROFILE_UNVERIFIED');
          await tx.query("UPDATE pilot_candidates SET status='active',profile_id=$2,activated_at=$3,updated_at=$3 WHERE id=$1",[id,profileId,now]);
        }
      }
      await this.audit(tx,actor,'candidate_'+action,evidence,id);
      return this.reconcile(tx,p,now);
    });
  }
  async linkInquiry(actor: string, inquiryId: string, evidence: string) {
    return this.locked(async (tx,p,now) => {
      this.requireRunning(p); this.requireLegal(p);
      const found = (await tx.query(
        "SELECT i.id FROM inquiries i JOIN inquiry_details d ON d.inquiry_id=i.id JOIN niches n ON n.id=i.niche_id WHERE i.id=$1 AND i.created_at >= $2 AND i.created_at < $3 AND d.qualified_at >= $2 AND d.qualified_at < $3 AND i.status <> 'CANCELED' AND d.region IN ('heinsberg','52525') AND (n.slug IN ('mikrozement','sonderanfertigung') OR d.tags && ARRAY['mikrozement','sonderanfertigung'])", [inquiryId,p.started_at,p.ends_at])).rows[0];
      if (!found) conflict('PILOT_INQUIRY_UNVERIFIED');
      const inserted = await tx.query('INSERT INTO pilot_inquiries (inquiry_id,operator_id,evidence,linked_at) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING inquiry_id',
        [inquiryId,actor,evidence,now]);
      if (inserted.rowCount) await this.audit(tx,actor,'inquiry_linked',evidence);
      return this.reconcile(tx,p,now);
    });
  }
  async decide(actor: string, decision: 'continue'|'revise'|'stop', evidence: string) {
    return this.locked(async (tx,p,now) => {
      if (p.state !== 'finished') conflict('PILOT_NOT_FINISHED');
      await this.reconcile(tx,p,now);
      await tx.query('UPDATE speziell_pilot SET decision=$1,decision_evidence=$2 WHERE id=1',[decision,evidence]);
      await this.audit(tx,actor,'decision_'+decision,evidence);
      return { decision };
    });
  }
}
