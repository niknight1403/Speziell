import { createHmac, timingSafeEqual } from 'node:crypto';
import type { DbExecutor } from '../billing/entitlementService.js';
import { CREDIT_PACKS } from './rules.js';

/** Stripe-Signaturformat: "t=<sek>,v1=<hex>" über "<t>.<body>". */
export function verifySignature(body: string, header: string, secret: string, nowSec = Date.now() / 1000): boolean {
  const parts = header.split(',').map((p) => p.split('='));
  const t = parts.find((p) => p[0] === 't')?.[1];
  if (!secret || !t || !(Math.abs(nowSec - Number(t)) <= 300)) return false;
  const expected = Buffer.from(createHmac('sha256', secret).update(`${t}.${body}`).digest('hex'));
  return parts.some(([k, v]) => k === 'v1' && v !== undefined && /^[a-f0-9]{64}$/.test(v)
    && timingSafeEqual(Buffer.from(v), expected));
}

interface StripeEvent {
  id?: string; livemode?:boolean;
  type?: string;
  data?: { object?: { id?:string; livemode?:boolean; mode?:string; amount_total?:number; payment_status?: string; currency?: string; amount_subtotal?: number; metadata?: Record<string, string> } };
}

/** Ereignis und Gutschrift in einem Statement; doppelte Zustellung bucht nichts. */
export async function applyBillingEvent(db: DbExecutor, event: StripeEvent): Promise<'CREDITED' | 'IGNORED'> {
  const o = event.data?.object;
  const paid = event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded';
  if (!event.id || !paid || o?.payment_status !== 'paid' || o.currency !== 'eur') return 'IGNORED';
  if(event.livemode!==true||o.livemode!==true||o.mode!=='payment'||typeof o.id!=='string'||!/^cs_live_[a-zA-Z0-9]+$/.test(o.id)||typeof o.amount_total!=='number'||typeof o.amount_subtotal!=='number'||o.amount_total<o.amount_subtotal)return 'IGNORED';
  const credits = Number(o.metadata?.credits);
  const specialistId = o.metadata?.specialist_id;
  if (!specialistId || CREDIT_PACKS[credits] === undefined || CREDIT_PACKS[credits] !== o.amount_subtotal) return 'IGNORED';
  const res = await db.query(
    `WITH ev AS (INSERT INTO billing_events (event_id, type, checkout_session) VALUES ($1, $2, $5) ON CONFLICT DO NOTHING RETURNING event_id)
     INSERT INTO credit_ledger (specialist_id, delta, reason, ref_key)
     SELECT $3::uuid, $4::int, 'PURCHASE', 'purchase:' || event_id FROM ev RETURNING id`,
    [event.id, event.type, specialistId, credits, o.id],
  );
  return res.rows.length ? 'CREDITED' : 'IGNORED';
}
