import Fastify from 'fastify';
import { createHmac } from 'node:crypto';
import { expect,it,vi,afterEach } from 'vitest';
import { checkoutRoutes } from '../src/routes/checkout.js';
import { applyBillingEvent } from '../src/monetization/webhook.js';
import type { Actor } from '../src/marketplace/marketplaceService.js';

const id='ff22eb38-a862-4324-b121-8d75cf8e4519';
const secret='whsec_localfixtureonly';
const session={id:'cs_test_fixture',client_reference_id:id,livemode:false,mode:'payment',
  currency:'eur',amount_total:4900,payment_status:'paid',metadata:{product:'speziell-test-credits'},
  url:'https://checkout.stripe.com/c/pay/cs_test_fixture'};
afterEach(()=>vi.unstubAllGlobals());

async function setup(role:Actor['role']='SPECIALIST',key='sk_test_fixture'){
 const app=Fastify();
 const statements:string[]=[];
 await app.register(checkoutRoutes,{
  db:{query:async<T>(sql:string)=>{
    statements.push(sql);
    return {rows:[{id}] as T[],rowCount:1};
  }},
  publicUrl:'https://studio.example.org',enabled:true,testKey:key,testSecret:secret,
  getAuthUser:async()=>({role,userId:id})
 });
 const start=(payload:object)=>app.inject({method:'POST',url:'/studio/test-checkout',payload});
 const hook=(obj:object,valid=true)=>{
  const raw=JSON.stringify({type:'checkout.session.completed',livemode:false,data:{object:obj}});
  const t=Math.floor(Date.now()/1000);
  const mac=createHmac('sha256',secret).update(t+'.'+raw).digest('hex');
  return app.inject({method:'POST',url:'/webhooks/stripe-test',payload:raw,
    headers:{'content-type':'application/json','stripe-signature':'t='+t+',v1='+(valid?mac:'invalid')}});
 };
 return {app,statements,start,hook};
}
it('blocks live credentials, customers and client-controlled prices',async()=>{
 const fetcher=vi.fn();vi.stubGlobal('fetch',fetcher);
 const live=await setup('SPECIALIST','sk_live_notarealkey');
 expect((await live.start({id,credits:10})).statusCode).toBe(404);
 const customer=await setup('CUSTOMER');
 expect((await customer.start({id,credits:10})).statusCode).toBe(403);
 const maker=await setup();
 expect((await maker.start({id,credits:10,cents:1})).statusCode).toBe(400);
 expect(fetcher).not.toHaveBeenCalled();
 await Promise.all([live.app.close(),customer.app.close(),maker.app.close()]);
});
it('binds price and idempotency to the selected test pack and rejects foreign redirects',async()=>{
 const {app,start}=await setup();
 const fetcher=vi.fn().mockResolvedValueOnce(Response.json(session))
   .mockResolvedValueOnce(Response.json({...session,url:'https://example.org/'}));
 vi.stubGlobal('fetch',fetcher);
 expect((await start({id,credits:10})).json()).toEqual({url:session.url});
 const options=fetcher.mock.calls[0][1];
 expect(options.body.get('line_items[0][price_data][unit_amount]')).toBe('4900');
 expect(options.headers['Idempotency-Key']).toBe('speziell-test-'+id);
 expect((await start({id,credits:10})).statusCode).toBe(502);
 await app.close();
});
it('separates signed sandbox confirmations from spendable credits',async()=>{
 const {app,hook,statements}=await setup();
 expect((await hook(session,false)).statusCode).toBe(400);
 for(const change of [{livemode:true},{payment_status:'unpaid'},{currency:'usd'},{metadata:{}}])
   expect((await hook({...session,...change})).json().result).toBe('IGNORED');
 expect(statements).toHaveLength(0);
 expect((await hook(session)).json().result).toBe('TEST_PAID');
 expect(statements[0]).toContain('paid_at IS NULL');
 expect(statements[0]).not.toContain('credit_ledger');
 expect(await applyBillingEvent({query:async()=>{throw Error('ledger touched');}},
   {id:'evt_fixture',type:'checkout.session.completed',livemode:false,data:{object:{...session,amount_subtotal:4900,metadata:{specialist_id:id,credits:'10'}}}})).toBe('IGNORED');
 await app.close();
});
