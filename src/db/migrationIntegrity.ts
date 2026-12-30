import { createHash } from 'node:crypto';

export interface MigrationSource {
  name: string;
  sql: string;
}

export interface AppliedMigration {
  name: string;
  checksum: string | null;
}

export interface MigrationPlan {
  pending: Array<MigrationSource & { checksum: string }>;
  legacyBaseline: Array<{ name: string; checksum: string }>;
}

export function migrationChecksum(sql: string): string {
  return createHash('sha256').update(sql, 'utf8').digest('hex');
}

/**
 * Validate the complete applied ledger before any new migration is executed.
 * Null checksums are legacy rows from the previous filename-only ledger and
 * are returned for a one-time baseline; existing non-null values are immutable.
 */
export function planMigrations(sources: readonly MigrationSource[], applied: readonly AppliedMigration[]): MigrationPlan {
  const sourceByName = new Map<string, MigrationSource & { checksum: string }>();
  for (const source of sources) {
    if (!source.name || sourceByName.has(source.name)) throw new Error('MIGRATION_SOURCE_INVALID');
    sourceByName.set(source.name, { ...source, checksum: migrationChecksum(source.sql) });
  }

  const appliedByName = new Map<string, AppliedMigration>();
  const legacyBaseline: MigrationPlan['legacyBaseline'] = [];
  for (const record of applied) {
    const source = sourceByName.get(record.name);
    if (!source || appliedByName.has(record.name)) throw new Error('MIGRATION_FILE_MISSING');
    appliedByName.set(record.name, record);
    if (record.checksum === null) {
      legacyBaseline.push({ name: record.name, checksum: source.checksum });
    } else if (!/^[a-f0-9]{64}$/.test(record.checksum) || record.checksum !== source.checksum) {
      throw new Error('MIGRATION_CHECKSUM_MISMATCH');
    }
  }

  return {
    pending: [...sourceByName.values()].filter((source) => !appliedByName.has(source.name)),
    legacyBaseline,
  };
}
