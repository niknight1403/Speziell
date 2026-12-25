import { randomUUID } from 'node:crypto';
import { inTransaction, type DbExecutor } from '../billing/entitlementService.js';
import type { Actor } from '../marketplace/marketplaceService.js';
import { ShowcaseError } from '../showcase/showcaseService.js';
import { checkFile } from './fileCheck.js';

export const MAX_FILES_PER_USER = 100;

/** Dateien gehören immer dem Betrieb, der sie verwendet: fremde Schlüssel geben nichts frei. */
const IN_PROJECT = `showcase_projects p JOIN specialist_profiles sp ON sp.id = p.specialist_id
  AND sp.user_id = f.owner_user_id AND f.key IN (p.before_key, p.after_key)`;
const IN_PORTFOLIO = `SELECT 1 FROM portfolio_items pi JOIN specialist_niches sn ON sn.id = pi.specialist_niche_id
  JOIN specialist_profiles sp ON sp.id = sn.specialist_id WHERE sp.user_id = f.owner_user_id AND pi.image_key = f.key`;

export class StudioService {
  constructor(private readonly db: DbExecutor) {}

  private async ownSpecialist(actor: Actor): Promise<string> {
    if (actor.role !== 'SPECIALIST') throw new ShowcaseError(403, 'FORBIDDEN');
    const { rows } = await this.db.query<{ id: string }>('SELECT id FROM specialist_profiles WHERE user_id = $1', [actor.userId]);
    if (!rows[0]) throw new ShowcaseError(409, 'PROFILE_MISSING');
    return rows[0].id;
  }

  async upload(actor: Actor, body: unknown): Promise<{ fileKey: string }> {
    if (actor.role !== 'SPECIALIST') throw new ShowcaseError(403, 'FORBIDDEN');
    const file = Buffer.isBuffer(body) ? checkFile(body) : null;
    if (!file) throw new ShowcaseError(400, 'INVALID_FILE');
    const key = `${randomUUID()}.${file.ext}`;
    return inTransaction(this.db, async (tx) => {
      const { rows: lockedUser } = await tx.query<{ id: string }>(
        'SELECT id FROM users WHERE id = $1::uuid FOR UPDATE', [actor.userId]);
      if (!lockedUser.length) throw new ShowcaseError(404, 'NOT_FOUND');
      const { rows: countRows } = await tx.query<{ count: number }>(
        'SELECT count(*)::int AS count FROM media_files WHERE owner_user_id = $1::uuid', [actor.userId]);
      if (Number(countRows[0]?.count ?? 0) >= MAX_FILES_PER_USER) throw new ShowcaseError(409, 'FILE_LIMIT');
      const { rows } = await tx.query<{ key: string }>(
        `INSERT INTO media_files (key, owner_user_id, mime, data)
         VALUES ($1, $2::uuid, $3, $4::bytea) RETURNING key`,
        [key, actor.userId, file.mime, file.data]);
      if (!rows[0]) throw new ShowcaseError(409, 'FILE_LIMIT');
      return { fileKey: key };
    });
  }

  /** Öffentlich: freigegebene Projekte und Vorstellungsbilder. Sonst nur Betrieb, zugehöriger Kunde und Admin. */
  async file(actor: Actor | null, key: string): Promise<{ mime: string; data: Buffer }> {
    const { rows } = await this.db.query<{ mime: string; data: Buffer }>(
      `SELECT f.mime, f.data FROM media_files f WHERE f.key = $1 AND (
         f.owner_user_id = $2::uuid OR $3::boolean
         OR (f.mime = 'image/jpeg' AND (
           EXISTS (SELECT 1 FROM ${IN_PROJECT} WHERE p.consent_at IS NOT NULL)
           OR EXISTS (SELECT 1 FROM ${IN_PROJECT} JOIN inquiries i ON i.id = p.inquiry_id WHERE i.customer_id = $2::uuid)
           OR EXISTS (${IN_PORTFOLIO}))))`,
      [key, actor?.userId ?? null, actor?.role === 'ADMIN']);
    if (!rows[0]) throw new ShowcaseError(404, 'NOT_FOUND');
    return rows[0];
  }

  async overview(actor: Actor) {
    const id = await this.ownSpecialist(actor);
    const [profile, tags, travel, credits, proofs, projects, open] = await Promise.all([
      this.db.query('SELECT company_name, city FROM specialist_profiles WHERE id = $1', [id]),
      this.db.query<{ tag: string }>('SELECT tag FROM specialist_tags WHERE specialist_id = $1 ORDER BY tag', [id]),
      this.db.query('SELECT free_km, eur_per_km::float8 AS eur_per_km FROM specialist_travel WHERE specialist_id = $1', [id]),
      this.db.query<{ n: number }>('SELECT COALESCE(sum(delta), 0)::int AS n FROM credit_ledger WHERE specialist_id = $1', [id]),
      this.db.query('SELECT id, kind, title, file_key, verified_at IS NOT NULL AS verified FROM specialist_proofs WHERE specialist_id = $1 ORDER BY title', [id]),
      this.db.query(
        `SELECT p.id, p.title, p.tag, p.region, p.before_key, p.after_key, p.consent_at IS NOT NULL AS published,
           EXISTS (SELECT 1 FROM project_boosts b WHERE b.project_id = p.id AND b.month = date_trunc('month', NOW())::date) AS boosted
         FROM showcase_projects p WHERE p.specialist_id = $1 ORDER BY p.created_at DESC`, [id]),
      this.db.query(
        `SELECT i.id, n.name_de, n.slug, i.updated_at FROM inquiries i
         JOIN inquiry_matches m ON m.inquiry_id = i.id AND m.specialist_id = $1 AND m.status = 'ACCEPTED'
         JOIN niches n ON n.id = i.niche_id
         WHERE i.status = 'COMPLETED'
           AND NOT EXISTS (SELECT 1 FROM showcase_projects p WHERE p.inquiry_id = i.id AND p.specialist_id = $1)
         ORDER BY i.updated_at DESC LIMIT 50`, [id]),
    ]);
    return {
      profile: profile.rows[0], tags: tags.rows.map((t) => t.tag), travel: travel.rows[0] ?? null,
      credits: credits.rows[0]?.n ?? 0, proofs: proofs.rows, projects: projects.rows, completedInquiries: open.rows,
    };
  }

  /** Setzt das Vorstellungsbild und ersetzt dabei den bisherigen Platzhalter. */
  async setPortfolioImage(actor: Actor, input: { title: string; fileKey: string }) {
    const id = await this.ownSpecialist(actor);
    const { rows } = await this.db.query<{ id: string }>(
      `UPDATE portfolio_items pi SET title = $2, image_key = $3 FROM specialist_niches sn
       WHERE sn.id = pi.specialist_niche_id AND sn.specialist_id = $1
         AND EXISTS (SELECT 1 FROM media_files f WHERE f.key = $3 AND f.owner_user_id = $4 AND f.mime = 'image/jpeg')
       RETURNING pi.id`, [id, input.title, input.fileKey, actor.userId]);
    if (!rows.length) throw new ShowcaseError(404, 'NOT_FOUND');
    return { updated: rows.length };
  }

  async deleteProject(actor: Actor, projectId: string) {
    const id = await this.ownSpecialist(actor);
    const { rows } = await this.db.query<{ before_key: string; after_key: string }>(
      'DELETE FROM showcase_projects WHERE id = $1 AND specialist_id = $2 RETURNING before_key, after_key', [projectId, id]);
    if (!rows[0]) throw new ShowcaseError(404, 'NOT_FOUND');
    // Fotos nur löschen, wenn sie nirgends sonst verwendet werden.
    await this.db.query(
      `DELETE FROM media_files f WHERE f.key = ANY($1::text[]) AND f.owner_user_id = $2
         AND NOT EXISTS (SELECT 1 FROM ${IN_PROJECT}) AND NOT EXISTS (${IN_PORTFOLIO})
         AND NOT EXISTS (SELECT 1 FROM specialist_proofs sp WHERE sp.file_key = f.key)`,
      [[rows[0].before_key, rows[0].after_key], actor.userId]);
    return { deleted: true };
  }

  async customerProjects(actor: Actor) {
    const { rows } = await this.db.query(
      `SELECT p.id, p.title, p.room_type, p.region, p.budget_min_eur, p.budget_max_eur, p.duration_days,
         p.before_key, p.after_key, p.consent_at IS NOT NULL AS published, sp.company_name
       FROM showcase_projects p JOIN inquiries i ON i.id = p.inquiry_id
       JOIN specialist_profiles sp ON sp.id = p.specialist_id
       WHERE i.customer_id = $1 ORDER BY p.created_at DESC LIMIT 50`, [actor.userId]);
    return { projects: rows };
  }

  async adminQueue(actor: Actor) {
    if (actor.role !== 'ADMIN') throw new ShowcaseError(403, 'FORBIDDEN');
    const [proofs, leads] = await Promise.all([
      this.db.query(`SELECT pr.id, pr.kind, pr.title, pr.file_key, sp.company_name FROM specialist_proofs pr
        JOIN specialist_profiles sp ON sp.id = pr.specialist_id WHERE pr.verified_at IS NULL ORDER BY sp.company_name LIMIT 100`),
      this.db.query(`SELECT d.inquiry_id, d.tags, d.region, d.description, d.contact_name, d.contact_email, d.contact_phone
        FROM inquiry_details d JOIN inquiries i ON i.id = d.inquiry_id
        WHERE d.qualified_at IS NULL AND i.status IN ('SUBMITTED','MATCHED','QUOTED') ORDER BY d.created_at LIMIT 100`),
    ]);
    return { proofs: proofs.rows, leads: leads.rows };
  }
}
