import { readFile, readdir } from 'node:fs/promises';
import pg from 'pg';
import { planMigrations, sortMigrationFiles } from './migrationIntegrity.js';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error('DATABASE_URL fehlt.');
const client = new pg.Client({ connectionString, connectionTimeoutMillis: 5_000 });
await client.connect();
try {
  // Session-Lock serialisiert konkurrierende Pre-Deploy-Migrationen, auch die erste Tabellenanlage.
  await client.query('SELECT pg_advisory_lock($1)', [1851716025]);
  await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY)');
  await client.query('ALTER TABLE schema_migrations ADD COLUMN IF NOT EXISTS checksum text');

  const discoveredFiles = (await readdir('migrations')).filter((name) => name.endsWith('.sql'));
  const files = sortMigrationFiles(discoveredFiles);
  const sources = await Promise.all(files.map(async (name) => ({ name, sql: await readFile(`migrations/${name}`, 'utf8') })));
  const ledger = await client.query<{ name: string; checksum: string | null }>('SELECT name, checksum FROM schema_migrations ORDER BY name');
  // Inspect every historical row before executing any pending file. Removed or edited migrations stop safely.
  const plan = planMigrations(sources, ledger.rows);

  if (plan.legacyBaseline.length) {
    // Old installations only recorded filenames. Establish their one-time current-source baseline atomically.
    await client.query('BEGIN');
    try {
      for (const migration of plan.legacyBaseline) {
        const result = await client.query(
          'UPDATE schema_migrations SET checksum = $2 WHERE name = $1 AND checksum IS NULL',
          [migration.name, migration.checksum],
        );
        if (result.rowCount !== 1) throw new Error('MIGRATION_LEDGER_CHANGED');
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
  }

  for (const migration of plan.pending) {
    // Eigene BEGIN/COMMIT entfernen: Migration und Vermerk laufen in EINER Transaktion.
    const sql = migration.sql.replace(/^(BEGIN|COMMIT);\s*$/gm, '');
    await client.query('BEGIN');
    try {
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)', [migration.name, migration.checksum]);
      await client.query('COMMIT');
      console.log('Migration ausgeführt:', migration.name);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    }
  }
} finally {
  await client.end();
}
