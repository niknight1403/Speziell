import type { DbExecutor } from '../billing/entitlementService.js';

const stalePredicate = (nowSql: string) => `i.status IN ('SUBMITTED', 'MATCHED', 'QUOTED')
  AND i.updated_at < ${nowSql} - make_interval(days => $1::int)
  AND NOT EXISTS (SELECT 1 FROM inquiry_messages msg
                  WHERE msg.inquiry_id = i.id AND msg.created_at >= ${nowSql} - make_interval(days => $1::int))`;

/**
 * Sprint 17: verwaiste Anfragen schließen. Ohne { apply: true } wird nur gelesen.
 * Wird nicht automatisch eingeplant.
 */
export async function expireStaleInquiries(db: DbExecutor, days = 30, options: { apply?: boolean; now?: Date } = {}) {
  if (!Number.isInteger(days) || days < 7) {
    throw new RangeError('days muss eine ganze Zahl ab 7 sein.');
  }
  if (options.now !== undefined && (!(options.now instanceof Date) || !Number.isFinite(options.now.getTime()))) {
    throw new RangeError('now muss ein gültiger Zeitpunkt sein.');
  }
  const apply = options.apply === true;
  const nowSql = options.now === undefined ? 'NOW()' : '$2::timestamptz';
  const stale = stalePredicate(nowSql);
  const sql = apply
    ? `WITH expired AS (
         UPDATE inquiries i SET status = 'CANCELED', updated_at = ${nowSql} WHERE ${stale} RETURNING i.id
       ), closed AS (
         UPDATE inquiry_matches m SET status = 'DECLINED' FROM expired e
         WHERE m.inquiry_id = e.id AND m.status IN ('PENDING', 'QUOTED')
       )
       SELECT id FROM expired`
    : `SELECT i.id FROM inquiries i WHERE ${stale}`;
  const params = options.now === undefined ? [days] : [days, options.now];
  const { rows } = await db.query<{ id: string }>(sql, params);
  return { applied: apply, inquiryIds: rows.map((row) => row.id) };
}
