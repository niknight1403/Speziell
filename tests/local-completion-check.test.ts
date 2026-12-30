import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { localCompletionEnvironment, localCompletionPlan, runLocalCompletionCheck } from '../scripts/local-completion-check.mjs';

const packageJson = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
  scripts: Record<string, string>;
};
const documentation = readFileSync(new URL('../docs/local-completion-check.md', import.meta.url), 'utf8');
const internalDocumentation = readFileSync(new URL('../docs/internal-test.md', import.meta.url), 'utf8');

const expectedNames = [
  'unit_tests', 'typecheck', 'build', 'dependency_lock_guard', 'staged_private_files_guard',
  'synthetic_fixture_guard', 'cleanup_guard', 'loopback_network_guard', 'internal_parser_guard',
];

describe('S140 local completion check', () => {
  it('wires a fixed local command and runs all required stages in order', () => {
    expect(packageJson.scripts['test:local:completion']).toBe('node scripts/local-completion-check.mjs');
    const plan = localCompletionPlan();
    expect(plan.map((step) => step.name)).toEqual(expectedNames);
    expect(plan.slice(0, 5).map((step) => [step.command, ...step.args])).toEqual([
      ['npm', 'test'],
      ['npm', 'run', 'typecheck'],
      ['npm', 'run', 'build'],
      ['npm', 'run', 'check:dependency-lock'],
      ['npm', 'run', 'check:staged-private-files'],
    ]);
    expect(plan.slice(5).map((step) => step.args.at(-1))).toEqual([
      'scripts/test-synthetic-fixtures.mjs',
      'scripts/test-internal-cleanup.mjs',
      'scripts/test-internal-network-guards.mjs',
      'scripts/test-internal-guards.mjs',
    ]);
  });

  it('stops immediately at the first failing stage and never reports later stages as complete', () => {
    const called: string[] = [];
    const result = runLocalCompletionCheck({
      execute(step) {
        called.push(step.name);
        return { status: step.name === 'build' ? 7 : 0 };
      },
    });
    expect(result).toEqual({
      ok: false,
      failedStep: 'build',
      exitCode: 7,
      completed: ['unit_tests', 'typecheck'],
    });
    expect(called).toEqual(['unit_tests', 'typecheck', 'build']);
  });

  it('uses a narrow offline test environment and excludes the gated Docker/E2E runner', () => {
    const environment = localCompletionEnvironment({
      PATH: '/usr/bin', HOME: '/tmp/home', CHROME_BIN: '/usr/bin/chromium',
      DATABASE_URL: 'postgres://must-not-pass.invalid/db', RENDER_API_KEY: 'must-not-pass',
      SPEZIELL_INTERNAL_TEST: '1', NODE_OPTIONS: '--require=must-not-pass',
    });
    expect(environment).toMatchObject({
      PATH: '/usr/bin', HOME: '/tmp/home', CHROME_BIN: '/usr/bin/chromium',
      CI: '1', NODE_ENV: 'test', npm_config_offline: 'true',
      npm_config_audit: 'false', npm_config_fund: 'false',
    });
    expect(environment).not.toHaveProperty('DATABASE_URL');
    expect(environment).not.toHaveProperty('RENDER_API_KEY');
    expect(environment).not.toHaveProperty('SPEZIELL_INTERNAL_TEST');
    expect(environment).not.toHaveProperty('NODE_OPTIONS');
    const planText = JSON.stringify(localCompletionPlan());
    expect(planText).not.toContain('test:internal:docker');
    expect(planText).not.toContain('test:internal:');
    expect(planText).not.toContain('test:migration-integrity:postgres');
    expect(documentation).toContain('npm run test:local:completion');
    expect(documentation).toContain('Daher startet er keine Docker-Container');
    expect(internalDocumentation).toContain('Ohne das exakte Opt-in wird vor Docker/DB-Netzwerkzugriff abgebrochen.');
  });
});
