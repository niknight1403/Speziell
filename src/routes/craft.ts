import type {FastifyPluginAsync,FastifyRequest} from 'fastify';
import {z} from 'zod';
import type {StudioRouteOptions} from './studio.js';
import {CraftCollectionService} from '../craft/collections.js';
import {CraftService,categories} from '../craft/service.js';
import {MAX_INPUT} from '../craft/media.js';
import type {Actor} from '../marketplace/marketplaceService.js';
import {ShowcaseError} from '../showcase/showcaseService.js';
import {createRateLimiter} from '../marketplace/rateLimiter.js';
const ById=z.object({id:z.string().uuid()}).strict();
const Category=z.enum(categories);
const List=z.object({scope:z.enum(['feed','own','review']).default('feed'),category:Category.optional()}).strict();
const CollectionCreate=z.object({title:z.string().trim().min(3).max(100),description:z.string().trim().min(15).max(1200),cardIds:z.array(z.string().uuid()).min(2).max(6).refine(v=>new Set(v).size===v.length),rights:z.literal(true)}).strict();
const Create=z.object({category:Category,title:z.string().trim().min(3).max(100),description:z.string().trim().min(15).max(1200),mime:z.enum(['image/jpeg','video/mp4']),base64:z.string().max(Math.ceil(MAX_INPUT / 3)*4),rights:z.literal(true)}).strict();
export const craftRoutes:FastifyPluginAsync<StudioRouteOptions>=async(app,opts)=>{
  const service=new CraftService(opts.db), collections=new CraftCollectionService(opts.db), read=createRateLimiter(120,60000), write=createRateLimiter(10,60000);
  const parse=<T>(schema:z.ZodType<T>,val:unknown):T=>{const r=schema.safeParse(val);if(!r.success)throw new ShowcaseError(400,'VALIDATION_FAILED');return r.data;};
  const actor=async(req:FastifyRequest,writeAction=false)=>{const a=await opts.getAuthUser(req);if(!a)throw new ShowcaseError(401,'UNAUTHORIZED');if(!(writeAction?write:read)(a.userId))throw new ShowcaseError(429,'RATE_LIMITED');return a;};
  const authenticated=new WeakMap<FastifyRequest,Actor>();
  app.addHook('onRequest',async(req,reply)=>{reply.header('cache-control','private, no-store');authenticated.set(req,await actor(req,req.method!=='GET'));});
  const current=(req:FastifyRequest)=>{const a=authenticated.get(req);if(!a)throw new ShowcaseError(401,'UNAUTHORIZED');return a;};
  app.setErrorHandler((err,req,reply)=>{
    if(err instanceof ShowcaseError)return reply.code(err.status).send({error:err.code});
    const status=(err as {statusCode?:number})?.statusCode;
    if(status && status>=400&&status<500)return reply.code(status).send({error:'BAD_REQUEST'});
    // Never log media bytes or user-entered descriptions.
    req.log.error('Craft gallery error');return reply.code(500).send({error:'INTERNAL_SERVER_ERROR'});
  });
  app.get('/craft/collections',async(req)=>collections.list(current(req),parse(z.object({scope:z.enum(['feed','own','review']).default('feed')}).strict(),req.query).scope));
  app.post('/craft/collections',async(req,reply)=>reply.code(201).send(await collections.create(current(req),parse(CollectionCreate,req.body))));
  app.post('/craft/collections/:id/review',async(req)=>collections.review(current(req),parse(ById,req.params).id,parse(z.object({approved:z.boolean()}).strict(),req.body).approved));
  app.delete('/craft/collections/:id',async(req)=>collections.remove(current(req),parse(ById,req.params).id));
  app.get('/craft/cards',async(req)=>{const a=current(req),q=parse(List,req.query);return service.list(a,q.scope,q.category);});
  app.post('/craft/cards',{bodyLimit:Math.ceil(MAX_INPUT/3)*4+10000},async(req,reply)=>reply.code(201).send(await service.create(current(req),parse(Create,req.body))));
  app.get('/craft/cards/:id/media',async(req,reply)=>{const file=await service.media(current(req),parse(ById,req.params).id);return reply.type(file.mime).header('x-content-type-options','nosniff').header('content-security-policy',"default-src 'none'; sandbox").send(file.data);});
  app.post('/craft/cards/:id/review',async(req)=>service.review(current(req),parse(ById,req.params).id,parse(z.object({approved:z.boolean()}).strict(),req.body).approved));
  app.delete('/craft/cards/:id',async(req)=>service.remove(current(req),parse(ById,req.params).id));
};
