import type {FastifyPluginAsync,FastifyReply,FastifyRequest} from 'fastify';
import {z} from 'zod';
import type {StudioRouteOptions} from './studio.js';
import {CraftCollectionService} from '../craft/collections.js';
import {CraftService,categories} from '../craft/service.js';
import {CraftProfileService} from '../craft/profiles.js';
import {CraftFavoritesService} from '../craft/favorites.js';
import {CraftModerationService,denialReasons} from '../craft/moderation.js';
import {MAX_INPUT} from '../craft/media.js';
import type {Actor} from '../marketplace/marketplaceService.js';
import {ShowcaseError} from '../showcase/showcaseService.js';
import {sendSafeApiError} from '../db/apiError.js';
import {createRateLimiter} from '../marketplace/rateLimiter.js';
import {safeText} from '../text/safeText.js';
import {contentDispositionForMedia} from '../http/contentDisposition.js';
const ById=z.object({id:z.string().uuid()}).strict();
const Category=z.enum(categories);
const List=z.object({scope:z.enum(['feed','own','review']).default('feed'),category:Category.optional(),q:safeText(0,100).optional(),limit:z.string().regex(/^(?:[1-9]|1[0-9]|2[0-4])$/).transform(Number).optional(),cursor:z.string().min(1).max(350).optional(),specialist:z.string().uuid().optional()}).strict();
const CollectionCreate=z.object({title:safeText(3,100),description:safeText(15,1200,true),cardIds:z.array(z.string().uuid()).min(2).max(6).refine(v=>new Set(v).size===v.length),rights:z.literal(true)}).strict();
const Revision=z.number().int().positive().max(2147483647);
const QueryRevision=z.string().regex(/^[1-9][0-9]{0,9}$/).transform(Number).pipe(Revision);
const details={category:Category,title:safeText(3,100),description:safeText(15,1200,true),materials:safeText(0,200,true).optional(),technique:safeText(0,240,true).optional(),applications:safeText(0,320,true).optional(),rights:z.literal(true)};
const Create=z.object({...details,mime:z.enum(['image/jpeg','video/mp4']),base64:z.string().max(Math.ceil(MAX_INPUT / 3)*4)}).strict();
const Edit=z.object({...details,revision:Revision,moderationRevision:Revision}).strict();
const Reason=z.enum(['reviewed',...denialReasons]);
const CollectionReview=z.object({approved:z.boolean(),revision:Revision,reason:Reason}).strict();
const CardReview=CollectionReview.extend({moderationRevision:Revision}).strict();
function sendAndHoldUntilComplete(reply:FastifyReply,send:()=>void):Promise<void>{
  return new Promise((resolve,reject)=>{
    let settled=false;
    const cleanup=()=>{reply.raw.off('finish',finished);reply.raw.off('close',finished);reply.raw.off('error',failed);};
    const finished=()=>{if(settled)return;settled=true;cleanup();resolve();};
    const failed=(error:Error)=>{if(settled)return;settled=true;cleanup();reject(error);};
    reply.raw.once('finish',finished);reply.raw.once('close',finished);reply.raw.once('error',failed);
    try{send();}catch(error){failed(error instanceof Error?error:new Error('CRAFT_MEDIA_RESPONSE_FAILED'));}
  });
}
export const craftRoutes:FastifyPluginAsync<StudioRouteOptions>=async(app,opts)=>{
  const service=new CraftService(opts.db), collections=new CraftCollectionService(opts.db), profiles=new CraftProfileService(opts.db), favorites=new CraftFavoritesService(opts.db), moderation=new CraftModerationService(opts.db), read=createRateLimiter(120,60000), write=createRateLimiter(10,60000);
  const parse=<T>(schema:z.ZodType<T>,val:unknown):T=>{const r=schema.safeParse(val);if(!r.success)throw new ShowcaseError(400,'VALIDATION_FAILED');return r.data;};
  const actor=async(req:FastifyRequest,writeAction=false)=>{const a=await opts.getAuthUser(req);if(!a)throw new ShowcaseError(401,'UNAUTHORIZED');if(!(writeAction?write:read)(a.userId))throw new ShowcaseError(429,'RATE_LIMITED');return a;};
  const authenticated=new WeakMap<FastifyRequest,Actor>();
  app.addHook('onRequest',async(req,reply)=>{reply.header('cache-control','private, no-store');authenticated.set(req,await actor(req,req.method!=='GET'&&req.method!=='HEAD'));});
  const current=(req:FastifyRequest)=>{const a=authenticated.get(req);if(!a)throw new ShowcaseError(401,'UNAUTHORIZED');return a;};
  app.setErrorHandler((err,req,reply)=>{
    if(err instanceof ShowcaseError)return reply.code(err.status).send({error:err.code});
    // Never log media bytes or user-entered descriptions.
    return sendSafeApiError(err,reply,req.log,{status:500,error:'INTERNAL_SERVER_ERROR',logLevel:'error',logMessage:'Craft gallery error'});
  });
  app.get('/craft/history',async(req)=>moderation.recent(current(req),parse(z.object({scope:z.enum(['own','review']).default('own')}).strict(),req.query).scope));
  app.get('/craft/favorites',async(req)=>favorites.list(current(req),parse(z.object({view:z.enum(['ids','cards']).default('cards')}).strict(),req.query).view));
  app.put('/craft/favorites/:id',async(req)=>favorites.set(current(req),parse(ById,req.params).id,parse(z.object({saved:z.boolean()}).strict(),req.body).saved));
  app.get('/craft/specialists/:id',async(req)=>profiles.get(current(req),parse(ById,req.params).id));
  app.get('/craft/collections',async(req)=>{const a=current(req),{scope,...q}=parse(List,req.query);return collections.list(a,scope,q);});
  app.post('/craft/collections',async(req,reply)=>reply.code(201).send(await collections.create(current(req),parse(CollectionCreate,req.body))));
  app.post('/craft/collections/:id/review',async(req)=>{const review=parse(CollectionReview,req.body);return collections.review(current(req),parse(ById,req.params).id,review.approved,review.revision,review.reason);});
  app.post('/craft/collections/:id/withdraw',async(req)=>collections.withdraw(current(req),parse(ById,req.params).id,parse(z.object({revision:Revision}).strict(),req.body).revision));
  app.get('/craft/collections/:id/history',async(req)=>moderation.history(current(req),'collection',parse(ById,req.params).id));
  app.delete('/craft/collections/:id',async(req)=>collections.remove(current(req),parse(ById,req.params).id));
  app.get('/craft/cards',async(req)=>{const a=current(req),{scope,...q}=parse(List,req.query);return service.list(a,scope,q);});
  app.post('/craft/cards',{bodyLimit:Math.ceil(MAX_INPUT/3)*4+10000},async(req,reply)=>reply.code(201).send(await service.create(current(req),parse(Create,req.body))));
  app.get('/craft/cards/:id/media',{exposeHeadRoute:false},async(req,reply)=>{const query=parse(z.object({revision:QueryRevision}).strict(),req.query);const id=parse(ById,req.params).id;await service.media(current(req),id,query.revision,async file=>{const disposition=contentDispositionForMedia(file.mime);await sendAndHoldUntilComplete(reply,()=>{reply.type(file.mime).header('x-content-type-options','nosniff').header('content-security-policy',"default-src 'none'; sandbox").header('content-disposition',disposition).send(file.data);});});return reply;});
  app.head('/craft/cards/:id/media',async(req,reply)=>{const query=parse(z.object({revision:QueryRevision}).strict(),req.query);await service.mediaAccess(current(req),parse(ById,req.params).id,query.revision,()=>sendAndHoldUntilComplete(reply,()=>{reply.code(204).send();}));return reply;});
  app.put('/craft/cards/:id',async(req)=>service.edit(current(req),parse(ById,req.params).id,parse(Edit,req.body)));
  app.post('/craft/cards/:id/review',async(req)=>{const review=parse(CardReview,req.body);return service.review(current(req),parse(ById,req.params).id,review.approved,review.revision,review.moderationRevision,review.reason);});
  app.post('/craft/cards/:id/withdraw',async(req)=>service.withdraw(current(req),parse(ById,req.params).id,parse(z.object({moderationRevision:Revision}).strict(),req.body).moderationRevision));
  app.get('/craft/cards/:id/history',async(req)=>moderation.history(current(req),'card',parse(ById,req.params).id));
  app.delete('/craft/cards/:id',async(req)=>service.remove(current(req),parse(ById,req.params).id));
};
