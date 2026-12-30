import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { elapsedDay } from '../src/pilot/plan.js';

const smoke=readFileSync(new URL('../scripts/smoke-pilot.mjs',import.meta.url),'utf8');

describe('S112 deterministische Pilot-Zeitgrenzen',()=>{
  it('wechselt am festen 14.-Tag-Beginn reproduzierbar über die Tagesgrenze',()=>{
    const start=new Date('2026-12-25T10:00:00.000Z');
    const dayFourteen=new Date(start.getTime()+13*24*60*60*1000);
    expect(elapsedDay(start,new Date(dayFourteen.getTime()-1))).toBe(13);
    expect(elapsedDay(start,dayFourteen)).toBe(14);
    expect(elapsedDay(start,new Date(dayFourteen.getTime()+1))).toBe(14);
  });

  it('setzt den Ablauf im Pilot-Smoke über den kontrollierten DB-Zeitpunkt statt durch Warten',()=>{
    const clockMarker='// Expiry and periodic tick exercised using test-only DB clock adjustment.';
    const clockStart=smoke.indexOf(clockMarker);
    const tick=smoke.indexOf('await new PilotService(db).tick();',clockStart);
    expect(clockStart).toBeGreaterThanOrEqual(0);
    expect(tick).toBeGreaterThan(clockStart);
    const boundary=smoke.slice(clockStart,tick);
    expect(boundary).toContain("UPDATE speziell_pilot SET started_at=now()-interval '336 hours 1 second',ends_at=now()-interval '1 second' WHERE id=1");
    expect(boundary).not.toMatch(/setTimeout|sleep\s*\(/i);
  });
});
