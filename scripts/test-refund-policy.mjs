import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
await client.query('BEGIN');

try {
  const nicheId = '33333333-3333-4333-8333-333333333301';
  const scenarios = [
    { key: 'earlier-customer-message', shouldRefund: true },
    { key: 'customer-replied-after-business', shouldRefund: false },
    { key: 'recent-business-followup', shouldRefund: false },
  ];
  const fixtures = [];

  for (const scenario of scenarios) {
    const customerUserId = randomUUID();
    const specialistUserId = randomUUID();
    const customerEmail = `${scenario.key}-${randomUUID()}@example.invalid`;
    const specialistEmail = `${scenario.key}-specialist-${randomUUID()}@example.invalid`;

    await client.query(
      `INSERT INTO users (id, email, password_hash, role) VALUES
       ($1, $2, 'test-only', 'CUSTOMER'), ($3, $4, 'test-only', 'SPECIALIST')`,
      [customerUserId, customerEmail, specialistUserId, specialistEmail],
    );
    const { rows: profileRows } = await client.query(
      `INSERT INTO specialist_profiles
         (user_id, company_name, postal_code, city, latitude, longitude, service_radius_km)
       VALUES ($1, 'Testbetrieb', '00000', 'Teststadt', 0, 0, 10)
       RETURNING id`,
      [specialistUserId],
    );
    const specialistId = profileRows[0].id;
    const { rows: inquiryRows } = await client.query(
      `INSERT INTO inquiries (customer_id, niche_id, status)
       VALUES ($1, $2, 'MATCHED') RETURNING id`,
      [customerUserId, nicheId],
    );
    const inquiryId = inquiryRows[0].id;
    await client.query(
      `INSERT INTO lead_unlocks (inquiry_id, specialist_id, credits, unlocked_at)
       VALUES ($1, $2, 10, NOW() - interval '96 hours')`,
      [inquiryId, specialistId],
    );

    const message = async (senderUserId, hoursAgo) => client.query(
      `INSERT INTO inquiry_messages
         (inquiry_id, specialist_id, sender_user_id, body, client_message_id, created_at)
       VALUES ($1, $2, $3, 'test message', $4, NOW() - make_interval(hours => $5))`,
      [inquiryId, specialistId, senderUserId, randomUUID(), hoursAgo],
    );

    if (scenario.key === 'earlier-customer-message') {
      await message(customerUserId, 96);
      await message(specialistUserId, 90);
    } else if (scenario.key === 'customer-replied-after-business') {
      await message(specialistUserId, 90);
      await message(customerUserId, 80);
    } else {
      await message(specialistUserId, 90);
      await message(specialistUserId, 2);
    }
    fixtures.push({ ...scenario, inquiryId });
  }

  const { rows } = await client.query('SELECT refund_unresponsive_leads() AS refunded');
  assert.equal(Number(rows[0].refunded), 1, 'genau ein Lead sollte gutgeschrieben werden');

  const { rows: statuses } = await client.query(
    `SELECT inquiry_id, refunded_at IS NOT NULL AS refunded
     FROM lead_unlocks WHERE inquiry_id = ANY($1::uuid[])`,
    [fixtures.map((fixture) => fixture.inquiryId)],
  );
  const actual = new Map(statuses.map((row) => [row.inquiry_id, row.refunded]));
  for (const fixture of fixtures) {
    assert.equal(actual.get(fixture.inquiryId), fixture.shouldRefund, fixture.key);
  }

  console.log('Refund-Policy PostgreSQL-Regressionstest erfolgreich');
} finally {
  await client.query('ROLLBACK');
  await client.end();
}
