import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { checkFile } from '../studio/fileCheck.js';
import { contentDispositionForMedia } from '../http/contentDisposition.js';
import { createRateLimiter } from '../marketplace/rateLimiter.js';
import type { MarketplaceRouteOptions } from './marketplace.js';

import { publicSignupAllowed,readLegalConfig } from '../legal/config.js';
import { safeText } from '../text/safeText.js';

const listing=z.object({
 title:safeText(3,90), details:safeText(10,1200,true),
 category:z.enum(['Möbel','Licht','Keramik','Schmuck','Textilien','Kunst','Garten','Sonstiges']),
 cents:z.number().int().positive().max(99999999), photo:z.string().max(950000)
}).strict();
const contact=z.object({message:safeText(3,600,true), consent:z.literal(true)}).strict();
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
 app.put('/pieces/:id/favorite',async(req,reply)=>{
  const u=await opts.getAuthUser(req);
  if(!u)return reply.code(401).send({error:'UNAUTHORIZED'});
  const k=key.safeParse(req.params);
  const input=z.object({saved:z.boolean()}).strict().safeParse(req.body);
  if(!k.success||!input.success)return reply.code(400).send({error:'VALIDATION_FAILED'});
  if(!allow(u.userId))return reply.code(429).send({error:'RATE_LIMITED'});
  const args=[u.userId,k.data.id];
  if(input.data.saved){
    const result=await opts.db.query(`INSERT INTO piece_favorites(account,piece)
      SELECT $1,id FROM pieces WHERE id=$2 ON CONFLICT(account,piece)
      DO UPDATE SET piece=excluded.piece RETURNING piece`,args);
    if(!result.rows.length)return reply.code(404).send({error:'NOT_FOUND'});
  }else await opts.db.query('DELETE FROM piece_favorites WHERE account=$1 AND piece=$2',args);
  return {saved:input.data.saved};
 });
 app.post('/pieces/nearby',async(req,reply)=>{
  const u=await opts.getAuthUser(req);
  if(!u)return reply.code(401).send({error:'UNAUTHORIZED'});
  if(!allow('geo:'+u.userId))return reply.code(429).send({error:'RATE_LIMITED'});
  const input=z.object({lat:z.number().min(-90).max(90),lon:z.number().min(-180).max(180)}).strict().safeParse(req.body);
  if(!input.success)return reply.code(400).send({error:'VALIDATION_FAILED'});
  // Round both endpoints to a coarse grid. Never return the business coordinates.
  const {rows}=await opts.db.query(`SELECT p.id,ceil(6371*acos(least(1.0,greatest(-1.0,
    sin(radians($1))*sin(radians(round(s.latitude*50)/50))+
    cos(radians($1))*cos(radians(round(s.latitude*50)/50))*
    cos(radians(round(s.longitude*50)/50-$2))))))::integer AS km
    FROM pieces p JOIN specialist_profiles s ON s.id=p.maker
    WHERE s.latitude BETWEEN -90 AND 90 AND s.longitude BETWEEN -180 AND 180`,
    [input.data.lat,input.data.lon].map(n=>Math.round(n*50)/50));
  return {items:rows};
 });
 app.post('/inquiries/:id/review',async(req,reply)=>{
  const u=await opts.getAuthUser(req);
  if(u?.role!=='CUSTOMER')return reply.code(403).send({error:'FORBIDDEN'});
  const k=key.safeParse(req.params);
  const input=z.object({rating:z.number().int().min(1).max(5)}).strict().safeParse(req.body);
  if(!k.success||!input.success)return reply.code(400).send({error:'VALIDATION_FAILED'});
  if(!allow(u.userId))return reply.code(429).send({error:'RATE_LIMITED'});
  const result=await opts.db.query(`INSERT INTO niche_reviews(inquiry_id,specialist_id,niche_id,rating)
    SELECT i.id,m.specialist_id,i.niche_id,$3 FROM inquiries i
    JOIN inquiry_matches m ON m.inquiry_id=i.id AND m.status='ACCEPTED'
    WHERE i.id=$1 AND i.customer_id=$2 AND i.status='COMPLETED'
    ON CONFLICT(inquiry_id) DO NOTHING RETURNING rating`,[k.data.id,u.userId,input.data.rating]);
  if(!result.rows.length)return reply.code(409).send({error:'NOT_ALLOWED_NOW'});
  return result.rows[0];
 });
 app.get('/pieces',async(req,reply)=>{
  const u=await opts.getAuthUser(req);
  if(!u)return reply.code(401).send({error:'UNAUTHORIZED'});
  const {rows}=await opts.db.query(`
    SELECT p.id,p.maker,visibility,title,details,category,cents,s.city,s.company_name,s.user_id=$1 AS mine,
      EXISTS(SELECT 1 FROM piece_favorites f WHERE f.account=$1 AND f.piece=p.id) AS saved,
      ratings.stars,ratings.total,
      coalesce((SELECT json_agg(json_build_object('message',r.message,'email',r.email))
        FROM piece_requests r WHERE r.piece=p.id AND (s.user_id=$1 OR r.buyer=$1)), '[]') AS requests
    FROM pieces p JOIN specialist_profiles s ON s.id=p.maker
    LEFT JOIN (SELECT specialist_id,round(avg(rating),1)::float AS stars,count(*)::int AS total
      FROM niche_reviews WHERE inquiry_id IS NOT NULL GROUP BY specialist_id) ratings ON ratings.specialist_id=s.id
    ORDER BY p.created_at DESC`,[u.userId]);
  return {items:rows};
 });
 app.get('/pieces/:id/photo',async(req,reply)=>{
  if(!await opts.getAuthUser(req))return reply.code(401).send({error:'UNAUTHORIZED'});
  const k=key.safeParse(req.params);
  if(!k.success)return reply.code(400).send({error:'VALIDATION_FAILED'});
  const {rows}=await opts.db.query<{photo:Buffer}>('SELECT photo FROM pieces WHERE id=$1',[k.data.id]);
  if(!rows.length)return reply.code(404).send({error:'NOT_FOUND'});
  return reply.type('image/jpeg').header('cache-control','private, no-store')
   .header('x-content-type-options','nosniff').header('content-disposition',contentDispositionForMedia('image/jpeg'))
   .send(rows[0].photo);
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
