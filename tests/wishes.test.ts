import Fastify from 'fastify';
import { expect,it } from 'vitest';
import { wishesRoutes } from '../src/routes/wishes.js';
import type { Actor } from '../src/marketplace/marketplaceService.js';

const id='ff22eb38-a862-4324-b121-8d75cf8e4519';
const wish={title:'Esstisch nach Maß',region:'Berlin',budget:900,description:'Ein großer Tisch aus Eiche für unsere Küche.',consent:true};

it('enforces authorship, review roles, explicit consent and contact filters before persistence',async()=>{
 const app=Fastify();
 let role:Actor['role']|null=null;
 await app.register(wishesRoutes,{
  db:{query:async()=>{throw new Error('unexpected database access');}},
  getAuthUser:async()=>role?{role,userId:id}:null
 });
 const post=(path:string,payload:object)=>app.inject({method:'POST',url:'/wishes'+path,payload});
 expect((await post('',wish)).statusCode).toBe(403);
 role='CUSTOMER';
 for(const overrides of [{consent:false},{budget:-1},{customer:id},{description:'Ich suche einen Tisch. Mail bitte an ich@example.org'},{region:'0176 12345678'}]){
  expect((await post('',{...wish,...overrides})).statusCode).toBe(400);
 }
 expect((await post('/'+id+'/review',{approve:true})).statusCode).toBe(403);
 expect((await post('/'+id+'/respond',{message:'Hallo',consent:true})).statusCode).toBe(403);
 role='SPECIALIST';
 expect((await post('',wish)).statusCode).toBe(403);
 expect((await post('/'+id+'/respond',{message:'Hallo',consent:false})).statusCode).toBe(400);
 role='ADMIN';
 expect((await app.inject({method:'DELETE',url:'/wishes/'+id})).statusCode).toBe(403);
 await app.close();
});

it('keeps guest access closed without operator approval',async()=>{
 const original=process.env.PUBLIC_SIGNUP_APPROVED;
 try{
  delete process.env.PUBLIC_SIGNUP_APPROVED;
  const app=Fastify();
  await app.register(wishesRoutes,{db:{query:async()=>{throw new Error('unexpected read');}},getAuthUser:async()=>null});
  const result=await app.inject('/wishes');
  expect(result.statusCode).toBe(404);
  expect(result.headers['cache-control']).toContain('no-store');
  await app.close();
 }finally{if(original!==undefined)process.env.PUBLIC_SIGNUP_APPROVED=original;}
});
