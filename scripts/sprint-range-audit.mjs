import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const FIRST_SPRINT = 42;
const LAST_SPRINT = 141;
const SPRINT_COUNT = LAST_SPRINT - FIRST_SPRINT + 1;
const VALID_STATUSES = new Set(['done', 'in_progress', 'blocked', 'remaining']);
const COMMIT_PATTERN = /^[a-f0-9]{40}$/;
const EXPECTED_BRANCH = 'autonomous-s42-s141';
const UNTAGGED_SUBJECTS = new Map([
  [71, 'test: keep privacy export docs aligned'],
  [72, 'fix: cap mutation request bodies'],
  [73, 'fix: verify media upload headers'],
  [78, 'test: verify pagination bounds across list routes'],
  [79, 'fix: reject malformed pagination cursors'],
  [80, 'test: verify literal SQL search and pagination'],
  [81, 'test: reject mass-assignment fields at API boundaries'],
  [82, 'fix: validate JPEG frame bounds before decoding'],
  [83, 'fix: validate PDF upload header contract'],
  [84, 'fix: preserve JPEG EXIF orientation when stripping metadata'],
  [85, 'test: cover craft video codec and abort cleanup'],
  [86, 'feat: bind craft media access to exact revisions'],
  [87, 'feat: bind craft media to exact owners'],
  [88, 'test: lock craft collection member lifecycle'],
  [89, 'feat: bind inspirations to exact craft reviews'],
  [90, 'test: verify Unikate catalog revision filters'],
  [91, 'test: announce Unikate media and moderation statuses'],
  [92, 'test: enforce Studio admin role boundaries'],
  [93, 'test: prevent stale control center metrics'],
  [99, 'test: verify studio follow-up retry after network drop'],
  [115, 'Add loopback-only network guards for internal tests'],
  [116, 'Make internal fixtures deterministic and neutral'],
]);
const PROJECT_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

function proofCommands(line) {
  const values = [...line.matchAll(/`([^`]+)`/g)].map((match) => match[1].trim());
  return [...new Set(values.filter((value) => /^(?:npm(?: run)?\b|node\b|npx\b|CHROME_BIN=|SPEZIELL_[A-Z0-9_]+=|git diff\b)/i.test(value)))];
}

export function parseSprintEvidenceLedger(markdown) {
  if (typeof markdown !== 'string') throw new Error('SPRINT_RANGE_LEDGER_INVALID');
  const sectionStart = markdown.indexOf('## Ausführungsstatus');
  const sectionEnd = markdown.indexOf('Alle Änderungen bleiben', sectionStart);
  if (sectionStart < 0 || sectionEnd < 0) throw new Error('SPRINT_RANGE_LEDGER_SECTION_MISSING');
  const lines = markdown.slice(sectionStart, sectionEnd).split(/\r?\n/);
  const records = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const statusMatch = /^\s*-\s*\*\*(done|in_progress|blocked|remaining):\*\*/.exec(line);
    if (!statusMatch) continue;
    const matches = [...line.matchAll(/\bS(\d{2,3})\s+[—-]/g)];
    for (let matchIndex = 0; matchIndex < matches.length; matchIndex += 1) {
      const match = matches[matchIndex];
      const idNumber = Number(match[1]);
      const nextStart = matches[matchIndex + 1]?.index ?? line.length;
      const noteStart = (match.index ?? 0) + match[0].length;
      const note = line.slice(noteStart, nextStart).trim();
      if (idNumber < FIRST_SPRINT || idNumber > LAST_SPRINT) continue;
      records.push({
        id: `S${idNumber}`,
        status: statusMatch[1],
        testEvidence: proofCommands(line),
        blockerEvidence: statusMatch[1] === 'blocked' ? note : '',
        lineNumber: index + 1 + markdown.slice(0, sectionStart).split(/\r?\n/).length - 1,
      });
    }
  }
  return records;
}

function sprintNumber(value) {
  const match = typeof value === 'string' ? /^S(\d{2,3})$/.exec(value) : null;
  return match ? Number(match[1]) : null;
}

function normalizeCommit(item) {
  if (typeof item === 'string') return { hash: item, subject: '' };
  return { hash: item?.hash, subject: item?.subject ?? '' };
}

export function buildSprintRangeAudit(input) {
  if (!input || typeof input !== 'object' || !Array.isArray(input.records) || !Array.isArray(input.commits)) {
    throw new Error('SPRINT_RANGE_INPUT_INVALID');
  }
  const errors = new Set();
  const { records, commits } = input;
  if (commits.length !== SPRINT_COUNT) errors.add('COMMIT_RANGE_LENGTH_INVALID');
  if (input.branch !== EXPECTED_BRANCH) errors.add('SPRINT_BRANCH_UNEXPECTED');
  if (typeof input.mainRevision !== 'string' || !COMMIT_PATTERN.test(input.mainRevision)
    || input.mainRevision !== input.originMainRevision) errors.add('MAIN_ORIGIN_REVISION_MISMATCH');
  if (input.linearHistoryVerified !== true) errors.add('SPRINT_COMMIT_CHAIN_NOT_LINEAR');
  if (input.operatorGatesOpen !== true) errors.add('OPERATOR_GATES_NOT_OPEN');

  const grouped = new Map();
  for (const record of records) {
    const id = sprintNumber(record?.id);
    if (id === null || id < FIRST_SPRINT || id > LAST_SPRINT) {
      errors.add('SPRINT_RECORD_ID_INVALID');
      continue;
    }
    const entries = grouped.get(id) ?? [];
    entries.push(record);
    grouped.set(id, entries);
  }

  const normalizedCommits = commits.map(normalizeCommit);
  const hashCounts = new Map();
  for (const commit of normalizedCommits) {
    if (typeof commit.hash !== 'string' || !COMMIT_PATTERN.test(commit.hash)) {
      errors.add('COMMIT_HASH_INVALID');
      continue;
    }
    hashCounts.set(commit.hash, (hashCounts.get(commit.hash) ?? 0) + 1);
  }
  if ([...hashCounts.values()].some((count) => count > 1)) errors.add('DUPLICATE_COMMIT_HASH');

  const sprints = [];
  for (let id = FIRST_SPRINT; id <= LAST_SPRINT; id += 1) {
    const entries = grouped.get(id) ?? [];
    const commit = normalizedCommits[id - FIRST_SPRINT];
    let status = 'remaining';
    let reason;
    let testEvidence = [];
    let blockerEvidence = '';

    if (entries.length === 0) reason = 'missing_ledger_record';
    else if (entries.length > 1) reason = 'duplicate_ledger_record';
    else {
      const record = entries[0];
      status = VALID_STATUSES.has(record.status) ? record.status : 'remaining';
      if (!VALID_STATUSES.has(record.status)) reason = 'unknown_status';
      testEvidence = Array.isArray(record.testEvidence)
        ? record.testEvidence.filter((item) => typeof item === 'string' && item.trim()) : [];
      blockerEvidence = typeof record.blockerEvidence === 'string' ? record.blockerEvidence.trim() : '';
      if (status === 'done' && testEvidence.length === 0) {
        status = 'remaining';
        reason = 'missing_test_evidence';
      } else if (status === 'blocked' && blockerEvidence.length === 0) {
        status = 'remaining';
        reason = 'missing_blocker_evidence';
      } else if (status === 'remaining' || status === 'in_progress') {
        reason = status === 'remaining' ? 'not_complete' : 'in_progress';
      }
    }

    if (!commit || typeof commit.hash !== 'string' || !COMMIT_PATTERN.test(commit.hash)) {
      status = 'remaining';
      reason = 'missing_commit_evidence';
    } else {
      const taggedIds = [...commit.subject.matchAll(/\bS(\d{2,3})\b/g)].map((match) => Number(match[1]));
      if (taggedIds.length > 0 && (taggedIds.length !== 1 || taggedIds[0] !== id)) {
        errors.add('COMMIT_SUBJECT_SPRINT_MISMATCH');
        status = 'remaining';
        reason = 'commit_subject_mismatch';
      } else if (taggedIds.length === 0 && UNTAGGED_SUBJECTS.get(id) !== commit.subject) {
        errors.add('COMMIT_SPRINT_TAG_MISSING');
        status = 'remaining';
        reason = 'commit_subject_unmapped';
      }
      if (hashCounts.get(commit.hash) !== 1) {
        status = 'remaining';
        reason = 'duplicate_commit_evidence';
      }
    }

    sprints.push({
      id: `S${id}`,
      status,
      ...(reason ? { reason } : {}),
      ...(commit?.hash && COMMIT_PATTERN.test(commit.hash) ? { commit: commit.hash } : {}),
      test_evidence: testEvidence,
      ...(blockerEvidence ? { blocker_evidence: blockerEvidence } : {}),
    });
  }

  const counts = { done: 0, in_progress: 0, blocked: 0, remaining: 0 };
  for (const sprint of sprints) counts[sprint.status] += 1;
  const status = errors.size > 0 || counts.blocked > 0 ? 'blocked'
    : counts.in_progress > 0 || counts.remaining > 0 ? 'remaining' : 'done';
  return {
    schema: 1,
    range: { first: 'S42', last: 'S141' },
    status,
    counts,
    branch: input.branch,
    main_revision: input.mainRevision,
    operator_gates: { issues: ['#22', '#23'], status: input.operatorGatesOpen ? 'open' : 'unverified' },
    audit_errors: [...errors].sort(),
    sprints,
  };
}

function gitText(args) {
  return execFileSync('git', args, { cwd: PROJECT_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
}

function readLocalAuditInputs(markdown) {
  const branch = gitText(['branch', '--show-current']);
  const mainRevision = gitText(['rev-parse', 'main']);
  const originMainRevision = gitText(['rev-parse', 'origin/main']);
  const head = gitText(['rev-parse', 'HEAD']);
  const commitsOutput = gitText(['log', '--reverse', '--first-parent', '--format=%H%x1f%s%x1f%P', 'main..HEAD']);
  const commits = commitsOutput ? commitsOutput.split(/\r?\n/).map((line) => {
    const [hash, subject, parents = ''] = line.split('\x1f');
    return { hash, subject, parents: parents.trim().split(/\s+/).filter(Boolean) };
  }) : [];
  const allCommitCount = Number(gitText(['rev-list', '--count', 'main..HEAD']));
  let linearHistoryVerified = commits.length === SPRINT_COUNT && allCommitCount === commits.length;
  let prior = mainRevision;
  for (const commit of commits) {
    if (commit.parents.length !== 1 || commit.parents[0] !== prior) linearHistoryVerified = false;
    prior = commit.hash;
  }
  if (prior !== head) linearHistoryVerified = false;
  const operatorGatesOpen = markdown.includes('Issues #22 und #23 bleiben offen')
    && markdown.includes('Issue-Gates #22 und #23 bleiben Betreiberentscheidungen');
  return {
    branch, mainRevision, originMainRevision, commits, linearHistoryVerified, operatorGatesOpen,
  };
}

function main() {
  try {
    const markdown = readFileSync(resolve(PROJECT_ROOT, 'docs/SPEZIELL_EVOLUTION_S42-S141.md'), 'utf8');
    const audit = buildSprintRangeAudit({
      records: parseSprintEvidenceLedger(markdown),
      ...readLocalAuditInputs(markdown),
    });
    console.log(JSON.stringify(audit, null, 2));
    if (audit.status !== 'done') process.exitCode = 1;
  } catch {
    console.error('BLOCKED SPRINT_RANGE_AUDIT_INPUT_OR_GIT_INVALID');
    process.exitCode = 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
