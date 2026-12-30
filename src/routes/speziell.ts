import type { FastifyInstance, FastifyPluginAsync, FastifyReply } from 'fastify';
import { z } from 'zod';
import type { DbExecutor } from '../billing/entitlementService.js';
import type { Actor } from '../marketplace/marketplaceService.js';
import { createRateLimiter } from '../marketplace/rateLimiter.js';
import { applyBillingEvent, verifySignature } from '../monetization/webhook.js';
import { projectPage, seoPage, sitemap, type PageConfig } from '../showcase/pages.js';
import { publicSignupAllowed,readLegalConfig } from '../legal/config.js';
import { ShowcaseError, ShowcaseService } from '../showcase/showcaseService.js';
import { sendSafeApiError } from '../db/apiError.js';
import { safeText } from '../text/safeText.js';

export interface SpeziellRouteOptions extends PageConfig {
  db: DbExecutor;
  getAuthUser: (request: { headers: Record<string, unknown> }) => Promise<Actor | null>;
  webhookSecret: string;
}

const id = z.string().uuid();
const slug = z.string().regex(/^[a-z0-9-]{2,40}$/);
const text = (min: number, max: number, allowTextWhitespace = false) => safeText(min,max,allowTextWhitespace);
const fileKey = z.string().regex(/^[a-zA-Z0-9_-]+(\/[a-zA-Z0-9_-]+)*\.(jpg|jpeg|png|webp|pdf)$/).max(200);
const ById = z.object({ id });
const Profile = z.object({ tags: z.array(slug).min(1).max(10), freeKm: z.number().int().min(0).max(500), eurPerKm: z.number().min(0).max(20) }).strict();
const Proof = z.object({ kind: z.enum(['MATERIAL', 'TOOL', 'CERTIFICATE']), title: text(3, 120), fileKey }).strict();
const Project = z.object({
  inquiryId: id.optional(), tag: slug, region: slug, title: text(5, 120), roomType: text(2, 60),
  budgetMinEur: z.number().int().min(0).max(10_000_000), budgetMaxEur: z.number().int().min(0).max(10_000_000),
  durationDays: z.number().int().min(1).max(730), beforeKey: fileKey, afterKey: fileKey,
}).strict().refine((p) => p.budgetMaxEur >= p.budgetMinEur);
const Details = z.object({
  tags: z.array(slug).min(1).max(5).refine(tags=>new Set(tags).size===tags.length), region: slug, description: text(80, 3000, true),
  contactName: text(2, 100), contactEmail: z.string().email().max(200), contactPhone: z.string().trim().regex(/^\+?[0-9 ()\/-]{7,25}$/).refine(phone=>phone.replace(/\D/g,'').length>=7),
}).strict();

export const speziellRoutes: FastifyPluginAsync<SpeziellRouteOptions> = async (app: FastifyInstance, opts) => {
  const service = new ShowcaseService(opts.db);
  const allow = createRateLimiter(30, 60_000);
  type Req = { headers: Record<string, unknown>; params: unknown; body: unknown; query: unknown };

  const guard = async (reply: FastifyReply, work: () => Promise<unknown>) => {
    try {
      return await work();
    } catch (err) {
      if (err instanceof ShowcaseError) return reply.code(err.status).send({ error: err.code });
      return sendSafeApiError(err, reply, app.log);
    }
  };
  const parse = <S extends z.ZodTypeAny>(schema: S, value: unknown): z.infer<S> => {
    const result = schema.safeParse(value);
    if (!result.success) throw new ShowcaseError(400, 'VALIDATION_FAILED');
    return result.data;
  };
  const authed = (method: 'get' | 'post' | 'put', url: string, run: (user: Actor, req: Req) => Promise<unknown>) => {
    app[method](url, (request, reply) => guard(reply, async () => {
      reply.header('cache-control','private, no-store');
      const user = await opts.getAuthUser(request);
      if (!user) return reply.code(401).send({ error: 'UNAUTHORIZED' });
      if (!allow(user.userId)) return reply.code(429).send({ error: 'RATE_LIMITED' });
      return reply.code(200).send(await run(user, request as Req));
    }));
  };
  const param = (req: Req) => parse(ById, req.params).id;

  authed('put', '/showcase/profile', (u, r) => service.saveProfile(u, parse(Profile, r.body)));
  authed('post', '/showcase/proofs', (u, r) => service.addProof(u, parse(Proof, r.body)));
  authed('post', '/admin/proofs/:id/verify', (u, r) => service.verifyProof(u, param(r)));
  authed('post', '/showcase/projects', (u, r) => service.addProject(u, parse(Project, r.body)));
  authed('post', '/showcase/projects/:id/consent', (u, r) => service.consent(u, param(r)));
  authed('post', '/showcase/projects/:id/withdraw', (u, r) => service.withdrawConsent(u, param(r)));
  authed('post', '/showcase/projects/:id/boost', (u, r) => service.boost(u, param(r)));
  authed('get', '/inquiries/:id/details', (u,r)=>service.getDetails(u,param(r)));
  const ConsentParams=z.object({id,specialistId:id});
  const ConsentBody=z.object({granted:z.boolean()}).strict();
  authed('put','/inquiries/:id/contact-consent/:specialistId',(u,r)=>{
    const p=parse(ConsentParams,r.params);
    return service.setContactConsent(u,p.id,p.specialistId,parse(ConsentBody,r.body).granted);
  });
  authed('post', '/inquiries/:id/details', (u, r) => service.saveDetails(u, param(r), parse(Details, r.body)));
  authed('post', '/admin/inquiries/:id/qualify', (u, r) => service.qualify(u, param(r)));
  authed('get', '/leads/:id', (u, r) => service.preview(u, param(r)));
  authed('post', '/leads/:id/unlock', (u, r) => service.unlock(u, param(r)));
  authed('get', '/leads/:id/contact', (u, r) => service.contact(u, param(r)));

  // No public reference/project publicity while legal or launch gate is closed.
  const requirePublic=()=>{if(!publicSignupAllowed(readLegalConfig(process.env),process.env))throw new ShowcaseError(404,'NOT_FOUND');};
  app.get('/specialists/:id/showcase', (req, reply) => guard(reply, async () => {requirePublic();return service.showcase(parse(ById, req.params).id);}));
  app.get('/intake/tags', (req, reply) => guard(reply, async () => service.suggestTags(parse(z.object({ q: slug }), req.query).q)));
  app.get('/projects/:id', (req, reply) => guard(reply, async () => {
    requirePublic();return reply.type('text/html; charset=utf-8').send(projectPage(await service.project(parse(ById, req.params).id), opts));}));
  app.get('/spezialist/:tag/:region', (req, reply) => guard(reply, async () => {
    requirePublic();const { tag, region } = parse(z.object({ tag: slug, region: slug }), req.params);
    return reply.type('text/html; charset=utf-8').send(seoPage(tag, region, await service.seoProjects(tag, region), opts));
  }));
  app.get('/sitemap-spezialisten.xml', (_req, reply) => guard(reply, async () => {requirePublic();return reply.type('application/xml').send(sitemap(await service.seoIndex(), opts));}));

  // Eigener Kontext: die Signaturprüfung braucht den unveränderten Rohtext.
  await app.register(async (hook: FastifyInstance) => {
    hook.removeContentTypeParser('application/json');
    hook.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => done(null, body));
    hook.post('/webhooks/stripe', { bodyLimit: 1024 * 1024 }, (req, reply) => guard(reply, async () => {
      const raw = String(req.body);
      if (!verifySignature(raw, String(req.headers['stripe-signature'] ?? ''), opts.webhookSecret)) {
        return reply.code(400).send({ error: 'BAD_SIGNATURE' });
      }
      let event;
      try{event=JSON.parse(raw);}catch{return reply.code(400).send({error:'BAD_REQUEST'});}
      if(!event||typeof event!=='object')return reply.code(400).send({error:'BAD_REQUEST'});
      return reply.code(200).send({ result: await applyBillingEvent(opts.db, event) });
    }));
  });
};
