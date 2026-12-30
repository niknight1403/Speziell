import type {FastifyPluginAsync} from 'fastify';
import {z} from 'zod';
import type {StudioRouteOptions} from './studio.js';
import {ControlCenterOverview} from '../control-center/overview.js';
import type {IntegrationEnv} from '../control-center/registry.js';
import {ShowcaseError} from '../showcase/showcaseService.js';
import {createRateLimiter} from '../marketplace/rateLimiter.js';
const empty=z.object({}).strict();
export interface ControlCenterOptions extends StudioRouteOptions{env?:IntegrationEnv}
export const controlCenterRoutes:FastifyPluginAsync<ControlCenterOptions>=async(app,opts)=>{
  const overview=new ControlCenterOverview(opts.db,opts.env??process.env),rate=createRateLimiter(40,60000);
  app.get('/studio/control-center',async(req,reply)=>{
    reply.header('cache-control','private, no-store');
    try{
      const actor=await opts.getAuthUser(req);
      if(!actor)throw new ShowcaseError(401,'UNAUTHORIZED');
      if(actor.role!=='ADMIN')throw new ShowcaseError(403,'FORBIDDEN');
      if(!rate(actor.userId))throw new ShowcaseError(429,'RATE_LIMITED');
      if(!empty.safeParse(req.query).success)throw new ShowcaseError(400,'VALIDATION_FAILED');
      return reply.send(await overview.get(actor));
    }catch(error){
      if(error instanceof ShowcaseError)return reply.code(error.status).send({error:error.code});
      req.log.error('Control center overview unavailable');return reply.code(503).send({error:'CONTROL_CENTER_UNAVAILABLE'});
    }
  });
};
