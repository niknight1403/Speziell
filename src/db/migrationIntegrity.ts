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

const migrationFilePattern = /^\d{8}_[a-z0-9]+(?:_[a-z0-9]+)*\.sql$/;

function inspectMigrationNames(names: readonly string[], requireOrder: boolean): void {
  const seen = new Set<string>();
  let previous: string | undefined;
  for (const name of names) {
    if (!migrationFilePattern.test(name)) throw new Error('MIGRATION_FILE_NAME_INVALID');
    if (seen.has(name)) throw new Error('MIGRATION_SOURCE_INVALID');
    if (requireOrder && previous !== undefined && name < previous) throw new Error('MIGRATION_ORDER_INVALID');
    seen.add(name);
    previous = name;
  }
}

/** Sort discovered filenames deterministically after validating their shape and uniqueness. */
export function sortMigrationFiles(names: readonly string[]): string[] {
  inspectMigrationNames(names, false);
  return [...names].sort((left, right) => left < right ? -1 : left > right ? 1 : 0);
}

/** Reject a source list that could execute migrations in an ambiguous order. */
export function validateMigrationFileOrder(names: readonly string[]): void {
  inspectMigrationNames(names, true);
}

/**
 * Validate the complete applied ledger before any new migration is executed.
 * Null checksums are legacy rows from the previous filename-only ledger and
 * are returned for a one-time baseline; existing non-null values are immutable.
 */
export function planMigrations(sources: readonly MigrationSource[], applied: readonly AppliedMigration[]): MigrationPlan {
  validateMigrationFileOrder(sources.map((source) => source.name));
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
