import { lstat, rm } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';

const BACKUP_DIRECTORY_PREFIX = 'speziell-s29-backup-';
const ARCHIVE_FILES = new Set(['fixture.dump', 'tampered.dump']);

function checkedDirectoryPath(folder: string, expectedParent: string): string {
  const fullPath = resolve(folder);
  const parentPath = resolve(expectedParent);
  const name = basename(fullPath);
  if (dirname(fullPath) !== parentPath || !name.startsWith(BACKUP_DIRECTORY_PREFIX)
    || name.length === BACKUP_DIRECTORY_PREFIX.length) {
    throw new Error('S29_DUMP_DIRECTORY_SCOPE_MISMATCH');
  }
  return fullPath;
}

/** Confirm the exact mkdtemp child is a real private 0700 directory. */
export async function assertPrivateRestoreDirectory(folder: string, expectedParent: string): Promise<string> {
  const fullPath = checkedDirectoryPath(folder, expectedParent);
  const info = await lstat(fullPath);
  if (!info.isDirectory() || info.isSymbolicLink() || (info.mode & 0o777) !== 0o700) {
    throw new Error('S29_ARCHIVE_DIRECTORY_PERMISSIONS');
  }
  return fullPath;
}

/** Confirm an archive is a single-link 0600 regular file directly inside the owned folder. */
export async function assertPrivateRestoreArchive(
  file: string,
  folder: string,
  expectedParent: string,
  maxBytes: number,
): Promise<number> {
  const fullFolder = await assertPrivateRestoreDirectory(folder, expectedParent);
  const fullPath = resolve(file);
  if (dirname(fullPath) !== fullFolder || !ARCHIVE_FILES.has(basename(fullPath))) {
    throw new Error('S29_ARCHIVE_FILE_UNSAFE');
  }
  const info = await lstat(fullPath);
  if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || (info.mode & 0o777) !== 0o600
    || info.size <= 0 || info.size > maxBytes) {
    throw new Error('S29_ARCHIVE_FILE_UNSAFE');
  }
  return info.size;
}

/** Remove and then confirm absence of only the exact private folder created by this drill. */
export async function removePrivateRestoreDirectory(folder: string, expectedParent: string): Promise<void> {
  const fullPath = await assertPrivateRestoreDirectory(folder, expectedParent);
  await rm(fullPath, { recursive: true, force: false, maxRetries: 5, retryDelay: 100 });
  try {
    await lstat(fullPath);
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return;
    throw error;
  }
  throw new Error('S29_DUMP_CLEANUP_UNVERIFIED');
}
