import type { FastifyInstance, FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { createToken, hashPassword, readAuthorization, verifyPassword } from '../auth/auth.js';
import { accountEmailSchema } from '../auth/accountIdentifier.js';
import { loginRateLimitKey } from '../auth/loginRateLimit.js';
import { inTransaction, type DbExecutor } from '../billing/entitlementService.js';
import type { Actor } from '../marketplace/marketplaceService.js';
import { legalStatus, publicSignupAllowed, readLegalConfig, type LegalEnv } from '../legal/config.js';
import { readSpecialistReadiness } from '../studio/readiness.js';
import { createRateLimiter } from '../marketplace/rateLimiter.js';
import {CraftInspirationService} from '../craft/inspiration.js';
import {ShowcaseError} from '../showcase/showcaseService.js';
import {sendSafeApiError} from '../db/apiError.js';
import {safeText} from '../text/safeText.js';

export function createGetAuthUser(db: DbExecutor, secret: string) {
  return async (request: { headers: Record<string, unknown>; raw?: { rawHeaders?: readonly string[] } }): Promise<Actor | null> => {
    const session=readAuthorization(request.headers['authorization'],secret,request.raw?.rawHeaders);
    if(!session)return null;
    // Role stays database-authoritative; a revoked or deleted identity never authenticates.
    return inTransaction(db,async(tx)=>{
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',[session.digest]);
      const {rows}=await tx.query<{role:Actor['role']}>(
        `SELECT role FROM users WHERE id=$1 AND NOT EXISTS
          (SELECT 1 FROM revoked_sessions WHERE token_hash=$2)`,[session.userId,session.digest]);
      return rows[0]&&['CUSTOMER','SPECIALIST','ADMIN'].includes(rows[0].role)?{userId:session.userId,role:rows[0].role}:null;
    });

  };
}

const Register = z.object({ email: accountEmailSchema, password: z.string().min(10).max(200), role: z.enum(['CUSTOMER', 'SPECIALIST']) }).strict();
const Login = z.object({ email: accountEmailSchema, password: z.string().min(1).max(200) }).strict();
const Inspiration=z.object({cardId:z.string().uuid(),revision:z.number().int().positive().max(2147483647),moderationRevision:z.number().int().positive().max(2147483647),clientRequestId:z.string().uuid(),intent:safeText(10,500,true),confirmed:z.literal(true)}).strict();
const Inquiry = z.object({ nicheId: z.string().uuid(),inspiration:Inspiration.optional() }).strict();
const InquiryId=z.object({id:z.string().uuid()}).strict();
const Profile = z.object({
  companyName: safeText(2,120), postalCode: z.string().regex(/^[0-9]{4,5}$/), city: safeText(2,80),
  latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180), serviceRadiusKm: z.number().int().min(1).max(500),
  nicheId: z.string().uuid(), methodSummary: safeText(0,500,true),
  portfolioTitle: safeText(3,120).optional(),
  portfolioImageKey: z.string().regex(/^[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp)$/).optional(),
}).strict();

export interface CoreRouteOptions { db: DbExecutor; secret: string; legalEnv?: LegalEnv }

export const coreRoutes: FastifyPluginAsync<CoreRouteOptions> = async (app: FastifyInstance, { db, secret, legalEnv }) => {
  const getAuthUser = createGetAuthUser(db, secret);
  const allowAuth = createRateLimiter(10, 60_000),allowInspired=createRateLimiter(12,60_000);
  const inspirations=new CraftInspirationService(db);
  // Fastify derives request.ip from the socket unless trusted proxy CIDRs were explicitly configured.


  app.post('/auth/register', async (request, reply) => {
    reply.header('cache-control','private, no-store');
    const body = Register.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: 'VALIDATION_FAILED' });
    // Do not create a new account until both separately reviewed notices and the independent launch decision are approved.
    // Login and authorized existing-user workflows are intentionally unaffected.
    const env=legalEnv ?? process.env;
    const legalConfig=readLegalConfig(env);
    const notices=legalStatus(legalConfig);
    if (!notices.imprintConfigured || !notices.privacyConfigured) return reply.code(503).send({ error: 'LEGAL_NOTICES_REQUIRED' });
    if (!publicSignupAllowed(legalConfig,env)) return reply.code(503).send({ error: 'PUBLIC_SIGNUP_CLOSED' });
    if (!allowAuth(`register:${request.ip}`)) return reply.code(429).send({ error: 'RATE_LIMITED' });
    const { rows } = await db.query<{ id: string }>(
      'INSERT INTO users (email, password_hash, role) VALUES ($1, $2, $3) ON CONFLICT (email) DO NOTHING RETURNING id',
      [body.data.email, await hashPassword(body.data.password), body.data.role]);
    if (!rows[0]) return reply.code(409).send({ error: 'EMAIL_TAKEN' });
    return reply.code(201).send({ token: createToken(rows[0].id, secret) });
  });

  app.post('/auth/login', async (request, reply) => {
    reply.header('cache-control','private, no-store');
    const body = Login.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: 'VALIDATION_FAILED' });
    if (!allowAuth(loginRateLimitKey(request.ip, body.data.email))) return reply.code(429).send({ error: 'RATE_LIMITED' });
    const { rows } = await db.query<{ id: string; password_hash: string }>(
      'SELECT id, password_hash FROM users WHERE email = $1', [body.data.email]);
    if (!rows[0] || !(await verifyPassword(body.data.password, rows[0].password_hash))) {
      return reply.code(401).send({ error: 'INVALID_CREDENTIALS' });
    }
    return reply.code(200).send({ token: createToken(rows[0].id, secret) });
  });

  // Header bearer only; cannot target any other session by supplying an ID/token in the body.
  app.post('/auth/logout',async (request,reply)=>{
    reply.header('cache-control','private, no-store');
    if(request.body!==undefined&&request.body!==null)return reply.code(400).send({error:'VALIDATION_FAILED'});
    const session=readAuthorization(request.headers['authorization'],secret,request.raw.rawHeaders);
    if(!session)return reply.code(401).send({error:'UNAUTHORIZED'});
    try{
      // Idempotent even after successful prior revocation, with the original expiry.
      await inTransaction(db,async(tx)=>{
        await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',[session.digest]);
        await tx.query('INSERT INTO revoked_sessions (token_hash,expires_at) VALUES ($1,to_timestamp($2)) ON CONFLICT DO NOTHING',
          [session.digest,session.expiresAtSec]);
      });
      return reply.code(200).send({revoked:true});
    }catch{
      request.log.error('Serverseitige Sitzungsabmeldung fehlgeschlagen');
      return reply.code(503).send({error:'SESSION_REVOCATION_UNAVAILABLE'});
    }
  });

  app.get('/niches', async () => {
    const { rows } = await db.query('SELECT id, slug, name_de FROM niches WHERE is_active = TRUE ORDER BY name_de');
    return { niches: rows };
  });

  app.post('/inquiries', async (request, reply) => {
    reply.header('cache-control','private, no-store');
    const user = await getAuthUser(request);
    if (!user) return reply.code(401).send({ error: 'UNAUTHORIZED' });
    if (user.role !== 'CUSTOMER') return reply.code(403).send({ error: 'FORBIDDEN' });
    const body = Inquiry.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: 'VALIDATION_FAILED' });
    if(body.data.inspiration){
      if(!allowInspired(user.userId))return reply.code(429).send({error:'RATE_LIMITED'});
      try{const result=await inspirations.create(user,body.data.nicheId,body.data.inspiration);return reply.code(result.replayed?200:201).send(result);}
      catch(err){if(err instanceof ShowcaseError)return reply.code(err.status).send({error:err.code});return sendSafeApiError(err,reply,request.log,{status:500,error:'INTERNAL_SERVER_ERROR',logLevel:'error',logMessage:'Craft inspiration creation failed'});}
    }
    const { rows } = await db.query<{ id: string }>(
      'INSERT INTO inquiries (customer_id, niche_id) SELECT $1::uuid, id FROM niches WHERE id = $2 AND is_active = TRUE RETURNING id',
      [user.userId, body.data.nicheId]);
    if (!rows[0]) return reply.code(404).send({ error: 'NOT_FOUND' });
    return reply.code(201).send({ inquiryId: rows[0].id });
  });

  for(const method of ['GET','DELETE'] as const)app.route({method,url:'/inquiries/:id/inspiration',handler:async(request,reply)=>{
    reply.header('cache-control','private, no-store');
    const user=await getAuthUser(request);if(!user)return reply.code(401).send({error:'UNAUTHORIZED'});
    if(user.role!=='CUSTOMER')return reply.code(403).send({error:'FORBIDDEN'});
    const id=InquiryId.safeParse(request.params);if(!id.success)return reply.code(400).send({error:'VALIDATION_FAILED'});
    try{return method==='GET'?await inspirations.get(user,id.data.id):await inspirations.remove(user,id.data.id);}
    catch(err){if(err instanceof ShowcaseError)return reply.code(err.status).send({error:err.code});return sendSafeApiError(err,reply,request.log,{status:500,error:'INTERNAL_SERVER_ERROR',logLevel:'error',logMessage:'Craft inspiration access failed'});}
  }});

  app.get('/specialist/readiness',async (request,reply)=>{
    reply.header('cache-control','private, no-store');
    const user=await getAuthUser(request);
    if(!user)return reply.code(401).send({error:'UNAUTHORIZED'});
    if(user.role!=='SPECIALIST')return reply.code(403).send({error:'FORBIDDEN'});
    return readSpecialistReadiness(db,user.userId);
  });

  app.put('/specialist/profile', async (request, reply) => {
    reply.header('cache-control','private, no-store');
    const user = await getAuthUser(request);
    if (!user) return reply.code(401).send({ error: 'UNAUTHORIZED' });
    if (user.role !== 'SPECIALIST') return reply.code(403).send({ error: 'FORBIDDEN' });
    const body = Profile.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: 'VALIDATION_FAILED' });
    const p = body.data;
    const { rows } = await db.query<{ specialist_id: string }>(
      `WITH profile AS (
         INSERT INTO specialist_profiles (user_id, company_name, postal_code, city, latitude, longitude, service_radius_km)
         SELECT $1::uuid,$2,$3,$4,$5,$6,$7 FROM niches WHERE id=$8 AND is_active=TRUE
         ON CONFLICT (user_id) DO UPDATE SET company_name = EXCLUDED.company_name, postal_code = EXCLUDED.postal_code,
           city = EXCLUDED.city, latitude = EXCLUDED.latitude, longitude = EXCLUDED.longitude,
           service_radius_km = EXCLUDED.service_radius_km
         RETURNING id
       ), niche AS (
         INSERT INTO specialist_niches (specialist_id, niche_id, method_summary_de)
         SELECT id, $8::uuid, $9 FROM profile
         ON CONFLICT (specialist_id, niche_id) DO UPDATE SET method_summary_de = EXCLUDED.method_summary_de
         RETURNING id, specialist_id
       )
       SELECT specialist_id FROM niche`,
      [user.userId, p.companyName, p.postalCode, p.city, p.latitude, p.longitude, p.serviceRadiusKm,
        p.nicheId, p.methodSummary]);
    if(!rows[0])return reply.code(404).send({error:'NOT_FOUND'});
    // Legacy reference fields are accepted for older clients but never create a portfolio row.
    return reply.code(200).send({ specialistId: rows[0].specialist_id, readiness:await readSpecialistReadiness(db,user.userId) });
  });
};
