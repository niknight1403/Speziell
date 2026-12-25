import { inTransaction, type DbExecutor } from '../billing/entitlementService.js';
import type { Actor } from '../marketplace/marketplaceService.js';
import { BOOST_PRICE_CREDITS, LEAD_PRICE_CREDITS, maskContacts } from '../monetization/rules.js';

export class ShowcaseError extends Error {
  constructor(public readonly status: number, public readonly code: string) {
    super(code);
  }
}
const deny = (status: number, code: string): never => { throw new ShowcaseError(status, code); };

export interface Profile { tags: string[]; freeKm: number; eurPerKm: number }
export interface Project {
  inquiryId?: string; tag: string; region: string; title: string; roomType: string;
  budgetMinEur: number; budgetMaxEur: number; durationDays: number; beforeKey: string; afterKey: string;
}
export interface Details {
  tags: string[]; region: string; description: string; contactName: string; contactEmail: string; contactPhone: string;
}
export interface PublicProject {
  id: string; specialist_id: string; company_name: string; tag: string; region: string; title: string; room_type: string;
  budget_min_eur: number; budget_max_eur: number; duration_days: number; before_key: string; after_key: string; boosted: boolean;
}

/** Öffentlich sind nur Projekte aus abgeschlossenen Aufträgen mit Zustimmung. */
const PUBLIC_SQL = `SELECT p.id, p.specialist_id, sp.company_name, p.tag, p.region, p.title, p.room_type,
  p.budget_min_eur, p.budget_max_eur, p.duration_days, p.before_key, p.after_key,
  EXISTS (SELECT 1 FROM project_boosts b WHERE b.project_id = p.id AND b.month = date_trunc('month', NOW())::date) AS boosted
  FROM showcase_projects p JOIN specialist_profiles sp ON sp.id = p.specialist_id
  WHERE p.consent_at IS NOT NULL`;

export class ShowcaseService {
  constructor(private readonly db: DbExecutor) {}

  private async ownSpecialist(actor: Actor): Promise<string> {
    if (actor.role !== 'SPECIALIST') deny(403, 'FORBIDDEN');
    const { rows } = await this.db.query<{ id: string }>('SELECT id FROM specialist_profiles WHERE user_id = $1', [actor.userId]);
    return rows[0]?.id ?? deny(403, 'FORBIDDEN');
  }

  async saveProfile(actor: Actor, p: Profile) {
    const id = await this.ownSpecialist(actor);
    await this.db.query(
      `WITH del AS (DELETE FROM specialist_tags WHERE specialist_id = $1 AND NOT (tag = ANY($2::text[]))),
       ins AS (INSERT INTO specialist_tags SELECT $1, unnest($2::text[]) ON CONFLICT DO NOTHING)
       INSERT INTO specialist_travel VALUES ($1, $3, $4)
       ON CONFLICT (specialist_id) DO UPDATE SET free_km = EXCLUDED.free_km, eur_per_km = EXCLUDED.eur_per_km`,
      [id, p.tags, p.freeKm, p.eurPerKm],
    );
    return { specialistId: id };
  }

  async addProof(actor: Actor, proof: { kind: string; title: string; fileKey: string }) {
    const id = await this.ownSpecialist(actor);
    return inTransaction(this.db, async (tx) => {
      const { rows: files } = await tx.query<{ key: string }>(
        `SELECT key FROM media_files
         WHERE key = $1 AND owner_user_id = $2::uuid AND mime IN ('image/jpeg', 'application/pdf')
         FOR UPDATE`, [proof.fileKey, actor.userId]);
      if (!files.length) deny(400, 'INVALID_FILE');
      const { rows } = await tx.query(
        'INSERT INTO specialist_proofs (specialist_id, kind, title, file_key) VALUES ($1, $2, $3, $4) RETURNING id',
        [id, proof.kind, proof.title, proof.fileKey],
      );
      return rows[0];
    });
  }

  async verifyProof(actor: Actor, proofId: string) {
    if (actor.role !== 'ADMIN') deny(403, 'FORBIDDEN');
    const { rows } = await this.db.query('UPDATE specialist_proofs SET verified_at = NOW() WHERE id = $1 RETURNING id', [proofId]);
    return rows[0] ?? deny(404, 'NOT_FOUND');
  }

  async addProject(actor: Actor, p: Project) {
    const id = await this.ownSpecialist(actor);
    if (p.inquiryId) {
      const { rows } = await this.db.query(
        `SELECT 1 FROM inquiries i JOIN inquiry_matches m ON m.inquiry_id = i.id
         WHERE i.id = $1 AND m.specialist_id = $2 AND m.status = 'ACCEPTED' AND i.status = 'COMPLETED'`,
        [p.inquiryId, id],
      );
      if (!rows.length) deny(409, 'NOT_ALLOWED_NOW');
    }
    try {
      return await inTransaction(this.db, async (tx) => {
        const { rows: files } = await tx.query<{ key: string }>(
          `SELECT key FROM media_files
           WHERE key = ANY($1::text[]) AND owner_user_id = $2::uuid AND mime = 'image/jpeg'
           FOR UPDATE`, [[p.beforeKey, p.afterKey], actor.userId]);
        const ownedJpegs = new Set(files.map((file) => file.key));
        if (!ownedJpegs.has(p.beforeKey) || !ownedJpegs.has(p.afterKey)) deny(400, 'INVALID_FILE');
        const { rows } = await tx.query(
          `INSERT INTO showcase_projects (specialist_id, inquiry_id, tag, region, title, room_type,
             budget_min_eur, budget_max_eur, duration_days, before_key, after_key)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
          [id, p.inquiryId ?? null, p.tag, p.region, maskContacts(p.title), maskContacts(p.roomType),
            p.budgetMinEur, p.budgetMaxEur, p.durationDays, p.beforeKey, p.afterKey],
        );
        return rows[0];
      });
    } catch (err) {
      const e = err as { message?: string; code?: string };
      if (e.message?.includes('SLOT_LIMIT')) return deny(409, 'SLOT_LIMIT');
      if (e.code === '23505') return deny(409, 'DUPLICATE_PROJECT');
      throw err;
    }
  }

  async consent(actor: Actor, projectId: string) {
    const { rows } = await this.db.query(
      `UPDATE showcase_projects p SET consent_at = NOW() FROM inquiries i
       WHERE p.id = $1 AND i.id = p.inquiry_id AND i.customer_id = $2 RETURNING p.id`,
      [projectId, actor.userId],
    );
    return rows[0] ?? deny(404, 'NOT_FOUND');
  }

  /** Widerruf: Projekt verschwindet sofort aus allen öffentlichen Seiten. */
  async withdrawConsent(actor: Actor, projectId: string) {
    const { rows } = await this.db.query(
      `UPDATE showcase_projects p SET consent_at = NULL FROM inquiries i
       WHERE p.id = $1 AND i.id = p.inquiry_id AND i.customer_id = $2 RETURNING p.id`,
      [projectId, actor.userId],
    );
    return rows[0] ?? deny(404, 'NOT_FOUND');
  }

  async showcase(specialistId: string) {
    const [tags, travel, proofs, projects] = await Promise.all([
      this.db.query('SELECT tag FROM specialist_tags WHERE specialist_id = $1 ORDER BY tag', [specialistId]),
      this.db.query('SELECT free_km, eur_per_km FROM specialist_travel WHERE specialist_id = $1', [specialistId]),
      this.db.query('SELECT kind, title FROM specialist_proofs WHERE specialist_id = $1 AND verified_at IS NOT NULL', [specialistId]),
      this.db.query<PublicProject>(`${PUBLIC_SQL} AND p.specialist_id = $1 ORDER BY p.created_at DESC LIMIT 50`, [specialistId]),
    ]);
    return { tags: tags.rows, travel: travel.rows[0] ?? null, verifiedProofs: proofs.rows, projects: projects.rows };
  }

  async project(projectId: string) {
    const { rows } = await this.db.query<PublicProject>(`${PUBLIC_SQL} AND p.id = $1`, [projectId]);
    return rows[0] ?? deny(404, 'NOT_FOUND');
  }

  /** Programmatic Page erst ab 3 echten Projekten, sonst 404 (keine dünnen Seiten). */
  async seoProjects(tag: string, region: string) {
    const { rows } = await this.db.query<PublicProject>(
      `${PUBLIC_SQL} AND p.tag = $1 AND p.region = $2 ORDER BY boosted DESC, p.created_at DESC LIMIT 24`, [tag, region]);
    return rows.length >= 3 ? rows : deny(404, 'NOT_FOUND');
  }

  async seoIndex() {
    const { rows } = await this.db.query<{ tag: string; region: string }>(
      `SELECT tag, region FROM showcase_projects WHERE consent_at IS NOT NULL
       GROUP BY tag, region HAVING count(*) >= 3 ORDER BY tag, region LIMIT 5000`);
    return rows;
  }

  async suggestTags(q: string) {
    const { rows } = await this.db.query(
      `SELECT tag, count(*)::int AS specialists FROM specialist_tags WHERE strpos(tag, $1) > 0
       GROUP BY tag ORDER BY specialists DESC, tag LIMIT 10`, [q.toLowerCase()]);
    return { tags: rows };
  }

  /** Intake: Sonderwunsch an eine eigene, noch nicht gematchte Anfrage hängen. Max. 3 je 24 h. */
  async saveDetails(actor: Actor, inquiryId: string, d: Details) {
    return inTransaction(this.db, async (tx) => {
      const { rows: lockedUser } = await tx.query<{ id: string }>(
        'SELECT id FROM users WHERE id = $1::uuid FOR UPDATE', [actor.userId]);
      if (!lockedUser.length) deny(404, 'NOT_FOUND');
      const { rows } = await tx.query(
        `INSERT INTO inquiry_details (inquiry_id, tags, region, description, contact_name, contact_email, contact_phone)
         SELECT i.id, $3::text[], $4, $5, $6, $7, $8 FROM inquiries i
         WHERE i.id = $1 AND i.customer_id = $2 AND i.status = 'SUBMITTED'
           AND (SELECT count(*) FROM inquiry_details x JOIN inquiries y ON y.id = x.inquiry_id
                WHERE y.customer_id = $2 AND x.created_at > NOW() - interval '24 hours') < 3
         ON CONFLICT (inquiry_id) DO NOTHING RETURNING inquiry_id`,
        [inquiryId, actor.userId, d.tags, d.region, d.description, d.contactName, d.contactEmail, d.contactPhone],
      );
      return rows[0] ?? deny(409, 'NOT_ALLOWED_NOW');
    });
  }

  /** Fake-Lead-Schutz: erst nach manueller Prüfung kostenpflichtig freischaltbar. */
  async qualify(actor: Actor, inquiryId: string) {
    if (actor.role !== 'ADMIN') deny(403, 'FORBIDDEN');
    const { rows } = await this.db.query('UPDATE inquiry_details SET qualified_at = NOW() WHERE inquiry_id = $1 RETURNING inquiry_id', [inquiryId]);
    return rows[0] ?? deny(404, 'NOT_FOUND');
  }

  async preview(actor: Actor, inquiryId: string) {
    const id = await this.ownSpecialist(actor);
    const { rows } = await this.db.query<{ tags: string[]; region: string; description: string; qualified: boolean }>(
      `SELECT d.tags, d.region, d.description, d.qualified_at IS NOT NULL AS qualified FROM inquiry_details d
       JOIN inquiry_matches m ON m.inquiry_id = d.inquiry_id AND m.specialist_id = $2
       WHERE d.inquiry_id = $1 AND m.status <> 'DECLINED'`, [inquiryId, id]);
    const lead = rows[0] ?? deny(404, 'NOT_FOUND');
    return { ...lead, description: maskContacts(lead.description), priceCredits: LEAD_PRICE_CREDITS };
  }

  async unlock(actor: Actor, inquiryId: string) {
    const id = await this.ownSpecialist(actor);
    const { rows } = await this.db.query<{ result: string }>('SELECT unlock_lead($1, $2, $3) AS result', [inquiryId, id, LEAD_PRICE_CREDITS]);
    const result = rows[0]?.result;
    if (result !== 'OK') deny(result === 'NO_CREDITS' ? 402 : 409, result ?? 'NOT_ALLOWED_NOW');
    return { unlocked: true };
  }

  async contact(actor: Actor, inquiryId: string) {
    const id = await this.ownSpecialist(actor);
    const { rows } = await this.db.query(
      `SELECT d.contact_name, d.contact_email, d.contact_phone FROM inquiry_details d
       WHERE d.inquiry_id = $1 AND (
         EXISTS (SELECT 1 FROM lead_unlocks u WHERE u.inquiry_id = $1 AND u.specialist_id = $2 AND u.refunded_at IS NULL)
         OR EXISTS (SELECT 1 FROM inquiry_matches m WHERE m.inquiry_id = $1 AND m.specialist_id = $2 AND m.status = 'ACCEPTED'))`,
      [inquiryId, id]);
    return rows[0] ?? deny(403, 'LOCKED');
  }

  async boost(actor: Actor, projectId: string) {
    const id = await this.ownSpecialist(actor);
    const { rows } = await this.db.query<{ result: string }>('SELECT boost_project($1, $2, $3) AS result', [projectId, id, BOOST_PRICE_CREDITS]);
    const result = rows[0]?.result;
    if (result !== 'OK') deny(result === 'NO_CREDITS' ? 402 : 409, result ?? 'NOT_ALLOWED_NOW');
    return { boosted: true };
  }

  /** Per Cronjob aufrufen. */
  async refundUnresponsive() {
    const { rows } = await this.db.query<{ n: number }>('SELECT refund_unresponsive_leads() AS n');
    return rows[0]?.n ?? 0;
  }
}
