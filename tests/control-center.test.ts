import {describe,it,expect,vi} from 'vitest';
import Fastify from 'fastify';
import {configuredCapabilities,localCapabilities} from '../src/control-center/registry.js';
import {controlCenterRoutes} from '../src/routes/controlCenter.js';
const owner='11111111-1111-4111-8111-111111111111';
describe('I01 control center',()=>{
  it('distinguishes absent, disabled, blocked and configured but unverified without exposing configuration',()=>{
    const env={SPEZIELL_CAPABILITY_CONTENT_ENABLED:'true',SPEZIELL_CAPABILITY_CONTENT_ENDPOINT:'https://synthetic.invalid/private',SPEZIELL_CAPABILITY_CONTENT_TOKEN:'synthetic-secret-not-real',SPEZIELL_CAPABILITY_CONTENT_COST_POLICY:'strict-free',SPEZIELL_CAPABILITY_ENGINEERING_ENABLED:'false',SPEZIELL_CAPABILITY_BUILD_ENABLED:'true',SPEZIELL_CAPABILITY_ROUTING_ENABLED:'true',SPEZIELL_CAPABILITY_ROUTING_ENDPOINT:'https://synthetic.invalid',SPEZIELL_CAPABILITY_ROUTING_TOKEN:'synthetic-secret-not-real',SPEZIELL_CAPABILITY_ROUTING_COST_POLICY:'paid'};
    const list=configuredCapabilities(env);expect(list.map(x=>[x.id,x.status])).toEqual([['content','configured_unverified'],['engineering','disabled'],['build','blocked'],['routing','blocked'],['revenue','not_configured']]);
    expect(list.every(x=>!x.connectionVerified&&!x.costVerified)).toBe(true);
    expect(JSON.stringify(list)).not.toContain('synthetic.invalid');expect(JSON.stringify(list)).not.toContain('synthetic-secret');
    for(const endpoint of ['http://synthetic.invalid','https://user:pass@synthetic.invalid','https://synthetic.invalid?q=secret','file:///tmp/secret','https://synthetic.invalid/#x'])expect(configuredCapabilities({...env,SPEZIELL_CAPABILITY_CONTENT_ENDPOINT:endpoint})[0].status).toBe('blocked');
    expect(configuredCapabilities({...env,SPEZIELL_CAPABILITY_CONTENT_ENDPOINT:'http://127.0.0.1:1234'})[0].status).toBe('configured_unverified');
    expect(localCapabilities().every(x=>x.scope==='local'&&x.status==='available_local'&&!x.costVerified)).toBe(true);
  });
  it('strictly denies non-admin and invalid queries before reading DB, fails closed without an actual snapshot',async()=>{
    const db={query:vi.fn(async()=>({rows:[],rowCount:0}))};let role:'CUSTOMER'|'SPECIALIST'|'ADMIN'|null=null;
    const app=Fastify();await app.register(controlCenterRoutes,{db,env:{},getAuthUser:async()=>role?{userId:owner,role}:null});
    const path='/studio/control-center';const denied=await app.inject(path);expect(denied.statusCode).toBe(401);expect(denied.headers['cache-control']).toBe('private, no-store');
    for(const r of ['CUSTOMER','SPECIALIST'] as const){role=r;expect((await app.inject(path)).statusCode).toBe(403);}
    role='ADMIN';expect((await app.inject(path+'?ownerId='+owner)).statusCode).toBe(400);expect(db.query).not.toHaveBeenCalled();
    expect((await app.inject(path)).statusCode).toBe(503);expect(db.query).toHaveBeenCalledTimes(1);await app.close();
  });
  it('does not disclose an unexpected database error or substitute a fake zero dashboard',async()=>{
    const db={query:vi.fn(async()=>{throw new Error('synthetic-private-dsn-not-for-output');})};const app=Fastify();await app.register(controlCenterRoutes,{db,env:{},getAuthUser:async()=>({userId:owner,role:'ADMIN'})});
    const r=await app.inject('/studio/control-center');expect(r.statusCode).toBe(503);expect(r.json()).toEqual({error:'CONTROL_CENTER_UNAVAILABLE'});expect(r.headers['cache-control']).toBe('private, no-store');await app.close();
  });
});
