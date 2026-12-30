import type {FastifyPluginAsync,FastifyRequest} from 'fastify';
import {z} from 'zod';
import type {StudioRouteOptions} from './studio.js';
import type {Actor} from '../marketplace/marketplaceService.js';
import {ControlBusiness,calculateScenario,scenarioSchema,followupCreateSchema,followupActionSchema} from '../control-center/business.js';
import {ShowcaseError} from '../showcase/showcaseService.js';
import {createRateLimiter} from '../marketplace/rateLimiter.js';
const parse=<T>(schema:z.ZodType<T>,input:unknown):T=>{const r=schema.safeParse(input);if(!r.success)throw new ShowcaseError(400,'VALIDATION_FAILED');return r.data;};
const empty=z.object({}).strict(),byId=z.object({id:z.string().uuid()}).strict();
export const controlBusinessRoutes:FastifyPluginAsync<StudioRouteOptions>=async(app,opts)=>{
 const service=new ControlBusiness(opts.db),actors=new WeakMap<FastifyRequest,Actor>(),rate=createRateLimiter(50,60000);
 app.addHook('onRequest',async(req,reply)=>{reply.header('cache-control','private, no-store');const actor=await opts.getAuthUser(req);if(!actor)throw new ShowcaseError(401,'UNAUTHORIZED');if(actor.role!=='ADMIN')throw new ShowcaseError(403,'FORBIDDEN');if(!rate(actor.userId))throw new ShowcaseError(429,'RATE_LIMITED');actors.set(req,actor);});
 app.setErrorHandler((error,req,reply)=>{if(error instanceof ShowcaseError)return reply.code(error.status).send({error:error.code});const code=(error as {statusCode?:number}).statusCode;if(code&&code>=400&&code<500)return reply.code(code).send({error:'BAD_REQUEST'});req.log.error('Business overview unavailable');return reply.code(503).send({error:'CONTROL_BUSINESS_UNAVAILABLE'});});
 const current=(req:FastifyRequest)=>{const a=actors.get(req);if(!a)throw new ShowcaseError(401,'UNAUTHORIZED');return a;};
 app.get('/studio/control-business',async req=>{parse(empty,req.query);return service.dashboard(current(req));});
 app.post('/studio/control-business/scenario',{bodyLimit:4096},async req=>calculateScenario(parse(scenarioSchema,req.body)));
 app.post('/studio/control-business/followups',{bodyLimit:2048},async(req,reply)=>{const r=await service.create(current(req),parse(followupCreateSchema,req.body));return reply.code(r.replayed?200:201).send(r);});
 app.post('/studio/control-business/followups/:id/action',{bodyLimit:1024},async req=>service.action(current(req),parse(byId,req.params).id,parse(followupActionSchema,req.body)));
};
