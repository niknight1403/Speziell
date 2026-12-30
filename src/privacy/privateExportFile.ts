import { open, realpath, stat, unlink } from 'node:fs/promises';
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { PrivacyRequestError } from './requests.js';

export async function privateOutput(requested: unknown, repositoryPath: string): Promise<string> {
  if (typeof requested !== 'string' || !isAbsolute(requested) || basename(requested) === '.' || basename(requested) === '..') {
    throw new PrivacyRequestError('PRIVATE_OUTPUT_REQUIRED');
  }
  const parent = await realpath(dirname(requested));
  const repository = await realpath(repositoryPath);
  const rel = relative(repository, parent);
  if (rel === '' || (!rel.startsWith('..' + sep) && rel !== '..' && !isAbsolute(rel))) {
    throw new PrivacyRequestError('OUTPUT_MUST_BE_OUTSIDE_REPO');
  }
  const info = await stat(parent);
  if (!info.isDirectory() || (process.getuid && info.uid !== process.getuid()) || (info.mode & 0o077) !== 0) {
    throw new PrivacyRequestError('OUTPUT_DIRECTORY_MUST_BE_PRIVATE');
  }
  return resolve(parent, basename(requested));
}

export async function writePrivateNew(path: string, data: unknown): Promise<void> {
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(path, 'wx', 0o600);
    await handle.writeFile(JSON.stringify(data, null, 2) + '\n', 'utf8');
    await handle.sync();
    await handle.close();
    handle = undefined;
  } catch (error) {
    if (handle) {
      await handle.close().catch(() => {});
      await unlink(path).catch(() => {});
    }
    throw error;
  }
}
