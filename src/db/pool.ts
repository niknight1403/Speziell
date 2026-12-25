import pg from 'pg';
import type { DbExecutor } from '../billing/entitlementService.js';

export function createDb(connectionString: string) {
  const pool = new pg.Pool({
    connectionString, max: 10, connectionTimeoutMillis: 5_000, idleTimeoutMillis: 30_000, statement_timeout: 15_000,
  });
  // Ohne Behandler beendet ein Abbruch einer ruhenden Verbindung (z. B. DB-Neustart) den ganzen Prozess.
  pool.on('error', (err) => console.error('Datenbankverbindung verloren:', err.message));
  const db: DbExecutor = {
    async query<T>(sql: string, params?: unknown[]) {
      const result = await pool.query(sql, params);
      return { rows: result.rows as T[], rowCount: result.rowCount };
    },
  };
  return { db, pool };
}
