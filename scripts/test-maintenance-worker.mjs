import { createDb } from '../dist/db/pool.js';
import { expireStaleInquiries } from '../dist/marketplace/expireStaleInquiries.js';

const databaseUrl = process.env.DATABASE_URL;
const fixedNow = new Date(process.env.S130_FIXED_NOW ?? 'invalid');
if (!databaseUrl || !Number.isFinite(fixedNow.getTime())) throw new Error('S130_WORKER_INPUT_INVALID');

const { db, pool } = createDb(databaseUrl);
try {
  const result = await expireStaleInquiries(db, 30, { apply: true, now: fixedNow });
  console.log(JSON.stringify({ applied: result.applied, changed: result.inquiryIds.length }));
} finally {
  await pool.end();
}
