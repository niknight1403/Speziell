import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const PROJECT_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const ENV_ALLOWLIST = [
  'PATH', 'HOME', 'TMPDIR', 'TMP', 'TEMP', 'LANG', 'LC_ALL', 'TZ', 'CHROME_BIN',
  'SystemRoot', 'WINDIR',
];

const STEPS = Object.freeze([
  Object.freeze({ name: 'unit_tests', command: 'npm', args: Object.freeze(['test']) }),
  Object.freeze({ name: 'typecheck', command: 'npm', args: Object.freeze(['run', 'typecheck']) }),
  Object.freeze({ name: 'build', command: 'npm', args: Object.freeze(['run', 'build']) }),
  Object.freeze({ name: 'dependency_lock_guard', command: 'npm', args: Object.freeze(['run', 'check:dependency-lock']) }),
  Object.freeze({ name: 'staged_private_files_guard', command: 'npm', args: Object.freeze(['run', 'check:staged-private-files']) }),
  Object.freeze({ name: 'synthetic_fixture_guard', command: process.execPath, args: Object.freeze(['scripts/test-synthetic-fixtures.mjs']) }),
  Object.freeze({ name: 'cleanup_guard', command: process.execPath, args: Object.freeze(['scripts/test-internal-cleanup.mjs']) }),
  Object.freeze({ name: 'loopback_network_guard', command: process.execPath, args: Object.freeze(['scripts/test-internal-network-guards.mjs']) }),
  Object.freeze({ name: 'internal_parser_guard', command: process.execPath, args: Object.freeze(['scripts/test-internal-guards.mjs']) }),
]);

export function localCompletionPlan() {
  return STEPS.map((step) => ({ ...step, args: [...step.args] }));
}

export function localCompletionEnvironment(source = process.env) {
  const environment = {};
  for (const key of ENV_ALLOWLIST) {
    if (typeof source[key] === 'string') environment[key] = source[key];
  }
  return {
    ...environment,
    CI: '1',
    NODE_ENV: 'test',
    npm_config_offline: 'true',
    npm_config_audit: 'false',
    npm_config_fund: 'false',
  };
}

function executeStep(step) {
  const result = spawnSync(step.command, step.args, {
    cwd: PROJECT_ROOT,
    env: localCompletionEnvironment(),
    stdio: 'inherit',
    windowsHide: true,
  });
  return { status: result.status, startFailed: Boolean(result.error) };
}

export function runLocalCompletionCheck({ execute = executeStep, onStep = () => {} } = {}) {
  const completed = [];
  for (const step of STEPS) {
    onStep('start', step);
    let result;
    try {
      result = execute(step);
    } catch {
      onStep('failed', step);
      return { ok: false, failedStep: step.name, exitCode: 1, completed };
    }
    if (!result || result.status !== 0) {
      onStep('failed', step);
      const exitCode = Number.isInteger(result?.status) && result.status > 0 ? result.status : 1;
      return { ok: false, failedStep: step.name, exitCode, completed };
    }
    completed.push(step.name);
    onStep('passed', step);
  }
  return { ok: true, completed };
}

function main() {
  const result = runLocalCompletionCheck({
    onStep(event, step) {
      if (event === 'start') console.log(`RUN S140 ${step.name}`);
    },
  });
  if (!result.ok) {
    console.error(`FAIL S140_LOCAL_COMPLETION_CHECK stage=${result.failedStep} exit=${result.exitCode}`);
    process.exitCode = 1;
    return;
  }
  console.log(`PASS S140_LOCAL_COMPLETION_CHECK stages=${result.completed.length}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
