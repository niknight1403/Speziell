import type { DbExecutor } from '../billing/entitlementService.js';

export interface TransactionQueryResult {
  rows: unknown[];
  rowCount: number | null;
}

export interface TransactionQueryable {
  query(sql: string, params?: unknown[]): Promise<TransactionQueryResult>;
}

export interface TransactionConnection extends TransactionQueryable {
  release(): void;
}

export interface TransactionPool {
  connect(): Promise<TransactionConnection>;
}

export function createDbExecutor(connection: TransactionQueryable): DbExecutor {
  return {
    async query<T>(sql: string, params?: unknown[]) {
      const result = await connection.query(sql, params);
      return { rows: result.rows as T[], rowCount: result.rowCount };
    },
  };
}

/** Run one application operation on one checked-out client and preserve its original failure. */
export async function withPoolTransaction<T>(
  pool: TransactionPool,
  operation: (tx: DbExecutor) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await operation(createDbExecutor(client));
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // A rollback error must not replace the operation or COMMIT error.
    }
    throw error;
  } finally {
    client.release();
  }
}
