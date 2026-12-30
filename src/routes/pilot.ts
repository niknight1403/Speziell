import type { FastifyPluginAsync, FastifyReply } from 'fastify';
import { z } from 'zod';
import { legalRevision, readLegalConfig, type LegalEnv } from '../legal/config.js';
import type { StudioRouteOptions } from './studio.js';
import { createRateLimiter } from '../marketplace/rateLimiter.js';
import { PilotError, PilotService } from '../pilot/service.js';
import { sendSafeApiError } from '../db/apiError.js';
import { safeText } from '../text/safeText.js';

const note = safeText(12,1000,true);
const id = z.string().uuid();
const candidate = z.object({
  name: safeText(2,160), city: safeText(2,120),
  niche: z.enum(['mikrozement','sonderanfertigung']), sourceUrl: z.string().url().max(500),
  evidence: note, status: z.literal('candidate'),
}).strict();
const control = z.object({ action: z.enum(['start','pause','resume']) }).strict();
const legal = z.object({ verified: z.boolean(), evidence: note, confirmed: z.literal(true) }).strict();
const action = z.object({ action: z.enum(['opt_in','approve','feedback','activate','withdraw']),
  evidence: note, confirmed: z.literal(true), profileId: id.optional() }).strict();
const inquiry = z.object({ inquiryId: id, evidence: note, confirmed: z.literal(true) }).strict();
const decision = z.object({ decision: z.enum(['continue','revise','stop']), evidence: note, confirmed: z.literal(true) }).strict();
const auditQuery = z.object({cursor:z.string().regex(/^[1-9][0-9]{0,18}$/).refine(value=>BigInt(value)<=9_223_372_036_854_775_807n).optional()}).strict();
const parse = <T>(schema: z.ZodType<T>, value: unknown): T => {
  const result = schema.safeParse(value);
  if (!result.success) throw new PilotError(400,'VALIDATION_FAILED');
  return result.data;
};

export const pilotRoutes: FastifyPluginAsync<StudioRouteOptions & { legalEnv?: LegalEnv }> = async (app,opts) => {
  const service = new PilotService(opts.db,()=>legalRevision(readLegalConfig(opts.legalEnv ?? process.env)));
  const allow = createRateLimiter(40,60_000);
  type Req = { headers: Record<string,unknown>; body: unknown; params: unknown; query: unknown };
  const authorized = async (req: Req, reply: FastifyReply, run: (actor: string) => Promise<unknown>) => {
    reply.header('cache-control','private, no-store');
    try {
      const actor = await opts.getAuthUser(req);
      if (!actor) throw new PilotError(401,'UNAUTHORIZED');
      if (actor.role !== 'ADMIN') throw new PilotError(403,'FORBIDDEN');
      if (!allow(actor.userId)) throw new PilotError(429,'RATE_LIMITED');
      return reply.send(await run(actor.userId));
    } catch (err) {
      if (err instanceof PilotError) return reply.code(err.status).send({error:err.code});
      // Do not log request content, consent evidence or private candidate URLs.
      return sendSafeApiError(err,reply,app.log,{status:500,error:'INTERNAL_SERVER_ERROR',logLevel:'error',logMessage:'Interner Pilotfehler'});
    }
  };
  app.get('/studio/pilot',(req,reply) => authorized(req as Req,reply,()=>service.overview()));
  app.get('/studio/pilot/audit',(req,reply) => authorized(req as Req,reply,actor=>service.auditPage(actor,parse(auditQuery,(req as Req).query).cursor)));
  app.get('/studio/pilot/evidence',(req,reply)=>authorized(req as Req,reply,()=>service.evidence()));
  app.post('/studio/pilot/control',(req,reply) => authorized(req as Req,reply,actor=>service.control(actor,parse(control,req.body).action)));
  app.post('/studio/pilot/legal',(req,reply) => authorized(req as Req,reply,actor=>{
    const v=parse(legal,req.body); return service.legal(actor,v.verified,v.evidence);
  }));
  app.post('/studio/pilot/import',{bodyLimit: 160_000},(req,reply)=>authorized(req as Req,reply,actor=>
    service.importCandidates(actor,parse(z.array(candidate).min(1).max(50),req.body))));
  app.post('/studio/pilot/candidates/:id',(req,reply)=>authorized(req as Req,reply,actor=>{
    const p=parse(z.object({id}).strict(),req.params), v=parse(action,req.body);
    return service.candidateAction(actor,p.id,v.action,v.evidence,v.profileId);
  }));
  app.post('/studio/pilot/inquiries',(req,reply)=>authorized(req as Req,reply,actor=>{
    const v=parse(inquiry,req.body); return service.linkInquiry(actor,v.inquiryId,v.evidence);
  }));
  app.post('/studio/pilot/decision',(req,reply)=>authorized(req as Req,reply,actor=>{
    const v=parse(decision,req.body); return service.decide(actor,v.decision,v.evidence);
  }));
  // The host can sleep: no wake-up requests, no additional process or paid scheduler.
  // On startup and every hour of actual uptime, reconcile; every dashboard read catches up too.
  let ticking = false;
  const tick = async () => {
    if (ticking) return;
    ticking=true;
    try { await service.tick(); } catch { app.log.error('Pilot-Autopilot: Abgleich fehlgeschlagen'); }
    finally { ticking=false; }
  };
  app.addHook('onReady',async()=>{ await tick(); });
  const timer=setInterval(()=>void tick(),3_600_000);
  timer.unref();
  app.addHook('onClose',async()=>clearInterval(timer));
};
