export interface DbExecutor {
  query<T = unknown>(sql: string, params?: unknown[]): Promise<{ rows: T[]; rowCount: number | null }>;
  transaction?<T>(operation: (executor: DbExecutor) => Promise<T>): Promise<T>;
}

/** Test doubles may omit transaction; the production pool always supplies it. */
export function inTransaction<T>(db: DbExecutor, operation: (executor: DbExecutor) => Promise<T>): Promise<T> {
  return db.transaction ? db.transaction(operation) : operation(db);
}
