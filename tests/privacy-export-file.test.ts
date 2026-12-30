import { chmod, mkdtemp, mkdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { privateOutput, writePrivateNew } from '../src/privacy/privateExportFile.js';

let root: string;
let repository: string;
let privateDirectory: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'speziell-s65-'));
  repository = join(root, 'repository');
  privateDirectory = join(root, 'private');
  await mkdir(repository, { mode: 0o700 });
  await mkdir(privateDirectory, { mode: 0o700 });
  await chmod(repository, 0o700);
  await chmod(privateDirectory, 0o700);
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('S65 sichere private Exportdatei', () => {
  it('verweigert Repository-Ziele und nicht-private Zielverzeichnisse', async () => {
    await expect(privateOutput(join(repository, 'review.json'), repository))
      .rejects.toMatchObject({ code: 'OUTPUT_MUST_BE_OUTSIDE_REPO' });

    const publicDirectory = join(root, 'public');
    await mkdir(publicDirectory, { mode: 0o755 });
    await chmod(publicDirectory, 0o755);
    await expect(privateOutput(join(publicDirectory, 'review.json'), repository))
      .rejects.toMatchObject({ code: 'OUTPUT_DIRECTORY_MUST_BE_PRIVATE' });
  });

  it('schreibt ein neues synthetisches Exportdokument mit Modus 0600 und überschreibt keine vorhandene Datei', async () => {
    const target = await privateOutput(join(privateDirectory, 'review.json'), repository);
    const payload = { marker: 'S65_SYNTHETIC_EXPORT_ONLY', reviewRequired: true };
    await writePrivateNew(target, payload);

    expect((await stat(target)).mode & 0o777).toBe(0o600);
    expect(JSON.parse(await readFile(target, 'utf8'))).toEqual(payload);
    await expect(writePrivateNew(target, { marker: 'S65_REPLACEMENT_MUST_NOT_APPEAR' })).rejects.toThrow();
    expect(await readFile(target, 'utf8')).toContain('S65_SYNTHETIC_EXPORT_ONLY');
    expect(await readFile(target, 'utf8')).not.toContain('S65_REPLACEMENT_MUST_NOT_APPEAR');
  });

  it('verweigert einen Symlink als Zieldatei und erhält dessen Ziel unverändert', async () => {
    const destination = join(privateDirectory, 'real.json');
    const link = join(privateDirectory, 'link.json');
    await writeFile(destination, 'S65_EXISTING_PRIVATE_BYTES\n', { mode: 0o600, flag: 'wx' });
    await symlink(destination, link);

    await expect(writePrivateNew(link, { marker: 'S65_MUST_NOT_REPLACE_LINK' })).rejects.toThrow();
    expect(await readFile(destination, 'utf8')).toBe('S65_EXISTING_PRIVATE_BYTES\n');
    expect((await stat(destination)).mode & 0o777).toBe(0o600);
  });

  it('erzeugt bei konkurrierenden Schreibversuchen genau eine vollständige Datei', async () => {
    const target = join(privateDirectory, 'race.json');
    const results = await Promise.allSettled([
      writePrivateNew(target, { marker: 'S65_RACE_A' }),
      writePrivateNew(target, { marker: 'S65_RACE_B' }),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
    const saved = JSON.parse(await readFile(target, 'utf8')) as { marker: string };
    expect(['S65_RACE_A', 'S65_RACE_B']).toContain(saved.marker);
    expect((await stat(target)).mode & 0o777).toBe(0o600);
  });

  it('entfernt eine neu angelegte Datei, wenn Serialisierung vor dem Schreiben fehlschlägt', async () => {
    const target = join(privateDirectory, 'failed.json');
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    await expect(writePrivateNew(target, circular)).rejects.toThrow();
    await expect(stat(target)).rejects.toMatchObject({ code: 'ENOENT' });
  });
});
