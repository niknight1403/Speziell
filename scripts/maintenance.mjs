import { createDb } from '../dist/db/pool.js';
import { expireStaleInquiries } from '../dist/marketplace/expireStaleInquiries.js';

const apply = process.argv.includes('--apply');
const days = Number(process.env.INQUIRY_EXPIRATION_DAYS ?? 30);
const { db, pool } = createDb(process.env.DATABASE_URL);

try {
  const stale = await expireStaleInquiries(db, days, { apply });
  const refunds = apply
    ? await db.query('SELECT refund_unresponsive_leads() AS refunded')
    : await db.query(`SELECT count(*)::int AS eligible
        FROM lead_unlocks u
        JOIN inquiries i ON i.id = u.inquiry_id
        JOIN specialist_profiles sp ON sp.id = u.specialist_id
        WHERE u.refunded_at IS NULL AND u.unlocked_at < NOW() - interval '72 hours'
          AND i.status NOT IN ('BOOKED','COMPLETED')
          AND EXISTS (SELECT 1 FROM inquiry_messages m WHERE m.inquiry_id = u.inquiry_id AND m.specialist_id = u.specialist_id
                      AND m.sender_user_id = sp.user_id AND m.created_at < NOW() - interval '72 hours')
          AND NOT EXISTS (SELECT 1 FROM inquiry_messages m WHERE m.inquiry_id = u.inquiry_id AND m.specialist_id = u.specialist_id
                          AND m.sender_user_id = i.customer_id)
          AND (SELECT count(*) FROM lead_unlocks recent WHERE recent.specialist_id = u.specialist_id
               AND recent.refunded_at > NOW() - interval '30 days') < 5`);
  console.log(JSON.stringify({
    applied: apply,
    inquiryExpirationDays: days,
    inquiries: stale.inquiryIds.length,
    creditsRefundedOrEligible: apply ? refunds.rows[0].refunded : refunds.rows[0].eligible,
  }, null, 2));
} finally {
  await pool.end();
}
