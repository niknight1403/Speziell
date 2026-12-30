import {describe,it,expect,vi} from 'vitest';
import Fastify from 'fastify';
import {controlWorkRoutes} from '../src/routes/controlWork.js';
import {createWorkSchema,normalizedBrief,prepareLocal} from '../src/control-center/work.js';
const id='11111111-1111-4111-8111-111111111111';
describe('I02 private task preparation',()=>{
  it('only accepts bounded explicit task types and approved-source-shaped references',()=>{
    const request={requestId:id,capability:'content',brief:'Interne Präsentation prüfen.',source:null,confirmed:true};
    expect(createWorkSchema.safeParse(request).success).toBe(true);
    expect(createWorkSchema.safeParse({...request,confirmed:false}).success).toBe(false);
    expect(createWorkSchema.safeParse({...request,capability:'external_publish'}).success).toBe(false);
    expect(createWorkSchema.safeParse({...request,capability:'build',source:{kind:'unikate',id,revision:1,reviewRevision:null}}).success).toBe(false);
    expect(createWorkSchema.safeParse({...request,source:{kind:'craft',id,revision:1,reviewRevision:null}}).success).toBe(false);
    for(const text of ['Schicke an test@example.invalid','https://synthetic.invalid/secret','token=synthetic-secret','Bearer synthetic-secret-not-real','postgres://user:pass@host/db'])expect(()=>normalizedBrief(text)).toThrow('CONTROL_BRIEF_PRIVATE');
  });
  it('produces honest deterministic local drafts/checklists without claims of execution',()=>{
    const source={id,kind:'unikate' as const,revision:1,review_revision:null,title:'Eigener Tisch',description:'Rein synthetische Beschreibung.',materials:'Eiche',technique:''};
    const draft=prepareLocal('content','Text überprüfen.',source);
    expect(draft.kind).toBe('local_template');expect(draft.text).toContain('Eigener Tisch');expect(draft.text).toContain('keine KI-Ausführung');
    const list=prepareLocal('build','APK-Abnahme prüfen.',null);expect(list.kind).toBe('local_checklist');expect(list.text).toContain('nicht ausgeführte Aufgaben');
  });
  it('denies non-admin, unknown actions and malformed data before DB access',async()=>{
    const db={query:vi.fn(async()=>({rows:[],rowCount:0}))};let role:'CUSTOMER'|'SPECIALIST'|'ADMIN'|null=null;const app=Fastify();await app.register(controlWorkRoutes,{db,getAuthUser:async()=>role?{userId:id,role}:null});
    const path='/studio/control-work';expect((await app.inject(path)).statusCode).toBe(401);
    role='CUSTOMER';expect((await app.inject(path)).statusCode).toBe(403);
    role='SPECIALIST';expect((await app.inject(path+'/sources')).statusCode).toBe(403);
    role='ADMIN';expect((await app.inject(path+'?ownerId='+id)).statusCode).toBe(400);
    expect((await app.inject({method:'POST',url:path+'/'+id+'/action',payload:{revision:1,action:'publish'}})).statusCode).toBe(400);
    expect((await app.inject({method:'POST',url:path,payload:{requestId:id,capability:'content',brief:'token=synthetic-secret',source:null,confirmed:true}})).statusCode).toBe(400);
    expect(db.query).not.toHaveBeenCalled();await app.close();
  });
});
