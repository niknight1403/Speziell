import { describe, expect, it } from 'vitest';
import { withPoolTransaction, type TransactionConnection, type TransactionPool } from '../src/db/transaction.js';

function fixture(failures: Record<string, Error> = {}) {
  const events: string[] = [];
  const client: TransactionConnection = {
    async query(sql) {
      events.push(sql);
      if (failures[sql]) throw failures[sql];
      return { rows: [{ value: 1 }], rowCount: 1 };
    },
    release() {
      events.push('release');
    },
  };
  const pool: TransactionPool = {
    async connect() {
      events.push('connect');
      return client;
    },
  };
  return { pool, events };
}

describe('DB-Pooltransaktionen', () => {
  it('führt BEGIN, Nutzabfrage und COMMIT exakt aus und gibt den Client frei', async () => {
    const { pool, events } = fixture();
    const result = await withPoolTransaction(pool, async (tx) => {
      const query = await tx.query<{ value: number }>('SELECT 1');
      expect(query.rows).toEqual([{ value: 1 }]);
      return 'committed';
    });
    expect(result).toBe('committed');
    expect(events).toEqual(['connect', 'BEGIN', 'SELECT 1', 'COMMIT', 'release']);
  });

  it('rollt bei einem Nutzfehler zurück und erhält die ursprüngliche Exception', async () => {
    const original = new Error('operation-failure-canary');
    const { pool, events } = fixture({ 'SELECT fail': original });
    await expect(withPoolTransaction(pool, (tx) => tx.query('SELECT fail'))).rejects.toBe(original);
    expect(events).toEqual(['connect', 'BEGIN', 'SELECT fail', 'ROLLBACK', 'release']);
  });

  it('erhält den ursprünglichen Fehler, wenn auch ROLLBACK fehlschlägt', async () => {
    const original = new Error('operation-failure-canary');
    const rollback = new Error('rollback-failure-canary');
    const { pool, events } = fixture({ 'SELECT fail': original, ROLLBACK: rollback });
    await expect(withPoolTransaction(pool, (tx) => tx.query('SELECT fail'))).rejects.toBe(original);
    expect(events).toEqual(['connect', 'BEGIN', 'SELECT fail', 'ROLLBACK', 'release']);
  });

  it('erhält einen COMMIT-Fehler, versucht Rollback und gibt den Client trotzdem frei', async () => {
    const commit = new Error('commit-failure-canary');
    const rollback = new Error('rollback-failure-canary');
    const { pool, events } = fixture({ COMMIT: commit, ROLLBACK: rollback });
    await expect(withPoolTransaction(pool, async () => 'not committed')).rejects.toBe(commit);
    expect(events).toEqual(['connect', 'BEGIN', 'COMMIT', 'ROLLBACK', 'release']);
  });
});
