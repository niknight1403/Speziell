import { describe, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { formatInternalTestFailure } from '../scripts/internal-test-report.mjs';

const passwordCanary = 'S114_PASSWORD_CANARY';
const dsnCanary = 'postgres://speziell_internal_test:S114_DSN_PASSWORD_CANARY@127.0.0.1:54321/speziell_internal_test_s114';
const contactNameCanary = 'S114_CONTACT_NAME_CANARY';
const contactEmailCanary = 's114-contact-canary@example.invalid';
const contactPhoneCanary = '+1-202-555-0109';
const requestBodyCanary = `{"name":"${contactNameCanary}","email":"${contactEmailCanary}","phone":"${contactPhoneCanary}","password":"${passwordCanary}"}`;
const sqlCanary = `INSERT INTO users(email) VALUES ('${contactEmailCanary}') /* S114_SQL_CANARY */`;
const stderrCanary = 'S114_CHILD_STDERR_CANARY';
const canaries = [passwordCanary, dsnCanary, contactNameCanary, contactEmailCanary, contactPhoneCanary, requestBodyCanary, sqlCanary, stderrCanary];
const canaryPayload = canaries.join('\n');

function verify(condition: unknown, code: string): asserts condition {
  if (!condition) throw new Error(code);
}

describe('S114 sichere E2E-Fehlerberichte', () => {
  it('gibt weder rohe Message-/Code-/Cause-Canaries noch SQL, Body oder stderr aus', () => {
    const cause = Object.assign(new Error(`${dsnCanary}\n${sqlCanary}\n${stderrCanary}`), {
      code: canaryPayload,
      stderr: canaryPayload,
    });
    const error = Object.assign(new Error(`${passwordCanary}\n${contactNameCanary}\n${requestBodyCanary}`, { cause }), {
      code: canaryPayload,
      stderr: stderrCanary,
    });

    const report = formatInternalTestFailure(error);
    verify(report === 'INTERNAL_TEST_FAILURE:INTERNAL_FAILURE', 'S114_UNSAFE_ERROR_REPORT_NOT_REDACTED');
    verify(canaries.every((canary) => !report.includes(canary)), 'S114_CANARY_LEAKED_IN_ERROR_REPORT');

    const knownSafe = new Error(canaryPayload);
    knownSafe.code = 'UNSAFE_INTERNAL_TEST_DSN';
    const safeReport = formatInternalTestFailure(knownSafe);
    verify(safeReport === 'INTERNAL_TEST_FAILURE:UNSAFE_INTERNAL_TEST_DSN', 'S114_SAFE_ERROR_CODE_NOT_PRESERVED');
    verify(canaries.every((canary) => !safeReport.includes(canary)), 'S114_CANARY_LEAKED_WITH_SAFE_CODE');

    const networkBlock = Object.assign(new Error('denied target 192.0.2.1'), {
      code: 'INTERNAL_NETWORK_NON_LOOPBACK_BLOCKED',
    });
    const networkReport = formatInternalTestFailure(networkBlock);
    verify(networkReport === 'INTERNAL_TEST_FAILURE:INTERNAL_NETWORK_NON_LOOPBACK_BLOCKED',
      'S115_NETWORK_BLOCK_CODE_NOT_PRESERVED');
    verify(!networkReport.includes('192.0.2.1'), 'S115_NETWORK_TARGET_LEAKED_IN_REPORT');
  });

  it('fängt unbehandelte Fehler ab und schreibt ausschließlich den sicheren Report', () => {
    const helperUrl = new URL('../scripts/internal-test-report.mjs', import.meta.url).href;
    const childScript = `
      import { installSafeTestFailureHandler } from ${JSON.stringify(helperUrl)};
      installSafeTestFailureHandler();
      const cause = new Error(process.env.S114_REPORT_CANARY);
      cause.code = process.env.S114_REPORT_CANARY;
      const error = new Error(process.env.S114_REPORT_CANARY, { cause });
      error.code = process.env.S114_REPORT_CANARY;
      Promise.reject(error);
    `;
    const child = spawnSync(process.execPath, ['--input-type=module', '--eval', childScript], {
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH ?? '',
        HOME: process.env.HOME ?? '',
        S114_REPORT_CANARY: canaryPayload,
      },
    });
    const output = `${child.stdout ?? ''}${child.stderr ?? ''}`;
    verify(child.status === 1, 'S114_UNHANDLED_ERROR_EXIT_STATUS_UNSAFE');
    verify(output.trim() === 'INTERNAL_TEST_FAILURE:INTERNAL_FAILURE', 'S114_UNHANDLED_ERROR_REPORT_UNSAFE');
    verify(canaries.every((canary) => !output.includes(canary)), 'S114_CANARY_LEAKED_TO_PROCESS_OUTPUT');
  });

  it('hält die Suite-Catches frei von permissiven Message-zu-Code-Filtern', async () => {
    const paths = [
      '../scripts/internal-test.mjs',
      '../scripts/internal-accessibility.mjs',
      '../scripts/internal-session-hardening.mjs',
      '../scripts/internal-backup-restore.mjs',
    ];
    const sources = await Promise.all(paths.map((path) => readFile(new URL(path, import.meta.url), 'utf8')));
    verify(sources.every((source) => !source.includes('^[A-Z0-9_]+$')), 'S114_PERMISSIVE_MESSAGE_FILTER_REMAINS');
  });
});
