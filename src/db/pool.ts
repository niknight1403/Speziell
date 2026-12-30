import pg from 'pg';
import { createDbExecutor, withPoolTransaction } from './transaction.js';

export function createDb(connectionString: string) {
  const pool = new pg.Pool({
    connectionString, max: 10, connectionTimeoutMillis: 5_000, idleTimeoutMillis: 30_000, statement_timeout: 15_000,
  });
  // Idle connection failures must not crash the server; do not log connection credentials.
  pool.on('error', () => console.error('Datenbankverbindung verloren.'));
  const db = createDbExecutor(pool);
  db.transaction = (operation) => withPoolTransaction(pool, operation);
  return { db, pool };
}
