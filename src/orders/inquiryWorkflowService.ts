import { z } from 'zod';
import { inTransaction, type DbExecutor } from '../billing/entitlementService.js';

export type InquiryStatus =
  | 'DRAFT'
  | 'SUBMITTED'
  | 'MATCHED'
  | 'QUOTED'
  | 'BOOKED'
  | 'COMPLETED'
  | 'CANCELED';

export type MatchStatus = 'PENDING' | 'ACCEPTED' | 'DECLINED' | 'QUOTED';

export type WorkflowErrorCode =
  | 'NOT_FOUND'
  | 'INVALID_TRANSITION'
  | 'MISSING_QUOTE'
  | 'NO_VALID_QUOTE'
  | 'NO_ACTIVE_SUBSCRIPTION'
  | 'FORBIDDEN'
  | 'DETAILS_REQUIRED'
  | 'STALE_QUOTE';

// MATCHED -> MATCHED (erneutes Matching) und QUOTED -> QUOTED (weitere Angebote)
// sind bewusst erlaubt. Alle anderen Wiederholungen sind gesperrt.
const ALLOWED_INQUIRY_TRANSITIONS: Record<InquiryStatus, ReadonlySet<InquiryStatus>> = {
  DRAFT: new Set<InquiryStatus>(['SUBMITTED', 'CANCELED']),
  SUBMITTED: new Set<InquiryStatus>(['MATCHED', 'QUOTED', 'CANCELED']),
  MATCHED: new Set<InquiryStatus>(['MATCHED', 'QUOTED', 'BOOKED', 'CANCELED']),
  QUOTED: new Set<InquiryStatus>(['QUOTED', 'BOOKED', 'CANCELED']),
  BOOKED: new Set<InquiryStatus>(['COMPLETED', 'CANCELED']),
  COMPLETED: new Set<InquiryStatus>(),
  CANCELED: new Set<InquiryStatus>(),
};

export const RunMatchingInputSchema = z.object({
  inquiryId: z.string().uuid(),
  customerLat: z.number().min(-90).max(90),
  customerLon: z.number().min(-180).max(180),
  limit: z.number().int().min(1).max(50).default(15),
});
export type RunMatchingInput = z.infer<typeof RunMatchingInputSchema>;

const AmountSchema=z.number().positive().max(1_000_000)
  .refine(v=>Math.abs(v*100-Math.round(v*100))<1e-6,'Höchstens zwei Nachkommastellen.');
export const TransitionInquiryInputSchema = z
  .object({
    inquiryId: z.string().uuid(),
    targetStatus: z.enum(['QUOTED', 'BOOKED', 'COMPLETED', 'CANCELED']),
    specialistId: z.string().uuid().optional(),
    quotedAmountEur: AmountSchema.optional(),
    quoteRevision:z.string().uuid().optional(),
    acceptedAmountEur:AmountSchema.optional(),
    expectedStatus:z.enum(['DRAFT','SUBMITTED','MATCHED','QUOTED','BOOKED','COMPLETED','CANCELED']).optional(),
  })
  .strict();
export type TransitionInquiryInput = z.infer<typeof TransitionInquiryInputSchema>;

export class WorkflowError extends Error {
  public readonly code: WorkflowErrorCode;

  constructor(code: WorkflowErrorCode, message: string) {
    super(message);
    this.name = 'WorkflowError';
    this.code = code;
  }
}

export interface MatchedSpecialistRow {
  specialist_id: string;
  specialist_niche_id: string;
  company_name: string;
  postal_code: string;
  city: string;
  distance_km: string | number;
  service_radius_km: number;
  plan_code: string;
  verified_master: boolean;
  response_hours_avg: string | number;
  portfolio_count: number;
  niche_avg_rating: string | number;
  niche_review_count: number;
  effective_price_eur: string | number | null;
  price_unit: string;
  method_summary_de: string;
}

export interface WorkflowActor {
  userId: string;
  role: 'CUSTOMER' | 'SPECIALIST' | 'ADMIN';
}

type BillingMode = 'subscription_slots' | 'hybrid_fee';

interface InquiryRow {
  id: string;
  customer_id: string;
  status: InquiryStatus;
  billing_mode_used: BillingMode;
}

const MATCHING_SQL = `
WITH params AS (
  SELECT
    $1::uuid             AS niche_id,
    $2::double precision AS lat,
    $3::double precision AS lon,
    COALESCE($4::int, 15) AS limit_n,
    COALESCE((SELECT d.tags FROM inquiry_details d WHERE d.inquiry_id = $5::uuid), '{}') AS wanted_tags
),
review_stats AS (
  SELECT
    nr.specialist_id,
    nr.niche_id,
    ROUND(AVG(nr.rating)::numeric, 2) AS niche_avg_rating,
    COUNT(*)::int AS niche_review_count
  FROM niche_reviews nr
  GROUP BY nr.specialist_id, nr.niche_id
),
ranked_specialists AS (
  SELECT
    sp.id AS specialist_id,
    sp.company_name,
    sp.postal_code,
    sp.city,
    sp.service_radius_km,
    sp.verified_master,
    sp.response_hours_avg,
    sn.id AS specialist_niche_id,
    sn.method_summary_de,
    COALESCE(sn.custom_price_eur, n.reference_price_eur) AS effective_price_eur,
    n.price_unit,
    COALESCE(ss.plan_code, 'free') AS plan_code,
    (SELECT COUNT(*) FROM specialist_tags st
      WHERE st.specialist_id = sp.id AND st.tag = ANY(p.wanted_tags)) AS tag_hits,
    cardinality(p.wanted_tags) AS wanted_count,
    r.reference_count AS portfolio_count,
    r.required_references AS min_portfolio_items,
    COALESCE(rs.niche_avg_rating, 0) AS niche_avg_rating,
    COALESCE(rs.niche_review_count, 0) AS niche_review_count,
    (
      6371.0 * 2.0 * ASIN(
        SQRT(LEAST(1.0,GREATEST(0.0,
          POWER(SIN(RADIANS((sp.latitude - p.lat) / 2.0)), 2) +
          COS(RADIANS(p.lat)) * COS(RADIANS(sp.latitude)) *
          POWER(SIN(RADIANS((sp.longitude - p.lon) / 2.0)), 2)
        )))
      )
    ) AS distance_km,
    CASE ss.plan_code
      WHEN 'atelier_meister' THEN 30
      WHEN 'pro_betrieb'     THEN 20
      ELSE 0
    END AS plan_boost
  FROM params p
  JOIN niches n
    ON n.id = p.niche_id
   AND n.is_active = TRUE
  JOIN specialist_niches sn
    ON sn.niche_id = n.id
   AND sn.is_enabled = TRUE
  JOIN specialist_profiles sp
    ON sp.id = sn.specialist_id
  LEFT JOIN specialist_subscriptions ss
    ON ss.specialist_id = sp.id
   AND ss.status IN ('ACTIVE', 'TRIALING')
  JOIN specialist_niche_readiness r ON r.specialist_niche_id=sn.id AND r.ready
  LEFT JOIN review_stats rs
    ON rs.specialist_id = sp.id
   AND rs.niche_id = n.id
  WHERE sp.latitude IS NOT NULL
    AND sp.longitude IS NOT NULL
    AND r.reference_count >= r.required_references
    AND NOT EXISTS (
      SELECT 1 FROM inquiry_matches declined_match
      WHERE declined_match.inquiry_id = $5::uuid
        AND declined_match.specialist_id = sp.id
        AND declined_match.status = 'DECLINED'
    )
)
SELECT
  specialist_id,
  specialist_niche_id,
  company_name,
  postal_code,
  city,
  ROUND(distance_km::numeric, 1) AS distance_km,
  service_radius_km,
  plan_code,
  verified_master,
  response_hours_avg,
  portfolio_count,
  niche_avg_rating,
  niche_review_count,
  effective_price_eur,
  price_unit,
  method_summary_de
FROM ranked_specialists
WHERE distance_km <= service_radius_km
  AND (wanted_count = 0 OR tag_hits > 0)
ORDER BY
  tag_hits DESC,
  (plan_boost + CASE WHEN verified_master THEN 15 ELSE 0 END + (niche_avg_rating * 10)) DESC,
  distance_km ASC,
  response_hours_avg ASC
LIMIT (SELECT limit_n FROM params);
`;

// Angebot und Statuswechsel in EINEM Statement: PostgreSQL führt es atomar aus,
// auch wenn DbExecutor ein Pool ohne eigene Transaktions-API ist.
const SAVE_QUOTE_SQL = `
WITH quoted AS (
  UPDATE inquiries
  SET status = 'QUOTED', updated_at = NOW()
  WHERE id = $1
    AND status IN ('SUBMITTED', 'MATCHED', 'QUOTED')
    AND NOT EXISTS (SELECT 1 FROM inquiry_matches d
                    WHERE d.inquiry_id = $1 AND d.specialist_id = $2::uuid AND d.status = 'DECLINED')
  RETURNING id
)
INSERT INTO inquiry_matches (
  inquiry_id,
  specialist_id,
  status,
  quoted_amount_eur,
  platform_fee_eur, quote_revision
)
SELECT quoted.id, $2::uuid, 'QUOTED', $3::numeric, $4::numeric,gen_random_uuid()
FROM quoted
ON CONFLICT (inquiry_id, specialist_id) DO UPDATE SET
  status = 'QUOTED',
  quoted_amount_eur = EXCLUDED.quoted_amount_eur,
  platform_fee_eur = EXCLUDED.platform_fee_eur,
  quote_revision = EXCLUDED.quote_revision
`;

// Buchung, Zusage und Absagen gelingen gemeinsam oder gar nicht.
const BOOK_SPECIALIST_SQL = `
WITH booked AS (
  UPDATE inquiries
  SET status = 'BOOKED', updated_at = NOW()
  WHERE id = $1
    AND status IN ('MATCHED', 'QUOTED')
    AND EXISTS (
      SELECT 1
      FROM inquiry_matches im
      WHERE im.inquiry_id = $1
        AND im.specialist_id = $2
        AND im.status = 'QUOTED'
        AND im.quote_revision=$3::uuid AND im.quoted_amount_eur=$4::numeric
    )
  RETURNING id
),
accepted AS (
  UPDATE inquiry_matches
  SET status = 'ACCEPTED'
  FROM booked
  WHERE inquiry_matches.inquiry_id = booked.id
    AND inquiry_matches.specialist_id = $2
),
declined AS (
  UPDATE inquiry_matches
  SET status = 'DECLINED'
  FROM booked
  WHERE inquiry_matches.inquiry_id = booked.id
    AND inquiry_matches.specialist_id <> $2
)
SELECT id FROM booked
`;

// Treffer und Statuswechsel werden gemeinsam geschrieben oder gar nicht.
const SAVE_MATCHES_SQL = `
WITH matched AS (
  UPDATE inquiries
  SET status = 'MATCHED', updated_at = NOW()
  WHERE id = $1
    AND status IN ('SUBMITTED', 'MATCHED')
  RETURNING id
),
inserted AS (
  INSERT INTO inquiry_matches (inquiry_id, specialist_id, status, platform_fee_eur)
  SELECT matched.id, s.specialist_id, 'PENDING', 0
  FROM matched
  CROSS JOIN unnest($2::uuid[]) AS s(specialist_id)
  ON CONFLICT (inquiry_id, specialist_id) DO NOTHING
)
SELECT id FROM matched
`;

// Offene Treffer werden beim Stornieren geschlossen; ACCEPTED bleibt als Historie erhalten.
const CANCEL_SQL = `
WITH canceled AS (
  UPDATE inquiries
  SET status = 'CANCELED', updated_at = NOW()
  WHERE id = $1
    AND status = $2
  RETURNING id
),
closed AS (
  UPDATE inquiry_matches
  SET status = 'DECLINED'
  FROM canceled
  WHERE inquiry_matches.inquiry_id = canceled.id
    AND inquiry_matches.status IN ('PENDING', 'QUOTED')
)
SELECT id FROM canceled
`;

/** Rechnet in ganzen Cent, damit Float-Fehler die kaufmännische Rundung nicht verfälschen. */
function calculateFeeEur(amountEur: number, feePercent: number): number {
  const amountCents = Math.round(amountEur * 100);
  const scaledPercent = Math.round(feePercent * 10_000);
  return Math.round((amountCents * scaledPercent) / 1_000_000) / 100;
}

export class InquiryWorkflowService {
  constructor(private readonly db: DbExecutor) {}

  assertTransition(current: InquiryStatus, target: InquiryStatus): void {
    if (!ALLOWED_INQUIRY_TRANSITIONS[current]?.has(target)) {
      throw new WorkflowError(
        'INVALID_TRANSITION',
        `Übergang von ${current} nach ${target} ist nicht erlaubt.`,
      );
    }
  }

  async runMatching(raw: RunMatchingInput, actor: WorkflowActor) {
    const input = RunMatchingInputSchema.parse(raw);

    return inTransaction(this.db, async db => {
    const { rows: inquiryRows } = await db.query<InquiryRow & { niche_id: string; details_saved: boolean }>(
      `
      SELECT id, customer_id, niche_id, status, billing_mode_used,
        EXISTS (SELECT 1 FROM inquiry_details d WHERE d.inquiry_id=inquiries.id) AS details_saved
      FROM inquiries
      WHERE id = $1
      LIMIT 1 FOR UPDATE
      `,
      [input.inquiryId],
    );

    const inquiry = inquiryRows[0];
    if (!inquiry) {
      throw new WorkflowError('NOT_FOUND', `Anfrage ${input.inquiryId} nicht gefunden.`);
    }

    this.assertCustomerOrAdmin(
      inquiry,
      actor,
      'Nur der Auftraggeber darf das Matching starten.',
    );
    this.assertTransition(inquiry.status, 'MATCHED');
    if (!inquiry.details_saved) throw new WorkflowError('DETAILS_REQUIRED','Bitte zuerst die Projektdetails speichern.');

    const { rows: matches } = await db.query<MatchedSpecialistRow>(MATCHING_SQL, [
      inquiry.niche_id,
      input.customerLat,
      input.customerLon,
      input.limit,
      inquiry.id,
    ]);

    const saved = await db.query(SAVE_MATCHES_SQL, [
      inquiry.id,
      matches.map((match) => match.specialist_id),
    ]);
    this.assertRowWritten(saved.rows.length, inquiry.id);

    return {
      inquiryId: inquiry.id,
      status: 'MATCHED' as const,
      matchedCount: matches.length,
      matches,
    };
    });
  }

  async transitionStatus(raw: TransitionInquiryInput, actor: WorkflowActor) {
    const input = TransitionInquiryInputSchema.parse(raw);
    if(input.targetStatus!=='BOOKED'&&(input.quoteRevision!==undefined||input.acceptedAmountEur!==undefined))throw new WorkflowError('INVALID_TRANSITION','Angebotsbestätigung nur beim Buchen.');
    if(input.targetStatus!=='QUOTED'&&input.quotedAmountEur!==undefined)throw new WorkflowError('INVALID_TRANSITION','Angebotspreis nur beim Angebot.');
    if(input.targetStatus!=='CANCELED'&&input.expectedStatus!==undefined)throw new WorkflowError('INVALID_TRANSITION','Statusvorbedingung nur beim Stornieren.');
    return inTransaction(this.db,db=>new InquiryWorkflowService(db).transitionLocked(input,actor));
  }

  private async transitionLocked(input:TransitionInquiryInput,actor:WorkflowActor) {
    // All state changes serialize via the same inquiry row before reading the match.
    const inquiry = await this.loadInquiry(input.inquiryId,true);

    switch (input.targetStatus) {
      case 'QUOTED':
        await this.quote(inquiry, input, actor);
        break;
      case 'BOOKED':
        await this.book(inquiry, input, actor);
        break;
      case 'COMPLETED':
        this.assertCustomerOrAdmin(inquiry, actor, 'Nur der Auftraggeber darf abnehmen.');
        this.assertTransition(inquiry.status, 'COMPLETED');
        await this.updateInquiryStatus(inquiry, 'COMPLETED');
        break;
      case 'CANCELED':
        await this.assertCanCancel(inquiry, actor);
        if(input.expectedStatus!==undefined&&inquiry.status!==input.expectedStatus)throw new WorkflowError('INVALID_TRANSITION','Anfrage wurde geändert. Bitte neu laden.');
        this.assertTransition(inquiry.status, 'CANCELED');
        {
          const canceled = await this.db.query(CANCEL_SQL, [inquiry.id, inquiry.status]);
          this.assertRowWritten(canceled.rows.length, inquiry.id);
        }
        break;
    }

    return {
      inquiryId: inquiry.id,
      previousStatus: inquiry.status,
      status: input.targetStatus,
    };
  }

  private async quote(
    inquiry: InquiryRow,
    input: TransitionInquiryInput,
    actor: WorkflowActor,
  ): Promise<void> {
    if (!input.specialistId || !input.quotedAmountEur) {
      throw new WorkflowError(
        'MISSING_QUOTE',
        'Für QUOTED werden specialistId und quotedAmountEur benötigt.',
      );
    }
    await this.assertSpecialistOwner(input.specialistId, actor);
    this.assertTransition(inquiry.status, 'QUOTED');
    if (actor.role !== 'ADMIN') {
      await this.assertOpenMatch(inquiry.id, input.specialistId);
    }

    const platformFeeEur = await this.resolvePlatformFee(
      inquiry.billing_mode_used,
      input.specialistId,
      input.quotedAmountEur,
    );

    const saved = await this.db.query(SAVE_QUOTE_SQL, [
      inquiry.id,
      input.specialistId,
      input.quotedAmountEur,
      platformFeeEur,
    ]);
    this.assertRowWritten(saved.rowCount, inquiry.id);
  }

  private async book(
    inquiry: InquiryRow,
    input: TransitionInquiryInput,
    actor: WorkflowActor,
  ): Promise<void> {
    if(actor.role!=='CUSTOMER'||actor.userId!==inquiry.customer_id)throw new WorkflowError('FORBIDDEN','Nur der Auftraggeber selbst darf das Angebot annehmen.');
    if (!input.specialistId || !input.quoteRevision || input.acceptedAmountEur===undefined) {
      throw new WorkflowError('MISSING_QUOTE','Bitte Angebot mit aktueller Revision und angezeigtem Betrag neu laden.');
    }
    const { rows: quotes } = await this.db.query<{ specialist_id:string; status:MatchStatus;quote_revision:string|null;quoted_amount_eur:string|number|null }>(
      `SELECT specialist_id,status,quote_revision,quoted_amount_eur FROM inquiry_matches
       WHERE inquiry_id=$1 AND specialist_id=$2 LIMIT 1`,
      [inquiry.id,input.specialistId]);
    const q=quotes[0];
    const exact=q?.quote_revision===input.quoteRevision && q.quoted_amount_eur!==null
      && Math.round(Number(q.quoted_amount_eur)*100)===Math.round(input.acceptedAmountEur*100);
    // Exact replay after a lost response: no further state/history/fee write.
    if(inquiry.status==='BOOKED' && q?.status==='ACCEPTED' && exact)return;
    if(inquiry.status==='BOOKED'||inquiry.status==='CANCELED'||inquiry.status==='COMPLETED'){
      throw new WorkflowError('STALE_QUOTE','Anfrage oder Angebot wurde bereits geändert. Bitte neu laden.');
    }
    this.assertTransition(inquiry.status, 'BOOKED');
    if(!q||q.status!=='QUOTED')throw new WorkflowError('NO_VALID_QUOTE','Kein aktuelles Angebot. Bitte neu laden.');
    if(!exact)throw new WorkflowError('STALE_QUOTE','Angebot oder Preis wurde geändert. Bitte neu laden und erneut prüfen.');
    const booked=await this.db.query<{id:string}>(BOOK_SPECIALIST_SQL,[inquiry.id,input.specialistId,input.quoteRevision,input.acceptedAmountEur]);
    this.assertRowWritten(booked.rows.length,inquiry.id);
  }

  /** Auftraggeber und ADMIN sehen alle Treffer, ein Betrieb nur den eigenen. */
  async getInquiry(inquiryId: string, actor: WorkflowActor) {
    const inquiry = await this.loadInquiry(inquiryId);
    const { rows } = await this.db.query<{
      user_id: string;
      specialist_id: string;
      status: MatchStatus;
      quoted_amount_eur: string | number | null;
      platform_fee_eur: string | number | null;
      quote_revision:string|null;
      rating:number|null;
    }>(
      `
      SELECT sp.user_id, im.specialist_id, im.status, im.quoted_amount_eur, im.platform_fee_eur, im.quote_revision, nr.rating
      FROM inquiry_matches im
      LEFT JOIN niche_reviews nr ON nr.inquiry_id=im.inquiry_id AND nr.specialist_id=im.specialist_id
      JOIN specialist_profiles sp ON sp.id = im.specialist_id
      WHERE im.inquiry_id = $1
      ORDER BY im.specialist_id
      `,
      [inquiry.id],
    );

    const isAdmin = actor.role === 'ADMIN';
    const seesAll = isAdmin || actor.userId === inquiry.customer_id;
    const own = (userId: string) => actor.role === 'SPECIALIST' && userId === actor.userId;
    const visible = seesAll ? rows : rows.filter((row) => own(row.user_id));
    if (!seesAll && visible.length === 0) {
      throw new WorkflowError('FORBIDDEN', 'Kein Zugriff auf diese Anfrage.');
    }

    return {
      inquiryId: inquiry.id,
      status: inquiry.status,
      matches: visible.map((row) => ({
        specialistId: row.specialist_id,
        status: row.status,
        quotedAmountEur: row.quoted_amount_eur === null ? null : Number(row.quoted_amount_eur),
        quoteRevision:row.quote_revision??null,
        ...(actor.userId===inquiry.customer_id && row.rating ? {rating:row.rating}:{}),
        ...(isAdmin || own(row.user_id)
          ? { platformFeeEur: Number(row.platform_fee_eur ?? 0) }
          : {}),
      })),
    };
  }

  private async assertOpenMatch(inquiryId: string, specialistId: string): Promise<void> {
    const { rows } = await this.db.query<{ status: MatchStatus }>(
      `
      SELECT status
      FROM inquiry_matches
      WHERE inquiry_id = $1
        AND specialist_id = $2
      LIMIT 1
      `,
      [inquiryId, specialistId],
    );
    const status = rows[0]?.status;
    if (status !== 'PENDING' && status !== 'QUOTED') {
      throw new WorkflowError('FORBIDDEN', 'Der Betrieb wurde für diese Anfrage nicht vorgeschlagen.');
    }
  }

  private async loadInquiry(inquiryId: string,lock=false): Promise<InquiryRow> {
    const { rows } = await this.db.query<InquiryRow>(
      `
      SELECT id, customer_id, status, billing_mode_used
      FROM inquiries
      WHERE id = $1
      LIMIT 1 ${lock?'FOR UPDATE':''}
      `,
      [inquiryId],
    );
    const inquiry = rows[0];
    if (!inquiry) {
      throw new WorkflowError('NOT_FOUND', `Anfrage ${inquiryId} nicht gefunden.`);
    }
    return inquiry;
  }

  private async resolvePlatformFee(
    billingMode: BillingMode,
    specialistId: string,
    amountEur: number,
  ): Promise<number> {
    if (billingMode !== 'hybrid_fee') {
      return 0;
    }
    const { rows } = await this.db.query<{ fee_percent_default: string | number }>(
      `
      SELECT sp_plan.fee_percent_default
      FROM specialist_subscriptions ss
      JOIN subscription_plans sp_plan ON sp_plan.code = ss.plan_code
      WHERE ss.specialist_id = $1
        AND ss.status IN ('ACTIVE', 'TRIALING')
      LIMIT 1
      `,
      [specialistId],
    );
    const plan = rows[0];
    if (!plan) {
      throw new WorkflowError(
        'NO_ACTIVE_SUBSCRIPTION',
        'Im hybrid_fee-Modus ist für ein Angebot ein aktives Abo nötig.',
      );
    }
    return calculateFeeEur(amountEur, Number(plan.fee_percent_default));
  }

  /** Die Bedingung auf den Ausgangsstatus verhindert, dass parallele Änderungen überschrieben werden. */
  private async updateInquiryStatus(
    inquiry: InquiryRow,
    target: 'COMPLETED',
  ): Promise<void> {
    const updated = await this.db.query(
      `
      UPDATE inquiries
      SET status = $2, updated_at = NOW()
      WHERE id = $1
        AND status = $3
      `,
      [inquiry.id, target, inquiry.status],
    );
    this.assertRowWritten(updated.rowCount, inquiry.id);
  }

  private assertRowWritten(count: number | null | undefined, inquiryId: string): void {
    if (!count) {
      throw new WorkflowError(
        'INVALID_TRANSITION',
        `Anfrage ${inquiryId} wurde zwischenzeitlich geändert. Bitte neu laden.`,
      );
    }
  }

  private assertCustomerOrAdmin(
    inquiry: InquiryRow,
    actor: WorkflowActor,
    message: string,
  ): void {
    if (actor.role !== 'ADMIN' && actor.userId !== inquiry.customer_id) {
      throw new WorkflowError('FORBIDDEN', message);
    }
  }

  private async assertSpecialistOwner(
    specialistId: string,
    actor: WorkflowActor,
  ): Promise<void> {
    if (actor.role === 'ADMIN') {
      return;
    }
    if (actor.role !== 'SPECIALIST') {
      throw new WorkflowError('FORBIDDEN', 'Nur Spezialisten dürfen Angebote erstellen.');
    }

    const { rows } = await this.db.query<{ user_id: string }>(
      `
      SELECT user_id
      FROM specialist_profiles
      WHERE id = $1
      LIMIT 1
      `,
      [specialistId],
    );
    const profile = rows[0];
    if (!profile) {
      throw new WorkflowError('NOT_FOUND', `Spezialistenprofil ${specialistId} nicht gefunden.`);
    }
    if (profile.user_id !== actor.userId) {
      throw new WorkflowError(
        'FORBIDDEN',
        'Angebote dürfen nur für den eigenen Betrieb abgegeben werden.',
      );
    }
  }

  /** Stornieren dürfen Auftraggeber, ADMIN und der gebuchte Betrieb (Match ACCEPTED). */
  private async assertCanCancel(inquiry: InquiryRow, actor: WorkflowActor): Promise<void> {
    if (actor.role === 'ADMIN' || actor.userId === inquiry.customer_id) {
      return;
    }
    if (actor.role === 'SPECIALIST') {
      const { rows } = await this.db.query<{ specialist_id: string }>(
        `
        SELECT im.specialist_id
        FROM inquiry_matches im
        JOIN specialist_profiles sp ON sp.id = im.specialist_id
        WHERE im.inquiry_id = $1
          AND sp.user_id = $2
          AND im.status = 'ACCEPTED'
        LIMIT 1
        `,
        [inquiry.id, actor.userId],
      );
      if (rows.length > 0) {
        return;
      }
    }
    throw new WorkflowError('FORBIDDEN', 'Keine Berechtigung zum Stornieren dieser Anfrage.');
  }
}
