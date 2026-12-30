import { createHash } from 'node:crypto';

/** Return the exact verified archive bytes or fail closed on any digest mismatch. */
export function assertRestoreArchiveDigest(bytes: Buffer, expectedDigest: string): Buffer {
  const actualDigest = createHash('sha256').update(bytes).digest('hex');
  if (actualDigest !== expectedDigest) throw new Error('S29_ARCHIVE_SHA_MISMATCH');
  return bytes;
}
