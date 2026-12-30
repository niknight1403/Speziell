import { describe, expect, it } from 'vitest';
import { migrationChecksum } from '../src/db/migrationIntegrity.js';
import { inspectMigrationPreflight, type ReadOnlySqlQuery } from '../src/db/migrationPreflight.js';

const source = { name: '20261220_base.sql', sql: 'CREATE TABLE example (id integer);\n' };
const next = { name: '20261221_next.sql', sql: 'SELECT 1;' };
const writes = /\b(?:INSERT|UPDATE|DELETE|MERGE|CREATE|ALTER|DROP|TRUNCATE|GRANT|REVOKE)\b/i;

function fakeQuery(ledgerExists: boolean, ledgerRows: readonly unknown[] = []) {
  const statements: string[] = [];
  const query: ReadOnlySqlQuery = async (statement) => {
    statements.push(statement);
    if (statement.includes('to_regclass')) return { rows: [{ ledger_exists: ledgerExists }] };
    return { rows: ledgerRows };
  };
  return { query, statements };
}

function expectSelectOnly(statements: readonly string[]) {
  expect(statements.length).toBeGreaterThan(0);
  for (const statement of statements) {
    expect(statement.trim()).toMatch(/^SELECT\b/i);
    expect(statement).not.toMatch(writes);
  }
}

describe('Deploymentfreie DB-Migrationsvorprüfung', () => {
  it('meldet ein unverändertes Ledger als bereit und führt ausschließlich SELECTs aus', async () => {
    const { query, statements } = fakeQuery(true, [{ name: source.name, checksum: migrationChecksum(source.sql) }]);
    const result = await inspectMigrationPreflight(query, [source]);

    expect(result).toEqual({ status: 'ready', ledger: 'present', appliedCount: 1, pendingCount: 0, baselineCount: 0 });
    expectSelectOnly(statements);
  });

  it('meldet ein fehlendes Ledger als ausstehende Migration, ohne es anzulegen', async () => {
    const { query, statements } = fakeQuery(false);
    const result = await inspectMigrationPreflight(query, [source, next]);

    expect(result).toEqual({ status: 'changes_needed', ledger: 'missing', appliedCount: 0, pendingCount: 2, baselineCount: 0 });
    expect(statements).toHaveLength(1);
    expectSelectOnly(statements);
  });

  it('meldet neue Migrationen und Legacy-Baselines nur als Status, ohne sie zu schreiben', async () => {
    const { query, statements } = fakeQuery(true, [{ name: source.name, checksum: null }]);
    const result = await inspectMigrationPreflight(query, [source, next]);

    expect(result).toEqual({ status: 'changes_needed', ledger: 'present', appliedCount: 1, pendingCount: 1, baselineCount: 1 });
    expectSelectOnly(statements);
  });

  it('meldet Checksum-Abweichung mit stabilem Code statt Rohdaten', async () => {
    const { query, statements } = fakeQuery(true, [{ name: source.name, checksum: '0'.repeat(64) }]);
    const result = await inspectMigrationPreflight(query, [source]);

    expect(result).toEqual({ status: 'blocked', ledger: 'present', reason: 'MIGRATION_CHECKSUM_MISMATCH' });
    expect(JSON.stringify(result)).not.toContain(source.sql);
    expectSelectOnly(statements);
  });

  it('fasst Datenbankfehler sicher zusammen und gibt keine Verbindungsdetails zurück', async () => {
    const dsn = 'postgres://private:credential@db.invalid/private';
    const query: ReadOnlySqlQuery = async () => { throw new Error(`connection failed: ${dsn}`); };
    const result = await inspectMigrationPreflight(query, [source]);

    expect(result).toEqual({ status: 'blocked', ledger: 'unknown', reason: 'database_unavailable' });
    expect(JSON.stringify(result)).not.toContain(dsn);
  });

  it('lehnt unsortierte Migrationen ab, bevor eine DB-Abfrage erfolgt', async () => {
    const { query, statements } = fakeQuery(true);
    const result = await inspectMigrationPreflight(query, [next, source]);

    expect(result).toEqual({ status: 'blocked', ledger: 'unknown', reason: 'MIGRATION_ORDER_INVALID' });
    expect(statements).toEqual([]);
  });
});
