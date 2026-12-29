import type {FastifyPluginAsync,FastifyRequest} from 'fastify';
import {z} from 'zod';
import type {StudioRouteOptions} from './studio.js';
import type {Actor} from '../marketplace/marketplaceService.js';
import {createRateLimiter} from '../marketplace/rateLimiter.js';
import {ShowcaseError} from '../showcase/showcaseService.js';
import {UnikateDraftService,createDraftSchema,editDraftSchema,revisionSchema} from '../unikate/drafts.js';
const ById=z.object({id:z.string().uuid()}).strict();
const empty=z.object({}).strict();
const RevisionQuery=z.object({revision:z.string().regex(/^[1-9][0-9]{0,9}$/).transform(Number).pipe(revisionSchema)}).strict();
export const unikateRoutes:FastifyPluginAsync<StudioRouteOptions>=async(app,opts)=>{
  const service=new UnikateDraftService(opts.db),read=createRateLimiter(120,60000),write=createRateLimiter(30,60000);
  const parse=<T>(schema:z.ZodType<T>,val:unknown):T=>{const r=schema.safeParse(val);if(!r.success)throw new ShowcaseError(400,'VALIDATION_FAILED');return r.data;};
  const actors=new WeakMap<FastifyRequest,Actor>();
  app.addHook('onRequest',async(req,reply)=>{
    reply.header('cache-control','private, no-store');
    const actor=await opts.getAuthUser(req);if(!actor)throw new ShowcaseError(401,'UNAUTHORIZED');
    if(!(req.method==='GET'||req.method==='HEAD'?read:write)(actor.userId))throw new ShowcaseError(429,'RATE_LIMITED');
    actors.set(req,actor);
  });
  const current=(req:FastifyRequest)=>{const a=actors.get(req);if(!a)throw new ShowcaseError(401,'UNAUTHORIZED');return a;};
  app.setErrorHandler((err,req,reply)=>{
    if(err instanceof ShowcaseError)return reply.code(err.status).send({error:err.code});
    const code=(err as {statusCode?:number}).statusCode;
    if(code&&code>=400&&code<500)return reply.code(code).send({error:'BAD_REQUEST'});
    req.log.error('Unikate draft error');return reply.code(500).send({error:'INTERNAL_SERVER_ERROR'});
  });
  app.get('/unikate/listings',async req=>{parse(empty,req.query);return service.list(current(req));});
  app.get('/unikate/listings/:id',async req=>{parse(empty,req.query);return service.get(current(req),parse(ById,req.params).id);});
  app.post('/unikate/listings',{bodyLimit:8192},async(req,reply)=>{const result=await service.create(current(req),parse(createDraftSchema,req.body));return reply.code(result.replayed?200:201).send(result);});
  app.put('/unikate/listings/:id',{bodyLimit:8192},async req=>service.edit(current(req),parse(ById,req.params).id,parse(editDraftSchema,req.body)));
  app.delete('/unikate/listings/:id',async req=>service.remove(current(req),parse(ById,req.params).id,parse(RevisionQuery,req.query).revision));
};
