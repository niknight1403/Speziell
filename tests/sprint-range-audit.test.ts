import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildSprintRangeAudit, parseSprintEvidenceLedger } from '../scripts/sprint-range-audit.mjs';

const ledger = readFileSync(new URL('../docs/SPEZIELL_EVOLUTION_S42-S141.md', import.meta.url), 'utf8');
const packageJson = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
  scripts: Record<string, string>;
};
const documentation = readFileSync(new URL('../docs/sprint-range-audit.md', import.meta.url), 'utf8');

function syntheticCommits() {
  return Array.from({ length: 100 }, (_, index) => {
    const id = index + 42;
    return { hash: id.toString(16).padStart(40, '0'), subject: `S${id}: synthetic audit commit` };
  });
}

function auditFrom(records = parseSprintEvidenceLedger(ledger), overrides: Record<string, unknown> = {}) {
  return buildSprintRangeAudit({
    records,
    commits: syntheticCommits(),
    branch: 'autonomous-s42-s141',
    mainRevision: 'a'.repeat(40),
    originMainRevision: 'a'.repeat(40),
    operatorGatesOpen: true,
    linearHistoryVerified: true,
    ...overrides,
  });
}

describe('S141 full-range evidence audit', () => {
  it('lists each sprint from S42 through S141 exactly once and retains every explicit blocked state', () => {
    const records = parseSprintEvidenceLedger(ledger);
    expect(records.map((record) => record.id)).toEqual(Array.from({ length: 100 }, (_, index) => `S${index + 42}`));
    expect(new Set(records.map((record) => record.id)).size).toBe(100);
    expect(records.filter((record) => record.status === 'blocked').map((record) => record.id)).toEqual(['S110', 'S126', 'S127']);
    expect(records.filter((record) => record.status === 'done').every((record) => record.testEvidence.length > 0)).toBe(true);
    expect(records.filter((record) => record.status === 'blocked').every((record) => record.blockerEvidence.length > 0)).toBe(true);
    expect(ledger).toContain('Issues #22 und #23 bleiben offen');
  });

  it('maps one unique local commit and recorded test proof to every sprint without upgrading blockers', () => {
    const audit = auditFrom();
    expect(audit).toMatchObject({
      range: { first: 'S42', last: 'S141' },
      status: 'blocked',
      counts: { blocked: 3, remaining: 0 },
      operator_gates: { issues: ['#22', '#23'], status: 'open' },
      audit_errors: [],
    });
    expect(audit.sprints).toHaveLength(100);
    expect(audit.sprints.every((sprint) => /^[a-f0-9]{40}$/.test(sprint.commit ?? ''))).toBe(true);
    expect(new Set(audit.sprints.map((sprint) => sprint.commit)).size).toBe(100);
    expect(audit.sprints.find((sprint) => sprint.id === 'S42')).toMatchObject({
      status: 'done', test_evidence: expect.arrayContaining(['npm test']),
    });
    expect(audit.sprints.find((sprint) => sprint.id === 'S110')).toMatchObject({
      status: 'blocked', blocker_evidence: expect.stringContaining('Android-System-Dateiauswahl'),
    });
    expect(audit.sprints.find((sprint) => sprint.id === 'S141')?.status).toMatch(/done|in_progress/);
  });

  it('downgrades a completion with no test proof to remaining', () => {
    const records = parseSprintEvidenceLedger(ledger).map((record) => ({ ...record }));
    const target = records.find((record) => record.id === 'S42');
    if (!target) throw new Error('S141_TEST_FIXTURE_S42_MISSING');
    target.testEvidence = [];
    const audit = auditFrom(records);
    expect(audit.sprints[0]).toMatchObject({ status: 'remaining', reason: 'missing_test_evidence' });
    expect(audit.status).toBe('blocked');
  });

  it('fails closed on a missing or duplicate commit, a mislabelled sprint commit, or a non-linear range', () => {
    const commits = syntheticCommits();
    const duplicate = [...commits];
    duplicate[1] = { ...duplicate[1], hash: duplicate[0].hash };
    expect(auditFrom(undefined, { commits: duplicate }).audit_errors).toContain('DUPLICATE_COMMIT_HASH');
    expect(auditFrom(undefined, { commits: commits.slice(1) }).audit_errors).toContain('COMMIT_RANGE_LENGTH_INVALID');
    const wrongSubject = [...commits];
    wrongSubject[20] = { ...wrongSubject[20], subject: 'S60: wrong sprint' };
    expect(auditFrom(undefined, { commits: wrongSubject }).audit_errors).toContain('COMMIT_SUBJECT_SPRINT_MISMATCH');
    expect(auditFrom(undefined, { linearHistoryVerified: false }).audit_errors).toContain('SPRINT_COMMIT_CHAIN_NOT_LINEAR');
  });

  it('accepts only the explicit historical subjects whose commits omit their sprint ID', () => {
    const commits = syntheticCommits();
    commits[29] = { ...commits[29], subject: 'test: keep privacy export docs aligned' };
    commits[73] = { ...commits[73], subject: 'Add loopback-only network guards for internal tests' };
    commits[74] = { ...commits[74], subject: 'Make internal fixtures deterministic and neutral' };
    expect(auditFrom(undefined, { commits }).audit_errors).not.toContain('COMMIT_SPRINT_TAG_MISSING');
    commits[75] = { ...commits[75], subject: 'unmapped historical title' };
    expect(auditFrom(undefined, { commits }).audit_errors).toContain('COMMIT_SPRINT_TAG_MISSING');
  });

  it('refuses changed branch/base or unverified operator gates and documents the expected non-green exit', () => {
    const closed = auditFrom(undefined, { operatorGatesOpen: false });
    expect(closed.audit_errors).toContain('OPERATOR_GATES_NOT_OPEN');
    expect(closed.status).toBe('blocked');
    expect(auditFrom(undefined, { branch: 'main' }).audit_errors).toContain('SPRINT_BRANCH_UNEXPECTED');
    expect(auditFrom(undefined, { originMainRevision: 'b'.repeat(40) }).audit_errors).toContain('MAIN_ORIGIN_REVISION_MISMATCH');
    expect(packageJson.scripts['report:sprint-range-audit']).toBe('node scripts/sprint-range-audit.mjs');
    expect(documentation).toContain('100');
    expect(documentation).toContain('S110 (fehlende Android-Systemdateiauswahl) und S126/S127');
    expect(documentation).toContain('Exitcode 1');
  });
});
