import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const guardPath = fileURLToPath(new URL('../scripts/check-staged-private-files.mjs', import.meta.url));
const packageJson = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')) as { scripts: Record<string, string> };
const documentation = await readFile(new URL('../docs/git-staged-private-files.md', import.meta.url), 'utf8');

async function withTemporaryRepository(test: (root: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), 'speziell-s136-git-'));
  try {
    execFileSync('git', ['init', '--quiet'], { cwd: root, stdio: 'ignore' });
    await test(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

async function writeFixture(root: string, path: string, content: string) {
  const target = join(root, path);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, content);
}

function stage(root: string, paths: string[]) {
  execFileSync('git', ['add', '--', ...paths], { cwd: root, stdio: 'ignore' });
}

function runGuard(root: string) {
  return spawnSync(process.execPath, [guardPath], { cwd: root, encoding: 'utf8' });
}

describe('S136 staged private-material guard', () => {
  it('blocks staged environment, keystore and dump paths without printing their contents', async () => {
    await withTemporaryRepository(async (root) => {
      const paths = ['.env.local', 'android/release.keystore', 'artifacts/restore.dump'];
      for (const path of paths) await writeFixture(root, path, 'private-artifact-canary');
      stage(root, paths);
      const result = runGuard(root);
      const output = result.stdout + result.stderr;
      expect(result.status).toBe(1);
      expect(output).toContain('BLOCKED PRIVATE_ENV_FILE .env.local');
      expect(output).toContain('BLOCKED PRIVATE_KEY_FILE android/release.keystore');
      expect(output).toContain('BLOCKED DATABASE_DUMP_FILE artifacts/restore.dump');
      expect(output).not.toContain('private-artifact-canary');
    });
  });

  it('blocks staged private-key blocks, credential DSNs, provider tokens and high-entropy assignments', async () => {
    await withTemporaryRepository(async (root) => {
      const value = 'Synthetic#CredentialValue-123456';
      const assignmentValue = 'SyntheticCredentialValue123456';
      const dsn = ['postgres', '://', 'operator', ':', value, '@127.0.0.1:55432/speziell'].join('');
      const providerToken = ['gh', 'p_', 'A'.repeat(36)].join('');
      const privateKey = ['-----BEGIN ', 'OPENSSH ', 'PRIVATE KEY-----\n', 'Z'.repeat(40), '\n-----END ', 'OPENSSH ', 'PRIVATE KEY-----'].join('');
      const dumpSignature = ['-- PostgreSQL', ' database dump'].join('');
      const assignment = ['APP', '_SECRET=', assignmentValue].join('');
      await writeFixture(root, 'settings.txt', [dumpSignature, dsn, providerToken, privateKey, assignment].join('\n'));
      stage(root, ['settings.txt']);
      const result = runGuard(root);
      const output = result.stdout + result.stderr;
      expect(result.status).toBe(1);
      expect(output).toContain('BLOCKED PRIVATE_KEY_MATERIAL settings.txt');
      expect(output).toContain('BLOCKED DATABASE_DUMP_CONTENT settings.txt');
      expect(output).toContain('BLOCKED DSN_WITH_CREDENTIALS settings.txt');
      expect(output).toContain('BLOCKED HOSTING_TOKEN settings.txt');
      expect(output).toContain('BLOCKED SENSITIVE_ASSIGNMENT settings.txt');
      expect(output).not.toContain(value);
      expect(output).not.toContain(assignmentValue);
      expect(output).not.toContain(dsn);
      expect(output).not.toContain(providerToken);
    });
  });

  it('allows documented placeholders and ordinary migration SQL', async () => {
    await withTemporaryRepository(async (root) => {
      const placeholderDsn = ['postgres', '://', '<user>', ':', '<password>', '@<host>/<database>'].join('');
      const placeholderAssignment = ['APP', '_SECRET=', 'REPLACE_ME'].join('');
      await writeFixture(root, '.env.example', `DATABASE_URL=${placeholderDsn}\n${placeholderAssignment}\n`);
      await writeFixture(root, 'migrations/20261230_example.sql', 'CREATE TABLE synthetic_example (id integer);\n');
      stage(root, ['.env.example', 'migrations/20261230_example.sql']);
      const result = runGuard(root);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain('2 staged file(s) checked');
      expect(result.stdout + result.stderr).not.toContain('BLOCKED');
    });
  });

  it('checks only the Git index and exposes the documented local command', async () => {
    await withTemporaryRepository(async (root) => {
      await writeFixture(root, 'docs/staged-example.md', 'APP_SECRET=REPLACE_ME\n');
      await writeFixture(root, '.env.local', ['APP_SECRET=', 'Unstaged#CredentialValue-123456'].join(''));
      stage(root, ['docs/staged-example.md']);
      const result = runGuard(root);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain('1 staged file(s) checked');
    });
    expect(packageJson.scripts['check:staged-private-files']).toBe('node scripts/check-staged-private-files.mjs');
    expect(documentation).toContain('npm run check:staged-private-files');
    expect(documentation).toContain('ausschließlich im Git-Index vorgemerkte Dateien');
    expect(documentation).toContain('REPLACE_ME');
  });
});
