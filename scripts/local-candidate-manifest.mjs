import { createHash } from 'node:crypto';

const REVISION_PATTERN = /^[a-f0-9]{40}$/;
const DIGEST_PATTERN = /^[a-f0-9]{64}$/;
const REQUIRED_TESTS = ['unit_tests', 'typecheck', 'build'];
const ALLOWED_TESTS = new Set(['unit_tests', 'typecheck', 'build', 'internal_guards', 'postgresql_integrity', 'full_internal_e2e']);
const TEST_STATUSES = new Set(['passed', 'failed', 'blocked', 'not_run']);

export function buildLocalCandidateManifest(input) {
  if (!input || typeof input !== 'object' || !REVISION_PATTERN.test(input.localRevision ?? '')) {
    throw new Error('CANDIDATE_LOCAL_REVISION_INVALID');
  }
  if (typeof input.workingTreeClean !== 'boolean') throw new Error('CANDIDATE_WORKTREE_STATUS_REQUIRED');
  if (input.workingTreeClean) {
    if (input.explicitSourceRevision !== undefined && input.explicitSourceRevision !== input.localRevision) {
      throw new Error('CANDIDATE_SOURCE_REVISION_MISMATCH');
    }
  } else if (input.explicitSourceRevision !== input.localRevision) {
    throw new Error(input.explicitSourceRevision === undefined
      ? 'CANDIDATE_SOURCE_REVISION_REQUIRED'
      : 'CANDIDATE_SOURCE_REVISION_MISMATCH');
  }

  if (!(input.artifactBytes instanceof Uint8Array) || input.artifactBytes.byteLength === 0) {
    throw new Error('CANDIDATE_ARTIFACT_BYTES_REQUIRED');
  }
  const sourceChecks = input.testResults;
  if (!sourceChecks || typeof sourceChecks !== 'object' || Array.isArray(sourceChecks)) {
    throw new Error('CANDIDATE_TEST_RESULTS_REQUIRED');
  }
  const testIds = Object.keys(sourceChecks);
  if (REQUIRED_TESTS.some((id) => !testIds.includes(id))) throw new Error('CANDIDATE_TEST_RESULTS_REQUIRED');
  if (testIds.some((id) => !ALLOWED_TESTS.has(id) || !TEST_STATUSES.has(sourceChecks[id]))) {
    throw new Error('CANDIDATE_TEST_RESULTS_INVALID');
  }

  const testResults = Object.fromEntries(testIds.sort().map((id) => [id, sourceChecks[id]]));
  const digest = createHash('sha256').update(input.artifactBytes).digest('hex');
  if (!DIGEST_PATTERN.test(digest)) throw new Error('CANDIDATE_ARTIFACT_DIGEST_INVALID');
  const allPassed = Object.values(testResults).every((status) => status === 'passed');
  const status = input.workingTreeClean && allPassed ? 'local_candidate' : 'blocked';

  return {
    schema: 1,
    status,
    source_revision: input.localRevision,
    working_tree_clean: input.workingTreeClean,
    artifact_sha256: digest,
    artifact_size_bytes: input.artifactBytes.byteLength,
    test_results: testResults,
    publication: { push: false, pull_request: false, release: false },
  };
}
