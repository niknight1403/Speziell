import {describe,it,expect,vi} from 'vitest';
import Fastify from 'fastify';
import {unikateRoutes} from '../src/routes/unikate.js';
import {normalizeDraft,createDraftSchema,UnikateDraftService} from '../src/unikate/drafts.js';
import {catalogPage} from '../src/unikate/catalog.js';
const owner='11111111-1111-4111-8111-111111111111';
const reqId='22222222-2222-4222-8222-222222222222';
const draft={category:'tische',title:'Eigener Tisch',description:'Rein synthetische Testbeschreibung, Kontakt test@example.invalid.',materials:'Holz',dimensions:{widthMm:1200,heightMm:750,depthMm:600},priceCents:12990,pieceKind:'unique',quantityTotal:1,quantityAvailable:1,pickup:true,shipping:false,rights:true} as const;
describe('private Unikate owner drafts',()=>{
  it('uses exact integer units and amounts, bounded series and explicit rights',()=>{
    expect(normalizeDraft(draft).description).toContain('[Kontakt verborgen]');
    expect(normalizeDraft(draft).description).not.toContain('example.invalid');
    for(const input of [{...draft,priceCents:12.9},{...draft,quantityTotal:2},{...draft,pieceKind:'series',quantityTotal:1},{...draft,quantityAvailable:2},{...draft,pickup:false},{...draft,dimensions:{widthMm:1,heightMm:2}},{...draft,rights:false},{...draft,ownerUserId:owner}]){
      expect(()=>normalizeDraft(input as any)).toThrow('VALIDATION_FAILED');
    }
    expect(createDraftSchema.safeParse({...draft,clientRequestId:reqId,state:'approved'}).success).toBe(false);
  });
  it('requires authentication before parsing and does not expose a feed or permit ownership changes',async()=>{
    const db={query:vi.fn(async(_sql:string,_params?:unknown[])=>({rows:[],rowCount:0}))};
    let role:'CUSTOMER'|'SPECIALIST'|'ADMIN'|null=null;
    const app=Fastify();await app.register(unikateRoutes,{db,getAuthUser:async()=>role?{userId:owner,role}:null});
    const path='/unikate/listings';
    const blocked=await app.inject({url:path});expect(blocked.statusCode).toBe(401);expect(blocked.headers['cache-control']).toBe('private, no-store');
    expect((await app.inject({method:'POST',url:path,payload:{}})).statusCode).toBe(401);
    role='ADMIN';expect((await app.inject(path)).statusCode).toBe(403);
    expect((await app.inject({method:'POST',url:path,payload:{...draft,clientRequestId:reqId}})).statusCode).toBe(403);
    role='CUSTOMER';expect((await app.inject(path+'?scope=feed')).statusCode).toBe(400);
    expect((await app.inject({method:'POST',url:path,payload:{...draft,clientRequestId:reqId,ownerUserId:owner}})).statusCode).toBe(400);
    expect((await app.inject({method:'DELETE',url:path+'/'+reqId})).statusCode).toBe(400);
    expect(db.query).not.toHaveBeenCalled();
    const res=await app.inject(path);expect(res.statusCode).toBe(200);expect(res.json().drafts).toEqual([]);
    expect(db.query).toHaveBeenCalledWith(expect.stringContaining('WHERE owner_user_id=$1'),[owner,12]);
    expect((await app.inject('/unikate/discover')).statusCode).toBe(404);
    await app.close();
  });
  it('fails closed without a real transactional executor',async()=>{
    const db={query:vi.fn(async()=>({rows:[],rowCount:0}))};
    await expect(new UnikateDraftService(db).create({userId:owner,role:'SPECIALIST'},{...draft,clientRequestId:reqId})).rejects.toMatchObject({status:503,code:'UNIKATE_UNAVAILABLE'});
    expect(db.query).not.toHaveBeenCalled();
  });
});

describe('M02 internal media and approval',()=>{
  it('rejects invalid media/submit/review and unauthorized catalogue bytes before reading the DB',async()=>{
    const db={query:vi.fn(async(_sql:string,_p?:unknown[])=>({rows:[],rowCount:0}))};
    let role:'CUSTOMER'|'ADMIN'|null=null;
    const app=Fastify();await app.register(unikateRoutes,{db,getAuthUser:async()=>role?{userId:owner,role}:null});
    const p='/unikate/listings/'+reqId;
    expect((await app.inject('/unikate/catalog')).statusCode).toBe(401);
    expect((await app.inject({method:'HEAD',url:'/unikate/media/'+reqId+'?revision=1'})).statusCode).toBe(401);
    role='CUSTOMER';
    expect((await app.inject('/unikate/review')).statusCode).toBe(403);
    expect((await app.inject({method:'POST',url:p+'/review',payload:{revision:1,approved:true,reason:'reviewed'}})).statusCode).toBe(403);
    expect((await app.inject({method:'POST',url:p+'/media',payload:{revision:1,rights:true,mime:'application/pdf',base64:'YQ=='}})).statusCode).toBe(400);
    expect((await app.inject({method:'POST',url:p+'/submit',payload:{revision:1,rights:false}})).statusCode).toBe(400);
    role='ADMIN';
    expect((await app.inject({method:'POST',url:p+'/review',payload:{revision:1,approved:true,reason:'privacy'}})).statusCode).toBe(400);
    expect(db.query).not.toHaveBeenCalled();await app.close();
  });
  it('sends private media with a fixed filename and no-store',async()=>{
    const bytes=Buffer.from('synthetic image');
    const db={query:vi.fn(async()=>({rows:[{mime:'image/jpeg',data:bytes}],rowCount:1}))};
    const app=Fastify();await app.register(unikateRoutes,{db,getAuthUser:async()=>({userId:owner,role:'CUSTOMER'})});
    const response=await app.inject('/unikate/media/'+reqId+'?revision=1');
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-disposition']).toBe('inline; filename="speziell-bild.jpg"');
    expect(response.headers['content-disposition']).not.toMatch(/[\r\n]/);
    expect(response.headers['cache-control']).toBe('private, no-store');
    expect(response.body).toBe(bytes.toString());
    await app.close();
  });
});

describe('M03 private discovery and inquiry scope',()=>{
  it('verwirft Unicode-Steuerzeichen im Katalogfilter und erhält harmlose Markup-Zeichen als Suchtext',()=>{
    for(const q of ['Text\u0085','Text\u202e'])expect(()=>catalogPage({q})).toThrow('VALIDATION_FAILED');
    expect(catalogPage({q:'Tisch <b>Text</b>'}).terms).toEqual(['<b>text</b>','tisch']);
  });
  it('round-trips only canonical UTC cursors with full microseconds',()=>{
    const input={q:'S68 Cursor',limit:1},time='2026-12-25T09:00:00.123456Z',filter=catalogPage(input).filter;
    const token=Buffer.from(JSON.stringify([1,time,owner,filter])).toString('base64url');
    expect(catalogPage({...input,cursor:token})).toMatchObject({time,id:owner});
    const legacy=Buffer.from(JSON.stringify([1,'2026-12-25 10:00:00.123456+01',owner,filter])).toString('base64url');
    const wrongFilter=Buffer.from(JSON.stringify([1,time,owner,'0'.repeat(24)])).toString('base64url');
    const invalidId=Buffer.from(JSON.stringify([1,time,'not-a-uuid',filter])).toString('base64url');
    for(const cursor of ['',token+'=',legacy,wrongFilter,invalidId]){
      expect(()=>catalogPage({...input,cursor})).toThrow('UNIKATE_CURSOR_INVALID');
    }
  });
  it('rejects invalid filters, stale/mismatched cursors and contact input without explicit confirmation',async()=>{
    const db={query:vi.fn(async(_sql:string,_p?:unknown[])=>({rows:[],rowCount:0}))};
    let role:'CUSTOMER'|'ADMIN'|null=null;
    const app=Fastify();await app.register(unikateRoutes,{db,getAuthUser:async()=>role?{userId:owner,role}:null});
    expect((await app.inject('/unikate/favorites')).statusCode).toBe(401);
    expect((await app.inject('/unikate/inquiries')).statusCode).toBe(401);
    role='CUSTOMER';
    for(const query of ['?limit=25','?min=20&max=10','?cursor=','?cursor=not-valid','?q=a+b+c+d+e+f+g','?owner_user_id='+owner])expect((await app.inject('/unikate/catalog'+query)).statusCode).toBe(400);
    expect((await app.inject({method:'POST',url:'/unikate/inquiries',payload:{listingId:reqId,revision:1,clientRequestId:reqId,message:'Testanfrage mit mindestens zehn Zeichen.',confirmed:false}})).statusCode).toBe(400);
    expect((await app.inject({method:'PUT',url:'/unikate/inquiries/'+reqId+'/contact',payload:{granted:true,name:'',email:'test@example.invalid',phone:'',confirmed:false}})).statusCode).toBe(400);
    role='ADMIN';expect((await app.inject('/unikate/inquiries')).statusCode).toBe(403);
    expect((await app.inject('/unikate/catalog')).statusCode).toBe(403);
    expect(db.query).not.toHaveBeenCalled();await app.close();
  });
});

describe('M04 safety and moderation',()=>{
  it('requires an exact explicit safety declaration and private role-scoped reports',async()=>{
    const db={query:vi.fn(async(_sql:string,_p?:unknown[])=>({rows:[],rowCount:0}))};
    let role:'CUSTOMER'|'ADMIN'|null=null;const app=Fastify();await app.register(unikateRoutes,{db,getAuthUser:async()=>role?{userId:owner,role}:null});
    expect((await app.inject('/unikate/reports')).statusCode).toBe(401);
    expect((await app.inject('/unikate/history')).statusCode).toBe(401);
    role='CUSTOMER';const path='/unikate/listings/'+reqId+'/submit';
    for(const payload of [{revision:1,rights:true},{revision:1,rights:true,safety:false,sellerKind:'private'},{revision:1,rights:true,safety:true,sellerKind:'certified'}])expect((await app.inject({method:'POST',url:path,payload})).statusCode).toBe(400);
    expect((await app.inject({method:'POST',url:'/unikate/reports',payload:{listingId:reqId,revision:1,reason:'safety',confirmed:false}})).statusCode).toBe(400);
    expect((await app.inject({method:'POST',url:'/unikate/reports',payload:{listingId:reqId,revision:1,reason:'safety',confirmed:true,contact:'example.invalid'}})).statusCode).toBe(400);
    expect((await app.inject({method:'POST',url:'/unikate/reports/'+reqId+'/resolve',payload:{action:'hide'}})).statusCode).toBe(403);
    role='ADMIN';expect((await app.inject('/unikate/history')).statusCode).toBe(403);
    expect((await app.inject({method:'POST',url:'/unikate/reports',payload:{listingId:reqId,revision:1,reason:'safety',confirmed:true}})).statusCode).toBe(403);
    expect(db.query).not.toHaveBeenCalled();await app.close();
  });
});
