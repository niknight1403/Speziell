import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { CREDIT_PACKS } from '../monetization/rules.js';
import { verifySignature } from '../monetization/webhook.js';
import { createRateLimiter } from '../marketplace/rateLimiter.js';
import type { MarketplaceRouteOptions } from './marketplace.js';

type Options=MarketplaceRouteOptions & {publicUrl:string;testKey?:string;testSecret?:string;enabled?:boolean};
const checkout=z.object({credits:z.union([z.literal(10),z.literal(30)]),id:z.string().uuid()}).strict();
const paid=z.object({
  livemode:z.literal(false),
  type:z.enum(['checkout.session.completed','checkout.session.async_payment_succeeded']),
  data:z.object({object:z.object({
    id:z.string().regex(/^cs_test_[a-zA-Z0-9]+$/),livemode:z.literal(false),mode:z.literal('payment'),
    client_reference_id:z.string().uuid(),currency:z.literal('eur'),payment_status:z.literal('paid'),
    amount_total:z.number().int().positive(),metadata:z.object({product:z.literal('speziell-test-credits')})
  })})
});
function returnOrigin(value:string){
  try{
    const url=new URL(value);
    if(url.username||url.password||url.pathname!=='/'||url.search||url.hash)return null;
    if(url.protocol==='https:'||(url.protocol==='http:'&&['localhost','127.0.0.1'].includes(url.hostname)))return url.origin;
  }catch{ /* invalid configuration leaves checkout disabled */ }
  return null;
}

export const checkoutRoutes:FastifyPluginAsync<Options>=async(app,opts)=>{
  const origin=returnOrigin(opts.publicUrl);
  const allow=createRateLimiter(6,60000);
  const enabled=!!(opts.enabled&&origin&&/^sk_test_[a-zA-Z0-9]+$/.test(opts.testKey??'')&&opts.testSecret?.startsWith('whsec_')&&opts.testSecret.length>15);
  app.addHook('onRequest',async(_,reply)=>{reply.header('cache-control','private, no-store');});
  app.get('/studio/billing',async(req,reply)=>{
    const u=await opts.getAuthUser(req);
    if(u?.role!=='SPECIALIST')return reply.code(403).send({error:'FORBIDDEN'});
    const {rows}=await opts.db.query(`SELECT l.delta,l.reason,l.created_at
      FROM credit_ledger l JOIN specialist_profiles s ON s.id=l.specialist_id
      WHERE s.user_id=$1 ORDER BY l.id DESC LIMIT 20`,[u.userId]);
    const tests=await opts.db.query(`SELECT t.credits,t.cents,t.created_at,t.paid_at
      FROM test_checkouts t JOIN specialist_profiles s ON s.id=t.specialist_id
      WHERE s.user_id=$1 AND t.session_id IS NOT NULL ORDER BY t.created_at DESC LIMIT 10`,[u.userId]);
    return {history:rows,tests:tests.rows,packs:enabled?CREDIT_PACKS:{}};
  });

  app.post('/studio/test-checkout',async(req,reply)=>{
    if(!enabled)return reply.code(404).send({error:'NOT_FOUND'});
    const u=await opts.getAuthUser(req);
    if(u?.role!=='SPECIALIST')return reply.code(403).send({error:'FORBIDDEN'});
    if(!allow(u.userId))return reply.code(429).send({error:'RATE_LIMITED'});
    const parsed=checkout.safeParse(req.body);
    if(!parsed.success)return reply.code(400).send({error:'VALIDATION_FAILED'});
    const {id,credits}=parsed.data;
    const cents=CREDIT_PACKS[credits];
    const record=await opts.db.query(`INSERT INTO test_checkouts AS t(id,specialist_id,credits,cents)
       SELECT $1,id,$3,$4 FROM specialist_profiles WHERE user_id=$2
       ON CONFLICT(id) DO UPDATE SET credits=t.credits
       WHERE t.specialist_id=excluded.specialist_id AND t.credits=excluded.credits AND t.cents=excluded.cents
       AND t.paid_at IS NULL AND t.created_at>now()-interval '30 minutes' RETURNING id`,[id,u.userId,credits,cents]);
    if(!record.rows.length)return reply.code(409).send({error:'NOT_ALLOWED_NOW'});
    const body=new URLSearchParams({
      mode:'payment',client_reference_id:id,'metadata[product]':'speziell-test-credits',
      'line_items[0][price_data][currency]':'eur','line_items[0][quantity]':'1',
      'line_items[0][price_data][unit_amount]':String(cents),
      'line_items[0][price_data][product_data][name]':'Speziell · '+credits+' Test-Credits',
      success_url:origin+'/studio?checkout=return',cancel_url:origin+'/studio?checkout=cancel'
    });
    let session;
    try{
      const res=await fetch('https://api.stripe.com/v1/checkout/sessions',{
        method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),body,
        headers:{Authorization:'Bearer '+opts.testKey,'Idempotency-Key':'speziell-test-'+id}
      });
      if(!res.ok)throw new Error();
      session=z.object({id:z.string().regex(/^cs_test_[a-zA-Z0-9]+$/),livemode:z.literal(false),
        url:z.string().startsWith('https://checkout.stripe.com/'),currency:z.literal('eur'),
        amount_total:z.literal(cents),client_reference_id:z.literal(id)}).parse(await res.json());
    }catch{return reply.code(502).send({error:'CHECKOUT_UNAVAILABLE'});}
    const saved=await opts.db.query(`UPDATE test_checkouts SET session_id=$2 WHERE id=$1
      AND paid_at IS NULL AND (session_id IS NULL OR session_id=$2) RETURNING id`,[id,session.id]);
    if(!saved.rows.length)return reply.code(409).send({error:'NOT_ALLOWED_NOW'});
    return {url:session.url};
  });

  await app.register(async hook=>{
    hook.removeContentTypeParser('application/json');
    hook.addContentTypeParser('application/json',{parseAs:'string'},(_req,body,done)=>done(null,body));
    hook.post('/webhooks/stripe-test',{bodyLimit:1024*1024},async(req,reply)=>{
      if(!enabled)return reply.code(404).send({error:'NOT_FOUND'});
      const raw=String(req.body);
      if(!verifySignature(raw,String(req.headers['stripe-signature']??''),opts.testSecret!))
        return reply.code(400).send({error:'BAD_SIGNATURE'});
      let event;
      try{event=paid.safeParse(JSON.parse(raw));}catch{return reply.code(400).send({error:'BAD_REQUEST'});}
      if(!event.success)return {result:'IGNORED'};
      const o=event.data.data.object;
      const result=await opts.db.query(`UPDATE test_checkouts SET paid_at=now()
        WHERE id=$1 AND session_id=$2 AND cents=$3 AND paid_at IS NULL RETURNING id`,
        [o.client_reference_id,o.id,o.amount_total]);
      return {result:result.rows.length?'TEST_PAID':'IGNORED'};
    });
  });
};
