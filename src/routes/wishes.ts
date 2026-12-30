import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { publicSignupAllowed,readLegalConfig } from '../legal/config.js';
import { maskContacts } from '../monetization/rules.js';
import { createRateLimiter } from '../marketplace/rateLimiter.js';
import type { MarketplaceRouteOptions } from './marketplace.js';
import { safeText } from '../text/safeText.js';

const key=z.object({id:z.string().uuid()});
const plain=(min:number,max:number,allowTextWhitespace=false)=>safeText(min,max,allowTextWhitespace)
  .refine(value=>maskContacts(value)===value && !/@|\d(?:[ .()+/-]*\d){6}/.test(value));
const wish=z.object({
 title:plain(5,90),region:plain(2,60),description:plain(30,1200,true),
 budget:z.number().int().min(1).max(1000000),consent:z.literal(true)
}).strict();
const response=z.object({message:safeText(5,600,true),consent:z.literal(true)}).strict();

export const wishesRoutes:FastifyPluginAsync<MarketplaceRouteOptions>=async(app,opts)=>{
 const allow=createRateLimiter(12,60000);
 const browse=createRateLimiter(90,60000);
 app.addHook('onRequest',async(_,reply)=>{reply.header('cache-control','private, no-store');});
 app.get('/wishes',async(req,reply)=>{
  const user=await opts.getAuthUser(req);
  if(!user&&!publicSignupAllowed(readLegalConfig(process.env),process.env))
    return reply.code(404).send({error:'NOT_FOUND'});
  if(!browse(user?.userId??req.ip))return reply.code(429).send({error:'RATE_LIMITED'});
  const query=z.object({offset:z.coerce.number().int().min(0).max(1000000).default(0)}).safeParse(req.query);
  if(!query.success)return reply.code(400).send({error:'VALIDATION_FAILED'});
  const {rows}=await opts.db.query(`SELECT w.id,w.title,w.description,w.region,w.budget,w.expires_at
    ${user?`,w.status,w.customer=$1 AS mine,
     coalesce((SELECT json_agg(json_build_object('maker',s.id,'company',s.company_name,'city',s.city,
       'message',r.message,'email',r.email)) FROM wish_responses r JOIN specialist_profiles s ON s.id=r.maker
       WHERE r.wish=w.id AND (w.customer=$1 OR s.user_id=$1)), '[]') AS responses`:''}
    FROM wishes w WHERE (w.status='approved' AND w.expires_at>now())
    ${user?'OR w.customer=$1 OR $2::boolean OR EXISTS(SELECT 1 FROM wish_responses r JOIN specialist_profiles s ON s.id=r.maker WHERE r.wish=w.id AND s.user_id=$1)':''}
    ORDER BY w.created_at DESC,w.id LIMIT 25 OFFSET ${user?'$3':'$1'}`,
    user?[user.userId,user.role==='ADMIN',query.data.offset]:[query.data.offset]);
  return {items:rows.slice(0,24),more:rows.length>24};
 });
 app.post('/wishes',async(req,reply)=>{
  const u=await opts.getAuthUser(req);
  if(u?.role!=='CUSTOMER')return reply.code(403).send({error:'FORBIDDEN'});
  if(!allow(u.userId))return reply.code(429).send({error:'RATE_LIMITED'});
  const d=wish.safeParse(req.body);
  if(!d.success)return reply.code(400).send({error:'INVALID_WISH'});
  const {title,region,description,budget}=d.data;
  const {rows}=await opts.db.query('INSERT INTO wishes(customer,title,region,description,budget) VALUES ($1,$2,$3,$4,$5) RETURNING id',[u.userId,title,region,description,budget]);
  return reply.code(201).send(rows[0]);
 });
 app.post('/wishes/:id/review',async(req,reply)=>{
  const u=await opts.getAuthUser(req);
  if(u?.role!=='ADMIN')return reply.code(403).send({error:'FORBIDDEN'});
  const k=key.safeParse(req.params), d=z.object({approve:z.boolean()}).strict().safeParse(req.body);
  if(!k.success||!d.success)return reply.code(400).send({error:'VALIDATION_FAILED'});
  const result=await opts.db.query(`UPDATE wishes SET status=$2 WHERE id=$1 AND expires_at>now()
   AND (status='pending' OR (status='approved' AND $2='rejected'))`,[k.data.id,d.data.approve?'approved':'rejected']);
  if(!result.rowCount)return reply.code(409).send({error:'NOT_ALLOWED_NOW'});
  return {ok:true};
 });
 app.post('/wishes/:id/respond',async(req,reply)=>{
  const u=await opts.getAuthUser(req);
  if(u?.role!=='SPECIALIST')return reply.code(403).send({error:'FORBIDDEN'});
  if(!allow(u.userId))return reply.code(429).send({error:'RATE_LIMITED'});
  const k=key.safeParse(req.params),d=response.safeParse(req.body);
  if(!k.success||!d.success)return reply.code(400).send({error:'VALIDATION_FAILED'});
  const result=await opts.db.query(`INSERT INTO wish_responses(wish,maker,message,email)
   SELECT w.id,s.id,$3,a.email FROM wishes w CROSS JOIN specialist_profiles s JOIN users a ON a.id=s.user_id
   WHERE w.id=$1 AND s.user_id=$2 AND w.status='approved' AND w.expires_at>now()
   FOR UPDATE OF w ON CONFLICT DO NOTHING`,[k.data.id,u.userId,d.data.message]);
  if(!result.rowCount)return reply.code(409).send({error:'WISH_UNAVAILABLE'});
  return {ok:true};
 });
 app.delete('/wishes/:id',async(req,reply)=>{
  const u=await opts.getAuthUser(req);
  if(!u||u.role==='ADMIN')return reply.code(403).send({error:'FORBIDDEN'});
  const k=key.safeParse(req.params);
  if(!k.success)return reply.code(400).send({error:'VALIDATION_FAILED'});
  const result=await opts.db.query(u.role==='CUSTOMER'?
   'DELETE FROM wishes WHERE id=$1 AND customer=$2':
   'DELETE FROM wish_responses r USING specialist_profiles s WHERE r.wish=$1 AND r.maker=s.id AND s.user_id=$2',
   [k.data.id,u.userId]);
  if(!result.rowCount)return reply.code(404).send({error:'NOT_FOUND'});
  return {ok:true};
 });
};
