import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const FIRST_SPRINT = 42;
const LAST_SPRINT = 141;
const STATUSES = new Set(['done', 'in_progress', 'blocked', 'remaining']);
const TEST_STATUSES = new Set(['passed', 'failed', 'blocked', 'not_run']);
const COMMIT_PATTERN = /^[a-f0-9]{40}$/;

function sprintNumber(value) {
  if (Number.isInteger(value)) return value;
  if (typeof value === 'string') {
    const match = /^S(\d{2,3})$/.exec(value);
    if (match) return Number(match[1]);
  }
  return null;
}

function doneEvidence(record, knownCommits) {
  if (typeof record.commit !== 'string' || !COMMIT_PATTERN.test(record.commit)) {
    return { status: 'remaining', reason: 'missing_commit_evidence' };
  }
  if (knownCommits && !knownCommits.has(record.commit)) {
    return { status: 'remaining', reason: 'commit_not_found' };
  }
  if (!Array.isArray(record.tests) || record.tests.length === 0) {
    return { status: 'remaining', reason: 'missing_test_evidence' };
  }
  const names = new Set();
  for (const test of record.tests) {
    if (!test || typeof test.name !== 'string' || !test.name.trim() || !TEST_STATUSES.has(test.status)) {
      return { status: 'remaining', reason: 'invalid_test_evidence' };
    }
    if (names.has(test.name)) return { status: 'remaining', reason: 'duplicate_test_evidence' };
    names.add(test.name);
    if (test.status !== 'passed') return { status: 'remaining', reason: 'test_not_passed' };
  }
  return { status: 'done', commit: record.commit, tests: [...names].sort() };
}

export function buildSprintEvidenceReport(records, options = {}) {
  if (!Array.isArray(records)) throw new Error('SPRINT_EVIDENCE_INPUT_INVALID');
  const knownCommits = options?.knownCommits;
  if (knownCommits !== undefined && !(knownCommits instanceof Set)) throw new Error('SPRINT_EVIDENCE_INPUT_INVALID');
  const grouped = new Map();
  for (const record of records) {
    const id = sprintNumber(record?.id);
    if (id === null || id < FIRST_SPRINT || id > LAST_SPRINT) throw new Error('SPRINT_EVIDENCE_ID_INVALID');
    const entries = grouped.get(id) ?? [];
    entries.push(record);
    grouped.set(id, entries);
  }

  const sprints = [];
  for (let id = FIRST_SPRINT; id <= LAST_SPRINT; id += 1) {
    const entries = grouped.get(id) ?? [];
    if (entries.length === 0) {
      sprints.push({ id: `S${id}`, status: 'remaining', reason: 'missing_record' });
      continue;
    }
    if (entries.length > 1) {
      sprints.push({ id: `S${id}`, status: 'remaining', reason: 'duplicate_records' });
      continue;
    }

    const record = entries[0];
    if (!STATUSES.has(record?.status)) {
      sprints.push({ id: `S${id}`, status: 'remaining', reason: 'unknown_status' });
      continue;
    }
    if (record.status === 'done') {
      sprints.push({ id: `S${id}`, ...doneEvidence(record, knownCommits) });
      continue;
    }
    if (record.status === 'blocked') {
      sprints.push({ id: `S${id}`, status: 'blocked', reason: typeof record.reason === 'string' && record.reason.trim()
        ? 'blocker_recorded' : 'blocker_reason_missing' });
      continue;
    }
    if (record.status === 'in_progress') {
      sprints.push({ id: `S${id}`, status: 'in_progress' });
      continue;
    }
    sprints.push({ id: `S${id}`, status: 'remaining', reason: 'not_complete' });
  }

  const committed = new Map();
  for (const sprint of sprints) {
    if (sprint.status !== 'done') continue;
    const ids = committed.get(sprint.commit) ?? [];
    ids.push(sprint);
    committed.set(sprint.commit, ids);
  }
  for (const duplicates of committed.values()) {
    if (duplicates.length < 2) continue;
    for (const sprint of duplicates) {
      sprint.status = 'remaining';
      sprint.reason = 'duplicate_commit_evidence';
      delete sprint.commit;
      delete sprint.tests;
    }
  }

  const counts = { done: 0, in_progress: 0, blocked: 0, remaining: 0 };
  for (const sprint of sprints) counts[sprint.status] += 1;
  const status = counts.done === LAST_SPRINT - FIRST_SPRINT + 1 ? 'done'
    : counts.blocked ? 'blocked'
      : counts.in_progress ? 'in_progress' : 'remaining';
  return { schema: 1, range: { first: 'S42', last: 'S141' }, status, counts, sprints };
}

function main() {
  const args = process.argv.slice(2);
  if (args.length !== 1) {
    console.error('BLOCKED SPRINT_EVIDENCE_USAGE expected one JSON file path');
    process.exitCode = 2;
    return;
  }
  let records;
  try {
    const input = JSON.parse(readFileSync(resolve(args[0]), 'utf8'));
    records = input?.records;
  } catch {
    console.error('BLOCKED SPRINT_EVIDENCE_INPUT_UNREADABLE');
    process.exitCode = 2;
    return;
  }
  let knownCommits;
  try {
    knownCommits = new Set(execFileSync('git', ['rev-list', '--all'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
      .split(/\s+/).filter((commit) => COMMIT_PATTERN.test(commit)));
  } catch {
    console.error('BLOCKED SPRINT_EVIDENCE_GIT_UNAVAILABLE');
    process.exitCode = 2;
    return;
  }
  let report;
  try {
    report = buildSprintEvidenceReport(records, { knownCommits });
  } catch {
    console.error('BLOCKED SPRINT_EVIDENCE_INPUT_INVALID');
    process.exitCode = 2;
    return;
  }
  console.log(JSON.stringify(report, null, 2));
  if (report.status !== 'done') process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
