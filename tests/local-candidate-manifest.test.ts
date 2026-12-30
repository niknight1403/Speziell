import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildLocalCandidateManifest } from '../scripts/local-candidate-manifest.mjs';

const documentation = readFileSync(new URL('../docs/local-candidate-manifest.md', import.meta.url), 'utf8');
const localRevision = 'c'.repeat(40);
const artifactBytes = Buffer.from('synthetic local candidate bytes');

function validInput() {
  return {
    localRevision,
    workingTreeClean: true,
    artifactBytes,
    testResults: { unit_tests: 'passed', typecheck: 'passed', build: 'passed' },
  };
}

describe('S138 local candidate manifest', () => {
  it('binds a clean local revision, exact artifact SHA-256, required tests and disabled publication', () => {
    const manifest = buildLocalCandidateManifest(validInput());
    expect(manifest).toMatchObject({
      schema: 1,
      status: 'local_candidate',
      source_revision: localRevision,
      working_tree_clean: true,
      artifact_sha256: createHash('sha256').update(artifactBytes).digest('hex'),
      artifact_size_bytes: artifactBytes.byteLength,
      test_results: { build: 'passed', typecheck: 'passed', unit_tests: 'passed' },
      publication: { push: false, pull_request: false, release: false },
    });
    expect(JSON.stringify(manifest)).not.toContain(artifactBytes.toString('utf8'));
  });

  it('requires a clean tree or matching explicit source revision and keeps dirty candidates blocked', () => {
    expect(() => buildLocalCandidateManifest({ ...validInput(), workingTreeClean: false }))
      .toThrow('CANDIDATE_SOURCE_REVISION_REQUIRED');
    const explicit = buildLocalCandidateManifest({
      ...validInput(), workingTreeClean: false, explicitSourceRevision: localRevision,
    });
    expect(explicit).toMatchObject({ status: 'blocked', source_revision: localRevision, working_tree_clean: false });
    expect(() => buildLocalCandidateManifest({
      ...validInput(), explicitSourceRevision: 'd'.repeat(40),
    })).toThrow('CANDIDATE_SOURCE_REVISION_MISMATCH');
  });

  it('requires unit, typecheck and build results and does not treat a failed gate as candidate-ready', () => {
    expect(() => buildLocalCandidateManifest({
      ...validInput(), testResults: { unit_tests: 'passed', typecheck: 'passed' },
    })).toThrow('CANDIDATE_TEST_RESULTS_REQUIRED');
    const blocked = buildLocalCandidateManifest({
      ...validInput(), testResults: { unit_tests: 'passed', typecheck: 'passed', build: 'failed', internal_guards: 'not_run' },
    });
    expect(blocked.status).toBe('blocked');
    expect(blocked.test_results).toEqual({ build: 'failed', internal_guards: 'not_run', typecheck: 'passed', unit_tests: 'passed' });
  });

  it('rejects malformed revisions, missing artifact bytes and unknown test status values', () => {
    expect(() => buildLocalCandidateManifest({ ...validInput(), localRevision: 'bad' })).toThrow('CANDIDATE_LOCAL_REVISION_INVALID');
    expect(() => buildLocalCandidateManifest({ ...validInput(), artifactBytes: Buffer.alloc(0) })).toThrow('CANDIDATE_ARTIFACT_BYTES_REQUIRED');
    expect(() => buildLocalCandidateManifest({
      ...validInput(), testResults: { unit_tests: 'passed', typecheck: 'passed', build: 'green' },
    })).toThrow('CANDIDATE_TEST_RESULTS_INVALID');
  });

  it('documents that the manifest helper is local-only and never publishes', () => {
    expect(documentation).toContain('SHA-256');
    expect(documentation).toContain('keine Push-, PR- oder Release-Operation');
    expect(documentation).toContain('Dirty tree');
  });
});
