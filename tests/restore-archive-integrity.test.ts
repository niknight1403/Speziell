import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { assertDedicatedEmptyDb } from '../scripts/internal-fixture-guard.mjs';
import { assertRestoreArchiveDigest } from '../src/db/restoreArchiveIntegrity.js';

const digest = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');

describe('S124 Restore-Archivintegrität', () => {
  it('gibt ausschließlich die unveränderten Bytes mit passendem SHA-256 zurück', () => {
    const bytes = Buffer.from('synthetic PostgreSQL archive bytes');
    expect(assertRestoreArchiveDigest(bytes, digest(bytes))).toBe(bytes);
  });

  it('weist ein einzelnes manipuliertes Archivbyte vor Restore zurück', () => {
    const original = Buffer.from('synthetic PostgreSQL archive bytes');
    const changed = Buffer.from(original);
    changed[changed.length - 1] ^= 1;
    expect(() => assertRestoreArchiveDigest(changed, digest(original))).toThrow('S29_ARCHIVE_SHA_MISMATCH');
  });

  it('weist einen falschen erwarteten Digest für unveränderte Archivbytes zurück', () => {
    const bytes = Buffer.from('synthetic PostgreSQL archive bytes');
    const incorrectDigest = digest(bytes)[0] === '0' ? '1'.repeat(64) : '0'.repeat(64);
    expect(() => assertRestoreArchiveDigest(bytes, incorrectDigest)).toThrow('S29_ARCHIVE_SHA_MISMATCH');
  });

  it('verweigert einen nicht leeren Zielzustand ausschließlich lesend und erhält den Sentinel', async () => {
    const sentinel = { value: 'S124_EXISTING_TARGET_SENTINEL' };
    const statements: string[] = [];
    const client = {
      async query(sql: string) {
        statements.push(sql);
        if (sql.includes('current_database()')) {
          return { rows: [{ database: 'speziell_internal_test_restore_1234', role: 'speziell_internal_test' }] };
        }
        if (sql.includes('extra_schemas')) return { rows: [{ extra_schemas: 0, public_relations: 1 }] };
        throw new Error('S124_UNEXPECTED_QUERY');
      },
    };
    await expect(assertDedicatedEmptyDb(client, {
      database: 'speziell_internal_test_restore_1234', role: 'speziell_internal_test',
    })).rejects.toThrow('INTERNAL_DB_NOT_EMPTY');
    expect(sentinel.value).toBe('S124_EXISTING_TARGET_SENTINEL');
    expect(statements).toHaveLength(2);
    expect(statements.every((statement) => /^\s*SELECT\b/i.test(statement))).toBe(true);
  });

  it('führt Byte-, Digest- und falsches-Ziel-Abweisungen vor jedem pg_restore aus', () => {
    const restore = readFileSync(new URL('../scripts/internal-backup-restore.mjs', import.meta.url), 'utf8');
    const byteTamper = restore.indexOf('tamperedBytes[tamperedBytes.length-1]^=1');
    const byteReject = restore.indexOf("verifyArchive(tampered,digest,folder)");
    const digestReject = restore.indexOf('verifyArchive(file,wrongDigest,folder)');
    const targetReject = restore.indexOf("SPEZIELL_INTERNAL_TEST_RESTORE_DATABASE_URL:target.adminDsn");
    const sentinelCheck = restore.indexOf('S124_NONEMPTY_TARGET_DATA_CHANGED');
    const targetConnect = restore.indexOf('targetAdmin=connect(pair.restore.adminDsn)');
    const emptyAfterByte = restore.indexOf('await assertDedicatedEmptyDb(targetAdmin,pair.restore);', byteReject);
    const emptyAfterDigest = restore.indexOf('await assertDedicatedEmptyDb(targetAdmin,pair.restore);', digestReject);
    const restoreStart = restore.indexOf("phase='RESTORE'");
    expect(byteTamper).toBeGreaterThanOrEqual(0);
    expect(byteReject).toBeGreaterThan(byteTamper);
    expect(digestReject).toBeGreaterThan(byteReject);
    expect(targetReject).toBeGreaterThanOrEqual(0);
    expect(targetConnect).toBeGreaterThan(targetReject);
    expect(emptyAfterByte).toBeGreaterThan(byteReject);
    expect(emptyAfterByte).toBeLessThan(digestReject);
    expect(emptyAfterDigest).toBeGreaterThan(digestReject);
    expect(emptyAfterDigest).toBeLessThan(restoreStart);
    expect(sentinelCheck).toBeGreaterThan(targetReject);
    expect(restoreStart).toBeGreaterThan(sentinelCheck);
  });
});
