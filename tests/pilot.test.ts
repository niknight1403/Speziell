import { describe, expect, it } from 'vitest';
import {canonicalJson,pilotEvidencePayload,type EvidencePilot} from '../src/pilot/evidence.js';
import { candidateKeys, elapsedDay, pilotPlan, withinPilotRadius, type PilotMetrics } from '../src/pilot/plan.js';

const zero: PilotMetrics = { candidates:0,optedIn:0,approved:0,feedback:0,profiles:0,inquiries:0,offers:0 };
describe('Pilot plan',()=>{
  it('uses 14 calendar days from actual start and clamps out-of-range time',()=>{
    const s=new Date('2026-12-25T10:00:00Z');
    expect(elapsedDay(null,s)).toBe(0);
    expect(elapsedDay(s,s)).toBe(1);
    expect(elapsedDay(s,new Date('2026-12-26T10:00:00Z'))).toBe(2);
    expect(elapsedDay(s,new Date('2027-02-01T10:00:00Z'))).toBe(14);
  });
  it('does not convert research into leads; blocks outreach without legal evidence',()=>{
    const tasks=pilotPlan(9,'running',false,{...zero,candidates:12});
    expect(tasks.find(t=>t.id==='research')?.status).toBe('complete');
    expect(tasks.find(t=>t.id==='inquiries')).toMatchObject({status:'blocked',completed:0});
    expect(tasks.find(t=>t.id==='offers')).toMatchObject({status:'blocked',completed:0});
  });
  it('shows overdue / upcoming / ready and missed independently of other performed work',()=>{
    const tasks=pilotPlan(8,'running',true,{...zero,candidates:12});
    expect(tasks.find(t=>t.id==='feedback')?.status).toBe('overdue');
    expect(tasks.find(t=>t.id==='inquiries')?.status).toBe('ready');
    expect(tasks.find(t=>t.id==='offers')?.status).toBe('planned');
    expect(pilotPlan(14,'finished',true,zero).find(t=>t.id==='offers')?.status).toBe('missed');
    expect(pilotPlan(7,'paused',true,zero).find(t=>t.id==='profiles')?.status).toBe('paused');
  });
});
it('retains the legal blocker reason in the final missed task',()=>{
  expect(pilotPlan(14,'finished',false,zero).find(t=>t.id==='offers')).toMatchObject({status:'missed',reason:'Rechtliches Gate zum Abgleich nicht freigegeben'});
});
it('checks real profile coordinates in the 30 km pilot area',()=>{
  expect(withinPilotRadius(51.06,6.1)).toBe(true);
  expect(withinPilotRadius(51.05,6.2)).toBe(true);
  expect(withinPilotRadius(52,13)).toBe(false);
  expect(withinPilotRadius(NaN,6.1)).toBe(false);
});
describe('Candidate import normalization',()=>{
  it('deduplicates equivalent names and URLs, removes tracking and fragments',()=>{
    const a=candidateKeys('Müller GmbH','https://www.example.org/leistungen/?utm=abc#x');
    const b=candidateKeys('Muller-GmbH','http://example.org/leistungen');
    expect(a.nameKey).toBe(b.nameKey);
    expect(a.urlKey).toBe(b.urlKey);
    expect(a.sourceUrl).not.toContain('utm=');
  });
  it.each(['file:///etc/passwd','javascript:alert(1)','https://u:p@example.org/','http://127.0.0.1/','http://localhost/'])('rejects unusable sources %s',url=>{
    expect(()=>candidateKeys('Testbetrieb',url)).toThrow();
  });
});

describe('Private evidence projection',()=>{
  const now=new Date('2027-01-15T10:00:00Z'),start=new Date('2027-01-01T10:00:00Z');
  const row:EvidencePilot={state:'paused',started_at:start,ends_at:now,legal_verified_at:null,legal_notice_revision:null,current_notice_revision:null,last_tick_at:start,snapshot:{},decision:null,now};
  it('projects expiry without changing stored state and never includes arbitrary audit keys',()=>{
    const report=pilotEvidencePayload(row,zero,[],[{event:'PRIVATE_TOKEN',count:3,latest:now}]);
    expect(report.status).toMatchObject({stored:'paused',effective:'finished',reconciliation:'expiry_pending',day:14});
    expect(report.audit.otherCount).toBe(3);expect(JSON.stringify(report)).not.toContain('PRIVATE_TOKEN');
    expect(row.state).toBe('paused');
  });
  it('frozen historical snapshot retains actual historical count and task outcomes',()=>{
    const metrics={...zero,candidates:11};
    const tasks=pilotPlan(14,'finished',false,metrics);
    const report=pilotEvidencePayload({...row,state:'finished',snapshot:{state:'finished',day:14,legal:false,metrics,tasks,private:'PRIVATE_NOTE'}},zero,[{status:'withdrawn',count:3}],[]);
    expect(report.measurement.basis).toBe('frozen_final_snapshot');
    expect(report.metrics.candidates).toBe(11);expect(report.tasks.find(t=>t.id==='research')?.status).toBe('complete');
    expect(report.currentCandidateStages.withdrawn).toBe(3);expect(JSON.stringify(report)).not.toContain('PRIVATE_NOTE');
  });
  it('canonicalizes nested JSON independent of insertion order, not value',()=>{
    expect(canonicalJson({z:2,a:{y:1,x:[3,2]}})).toBe(canonicalJson({a:{x:[3,2],y:1},z:2}));
    expect(canonicalJson({z:2})).not.toBe(canonicalJson({z:3}));
  });
});
