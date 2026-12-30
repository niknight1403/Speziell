import { describe, expect, it } from 'vitest';
import { migrationChecksum, planMigrations, sortMigrationFiles, validateMigrationFileOrder } from '../src/db/migrationIntegrity.js';

const source = { name: '20261220_base.sql', sql: 'CREATE TABLE example (id integer);\n' };
const next = { name: '20261221_next.sql', sql: 'SELECT 1;' };

describe('Migrationsintegrität', () => {
  it('hashes exact UTF-8 source bytes deterministically', () => {
    expect(migrationChecksum(source.sql)).toMatch(/^[a-f0-9]{64}$/);
    expect(migrationChecksum(source.sql)).toBe(migrationChecksum(source.sql));
    expect(migrationChecksum(source.sql)).not.toBe(migrationChecksum(source.sql + '-- changed\n'));
  });

  it('plans unapplied files without changing the applied ledger', () => {
    expect(planMigrations([source], []).pending).toEqual([{ ...source, checksum: migrationChecksum(source.sql) }]);
  });

  it('returns filename-only legacy rows for one-time baseline adoption', () => {
    const checksum = migrationChecksum(source.sql);
    expect(planMigrations([source], [{ name: source.name, checksum: null }])).toEqual({
      pending: [],
      legacyBaseline: [{ name: source.name, checksum }],
    });
  });

  it('rejects edited applied migrations before returning pending work', () => {
    expect(() => planMigrations(
      [{ ...source, sql: source.sql + '-- edited\n' }, { name: '20261221_next.sql', sql: 'SELECT 1;' }],
      [{ name: source.name, checksum: migrationChecksum(source.sql) }],
    )).toThrow('MIGRATION_CHECKSUM_MISMATCH');
  });

  it('rejects a ledger entry whose migration file is missing', () => {
    expect(() => planMigrations([], [{ name: source.name, checksum: migrationChecksum(source.sql) }]))
      .toThrow('MIGRATION_FILE_MISSING');
  });

  it('rejects malformed checksums and duplicate ledger/source names', () => {
    expect(() => planMigrations([source], [{ name: source.name, checksum: 'not-a-digest' }]))
      .toThrow('MIGRATION_CHECKSUM_MISMATCH');
    expect(() => planMigrations([source, source], [])).toThrow('MIGRATION_SOURCE_INVALID');
    expect(() => planMigrations([source], [
      { name: source.name, checksum: null },
      { name: source.name, checksum: null },
    ])).toThrow('MIGRATION_FILE_MISSING');
  });

  it('sorts valid migration filenames deterministically and validates execution order', () => {
    expect(sortMigrationFiles([next.name, source.name])).toEqual([source.name, next.name]);
    expect(() => validateMigrationFileOrder([next.name, source.name])).toThrow('MIGRATION_ORDER_INVALID');
    expect(() => planMigrations([next, source], [])).toThrow('MIGRATION_ORDER_INVALID');
  });

  it('rejects duplicate and invalid migration filenames before planning', () => {
    expect(() => sortMigrationFiles([source.name, source.name])).toThrow('MIGRATION_SOURCE_INVALID');
    expect(() => sortMigrationFiles(['migration.sql'])).toThrow('MIGRATION_FILE_NAME_INVALID');
    expect(() => planMigrations([{ name: '20261220-unsafe.sql', sql: 'SELECT 1;' }], []))
      .toThrow('MIGRATION_FILE_NAME_INVALID');
  });
});
