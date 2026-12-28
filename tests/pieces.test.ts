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
