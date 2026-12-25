import { inTransaction, type DbExecutor } from '../billing/entitlementService.js';
import { maskKnownContacts } from '../monetization/rules.js';

export interface Actor { userId: string; role: 'CUSTOMER' | 'SPECIALIST' | 'ADMIN' }
export type FeatureErrorCode = 'BAD_CURSOR' | 'FORBIDDEN' | 'NOT_FOUND' | 'NOT_ALLOWED_NOW' | 'DUPLICATE_MESSAGE_ID';

export class FeatureError extends Error {
  constructor(public readonly code: FeatureErrorCode) {
    super(code);
    this.name = 'FeatureError';
  }
}

interface Thread { inquiry_status: string; customer_id: string; owner_user_id: string; match_status: string; unlocked?: boolean; contact_granted?: boolean; contact_name?: string; contact_email?: string; contact_phone?: string }
interface Message { id: string; inquiry_id: string; specialist_id: string; sender_user_id: string; body: string; created_at: string }

const CURSOR_TIME = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d+)?[+-]\d{2}(:\d{2})?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function decodeCursor(cursor: string): [string, string] {
  try {
    const value: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (Array.isArray(value) && value.length === 2 && CURSOR_TIME.test(String(value[0])) && UUID.test(String(value[1]))) {
      return [String(value[0]), String(value[1])];
    }
  } catch {
    // wird unten als BAD_CURSOR gemeldet
  }
  throw new FeatureError('BAD_CURSOR');
}

export class MarketplaceService {
  constructor(private readonly db: DbExecutor) {}

  /** Sprint 11: eigene Anfragen, seitenweise. updated_at als Text, damit keine Mikrosekunden verloren gehen. */
  async listInquiries(actor: Actor, limit: number, cursor?: string) {
    const [time, id] = cursor ? decodeCursor(cursor) : [null, null];
    const { rows } = await this.db.query<{ id: string; status: string; updated_at: string; niche: string }>(
      `SELECT i.id, i.status, i.updated_at::text AS updated_at, n.name_de AS niche
       FROM inquiries i JOIN niches n ON n.id = i.niche_id
       WHERE ($1::boolean
              OR ($2::boolean AND i.customer_id = $3)
              OR ($4::boolean AND EXISTS (
                    SELECT 1 FROM inquiry_matches m JOIN specialist_profiles sp ON sp.id = m.specialist_id
                    WHERE m.inquiry_id = i.id AND sp.user_id = $3)))
         AND ($5::timestamptz IS NULL OR (i.updated_at, i.id) < ($5::timestamptz, $6::uuid))
       ORDER BY i.updated_at DESC, i.id DESC
       LIMIT $7`,
      [actor.role === 'ADMIN', actor.role === 'CUSTOMER', actor.userId, actor.role === 'SPECIALIST', time, id, limit + 1],
    );
    const items = rows.slice(0, limit);
    const last = items[items.length - 1];
    const nextCursor = rows.length > limit && last
      ? Buffer.from(JSON.stringify([last.updated_at, last.id])).toString('base64url')
      : null;
    return { items, nextCursor };
  }

  /** Sprint 12: Angebotsvergleich ohne interne Plattformgebühr. */
  async compareQuotes(inquiryId: string, actor: Actor) {
    await this.requireCustomerOrAdmin(inquiryId, actor);
    const { rows } = await this.db.query(
      `SELECT m.specialist_id, sp.company_name, sp.city, m.quoted_amount_eur, m.status,m.quote_revision
       FROM inquiry_matches m JOIN specialist_profiles sp ON sp.id = m.specialist_id
       WHERE m.inquiry_id = $1 AND m.quoted_amount_eur IS NOT NULL AND m.status IN ('QUOTED', 'ACCEPTED')
       ORDER BY m.quoted_amount_eur ASC, sp.company_name ASC`,
      [inquiryId],
    );
    return { quotes: rows };
  }

  /** Sprint 13: Betrieb lehnt ab. Gegen eine parallele Buchung sichert zusätzlich der Trigger der Migration. */
  async declineMatch(inquiryId: string, specialistId: string, actor: Actor) {
    if (actor.role === 'CUSTOMER') throw new FeatureError('FORBIDDEN');
    return inTransaction(this.db,async db=>{
    if(this.db.transaction)await db.query('SELECT id FROM inquiries WHERE id=$1 FOR UPDATE',[inquiryId]);
    const thread = await this.loadThread(inquiryId, specialistId,db);
    if (actor.role !== 'ADMIN' && thread.owner_user_id !== actor.userId) throw new FeatureError('NOT_FOUND');
    const { rows } = await db.query(
      `WITH open_inquiry AS (
         SELECT id FROM inquiries WHERE id = $1 AND status IN ('MATCHED', 'QUOTED') FOR UPDATE
       )
       UPDATE inquiry_matches m SET status = 'DECLINED'
       FROM open_inquiry o
       WHERE m.inquiry_id = o.id AND m.specialist_id = $2 AND m.status IN ('PENDING', 'QUOTED')
       RETURNING m.specialist_id`,
      [inquiryId, specialistId],
    );
    if (rows.length === 0) throw new FeatureError('NOT_ALLOWED_NOW');
    return { inquiryId, specialistId, status: 'DECLINED' as const };
    });
  }

  /** Sprint 14: Nachrichten je Anfrage und Betrieb. */
  async listMessages(inquiryId: string, specialistId: string, actor: Actor) {
    return inTransaction(this.db, async db=>{
    const thread = await this.loadThread(inquiryId, specialistId,db,true);
    if (actor.role !== 'ADMIN' && actor.userId !== thread.customer_id && actor.userId !== thread.owner_user_id) {
      throw new FeatureError('NOT_FOUND');
    }
    const { rows } = await db.query<Message>(
      `SELECT id, inquiry_id, specialist_id, sender_user_id, body, created_at
       FROM inquiry_messages
       WHERE inquiry_id = $1 AND specialist_id = $2
       ORDER BY created_at DESC, id DESC
       LIMIT 200`,
      [inquiryId, specialistId],
    );
    return { messages: rows.reverse().map(row=>({...row,body:this.sharedContact(thread)?row.body:maskKnownContacts(row.body,[thread.contact_name,thread.contact_email,thread.contact_phone])})) };
    });
  }

  /** Sprint 14: clientMessageId macht Wiederholungen nach Netzfehlern gefahrlos. */
  async sendMessage(inquiryId: string, specialistId: string, actor: Actor, body: string, clientMessageId: string) {
    return inTransaction(this.db, async db=>{
    const thread = await this.loadThread(inquiryId, specialistId,db,true);
    if (actor.userId !== thread.customer_id && actor.userId !== thread.owner_user_id) {
      throw new FeatureError(actor.role === 'ADMIN' ? 'FORBIDDEN' : 'NOT_FOUND');
    }
    if (thread.inquiry_status === 'CANCELED' || thread.match_status === 'DECLINED') {
      throw new FeatureError('NOT_ALLOWED_NOW');
    }
    // Kontaktdaten erst nach Freischaltung oder Buchung dieses Betriebs.
    const text = this.sharedContact(thread) ? body : maskKnownContacts(body,[thread.contact_name,thread.contact_email,thread.contact_phone]);
    const { rows } = await db.query<Message>(
      `INSERT INTO inquiry_messages (inquiry_id, specialist_id, sender_user_id, body, client_message_id)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (sender_user_id, client_message_id)
       DO UPDATE SET client_message_id = EXCLUDED.client_message_id
       RETURNING id, inquiry_id, specialist_id, sender_user_id, body, created_at`,
      [inquiryId, specialistId, actor.userId, text, clientMessageId],
    );
    const message = rows[0];
    if (!message || message.inquiry_id !== inquiryId || message.specialist_id !== specialistId || message.body !== text) {
      throw new FeatureError('DUPLICATE_MESSAGE_ID');
    }
    return message;
    });
  }

  /** Sprint 15: Statusverlauf (wird per Datenbank-Trigger gefüllt). */
  async history(inquiryId: string, actor: Actor) {
    await this.requireCustomerOrAdmin(inquiryId, actor);
    const { rows } = await this.db.query(
      `SELECT from_status, to_status, changed_at FROM inquiry_status_history
       WHERE inquiry_id = $1 ORDER BY id ASC`,
      [inquiryId],
    );
    return { history: rows };
  }

  /** Sprint 18: Gebühren abgeschlossener Aufträge je Kalendermonat (deutsche Zeit). */
  async platformFees(month: string, actor: Actor) {
    if (actor.role !== 'ADMIN') throw new FeatureError('FORBIDDEN');
    const { rows } = await this.db.query<{ specialist_id: string; company_name: string; orders: number; fee_eur: string }>(
      `WITH done AS (
         SELECT DISTINCT inquiry_id FROM inquiry_status_history
         WHERE to_status = 'COMPLETED'
           AND changed_at >= ($1::date)::timestamp AT TIME ZONE 'Europe/Berlin'
           AND changed_at < ($1::date + INTERVAL '1 month') AT TIME ZONE 'Europe/Berlin'
       )
       SELECT m.specialist_id, sp.company_name, COUNT(*)::int AS orders,
              SUM(m.platform_fee_eur)::numeric(14,2)::text AS fee_eur
       FROM done d
       JOIN inquiry_matches m ON m.inquiry_id = d.inquiry_id AND m.status = 'ACCEPTED'
       JOIN specialist_profiles sp ON sp.id = m.specialist_id
       GROUP BY m.specialist_id, sp.company_name
       ORDER BY sp.company_name`,
      [`${month}-01`],
    );
    const totalCents = rows.reduce((sum, row) => sum + Math.round(Number(row.fee_eur) * 100), 0);
    return { month, rows, totalFeeEur: (totalCents / 100).toFixed(2) };
  }

  /** Sprint 19: Export der eigenen Daten aus den Marktplatz-Tabellen. */
  async exportOwnData(actor: Actor) {
    const read = async (sql: string) => (await this.db.query(sql, [actor.userId])).rows;
    return {
      userId: actor.userId,
      inquiries: await read(`SELECT id, niche_id, status, billing_mode_used, updated_at FROM inquiries WHERE customer_id = $1`),
      businesses: await read(`SELECT id, company_name, postal_code, city FROM specialist_profiles WHERE user_id = $1`),
      matches: await read(
        `SELECT m.inquiry_id, m.specialist_id, m.status, m.quoted_amount_eur,m.quote_revision
         FROM inquiry_matches m JOIN specialist_profiles sp ON sp.id = m.specialist_id WHERE sp.user_id = $1`,
      ),
      sentMessages: await read(`SELECT inquiry_id, specialist_id, body, created_at FROM inquiry_messages WHERE sender_user_id = $1`),
    };
  }

  private sharedContact(thread: Thread): boolean {
    return thread.contact_granted === true && thread.inquiry_status !== 'CANCELED' && thread.match_status !== 'DECLINED'
        && (thread.unlocked === true || thread.match_status === 'ACCEPTED');
  }
  private async loadThread(inquiryId: string, specialistId: string, db=this.db, lock=false): Promise<Thread> {
    // Lock then read a fresh READ COMMITTED snapshot; a waiting lock alone could retain stale consent.
    if(lock && this.db.transaction) await db.query('SELECT id FROM inquiries WHERE id=$1 FOR SHARE',[inquiryId]);
    const { rows } = await db.query<Thread>(
      `SELECT i.status AS inquiry_status, i.customer_id, sp.user_id AS owner_user_id, m.status AS match_status,
              EXISTS (SELECT 1 FROM lead_unlocks u WHERE u.inquiry_id = i.id AND u.specialist_id = m.specialist_id
                      AND u.refunded_at IS NULL) AS unlocked,
              EXISTS(SELECT 1 FROM inquiry_contact_consents c WHERE c.inquiry_id=i.id AND c.specialist_id=m.specialist_id AND c.revoked_at IS NULL) AS contact_granted,
              d.contact_name,d.contact_email,d.contact_phone
       FROM inquiries i
       JOIN inquiry_matches m ON m.inquiry_id = i.id AND m.specialist_id = $2
       JOIN specialist_profiles sp ON sp.id = m.specialist_id
       LEFT JOIN inquiry_details d ON d.inquiry_id=i.id
       WHERE i.id = $1`,
      [inquiryId, specialistId],
    );
    const thread = rows[0];
    if (!thread) throw new FeatureError('NOT_FOUND');
    return thread;
  }

  private async requireCustomerOrAdmin(inquiryId: string, actor: Actor): Promise<void> {
    const { rows } = await this.db.query<{ customer_id: string }>(
      `SELECT customer_id FROM inquiries WHERE id = $1`,
      [inquiryId],
    );
    const row = rows[0];
    if (!row || (actor.role !== 'ADMIN' && row.customer_id !== actor.userId)) throw new FeatureError('NOT_FOUND');
  }
}
