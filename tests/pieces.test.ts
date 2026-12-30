import Fastify from 'fastify';
import { expect, it } from 'vitest';
import { piecesRoutes } from '../src/routes/pieces.js';

const id='ff22eb38-a862-4324-b121-8d75cf8e4519';
it('rejects anonymous access, role violations, invalid images and missing consent before storage',async()=>{
 const app=Fastify();
 let role:'SPECIALIST'|'CUSTOMER'|null=null;
 await app.register(piecesRoutes,{
   db:{query:async()=>{throw new Error('unexpected database access');}},
   getAuthUser:async()=>role?{role,userId:id}:null
 });
 const post=(url:string,payload:object)=>app.inject({method:'POST',url,payload});
 expect((await app.inject('/pieces')).statusCode).toBe(401);
 expect((await app.inject('/pieces/'+id+'/photo')).statusCode).toBe(401);
 role='CUSTOMER';
 expect((await post('/pieces',{})).statusCode).toBe(403);
 expect((await post('/pieces/'+id+'/close',{})).statusCode).toBe(403);
 expect((await post('/pieces/'+id+'/request',{message:'Hallo',consent:false})).statusCode).toBe(400);
 role='SPECIALIST';
 expect((await post('/pieces/'+id+'/request',{message:'Hallo',consent:true})).statusCode).toBe(403);
 expect((await post('/pieces',{category:'Licht',title:'Lampe',details:'Gedrechselt aus Holz',cents:10000,photo:'AAAA'})).statusCode).toBe(400);
 await app.close();
});

it('sends an authenticated private photo with a fixed filename and no-store',async()=>{
 const bytes=Buffer.from('synthetic JPEG bytes');
 const app=Fastify();
 await app.register(piecesRoutes,{
  db:{query:async()=>({rows:[{photo:bytes}],rowCount:1})} as never,
  getAuthUser:async()=>({role:'CUSTOMER',userId:id})
 });
 const response=await app.inject('/pieces/'+id+'/photo');
 expect(response.statusCode).toBe(200);
 expect(response.headers['content-disposition']).toBe('inline; filename="speziell-bild.jpg"');
 expect(response.headers['content-disposition']).not.toMatch(/[\r\n]/);
 expect(response.headers['cache-control']).toBe('private, no-store');
 expect(response.body).toBe(bytes.toString());
 await app.close();
});

it('keeps publication review separate from submissions and buyer data',async()=>{
 const app=Fastify();
 let role:'SPECIALIST'|'CUSTOMER'|'ADMIN'='CUSTOMER';
 await app.register(piecesRoutes,{
   db:{query:async()=>{throw new Error('forbidden operation reached storage');}},
   getAuthUser:async()=>({role,userId:id})
 });
 const action=(action:string)=>app.inject({method:'POST',url:'/pieces/'+id+'/visibility',payload:{action}});
 expect((await action('submit')).statusCode).toBe(403);
 role='SPECIALIST';
 expect((await action('approve')).statusCode).toBe(403);
 expect((await action('approved')).statusCode).toBe(400);
 expect((await app.inject({method:'POST',url:'/pieces/'+id+'/withdraw'})).statusCode).toBe(403);
 role='ADMIN';
 expect((await action('submit')).statusCode).toBe(403);
 await app.close();
});

it('does not expose the gallery or its photos when the launch gate is closed',async()=>{
 const original=process.env.PUBLIC_SIGNUP_APPROVED;
 try{
  delete process.env.PUBLIC_SIGNUP_APPROVED;
  const app=Fastify();
  await app.register(piecesRoutes,{
   db:{query:async()=>{throw new Error('closed gallery reached storage');}},
   getAuthUser:async()=>null
  });
  for(const path of ['/discover','/discover/'+id+'/photo']){
   const response=await app.inject(path);
   expect(response.statusCode).toBe(404);
   expect(response.headers['cache-control']).toContain('no-store');
  }
  await app.close();
 }finally{
  if(original!==undefined)process.env.PUBLIC_SIGNUP_APPROVED=original;
 }
});

it('rejects invented ownership, coordinates out of range and invalid ratings',async()=>{
 const app=Fastify();
 let role:'SPECIALIST'|'CUSTOMER'|null=null;
 await app.register(piecesRoutes,{
  db:{query:async()=>{throw new Error('unexpected database access');}},
  getAuthUser:async()=>role?{role,userId:id}:null
 });
 const favorite=(payload:object)=>app.inject({method:'PUT',url:'/pieces/'+id+'/favorite',payload});
 const review=(payload:object)=>app.inject({method:'POST',url:'/inquiries/'+id+'/review',payload});
 expect((await favorite({saved:true})).statusCode).toBe(401);
 role='SPECIALIST';
 expect((await review({rating:4})).statusCode).toBe(403);
 role='CUSTOMER';
 expect((await favorite({saved:true,account:id})).statusCode).toBe(400);
 for(const payload of [{rating:0},{rating:6},{rating:2.5},{rating:5,specialistId:id}]){
   expect((await review(payload)).statusCode).toBe(400);
 }
 expect((await app.inject({method:'POST',url:'/pieces/nearby',payload:{lat:91,lon:13}})).statusCode).toBe(400);
 await app.close();
});
