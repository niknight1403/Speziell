import { inTransaction, type DbExecutor } from '../billing/entitlementService.js';
import { maskKnownContacts } from '../monetization/rules.js';
import { cursorTime, isUtcMicrosecondTimestamp } from '../db/cursor.js';
import { safeText } from '../text/safeText.js';

export interface Actor { userId: string; role: 'CUSTOMER' | 'SPECIALIST' | 'ADMIN' }
export type FeatureErrorCode = 'BAD_CURSOR' | 'INVALID_INPUT' | 'FORBIDDEN' | 'NOT_FOUND' | 'NOT_ALLOWED_NOW' | 'DUPLICATE_MESSAGE_ID';

export class FeatureError extends Error {
  constructor(public readonly code: FeatureErrorCode) {
    super(code);
    this.name = 'FeatureError';
  }
}

interface Thread { inquiry_status: string; customer_id: string; owner_user_id: string; match_status: string; unlocked?: boolean; contact_granted?: boolean; contact_name?: string; contact_email?: string; contact_phone?: string }
interface Message { id: string; inquiry_id: string; specialist_id: string; sender_user_id: string; body: string; created_at: string; message_seq?:string }
type ParticipantRole='CUSTOMER'|'SPECIALIST';
const seqCursor=(scope:string,seq:string)=>Buffer.from(JSON.stringify([scope,seq])).toString('base64url');
function cursorPayload(cursor:string):unknown{
  if(cursor.length<1||cursor.length>300||!/^[A-Za-z0-9_-]+$/.test(cursor))throw new FeatureError('BAD_CURSOR');
  const bytes=Buffer.from(cursor,'base64url');
  if(bytes.toString('base64url')!==cursor)throw new FeatureError('BAD_CURSOR');
  try{return JSON.parse(bytes.toString('utf8'));}catch{throw new FeatureError('BAD_CURSOR');}
}
function decodeSeqCursor(cursor:string,scope:string):string{
  const data=cursorPayload(cursor);
  if(Array.isArray(data)&&data.length===2&&data[0]===scope&&typeof data[1]==='string'&&/^[1-9][0-9]{0,18}$/.test(data[1])&&BigInt(data[1])<=9223372036854775807n)return data[1];
  throw new FeatureError('BAD_CURSOR');
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function decodeCursor(cursor: string): [string, string] {
  const value=cursorPayload(cursor);
  if(Array.isArray(value)&&value.length===2&&isUtcMicrosecondTimestamp(value[0])&&typeof value[1]==='string'&&UUID.test(value[1])){
    return [value[0],value[1]];
  }
  throw new FeatureError('BAD_CURSOR');
}

export class MarketplaceService {
  constructor(private readonly db: DbExecutor) {}

  /** Sprint 11: eigene Anfragen, seitenweise, mit kanonischem UTC-Zeitstempel und vollen Mikrosekunden. */
  async listInquiries(actor: Actor, limit: number, cursor?: string) {
    const [time, id] = cursor !== undefined ? decodeCursor(cursor) : [null, null];
    const { rows } = await this.db.query<{ id: string; status: string; updated_at: string; niche: string }>(
      `SELECT i.id, i.status, ${cursorTime('i.updated_at')} AS updated_at, n.name_de AS niche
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

  private participant(thread:Thread,actor:Actor):ParticipantRole|null{
    if(actor.role==='CUSTOMER'&&actor.userId===thread.customer_id)return 'CUSTOMER';
    if(actor.role==='SPECIALIST'&&actor.userId===thread.owner_user_id)return 'SPECIALIST';
    return null;
  }

  private async readState(db:DbExecutor,inquiryId:string,specialistId:string,role:ParticipantRole,userId:string){
    const {rows}=await db.query<{unread_count: string;last_read_message_id:string|null}>(
      `SELECT (SELECT count(*)::text FROM inquiry_messages msg
        WHERE msg.inquiry_id=$1 AND msg.specialist_id=$2 AND msg.sender_user_id<>$4
          AND msg.message_seq>COALESCE(r.last_read_seq,0)) AS unread_count,
        (SELECT id FROM inquiry_messages x WHERE x.message_seq=r.last_read_seq) AS last_read_message_id
       FROM (SELECT 1) v LEFT JOIN inquiry_message_read_markers r
         ON r.inquiry_id=$1 AND r.specialist_id=$2 AND r.reader_role=$3`,
      [inquiryId,specialistId,role,userId]);
    return {unreadCount:Number(rows[0]?.unread_count??0),lastReadMessageId:rows[0]?.last_read_message_id??null};
  }

  /** Stable sequence cursor scoped to one thread. Latest page first, older pages chronological. */
  async listMessages(inquiryId:string,specialistId:string,actor:Actor,limit=200,cursor?:string){
    const scope=inquiryId+':'+specialistId;
    const seq=cursor!==undefined?decodeSeqCursor(cursor,scope):null;
    return inTransaction(this.db,async db=>{
      const thread=await this.loadThread(inquiryId,specialistId,db,true);
      const role=this.participant(thread,actor);
      if(!role&&actor.role!=='ADMIN')throw new FeatureError('NOT_FOUND');
      const {rows}=await db.query<Message & {message_seq:string}>(
        `SELECT id,inquiry_id,specialist_id,sender_user_id,body,created_at,message_seq::text AS message_seq
         FROM inquiry_messages WHERE inquiry_id=$1 AND specialist_id=$2
           AND ($3::bigint IS NULL OR message_seq<$3::bigint)
         ORDER BY inquiry_messages.message_seq DESC LIMIT $4`,[inquiryId,specialistId,seq,limit+1]);
      const page=rows.slice(0,limit);
      const last=page[page.length-1];
      const nextCursor=rows.length>limit&&last?seqCursor(scope,last.message_seq):null;
      const read=role?await this.readState(db,inquiryId,specialistId,role,actor.userId):{unreadCount:null,lastReadMessageId:null};
      return {messages:page.reverse().map(({message_seq,...row})=>({...row,mine:row.sender_user_id===actor.userId,
        body:this.sharedContact(thread)?row.body:maskKnownContacts(row.body,[thread.contact_name,thread.contact_email,thread.contact_phone])})),nextCursor,...read};
    });
  }

  /** Only the actual participants can explicitly advance their own visible boundary. */
  async markRead(inquiryId:string,specialistId:string,actor:Actor,messageId:string){
    if(actor.role==='ADMIN')throw new FeatureError('FORBIDDEN');
    return inTransaction(this.db,async db=>{
      const thread=await this.loadThread(inquiryId,specialistId,db,true);
      const role=this.participant(thread,actor);
      if(!role)throw new FeatureError('NOT_FOUND');
      const {rows}=await db.query<{message_seq:string}>(
        'SELECT message_seq::text AS message_seq FROM inquiry_messages WHERE inquiry_id=$1 AND specialist_id=$2 AND id=$3',
        [inquiryId,specialistId,messageId]);
      if(!rows[0])throw new FeatureError('NOT_FOUND');
      await db.query(`INSERT INTO inquiry_message_read_markers (inquiry_id,specialist_id,reader_role,last_read_seq)
        VALUES ($1,$2,$3,$4::bigint)
        ON CONFLICT (inquiry_id,specialist_id,reader_role) DO UPDATE SET last_read_seq=EXCLUDED.last_read_seq,updated_at=NOW()
        WHERE inquiry_message_read_markers.last_read_seq<EXCLUDED.last_read_seq`,[inquiryId,specialistId,role,rows[0].message_seq]);
      return this.readState(db,inquiryId,specialistId,role,actor.userId);
    });
  }

  /** Participant-only inbox: metadata, never a body or contact preview. */
  async inbox(actor:Actor,limit:number,cursor?:string){
    if(actor.role==='ADMIN')throw new FeatureError('FORBIDDEN');
    const scope='inbox:'+actor.role+':'+actor.userId;
    const seq=cursor!==undefined?decodeSeqCursor(cursor,scope):null;
    const {rows}=await this.db.query<{inquiry_id:string;specialist_id:string;niche:string;company_name:string;inquiry_status:string;
      match_status:string;last_message_at:string;last_seq:string;unread_count:string}>(
      `SELECT i.id AS inquiry_id,m.specialist_id,n.name_de AS niche,sp.company_name,
         i.status AS inquiry_status,m.status AS match_status,last.created_at AS last_message_at,last.message_seq::text AS last_seq,
         (SELECT count(*)::text FROM inquiry_messages x WHERE x.inquiry_id=i.id AND x.specialist_id=m.specialist_id
          AND x.sender_user_id<>$1 AND x.message_seq>COALESCE(r.last_read_seq,0)) AS unread_count
       FROM inquiry_matches m JOIN inquiries i ON i.id=m.inquiry_id JOIN niches n ON n.id=i.niche_id
       JOIN specialist_profiles sp ON sp.id=m.specialist_id
       JOIN LATERAL (SELECT message_seq,created_at FROM inquiry_messages WHERE inquiry_id=i.id AND specialist_id=m.specialist_id
         ORDER BY message_seq DESC LIMIT 1) last ON TRUE
       LEFT JOIN inquiry_message_read_markers r ON r.inquiry_id=i.id AND r.specialist_id=m.specialist_id AND r.reader_role=$2
       WHERE (($2='CUSTOMER' AND i.customer_id=$1) OR ($2='SPECIALIST' AND sp.user_id=$1))
         AND ($3::bigint IS NULL OR last.message_seq<$3::bigint)
       ORDER BY last.message_seq DESC LIMIT $4`,[actor.userId,actor.role,seq,limit+1]);
    const page=rows.slice(0,limit),last=page[page.length-1];
    return {items:page.map(({last_seq,unread_count,...row})=>({...row,unreadCount:Number(unread_count)})),
      nextCursor:rows.length>limit&&last?seqCursor(scope,last.last_seq):null};
  }

  /** Serialize sequence allocation for a thread; replay cannot create another message. */
  async sendMessage(inquiryId:string,specialistId:string,actor:Actor,body:string,clientMessageId:string){
    const parsedBody=safeText(1,2000,true).safeParse(body);
    if(!parsedBody.success)throw new FeatureError('INVALID_INPUT');
    body=parsedBody.data;
    return inTransaction(this.db,async db=>{
      const thread=await this.loadThread(inquiryId,specialistId,db,true);
      if(!this.participant(thread,actor))throw new FeatureError(actor.role==='ADMIN'?'FORBIDDEN':'NOT_FOUND');
      if(thread.inquiry_status==='CANCELED'||thread.match_status==='DECLINED')throw new FeatureError('NOT_ALLOWED_NOW');
      // Serialize same-thread writes under the inquiry share lock; nextval is
      // allocated only after acquiring this lock, hence order follows commits.
      if(this.db.transaction)await db.query('SELECT id FROM inquiry_matches WHERE inquiry_id=$1 AND specialist_id=$2 FOR UPDATE',[inquiryId,specialistId]);
      const redact=(value:string)=>maskKnownContacts(value,[thread.contact_name,thread.contact_email,thread.contact_phone]);
      const shared=this.sharedContact(thread),text=shared?body:redact(body);
      const {rows}=await db.query<Message>(
        `INSERT INTO inquiry_messages (inquiry_id,specialist_id,sender_user_id,body,client_message_id,created_at)
         VALUES ($1,$2,$3,$4,$5,clock_timestamp())
         ON CONFLICT (sender_user_id,client_message_id) DO NOTHING
         RETURNING id,inquiry_id,specialist_id,sender_user_id,body,created_at`,[inquiryId,specialistId,actor.userId,text,clientMessageId]);
      let message=rows[0];
      if(!message){
        const found=await db.query<Message>(
          'SELECT id,inquiry_id,specialist_id,sender_user_id,body,created_at FROM inquiry_messages WHERE sender_user_id=$1 AND client_message_id=$2',
          [actor.userId,clientMessageId]);
        message=found.rows[0];
      }
      if(!message||message.inquiry_id!==inquiryId||message.specialist_id!==specialistId||
        !(message.body===text||(!shared&&redact(message.body)===text)||(shared&&message.body===redact(body))))throw new FeatureError('DUPLICATE_MESSAGE_ID');
      return {...message,mine:true,body:shared?message.body:redact(message.body)};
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
      readMarkers: await read(`SELECT r.inquiry_id,r.specialist_id,r.reader_role,r.updated_at,m.id AS last_read_message_id FROM inquiry_message_read_markers r JOIN inquiries i ON i.id=r.inquiry_id JOIN specialist_profiles sp ON sp.id=r.specialist_id JOIN inquiry_messages m ON m.message_seq=r.last_read_seq WHERE (r.reader_role='CUSTOMER' AND i.customer_id=$1) OR (r.reader_role='SPECIALIST' AND sp.user_id=$1)`),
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
