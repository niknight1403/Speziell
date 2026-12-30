import type {FastifyPluginAsync,FastifyRequest} from 'fastify';
import {z} from 'zod';
import type {StudioRouteOptions} from './studio.js';
import type {Actor} from '../marketplace/marketplaceService.js';
import {ControlWorkService,createWorkSchema,workActionSchema,servicePrepareSchema} from '../control-center/work.js';
import {ShowcaseError} from '../showcase/showcaseService.js';
import {createRateLimiter} from '../marketplace/rateLimiter.js';
const empty=z.object({}).strict(),byId=z.object({id:z.string().uuid()}).strict();
const parse=<T>(schema:z.ZodType<T>,input:unknown):T=>{const r=schema.safeParse(input);if(!r.success)throw new ShowcaseError(400,'VALIDATION_FAILED');return r.data;};
export const controlWorkRoutes:FastifyPluginAsync<StudioRouteOptions>=async(app,opts)=>{
  const service=new ControlWorkService(opts.db),read=createRateLimiter(120,60000),write=createRateLimiter(40,60000),actors=new WeakMap<FastifyRequest,Actor>();
  app.addHook('onRequest',async(req,reply)=>{
    reply.header('cache-control','private, no-store');const actor=await opts.getAuthUser(req);
    if(!actor)throw new ShowcaseError(401,'UNAUTHORIZED');if(actor.role!=='ADMIN')throw new ShowcaseError(403,'FORBIDDEN');
    if(!(req.method==='GET'||req.method==='HEAD'?read:write)(actor.userId))throw new ShowcaseError(429,'RATE_LIMITED');actors.set(req,actor);
  });
  app.setErrorHandler((error,req,reply)=>{if(error instanceof ShowcaseError)return reply.code(error.status).send({error:error.code});const code=(error as {statusCode?:number}).statusCode;if(code&&code>=400&&code<500)return reply.code(code).send({error:'BAD_REQUEST'});req.log.error('Control work unavailable');return reply.code(503).send({error:'CONTROL_WORK_UNAVAILABLE'});});
  const current=(req:FastifyRequest)=>{const a=actors.get(req);if(!a)throw new ShowcaseError(401,'UNAUTHORIZED');return a;};
  app.get('/studio/control-work',async req=>{parse(empty,req.query);return service.list(current(req));});
  app.get('/studio/control-work/sources',async req=>{parse(empty,req.query);return service.sources(current(req));});
  app.get('/studio/control-work/:id',async req=>{parse(empty,req.query);return service.get(current(req),parse(byId,req.params).id);});
  app.post('/studio/control-work',{bodyLimit:8192},async(req,reply)=>{const r=await service.create(current(req),parse(createWorkSchema,req.body));return reply.code(r.replayed?200:201).send(r);});
  app.post('/studio/control-work/:id/service-prepare',{bodyLimit:1024},async req=>service.servicePrepare(current(req),parse(byId,req.params).id,parse(servicePrepareSchema,req.body)));
  app.post('/studio/control-work/:id/action',{bodyLimit:8192},async req=>service.action(current(req),parse(byId,req.params).id,parse(workActionSchema,req.body)));
};
