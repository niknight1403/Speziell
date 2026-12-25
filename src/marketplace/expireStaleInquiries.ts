import type { DbExecutor } from '../billing/entitlementService.js';

const STALE = `i.status IN ('SUBMITTED', 'MATCHED', 'QUOTED')
  AND i.updated_at < NOW() - make_interval(days => $1::int)
  AND NOT EXISTS (SELECT 1 FROM inquiry_messages msg
                  WHERE msg.inquiry_id = i.id AND msg.created_at >= NOW() - make_interval(days => $1::int))`;

/**
 * Sprint 17: verwaiste Anfragen schließen. Ohne { apply: true } wird nur gelesen.
 * Wird nicht automatisch eingeplant.
 */
export async function expireStaleInquiries(db: DbExecutor, days = 30, options: { apply?: boolean } = {}) {
  if (!Number.isInteger(days) || days < 7) {
    throw new RangeError('days muss eine ganze Zahl ab 7 sein.');
  }
  const apply = options.apply === true;
  const sql = apply
    ? `WITH expired AS (
         UPDATE inquiries i SET status = 'CANCELED', updated_at = NOW() WHERE ${STALE} RETURNING i.id
       ), closed AS (
         UPDATE inquiry_matches m SET status = 'DECLINED' FROM expired e
         WHERE m.inquiry_id = e.id AND m.status IN ('PENDING', 'QUOTED')
       )
       SELECT id FROM expired`
    : `SELECT i.id FROM inquiries i WHERE ${STALE}`;
  const { rows } = await db.query<{ id: string }>(sql, [days]);
  return { applied: apply, inquiryIds: rows.map((row) => row.id) };
}
