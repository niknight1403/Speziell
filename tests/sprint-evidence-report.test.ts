import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildSprintEvidenceReport } from '../scripts/sprint-evidence-report.mjs';

const packageJson = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { scripts: Record<string, string> };
const documentation = readFileSync(new URL('../docs/sprint-evidence-report.md', import.meta.url), 'utf8');

function passedRecord(id: number, commit = id.toString(16).padStart(40, '0')) {
  return { id: `S${id}`, status: 'done', commit, tests: [{ name: 'npm test', status: 'passed' }] };
}

describe('S139 sprint evidence report', () => {
  it('keeps done, in-progress, blocked and remaining distinct and accounts for all 100 sprint IDs', () => {
    const report = buildSprintEvidenceReport([
      passedRecord(42, 'a'.repeat(40)),
      { id: 'S43', status: 'in_progress' },
      { id: 'S44', status: 'blocked', reason: 'restore postflight pending' },
      { id: 'S45', status: 'remaining' },
    ]);
    expect(report).toMatchObject({
      status: 'blocked',
      counts: { done: 1, in_progress: 1, blocked: 1, remaining: 97 },
      range: { first: 'S42', last: 'S141' },
    });
    expect(report.sprints.slice(0, 4).map((sprint) => sprint.status)).toEqual(['done', 'in_progress', 'blocked', 'remaining']);
    expect(report.sprints).toHaveLength(100);
  });

  it('downgrades unknown statuses and done records without commit or passed-test evidence to remaining', () => {
    const report = buildSprintEvidenceReport([
      { id: 'S42', status: 'done', tests: [{ name: 'npm test', status: 'passed' }] },
      { id: 'S43', status: 'done', commit: 'b'.repeat(40) },
      { id: 'S44', status: 'done', commit: 'c'.repeat(40), tests: [{ name: 'npm test', status: 'failed' }] },
      { id: 'S45', status: 'green' },
    ]);
    expect(report.status).toBe('remaining');
    expect(report.sprints.slice(0, 4).map((sprint) => sprint.reason)).toEqual([
      'missing_commit_evidence', 'missing_test_evidence', 'test_not_passed', 'unknown_status',
    ]);
    expect(report.counts.done).toBe(0);
  });

  it('downgrades duplicate records and reused commit evidence rather than counting them as done', () => {
    const sharedCommit = 'd'.repeat(40);
    const report = buildSprintEvidenceReport([
      passedRecord(42, sharedCommit),
      passedRecord(42, 'e'.repeat(40)),
      passedRecord(43, sharedCommit),
      passedRecord(44, sharedCommit),
    ]);
    expect(report.sprints[0]).toMatchObject({ status: 'remaining', reason: 'duplicate_records' });
    expect(report.sprints[1]).toMatchObject({ status: 'remaining', reason: 'duplicate_commit_evidence' });
    expect(report.sprints[2]).toMatchObject({ status: 'remaining', reason: 'duplicate_commit_evidence' });
    expect(report.counts.done).toBe(0);
  });

  it('requires commit hashes to occur in the known local revision set when supplied by the CLI', () => {
    const present = 'f'.repeat(40);
    const report = buildSprintEvidenceReport([
      passedRecord(42, 'e'.repeat(40)),
      passedRecord(43, present),
    ], { knownCommits: new Set([present]) });
    expect(report.sprints[0]).toMatchObject({ status: 'remaining', reason: 'commit_not_found' });
    expect(report.sprints[1]).toMatchObject({ status: 'done', commit: present });
  });

  it('marks the complete range done only when every sprint has unique commit and passed-test evidence', () => {
    const records = Array.from({ length: 100 }, (_, index) => passedRecord(index + 42));
    const report = buildSprintEvidenceReport(records);
    expect(report.status).toBe('done');
    expect(report.counts).toEqual({ done: 100, in_progress: 0, blocked: 0, remaining: 0 });
    expect(report.sprints.every((sprint) => sprint.status === 'done')).toBe(true);
  });

  it('wires the local JSON report command and documents non-green missing-evidence handling', () => {
    expect(packageJson.scripts['report:sprint-evidence']).toBe('node scripts/sprint-evidence-report.mjs');
    expect(documentation).toContain('npm run --silent report:sprint-evidence -- evidence.json');
    expect(documentation).toContain('fehlender oder unbekannter Evidenz');
  });
});
