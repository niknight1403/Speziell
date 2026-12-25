import type { DbExecutor } from '../billing/entitlementService.js';
export const REVOCATION_CLEANUP_BATCH=500;
/** Small indexed, concurrent-safe cleanup; never remove a still-valid token. */
export async function purgeExpiredRevocations(db:DbExecutor):Promise<number>{
  const {rowCount}=await db.query(
    `WITH expired AS (
      SELECT token_hash FROM revoked_sessions WHERE expires_at<clock_timestamp()-interval '5 minutes'
      ORDER BY expires_at,token_hash LIMIT $1 FOR UPDATE SKIP LOCKED
    )
    DELETE FROM revoked_sessions r USING expired e WHERE r.token_hash=e.token_hash`,[REVOCATION_CLEANUP_BATCH]);
  return rowCount??0;
}
