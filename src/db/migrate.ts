import { readFile, readdir } from 'node:fs/promises';
import pg from 'pg';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error('DATABASE_URL fehlt.');
const client = new pg.Client({ connectionString, connectionTimeoutMillis: 5_000 });
await client.connect();
try {
  // Session-Lock serialisiert konkurrierende Pre-Deploy-Migrationen, auch die erste Tabellenanlage.
  await client.query('SELECT pg_advisory_lock($1)', [1851716025]);
  await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY)');
  for (const name of (await readdir('migrations')).filter((f) => f.endsWith('.sql')).sort()) {
    const done = await client.query('SELECT 1 FROM schema_migrations WHERE name = $1', [name]);
    if (done.rowCount) continue;
    // Eigene BEGIN/COMMIT entfernen: Migration und Vermerk laufen in EINER Transaktion.
    const sql = (await readFile(`migrations/${name}`, 'utf8')).replace(/^(BEGIN|COMMIT);\s*$/gm, '');
    await client.query('BEGIN');
    try {
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations VALUES ($1)', [name]);
      await client.query('COMMIT');
      console.log('Migration ausgeführt:', name);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    }
  }
} finally {
  await client.end();
}
