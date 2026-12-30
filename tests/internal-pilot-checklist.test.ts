import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { pilotPlan, type PilotMetrics } from '../src/pilot/plan.js';

const backlog = readFileSync(new URL('../docs/internal-pilot-backlog.md', import.meta.url), 'utf8');
const startMarker = '## S133 · Interne Pilot-Checkliste (Status-Snapshot, kein Startbeschluss)';
const start = backlog.indexOf(startMarker);
const end = backlog.indexOf('\n## P0 – vor Pilotstart', start);
const checklist = start >= 0 && end > start ? backlog.slice(start, end) : '';
const zero: PilotMetrics = { candidates: 0, optedIn: 0, approved: 0, feedback: 0, profiles: 0, inquiries: 0, offers: 0 };

describe('S133 interne Pilot-Checkliste', () => {
  it('bindet den Status-Snapshot an ein Datum und die geprüfte Basisrevision', () => {
    expect(checklist).toContain('Stand: `2026-12-30`; geprüft auf Basisrevision `8aad1651bab40259d19dcb9e9b6288051b25749e`');
    expect(checklist).toContain('kein Startbeschluss');
  });

  it('hält Pilotziele, Zeitfenster und Messregeln unverändert', () => {
    const goals = pilotPlan(1, 'ready', false, zero).map(({ id, from, to, target }) => [id, from, to, target]);
    expect(goals).toEqual([
      ['research', 1, 3, 10],
      ['legal', 1, 3, 1],
      ['feedback', 1, 3, 3],
      ['profiles', 4, 7, 5],
      ['inquiries', 8, 11, 10],
      ['offers', 12, 14, 3],
    ]);
    expect(checklist).toContain('ändert weder Ziele, Zeitfenster noch Messregeln aus [`src/pilot/plan.ts`](../src/pilot/plan.ts)');
  });

  it('enthält keine Kandidatendatensätze und zeigt Betreiber-Gates als offen oder blockiert', () => {
    expect(checklist).toMatch(/keine realen Kandidatendaten verwendet/i);
    expect(checklist).toMatch(/Betreiberprüfung bleibt offen/i);
    expect(checklist).toContain('S126/S127 bleiben bis zu tatsächlichen Restore-Postflights blockiert');
    expect(checklist).toContain('S23_UPLOAD_STATUS_201_GOT_400');
    expect(checklist).toContain('#22 und #23 bleiben offen');
    expect(checklist).toContain('Bleiben gesperrt');
    expect(checklist).toMatch(/kein Startbeschluss und keine Freigabe/i);
    expect(checklist).not.toMatch(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
    expect(checklist).not.toMatch(/https?:\/\//i);
    expect(checklist).not.toMatch(/\b[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/i);
  });
});
