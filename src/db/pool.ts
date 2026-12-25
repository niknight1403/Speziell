import pg from 'pg';
import type { DbExecutor } from '../billing/entitlementService.js';

export function createDb(connectionString: string) {
  const pool = new pg.Pool({ connectionString });
  const db: DbExecutor = {
    async query<T>(sql: string, params?: unknown[]) {
      const result = await pool.query(sql, params);
      return { rows: result.rows as T[], rowCount: result.rowCount };
    },
  };
  return { db, pool };
}
