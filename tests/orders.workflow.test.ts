import { describe, expect, it, vi } from 'vitest';
import type { DbExecutor } from '../src/billing/entitlementService.js';
import {
  InquiryWorkflowService,
  WorkflowError,
  type InquiryStatus,
  type WorkflowActor,
} from '../src/orders/inquiryWorkflowService.js';

const INQUIRY_ID = '55555555-5555-4555-8555-555555555501';
const NICHE_ID = '33333333-3333-4333-8333-333333333301';
const QUOTE_REV='77777777-7777-4777-8777-777777777701';
const CUSTOMER_ID = '11111111-1111-4111-8111-111111111199';
const SPECIALIST_A_ID = '22222222-2222-4222-8222-222222222201';
const SPECIALIST_B_ID = '22222222-2222-4222-8222-222222222202';

const CUSTOMER: WorkflowActor = { userId: CUSTOMER_ID, role: 'CUSTOMER' };
const OTHER_CUSTOMER: WorkflowActor = {
  userId: '11111111-1111-4111-8111-111111111188',
  role: 'CUSTOMER',
};
const SPECIALIST_A: WorkflowActor = {
  userId: '11111111-1111-4111-8111-111111111101',
  role: 'SPECIALIST',
};
const SPECIALIST_B: WorkflowActor = {
  userId: '11111111-1111-4111-8111-111111111102',
  role: 'SPECIALIST',
};
const ADMIN: WorkflowActor = {
  userId: '11111111-1111-4111-8111-111111111100',
  role: 'ADMIN',
};

const PROFILE_OWNERS: Record<string, string> = {
  [SPECIALIST_A_ID]: SPECIALIST_A.userId,
  [SPECIALIST_B_ID]: SPECIALIST_B.userId,
};

interface MockState {
  status: InquiryStatus;
  inquiryExists?: boolean;
  detailsSaved?: boolean;
  billingMode?: 'subscription_slots' | 'hybrid_fee';
  quotedSpecialistIds?: string[];
  acceptedSpecialistId?:string;
  quoteRevision?:string;
  quoteAmount?:number;
  bookedUserId?: string;
  matchedSpecialistIds?: string[];
  declinedMatchSpecialistIds?: string[];
  concurrentChange?: boolean;
  openMatchIds?: string[];
  noSubscription?: boolean;
  matchRows?: Array<Record<string, unknown>>;
}

interface RecordedQuery {
  sql: string;
  params: unknown[];
}

function createStrictDb(state: MockState) {
  const queries: RecordedQuery[] = [];

  const respond = (sql: string, params: unknown[]): unknown[] => {
    const written = state.concurrentChange ? [] : [{ id: INQUIRY_ID }];

    if (/^SELECT id, customer_id, (niche_id, )?status, billing_mode_used(?:, EXISTS .*? AS details_saved)? FROM inquiries/.test(sql)) {
      if (state.inquiryExists === false) {
        return [];
      }
      return [
        {
          id: INQUIRY_ID,
          customer_id: CUSTOMER_ID,
          niche_id: NICHE_ID,
          details_saved: state.detailsSaved !== false,
          status: state.status,
          billing_mode_used: state.billingMode ?? 'subscription_slots',
        },
      ];
    }
    if (sql.startsWith('WITH params AS')) {
      const declined = new Set(state.declinedMatchSpecialistIds ?? []);
      return (state.matchedSpecialistIds ?? [])
        .filter((id) => !sql.includes('declined_match') || !declined.has(id))
        .map((id) => ({ specialist_id: id }));
    }
    if (sql.startsWith('SELECT status FROM inquiry_matches')) {
      const open = state.openMatchIds ?? [SPECIALIST_A_ID, SPECIALIST_B_ID];
      return open.includes(String(params[1])) ? [{ status: 'PENDING' }] : [];
    }
    if (sql.startsWith('SELECT sp.user_id, im.specialist_id')) {
      return state.matchRows ?? [];
    }
    if (sql.startsWith('SELECT user_id FROM specialist_profiles')) {
      const userId = PROFILE_OWNERS[String(params[0])];
      return userId ? [{ user_id: userId }] : [];
    }
    if (sql.startsWith('SELECT sp_plan.fee_percent_default')) {
      if (!sql.includes("ss.status IN ('ACTIVE', 'TRIALING')")) {
        throw new Error('FEE_QUERY_WITHOUT_ACTIVE_FILTER');
      }
      return state.noSubscription ? [] : [{ fee_percent_default: '5.00' }];
    }
    if (sql.startsWith('SELECT specialist_id,status,quote_revision,quoted_amount_eur FROM inquiry_matches')) {
      const id = String(params[1]);
      return state.quotedSpecialistIds?.includes(id)||state.acceptedSpecialistId===id ? [{ specialist_id:id,status:state.acceptedSpecialistId===id?'ACCEPTED':'QUOTED',quote_revision:state.quoteRevision??QUOTE_REV,quoted_amount_eur:state.quoteAmount??1200 }] : [];
    }
    if (sql.startsWith('SELECT im.specialist_id FROM inquiry_matches im')) {
      return state.bookedUserId === params[1] ? [{ specialist_id: SPECIALIST_A_ID }] : [];
    }
    if (
      sql.startsWith('WITH quoted AS') ||
      sql.startsWith('WITH booked AS') ||
      sql.startsWith('WITH matched AS') ||
      sql.startsWith('WITH canceled AS') ||
      sql.startsWith('UPDATE inquiries SET status = $2')
    ) {
      return written;
    }
    throw new Error(`UNEXPECTED_SQL_IN_TEST: ${sql}`);
  };

  const query = vi.fn(async (rawSql: string, params: unknown[] = []) => {
    const sql = rawSql.replace(/\s+/g, ' ').trim();
    queries.push({ sql, params });
    const rows = respond(sql, params);
    return { rowCount: rows.length, rows };
  });

  return { db: { query } as unknown as DbExecutor, queries };
}

function setup(state: MockState) {
  const { db, queries } = createStrictDb(state);
  const writes = () => queries.filter((q) => /\b(INSERT INTO|UPDATE) inquir/.test(q.sql));
  return { db, queries, writes, service: new InquiryWorkflowService(db) };
}

const quoteInput = (specialistId: string, quotedAmountEur: number) => ({
  inquiryId: INQUIRY_ID,
  targetStatus: 'QUOTED' as const,
  specialistId,
  quotedAmountEur,
});

const bookInput = (specialistId: string) => ({
  inquiryId: INQUIRY_ID,
  targetStatus: 'BOOKED' as const,
  specialistId,
  quoteRevision:QUOTE_REV,acceptedAmountEur:1200,
});

const completeInput = { inquiryId: INQUIRY_ID, targetStatus: 'COMPLETED' as const };
const cancelInput = { inquiryId: INQUIRY_ID, targetStatus: 'CANCELED' as const };

describe('Statusübergänge', () => {
  const { service } = setup({ status: 'SUBMITTED' });

  it.each<[InquiryStatus, InquiryStatus]>([
    ['SUBMITTED', 'MATCHED'],
    ['MATCHED', 'QUOTED'],
    ['QUOTED', 'QUOTED'],
    ['QUOTED', 'BOOKED'],
    ['BOOKED', 'COMPLETED'],
  ])('erlaubt %s -> %s', (from, to) => {
    expect(() => service.assertTransition(from, to)).not.toThrow();
  });

  it.each<[InquiryStatus, InquiryStatus]>([
    ['SUBMITTED', 'COMPLETED'],
    ['BOOKED', 'QUOTED'],
    ['BOOKED', 'BOOKED'],
    ['COMPLETED', 'BOOKED'],
    ['COMPLETED', 'COMPLETED'],
    ['CANCELED', 'QUOTED'],
    ['CANCELED', 'CANCELED'],
  ])('blockiert %s -> %s', (from, to) => {
    expect(() => service.assertTransition(from, to)).toThrowError(WorkflowError);
  });

  it('meldet NOT_FOUND bei unbekannter Anfrage', async () => {
    const ctx = setup({ status: 'BOOKED', inquiryExists: false });
    await expect(ctx.service.transitionStatus(completeInput, CUSTOMER)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });
});

describe('Matching', () => {
  const matchInput = {
    inquiryId: INQUIRY_ID,
    customerLat: 52.52,
    customerLon: 13.405,
    limit: 15,
  };

  it('legt Matches an und setzt die Anfrage auf MATCHED', async () => {
    const { service, writes } = setup({
      status: 'SUBMITTED',
      matchedSpecialistIds: [SPECIALIST_A_ID, SPECIALIST_B_ID],
    });

    const result = await service.runMatching(matchInput, CUSTOMER);

    expect(result).toMatchObject({ status: 'MATCHED', matchedCount: 2 });
    expect(writes()).toHaveLength(1);
    expect(writes()[0]?.params).toEqual([INQUIRY_ID, [SPECIALIST_A_ID, SPECIALIST_B_ID]]);
    expect(writes()[0]?.sql).toContain("SET status = 'MATCHED'");
    expect(writes()[0]?.sql).toContain('INSERT INTO inquiry_matches');
  });

  it('blockiert Matching ohne gespeicherte Details vor der Kandidatensuche', async () => {
    const {service,queries,writes}=setup({status:'SUBMITTED',detailsSaved:false});
    await expect(service.runMatching(matchInput,CUSTOMER)).rejects.toMatchObject({code:'DETAILS_REQUIRED'});
    expect(queries).toHaveLength(1);
    expect(writes()).toHaveLength(0);
  });

  it('erlaubt ADMIN das Matching für fremde Anfragen', async () => {
    const { service } = setup({ status: 'SUBMITTED' });
    expect(await service.runMatching(matchInput, ADMIN)).toMatchObject({ status: 'MATCHED' });
  });

  it.each<[string, WorkflowActor]>([
    ['fremden Kunden', OTHER_CUSTOMER],
    ['Betrieben', SPECIALIST_A],
  ])('verbietet %s das Matching, bevor Betriebsdaten geladen werden', async (_label, actor) => {
    const { service, queries } = setup({
      status: 'SUBMITTED',
      matchedSpecialistIds: [SPECIALIST_A_ID],
    });
    await expect(service.runMatching(matchInput, actor)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    expect(queries).toHaveLength(1);
  });
});

describe('Angebote (QUOTED)', () => {
  it.each<['subscription_slots' | 'hybrid_fee', number, number]>([
    ['hybrid_fee', 1200, 60],
    ['subscription_slots', 1200, 0],
    ['hybrid_fee', 999.99, 50],
    ['hybrid_fee', 0.7, 0.04],
    ['hybrid_fee', 333.33, 16.67],
  ])('berechnet bei %s für %d EUR eine Gebühr von %d EUR', async (billingMode, amount, fee) => {
    const { service, writes } = setup({ status: 'MATCHED', billingMode });

    await service.transitionStatus(quoteInput(SPECIALIST_A_ID, amount), SPECIALIST_A);

    expect(writes()).toHaveLength(1);
    expect(writes()[0]?.sql).toContain("SET status = 'QUOTED'");
    expect(writes()[0]?.params).toEqual([INQUIRY_ID, SPECIALIST_A_ID, amount, fee]);
  });

  it('erlaubt einem zweiten Betrieb ein Angebot, wenn bereits eines vorliegt', async () => {
    const { service, writes } = setup({ status: 'QUOTED' });
    await service.transitionStatus(quoteInput(SPECIALIST_B_ID, 900), SPECIALIST_B);
    expect(writes()).toHaveLength(1);
  });

  it('erlaubt ADMIN, ein Angebot für einen Betrieb einzutragen', async () => {
    const { service, writes } = setup({ status: 'MATCHED' });
    await service.transitionStatus(quoteInput(SPECIALIST_A_ID, 900), ADMIN);
    expect(writes()).toHaveLength(1);
  });

  it('verbietet Betrieb A ein Angebot im Namen von Betrieb B', async () => {
    const { service, writes } = setup({ status: 'MATCHED' });
    await expect(
      service.transitionStatus(quoteInput(SPECIALIST_B_ID, 900), SPECIALIST_A),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(writes()).toHaveLength(0);
  });

  it('verbietet Kunden die Angebotsabgabe', async () => {
    const { service, writes } = setup({ status: 'MATCHED' });
    await expect(
      service.transitionStatus(quoteInput(SPECIALIST_A_ID, 900), CUSTOMER),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(writes()).toHaveLength(0);
  });
});

describe('Buchung (BOOKED)', () => {
  it('setzt Zusage, Absagen und Anfrage in einem einzigen Statement', async () => {
    const { service, writes } = setup({
      status: 'QUOTED',
      quotedSpecialistIds: [SPECIALIST_A_ID, SPECIALIST_B_ID],
    });

    const result = await service.transitionStatus(bookInput(SPECIALIST_A_ID), CUSTOMER);

    expect(result).toEqual({
      inquiryId: INQUIRY_ID,
      previousStatus: 'QUOTED',
      status: 'BOOKED',
    });
    expect(writes()).toHaveLength(1);
    const { sql, params } = writes()[0]!;
    expect(params).toEqual([INQUIRY_ID, SPECIALIST_A_ID,QUOTE_REV,1200]);expect(sql).toContain('im.quote_revision=$3::uuid');
    expect(sql).toContain("UPDATE inquiries SET status = 'BOOKED'");
    expect(sql).toMatch(/SET status = 'ACCEPTED' FROM booked WHERE [^)]*specialist_id = \$2/);
    expect(sql).toMatch(/SET status = 'DECLINED' FROM booked WHERE [^)]*specialist_id <> \$2/);
  });

  it('lehnt einen Betrieb ohne Angebot mit NO_VALID_QUOTE ab', async () => {
    const { service, writes } = setup({
      status: 'QUOTED',
      quotedSpecialistIds: [SPECIALIST_A_ID],
    });
    await expect(
      service.transitionStatus(bookInput(SPECIALIST_B_ID), CUSTOMER),
    ).rejects.toMatchObject({ code: 'NO_VALID_QUOTE' });
    expect(writes()).toHaveLength(0);
  });

  it('verbietet fremden Kunden die Buchung', async () => {
    const { service, writes } = setup({
      status: 'QUOTED',
      quotedSpecialistIds: [SPECIALIST_A_ID],
    });
    await expect(
      service.transitionStatus(bookInput(SPECIALIST_A_ID), OTHER_CUSTOMER),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(writes()).toHaveLength(0);
  });

  it('verweigert ADMIN eine fremde Angebotsannahme',async()=>{
    const {service,writes}=setup({status:'QUOTED',quotedSpecialistIds:[SPECIALIST_A_ID]});
    await expect(service.transitionStatus(bookInput(SPECIALIST_A_ID),ADMIN)).rejects.toMatchObject({code:'FORBIDDEN'});
    expect(writes()).toHaveLength(0);
  });
  it.each([{quoteRevision:'77777777-7777-4777-8777-777777777702'},{acceptedAmountEur:1199.99}])('verweigert abweichende Revision oder Preis: %j',async changes=>{
    const {service,writes}=setup({status:'QUOTED',quotedSpecialistIds:[SPECIALIST_A_ID]});
    await expect(service.transitionStatus({...bookInput(SPECIALIST_A_ID),...changes},CUSTOMER)).rejects.toMatchObject({code:'STALE_QUOTE'});
    expect(writes()).toHaveLength(0);
  });
  it('exakter Wiederholungsversuch nach BOOKED ist schreibfrei',async()=>{
    const {service,writes}=setup({status:'BOOKED',acceptedSpecialistId:SPECIALIST_A_ID});
    expect(await service.transitionStatus(bookInput(SPECIALIST_A_ID),CUSTOMER)).toMatchObject({status:'BOOKED'});
    expect(writes()).toHaveLength(0);
  });
  it('meldet einen Konflikt, wenn die Anfrage parallel geändert wurde', async () => {
    const { service } = setup({
      status: 'QUOTED',
      quotedSpecialistIds: [SPECIALIST_A_ID],
      concurrentChange: true,
    });
    await expect(
      service.transitionStatus(bookInput(SPECIALIST_A_ID), CUSTOMER),
    ).rejects.toMatchObject({ code: 'INVALID_TRANSITION' });
  });
});

describe('Abnahme (COMPLETED)', () => {
  it('schreibt COMPLETED nur, solange die Anfrage noch BOOKED ist', async () => {
    const { service, writes } = setup({ status: 'BOOKED' });

    await service.transitionStatus(completeInput, CUSTOMER);

    expect(writes()).toHaveLength(1);
    expect(writes()[0]?.sql).toContain('WHERE id = $1 AND status = $3');
    expect(writes()[0]?.params).toEqual([INQUIRY_ID, 'COMPLETED', 'BOOKED']);
  });

  it('verbietet fremden Kunden die Abnahme', async () => {
    const { service, writes } = setup({ status: 'BOOKED' });
    await expect(
      service.transitionStatus(completeInput, OTHER_CUSTOMER),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(writes()).toHaveLength(0);
  });
});

describe('Stornierung (CANCELED)', () => {
  it.each<InquiryStatus>(['DRAFT', 'SUBMITTED', 'MATCHED', 'QUOTED', 'BOOKED'])(
    'erlaubt dem Auftraggeber das Stornieren aus %s',
    async (status) => {
      const { service, writes } = setup({ status });
      await service.transitionStatus(cancelInput, CUSTOMER);
      expect(writes().map((q) => q.params)).toEqual([[INQUIRY_ID, status]]);
      expect(writes()[0]?.sql).toContain("SET status = 'DECLINED'");
      expect(writes()[0]?.sql).toContain("inquiry_matches.status IN ('PENDING', 'QUOTED')");
    },
  );

  it.each<InquiryStatus>(['COMPLETED', 'CANCELED'])(
    'blockiert das Stornieren aus %s auch für ADMIN',
    async (status) => {
      const { service, writes } = setup({ status });
      await expect(service.transitionStatus(cancelInput, ADMIN)).rejects.toMatchObject({
        code: 'INVALID_TRANSITION',
      });
      expect(writes()).toHaveLength(0);
    },
  );

  it('erlaubt dem gebuchten Betrieb das Stornieren', async () => {
    const { service, queries, writes } = setup({
      status: 'BOOKED',
      bookedUserId: SPECIALIST_A.userId,
    });
    await service.transitionStatus(cancelInput, SPECIALIST_A);
    expect(queries[1]?.sql).toContain("im.status = 'ACCEPTED'");
    expect(writes()).toHaveLength(1);
  });

  it.each<[string, WorkflowActor]>([
    ['nicht gebuchten Betrieben', SPECIALIST_B],
    ['fremden Kunden', OTHER_CUSTOMER],
  ])('verbietet %s das Stornieren', async (_label, actor) => {
    const { service, writes } = setup({ status: 'BOOKED', bookedUserId: SPECIALIST_A.userId });
    await expect(service.transitionStatus(cancelInput, actor)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    expect(writes()).toHaveLength(0);
  });
});

describe('Härtung', () => {
  it('verbietet Angebote von nicht vorgeschlagenen Betrieben', async () => {
    const { service, writes } = setup({ status: 'MATCHED', openMatchIds: [SPECIALIST_A_ID] });
    await expect(
      service.transitionStatus(quoteInput(SPECIALIST_B_ID, 900), SPECIALIST_B),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(writes()).toHaveLength(0);
  });

  it('verlangt im hybrid_fee-Modus ein aktives Abo', async () => {
    const { service, writes } = setup({
      status: 'MATCHED',
      billingMode: 'hybrid_fee',
      noSubscription: true,
    });
    await expect(
      service.transitionStatus(quoteInput(SPECIALIST_A_ID, 900), SPECIALIST_A),
    ).rejects.toMatchObject({ code: 'NO_ACTIVE_SUBSCRIPTION' });
    expect(writes()).toHaveLength(0);
  });

  it.each<[string, Record<string, unknown>]>([
    ['drei Nachkommastellen', { quotedAmountEur: 10.005 }],
    ['unbekannte Felder', { platformFeeEur: 0 }],
  ])('lehnt %s ab', async (_label, extra) => {
    const { service, queries } = setup({ status: 'MATCHED' });
    let failed = false;
    try {
      await service.transitionStatus(
        { ...quoteInput(SPECIALIST_A_ID, 900), ...extra },
        SPECIALIST_A,
      );
    } catch {
      failed = true;
    }
    expect(failed).toEqual(true);
    expect(queries).toHaveLength(0);
  });
});

describe('Lesen (getInquiry)', () => {
  const matchRows = [
    {
      user_id: SPECIALIST_A.userId,
      specialist_id: SPECIALIST_A_ID,
      status: 'QUOTED',
      quoted_amount_eur: '1200.00',quote_revision:QUOTE_REV,
      platform_fee_eur: '60.00',
    },
    {
      user_id: SPECIALIST_B.userId,
      specialist_id: SPECIALIST_B_ID,
      status: 'PENDING',
      quoted_amount_eur: null,
      platform_fee_eur: '0.00',
    },
  ];

  it('zeigt dem Auftraggeber alle Treffer ohne Plattformgebühr', async () => {
    const { service } = setup({ status: 'QUOTED', matchRows });
    const result = await service.getInquiry(INQUIRY_ID, CUSTOMER);
    expect(result.matches).toEqual([
      { specialistId: SPECIALIST_A_ID, status: 'QUOTED', quotedAmountEur: 1200,quoteRevision:QUOTE_REV },
      { specialistId: SPECIALIST_B_ID, status: 'PENDING', quotedAmountEur: null,quoteRevision:null },
    ]);
  });

  it('zeigt einem Betrieb nur den eigenen Treffer', async () => {
    const { service } = setup({ status: 'QUOTED', matchRows });
    const result = await service.getInquiry(INQUIRY_ID, SPECIALIST_A);
    expect(result.matches).toEqual([
      {
        specialistId: SPECIALIST_A_ID,
        status: 'QUOTED',
        quotedAmountEur: 1200,quoteRevision:QUOTE_REV,
        platformFeeEur: 60,
      },
    ]);
  });

  it('verbietet fremden Kunden den Zugriff', async () => {
    const { service } = setup({ status: 'QUOTED', matchRows });
    await expect(service.getInquiry(INQUIRY_ID, OTHER_CUSTOMER)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });
});

describe('Strikter DB-Mock', () => {
  it('wirft bei unbekanntem SQL', async () => {
    const { db } = setup({ status: 'SUBMITTED' });
    await expect(db.query('DELETE FROM inquiries')).rejects.toThrowError('UNEXPECTED_SQL_IN_TEST');
  });
});

describe('Speziell: Nischen-Match', () => {
  it('übergibt die Anfrage an das Matching, filtert Tags und schließt Free-Profile nicht aus', async () => {
    const { service, queries } = setup({ status: 'SUBMITTED' });
    await service.runMatching({ inquiryId: INQUIRY_ID, customerLat: 50.9, customerLon: 6.9 }, CUSTOMER);
    const match = queries.find((q) => q.sql.includes('wanted_tags'));
    expect(match?.params[4]).toBe(INQUIRY_ID);
    expect(match?.sql).toContain('LEFT JOIN specialist_subscriptions');
    expect(match?.sql).toContain('tag_hits > 0');
  });

  it('meldet abgelehnte Betriebe beim erneuten Matching nicht wieder als Treffer', async () => {
    const { service, queries } = setup({
      status: 'MATCHED',
      matchedSpecialistIds: [SPECIALIST_A_ID, SPECIALIST_B_ID],
      declinedMatchSpecialistIds: [SPECIALIST_A_ID],
    });

    const result = await service.runMatching(
      { inquiryId: INQUIRY_ID, customerLat: 50.9, customerLon: 6.9 },
      CUSTOMER,
    );

    expect(result.matches.map((match) => match.specialist_id)).toEqual([SPECIALIST_B_ID]);
    const query = queries.find((q) => q.sql.includes('wanted_tags'));
    expect(query?.sql).toContain("declined_match.status = 'DECLINED'");
    expect(query?.params[4]).toBe(INQUIRY_ID);
  });
});
