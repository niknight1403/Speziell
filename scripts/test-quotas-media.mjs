import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createDb } from '../dist/db/pool.js';
import { ShowcaseError, ShowcaseService } from '../dist/showcase/showcaseService.js';
import { StudioService } from '../dist/studio/studioService.js';

const { db, pool } = createDb(process.env.DATABASE_URL);
const userIds = [];
const inquiryIds = [];
const mediaKeys = [];
const nicheId = '33333333-3333-4333-8333-333333333301';

async function createUser(role) {
  const id = randomUUID();
  userIds.push(id);
  await db.query('INSERT INTO users (id, email, password_hash, role) VALUES ($1, $2, $3, $4)',
    [id, `${randomUUID()}@example.invalid`, 'integration-test', role]);
  return id;
}

async function createSpecialist(userId) {
  const { rows } = await db.query(
    `INSERT INTO specialist_profiles
       (user_id, company_name, postal_code, city, latitude, longitude, service_radius_km)
     VALUES ($1, 'Quota Test', '00000', 'Teststadt', 0, 0, 10) RETURNING id`, [userId]);
  return rows[0].id;
}

async function createMedia(ownerId, mime, ext) {
  const key = `${randomUUID()}.${ext}`;
  mediaKeys.push(key);
  await db.query('INSERT INTO media_files (key, owner_user_id, mime, data) VALUES ($1, $2, $3, $4)',
    [key, ownerId, mime, Buffer.from('x')]);
  return key;
}

const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xda, 0x00, 0x02, 0x01, 0x02, 0xff, 0xd9]);
const detail = {
  tags: ['mikrozement'], region: 'testregion', description: 'x'.repeat(100),
  contactName: 'Test Kunde', contactEmail: 'kunde@example.invalid', contactPhone: '0123456789',
};
const project = (beforeKey, afterKey) => ({
  tag: 'mikrozement', region: 'testregion', title: 'Testprojekt', roomType: 'Treppe',
  budgetMinEur: 1000, budgetMaxEur: 2000, durationDays: 5, beforeKey, afterKey,
});

try {
  const customerId = await createUser('CUSTOMER');
  const ownerId = await createUser('SPECIALIST');
  const otherOwnerId = await createUser('SPECIALIST');
  const ownerSpecialistId = await createSpecialist(ownerId);
  await createSpecialist(otherOwnerId);
  const owner = { userId: ownerId, role: 'SPECIALIST' };
  const customer = { userId: customerId, role: 'CUSTOMER' };
  const showcase = new ShowcaseService(db);

  // Parallel customer submissions must serialize on the customer row; only three may pass.
  for (let i = 0; i < 8; i += 1) {
    const { rows } = await db.query(
      `INSERT INTO inquiries (customer_id, niche_id, status) VALUES ($1, $2, 'SUBMITTED') RETURNING id`,
      [customerId, nicheId]);
    inquiryIds.push(rows[0].id);
  }
  const detailResults = await Promise.allSettled(
    inquiryIds.map((id) => showcase.saveDetails(customer, id, detail)));
  assert.equal(detailResults.filter((result) => result.status === 'fulfilled').length, 3,
    'höchstens drei parallele Intake-Einträge dürfen erfolgreich sein');
  const detailsCount = await db.query(
    `SELECT count(*)::int AS n FROM inquiry_details d JOIN inquiries i ON i.id = d.inquiry_id
     WHERE i.customer_id = $1 AND d.created_at > NOW() - interval '24 hours'`, [customerId]);
  assert.equal(detailsCount.rows[0].n, 3);

  // Fill to 99, then race ten uploads. The row lock must allow exactly one.
  await db.query(
    `INSERT INTO media_files (key, owner_user_id, mime, data)
     SELECT gen_random_uuid()::text || '.jpg', $1, 'image/jpeg', $2::bytea
     FROM generate_series(1, 99)`, [ownerId, Buffer.from('x')]);
  const studio = new StudioService(db);
  const uploadResults = await Promise.allSettled(
    Array.from({ length: 10 }, () => studio.upload(owner, jpeg)));
  assert.equal(uploadResults.filter((result) => result.status === 'fulfilled').length, 1,
    'von zehn parallelen Uploads bei 99 vorhandenen darf genau einer erfolgreich sein');
  for (const result of uploadResults) {
    if (result.status === 'rejected') {
      assert.ok(result.reason instanceof ShowcaseError);
      assert.equal(result.reason.code, 'FILE_LIMIT');
    }
  }
  const mediaCount = await db.query('SELECT count(*)::int AS n FROM media_files WHERE owner_user_id = $1', [ownerId]);
  assert.equal(mediaCount.rows[0].n, 100);

  // Proofs may use owned JPEG/PDF media; project photos must be owned JPEGs.
  const ownedPdf = await createMedia(ownerId, 'application/pdf', 'pdf');
  const foreignPdf = await createMedia(otherOwnerId, 'application/pdf', 'pdf');
  const ownedBefore = await createMedia(ownerId, 'image/jpeg', 'jpg');
  const ownedAfter = await createMedia(ownerId, 'image/jpeg', 'jpg');
  const foreignJpeg = await createMedia(otherOwnerId, 'image/jpeg', 'jpg');

  await showcase.addProof(owner, { kind: 'CERTIFICATE', title: 'Eigener Nachweis', fileKey: ownedPdf });
  await assert.rejects(
    showcase.addProof(owner, { kind: 'CERTIFICATE', title: 'Fremder Nachweis', fileKey: foreignPdf }),
    (error) => error instanceof ShowcaseError && error.code === 'INVALID_FILE');
  await assert.rejects(
    showcase.addProject(owner, project(ownedBefore, foreignJpeg)),
    (error) => error instanceof ShowcaseError && error.code === 'INVALID_FILE');
  await assert.rejects(
    showcase.addProject(owner, project(ownedPdf, ownedAfter)),
    (error) => error instanceof ShowcaseError && error.code === 'INVALID_FILE');
  await showcase.addProject(owner, project(ownedBefore, ownedAfter));

  console.log('PostgreSQL-Quota- und Media-Ownership-Regressionstests erfolgreich');
} finally {
  if (inquiryIds.length) await db.query('DELETE FROM inquiries WHERE id = ANY($1::uuid[])', [inquiryIds]);
  if (userIds.length) await db.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [userIds]);
  await pool.end();
}
