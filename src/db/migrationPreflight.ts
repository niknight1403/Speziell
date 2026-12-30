import type { AppliedMigration, MigrationSource } from './migrationIntegrity.js';
import { planMigrations } from './migrationIntegrity.js';

export type MigrationPreflightBlockReason =
  | 'database_unavailable'
  | 'ledger_invalid'
  | 'ledger_status_invalid'
  | 'MIGRATION_CHECKSUM_MISMATCH'
  | 'MIGRATION_FILE_MISSING'
  | 'MIGRATION_FILE_NAME_INVALID'
  | 'MIGRATION_ORDER_INVALID'
  | 'MIGRATION_SOURCE_INVALID';

export type MigrationPreflightResult =
  | {
      status: 'ready';
      ledger: 'present';
      appliedCount: number;
      pendingCount: 0;
      baselineCount: 0;
    }
  | {
      status: 'changes_needed';
      ledger: 'present' | 'missing';
      appliedCount: number;
      pendingCount: number;
      baselineCount: number;
    }
  | {
      status: 'blocked';
      ledger: 'present' | 'unknown';
      reason: MigrationPreflightBlockReason;
    };

export type ReadOnlySqlQuery = (statement: string) => Promise<{ rows: readonly unknown[] }>;

const migrationBlockReasons = new Set<MigrationPreflightBlockReason>([
  'MIGRATION_CHECKSUM_MISMATCH',
  'MIGRATION_FILE_MISSING',
  'MIGRATION_FILE_NAME_INVALID',
  'MIGRATION_ORDER_INVALID',
  'MIGRATION_SOURCE_INVALID',
]);

function planFailure(error: unknown): MigrationPreflightBlockReason {
  const reason = error instanceof Error ? error.message : '';
  return migrationBlockReasons.has(reason as MigrationPreflightBlockReason)
    ? reason as MigrationPreflightBlockReason
    : 'MIGRATION_SOURCE_INVALID';
}

function decodeLedger(rows: readonly unknown[]): AppliedMigration[] | null {
  const records: AppliedMigration[] = [];
  for (const row of rows) {
    if (typeof row !== 'object' || row === null) return null;
    const record = row as Record<string, unknown>;
    if (typeof record.name !== 'string' || !(record.checksum === null || typeof record.checksum === 'string')) return null;
    records.push({ name: record.name, checksum: record.checksum });
  }
  return records;
}

/** Inspect migration readiness with SELECT-only queries; never applies or baselines migrations. */
export async function inspectMigrationPreflight(
  query: ReadOnlySqlQuery,
  sources: readonly MigrationSource[],
): Promise<MigrationPreflightResult> {
  try {
    planMigrations(sources, []);
  } catch (error) {
    return { status: 'blocked', ledger: 'unknown', reason: planFailure(error) };
  }

  let ledgerExists: unknown;
  try {
    const result = await query("SELECT to_regclass('schema_migrations') IS NOT NULL AS ledger_exists");
    const row = result.rows[0];
    if (typeof row !== 'object' || row === null || typeof (row as Record<string, unknown>).ledger_exists !== 'boolean') {
      return { status: 'blocked', ledger: 'unknown', reason: 'ledger_status_invalid' };
    }
    ledgerExists = (row as Record<string, unknown>).ledger_exists;
  } catch {
    return { status: 'blocked', ledger: 'unknown', reason: 'database_unavailable' };
  }

  if (ledgerExists === false) {
    return {
      status: 'changes_needed',
      ledger: 'missing',
      appliedCount: 0,
      pendingCount: sources.length,
      baselineCount: 0,
    };
  }

  let ledgerRows: readonly unknown[];
  try {
    ledgerRows = (await query('SELECT name, checksum FROM schema_migrations ORDER BY name')).rows;
  } catch {
    return { status: 'blocked', ledger: 'present', reason: 'database_unavailable' };
  }
  const applied = decodeLedger(ledgerRows);
  if (!applied) return { status: 'blocked', ledger: 'present', reason: 'ledger_invalid' };

  let plan;
  try {
    plan = planMigrations(sources, applied);
  } catch (error) {
    return { status: 'blocked', ledger: 'present', reason: planFailure(error) };
  }

  const pendingCount = plan.pending.length;
  const baselineCount = plan.legacyBaseline.length;
  if (pendingCount === 0 && baselineCount === 0) {
    return { status: 'ready', ledger: 'present', appliedCount: applied.length, pendingCount: 0, baselineCount: 0 };
  }
  return { status: 'changes_needed', ledger: 'present', appliedCount: applied.length, pendingCount, baselineCount };
}
