import { afterEach, describe, expect, it } from 'vitest';
import { chmod, lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import {
  assertPrivateRestoreArchive,
  assertPrivateRestoreDirectory,
  removePrivateRestoreDirectory,
} from '../src/db/restoreTempArtifacts.js';

const folders: string[] = [];
async function makeParent(): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), 's125-parent-'));
  folders.push(folder);
  return folder;
}

afterEach(async () => {
  for (const folder of folders.splice(0)) await rm(folder, { recursive: true, force: true });
});

describe('S125 Restore-Temporärartefakte', () => {
  it('bestätigt ein exaktes 0700-Verzeichnis und eine einzelne 0600-Archivdatei', async () => {
    const parent = await makeParent();
    const folder = await mkdtemp(join(parent, 'speziell-s29-backup-'));
    await chmod(folder, 0o700);
    const file = join(folder, 'fixture.dump');
    const bytes = Buffer.from('synthetic private dump');
    await writeFile(file, bytes, { mode: 0o600, flag: 'wx' });

    expect(await assertPrivateRestoreDirectory(folder, parent)).toBe(folder);
    expect(await assertPrivateRestoreArchive(file, folder, parent, 4096)).toBe(bytes.length);
    expect((await lstat(folder)).mode & 0o777).toBe(0o700);
    expect((await lstat(file)).mode & 0o777).toBe(0o600);
  });

  it('weist ein nicht privates Verzeichnis und eine falsch berechtigte Archivdatei ab', async () => {
    const parent = await makeParent();
    const folder = await mkdtemp(join(parent, 'speziell-s29-backup-'));
    await chmod(folder, 0o750);
    await expect(assertPrivateRestoreDirectory(folder, parent)).rejects.toThrow('S29_ARCHIVE_DIRECTORY_PERMISSIONS');

    await chmod(folder, 0o700);
    const file = join(folder, 'fixture.dump');
    await writeFile(file, 'private bytes', { mode: 0o600, flag: 'wx' });
    await chmod(file, 0o640);
    await expect(assertPrivateRestoreArchive(file, folder, parent, 4096)).rejects.toThrow('S29_ARCHIVE_FILE_UNSAFE');
  });

  it('entfernt ausschließlich den exakten eigenen Ordner und erhält Geschwisterartefakte', async () => {
    const parent = await makeParent();
    const owned = await mkdtemp(join(parent, 'speziell-s29-backup-'));
    const sibling = join(parent, 'unrelated-sentinel');
    await mkdir(sibling, { mode: 0o700 });
    await writeFile(join(owned, 'fixture.dump'), 'owned');
    await writeFile(join(sibling, 'keep.txt'), 'keep');

    await removePrivateRestoreDirectory(owned, parent);
    await expect(lstat(owned)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await readFile(join(sibling, 'keep.txt'), 'utf8')).toBe('keep');
    expect(await lstat(sibling)).toBeTruthy();
  });

  it('verweigert außerhalb des Scopes liegende Verzeichnisse und Symlinks ohne deren Ziel zu löschen', async () => {
    const parent = await makeParent();
    const foreign = await mkdtemp(join(parent, 'foreign-'));
    const sentinel = join(foreign, 'keep.txt');
    await writeFile(sentinel, 'preserve');
    await expect(removePrivateRestoreDirectory(foreign, parent)).rejects.toThrow('S29_DUMP_DIRECTORY_SCOPE_MISMATCH');

    const owned = await mkdtemp(join(parent, 'speziell-s29-backup-'));
    const alias = join(parent, 'speziell-s29-backup-alias');
    await symlink(owned, alias, 'dir');
    await expect(removePrivateRestoreDirectory(alias, parent)).rejects.toThrow('S29_ARCHIVE_DIRECTORY_PERMISSIONS');
    expect(await readFile(sentinel, 'utf8')).toBe('preserve');
    expect((await lstat(alias)).isSymbolicLink()).toBe(true);
    expect((await lstat(owned)).isDirectory()).toBe(true);
  });

  it('verwendet im Restore-Drill den Ordner-Scope für Erstellung, Datei-Check und bestätigtes Entfernen', () => {
    const restore = readFileSync(new URL('../scripts/internal-backup-restore.mjs', import.meta.url), 'utf8');
    expect(restore).toContain('assertPrivateRestoreDirectory(folder,tmpdir())');
    expect(restore).toContain('assertPrivateRestoreArchive(file,folder,tmpdir(),MAX_ARCHIVE)');
    expect(restore).toContain('removePrivateRestoreDirectory(folder,tmpdir())');
    expect(restore).not.toContain('rm(folder,');
    expect(restore).not.toContain('access(folder)');
  });
});
