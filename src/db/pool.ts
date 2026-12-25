import pg from 'pg';
import type { DbExecutor } from '../billing/entitlementService.js';

export function createDb(connectionString: string) {
  const pool = new pg.Pool({
    connectionString, max: 10, connectionTimeoutMillis: 5_000, idleTimeoutMillis: 30_000, statement_timeout: 15_000,
  });
  // Idle connection failures must not crash the server; do not log connection credentials.
  pool.on('error', () => console.error('Datenbankverbindung verloren.'));
  const executor = (connection: pg.Pool | pg.PoolClient): DbExecutor => ({
    async query<T>(sql: string, params?: unknown[]) {
      const result = await connection.query(sql, params);
      return { rows: result.rows as T[], rowCount: result.rowCount };
    },
  });
  const db = executor(pool);
  db.transaction = async <T>(operation: (tx: DbExecutor) => Promise<T>) => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await operation(executor(client));
      await client.query('COMMIT');
      return result;
    } catch (error) {
      try { await client.query('ROLLBACK'); } catch { /* preserve the original error */ }
      throw error;
    } finally {
      client.release();
    }
  };
  return { db, pool };
}
