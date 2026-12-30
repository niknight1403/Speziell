import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { inspectDependencyLock } from '../scripts/check-dependency-lock.mjs';

const packageJson = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
  scripts: Record<string, string>;
  [key: string]: unknown;
};
const lockfile = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8')) as {
  [key: string]: any;
};
const documentation = readFileSync(new URL('../docs/dependency-lock-offline.md', import.meta.url), 'utf8');

describe('S137 offline dependency-lock validation', () => {
  it('accepts the current lock and keeps the documented check available', () => {
    expect(inspectDependencyLock(packageJson, lockfile)).toEqual([]);
    expect(packageJson.scripts['check:dependency-lock']).toBe('node scripts/check-dependency-lock.mjs');
    expect(documentation).toContain('npm ci --ignore-scripts --offline --dry-run --no-audit --no-fund');
    expect(documentation).toContain('kein Nachweis einer vollständigen frischen Installation');
  });

  it('rejects a runtime dependency added outside the approved S137 set', () => {
    const changedManifest = structuredClone(packageJson);
    changedManifest.dependencies = { ...(changedManifest.dependencies as Record<string, string>), 'example-provider-sdk': '^1.0.0' };
    const findings = inspectDependencyLock(changedManifest, lockfile);
    expect(findings).toContain('ROOT_DEPENDENCIES_MISMATCH');
    expect(findings).toContain('RUNTIME_DEPENDENCY_SET_CHANGED');
  });

  it('rejects an alternate package origin and missing integrity metadata', () => {
    const changedLock = structuredClone(lockfile);
    changedLock.packages['node_modules/fastify'].resolved = 'https://packages.example.invalid/fastify.tgz';
    delete changedLock.packages['node_modules/fastify'].integrity;
    const findings = inspectDependencyLock(packageJson, changedLock);
    expect(findings).toContain('PACKAGE_SOURCE_NOT_ALLOWED');
    expect(findings).toContain('PACKAGE_INTEGRITY_MISSING_OR_INVALID');
  });

  it('rejects direct dependency drift between the manifest and lockfile root', () => {
    const changedLock = structuredClone(lockfile);
    changedLock.packages[''].devDependencies.vitest = '^0.0.0';
    expect(inspectDependencyLock(packageJson, changedLock)).toContain('ROOT_DEVDEPENDENCIES_MISMATCH');
  });
});
