import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { checkFile } from '../studio/fileCheck.js';
import { createRateLimiter } from '../marketplace/rateLimiter.js';
import type { MarketplaceRouteOptions } from './marketplace.js';

import { publicSignupAllowed,readLegalConfig } from '../legal/config.js';

const listing=z.object({
 title:z.string().trim().min(3).max(90), details:z.string().trim().min(10).max(1200),
 category:z.enum(['Möbel','Licht','Keramik','Schmuck','Textilien','Kunst','Garten','Sonstiges']),
 cents:z.number().int().positive().max(99999999), photo:z.string().max(950000)
}).strict();
const contact=z.object({message:z.string().trim().min(3).max(600), consent:z.literal(true)}).strict();
const key=z.object({id:z.string().uuid()});

export const piecesRoutes:FastifyPluginAsync<MarketplaceRouteOptions>=async(app,opts)=>{
 const allow=createRateLimiter(12,60000);
 app.addHook('onRequest',async(_,reply)=>{reply.header('cache-control','private, no-store');});
 const publicOpen=()=>publicSignupAllowed(readLegalConfig(process.env),process.env);
 const browse=createRateLimiter(180,60000);
 app.get('/discover',async(req,reply)=>{
  if(!publicOpen())return reply.code(404).send({error:'NOT_FOUND'});
  if(!browse(req.ip))return reply.code(429).send({error:'RATE_LIMITED'});
  const page=z.object({offset:z.coerce.number().int().min(0).max(1000000).default(0)}).safeParse(req.query);
  if(!page.success)return reply.code(400).send({error:'VALIDATION_FAILED'});
  const {rows}=await opts.db.query(`SELECT p.id,title,details,category,cents,s.city,s.company_name
    FROM pieces p JOIN specialist_profiles s ON s.id=p.maker WHERE visibility='approved'
    ORDER BY p.created_at DESC,p.id LIMIT 25 OFFSET $1`,[page.data.offset]);
  return {items:rows.slice(0,24),more:rows.length>24};
 });
 app.get('/discover/:id/photo',async(req,reply)=>{
  const k=key.safeParse(req.params);
  if(!publicOpen()||!k.success)return reply.code(404).send({error:'NOT_FOUND'});
  if(!browse(req.ip))return reply.code(429).send({error:'RATE_LIMITED'});
  const {rows}=await opts.db.query<{photo:Buffer}>(
    "SELECT photo FROM pieces WHERE id=$1 AND visibility='approved'",[k.data.id]);
  if(!rows.length)return reply.code(404).send({error:'NOT_FOUND'});
  return reply.type('image/jpeg').header('X-Content-Type-Options','nosniff').send(rows[0].photo);
 });
 app.post('/pieces/:id/visibility',async(req,reply)=>{
  const u=await opts.getAuthUser(req);
  const k=key.safeParse(req.params);
  const input=z.object({action:z.enum(['submit','withdraw','approve','reject'])}).strict().safeParse(req.body);
  if(!k.success||!input.success)return reply.code(400).send({error:'VALIDATION_FAILED'});
  const {action}=input.data;
  const review=action==='approve'||action==='reject';
  if(u?.role!==(review?'ADMIN':'SPECIALIST'))return reply.code(403).send({error:'FORBIDDEN'});
  const state={submit:'pending',withdraw:'internal',approve:'approved',reject:'rejected'}[action];
  const result=review
    ?await opts.db.query(`UPDATE pieces SET visibility=$2 WHERE id=$1 AND
       (visibility='pending' OR ($2='rejected' AND visibility='approved'))`,[k.data.id,state])
    :await opts.db.query(`UPDATE pieces p SET visibility=$2 FROM specialist_profiles s
      WHERE p.id=$1 AND p.maker=s.id AND s.user_id=$3 AND ($2='internal' OR visibility='internal')`,
      [k.data.id,state,u.userId]);
  if(!result.rowCount)return reply.code(409).send({error:'PIECE_CHANGED'});
  return {ok:true};
 });
 app.post('/pieces/:id/withdraw',async(req,reply)=>{
  const u=await opts.getAuthUser(req);
  if(u?.role!=='CUSTOMER')return reply.code(403).send({error:'FORBIDDEN'});
  const k=key.safeParse(req.params);
  if(!k.success)return reply.code(400).send({error:'VALIDATION_FAILED'});
  await opts.db.query('DELETE FROM piece_requests WHERE piece=$1 AND buyer=$2',[k.data.id,u.userId]);
  return {ok:true};
 });
 app.get('/pieces',async(req,reply)=>{
  const u=await opts.getAuthUser(req);
  if(!u)return reply.code(401).send({error:'UNAUTHORIZED'});
  const {rows}=await opts.db.query(`
    SELECT p.id,visibility,title,details,category,cents,s.city,s.company_name,s.user_id=$1 AS mine,
      coalesce((SELECT json_agg(json_build_object('message',r.message,'email',r.email))
        FROM piece_requests r WHERE r.piece=p.id AND (s.user_id=$1 OR r.buyer=$1)), '[]') AS requests
    FROM pieces p JOIN specialist_profiles s ON s.id=p.maker
    ORDER BY p.created_at DESC`,[u.userId]);
  return {items:rows};
 });
 app.get('/pieces/:id/photo',async(req,reply)=>{
  if(!await opts.getAuthUser(req))return reply.code(401).send({error:'UNAUTHORIZED'});
  const k=key.safeParse(req.params);
  if(!k.success)return reply.code(400).send({error:'VALIDATION_FAILED'});
  const {rows}=await opts.db.query<{photo:Buffer}>('SELECT photo FROM pieces WHERE id=$1',[k.data.id]);
  if(!rows.length)return reply.code(404).send({error:'NOT_FOUND'});
  return reply.type('image/jpeg').send(rows[0].photo);
 });
 app.post('/pieces',async(req,reply)=>{
  const u=await opts.getAuthUser(req);
  if(u?.role!=='SPECIALIST')return reply.code(403).send({error:'FORBIDDEN'});
  if(!allow(u.userId))return reply.code(429).send({error:'RATE_LIMITED'});
  const data=listing.safeParse(req.body);
  if(!data.success)return reply.code(400).send({error:'VALIDATION_FAILED'});
  const {title,details,category,cents,photo}=data.data;
  const file=checkFile(Buffer.from(photo,'base64'));
  if(file?.mime!=='image/jpeg')return reply.code(400).send({error:'VALIDATION_FAILED'});
  const {rows}=await opts.db.query(`INSERT INTO pieces(maker,title,details,category,cents,photo)
   SELECT id,$2,$3,$4,$5,$6 FROM specialist_profiles WHERE user_id=$1 RETURNING id`,
   [u.userId,title,details,category,cents,file.data]);
  if(!rows.length)return reply.code(409).send({error:'PROFILE_REQUIRED'});
  return reply.code(201).send(rows[0]);
 });
 app.post('/pieces/:id/request',async(req,reply)=>{
  const u=await opts.getAuthUser(req);
  if(u?.role!=='CUSTOMER')return reply.code(403).send({error:'FORBIDDEN'});
  if(!allow(u.userId))return reply.code(429).send({error:'RATE_LIMITED'});
  const k=key.safeParse(req.params), d=contact.safeParse(req.body);
  if(!k.success||!d.success)return reply.code(400).send({error:'VALIDATION_FAILED'});
  const result=await opts.db.query(`INSERT INTO piece_requests(piece,buyer,message,email)
   SELECT p.id,u.id,$3,u.email FROM pieces p CROSS JOIN users u
   WHERE p.id=$1 AND u.id=$2 FOR UPDATE OF p
   ON CONFLICT DO NOTHING`,[k.data.id,u.userId,d.data.message]);
  if(!result.rowCount)return reply.code(409).send({error:'PIECE_CHANGED'});
  return {ok:true};
 });
 app.post('/pieces/:id/close',async(req,reply)=>{
  const u=await opts.getAuthUser(req);
  if(u?.role!=='SPECIALIST')return reply.code(403).send({error:'FORBIDDEN'});
  const k=key.safeParse(req.params);
  if(!k.success)return reply.code(400).send({error:'VALIDATION_FAILED'});
  const result=await opts.db.query(`DELETE FROM pieces p USING specialist_profiles s
    WHERE p.id=$1 AND p.maker=s.id AND s.user_id=$2`,[k.data.id,u.userId]);
  if(!result.rowCount)return reply.code(404).send({error:'NOT_FOUND'});
  return {ok:true};
 });
};
