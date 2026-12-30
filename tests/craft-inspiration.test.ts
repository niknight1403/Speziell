import {describe,it,expect,vi} from 'vitest';
import {CraftInspirationService} from '../src/craft/inspiration.js';
const user='11111111-1111-4111-8111-111111111111',card='22222222-2222-4222-8222-222222222222',niche='33333333-3333-4333-8333-333333333333';
const source={cardId:card,revision:1,moderationRevision:1,clientRequestId:user,intent:'Synthetic source intent with enough text.',confirmed:true as const};
describe('craft inquiry provenance',()=>{
  it('fails closed without an atomic transaction or customer role',async()=>{
    const db={query:vi.fn(async()=>({rows:[],rowCount:0}))};const service=new CraftInspirationService(db);
    await expect(service.create({userId:user,role:'SPECIALIST'},niche,source)).rejects.toMatchObject({status:403,code:'FORBIDDEN'});
    await expect(service.create({userId:user,role:'CUSTOMER'},niche,{...source,intent:'x'})).rejects.toMatchObject({status:400});
    await expect(service.create({userId:user,role:'CUSTOMER'},niche,{...source,moderationRevision:0})).rejects.toMatchObject({status:400});
    await expect(service.create({userId:user,role:'CUSTOMER'},niche,source)).rejects.toMatchObject({status:503,code:'CRAFT_INSPIRATION_UNAVAILABLE'});
    expect(db.query).not.toHaveBeenCalled();
  });
  it('persists the exact review snapshot with the atomic source',async()=>{
    const calls=[];
    const tx={query:vi.fn(async(sql,values)=>{
      calls.push([sql,values]);
      if(sql.includes('FROM inquiry_craft_origins o JOIN inquiries'))return {rows:[],rowCount:0};
      if(sql.includes('SELECT category FROM craft_cards'))return {rows:[{category:'led-licht'}],rowCount:1};
      if(sql.includes('INSERT INTO inquiries'))return {rows:[{id:niche}],rowCount:1};
      return {rows:[],rowCount:1};
    })};
    const db={query:vi.fn(),transaction:vi.fn(async work=>work(tx))};
    const result=await new CraftInspirationService(db).create({userId:user,role:'CUSTOMER'},niche,{...source,moderationRevision:7});
    expect(result).toEqual({inquiryId:niche,replayed:false});
    expect(calls.some(([sql,values])=>sql.includes('moderation_revision=$3')&&values[2]===7)).toBe(true);
    const insert=calls.find(([sql])=>sql.includes('INSERT INTO inquiry_craft_origins'));
    expect(insert?.[0]).toContain('source_moderation_revision');
    expect(insert?.[1]).toContain(7);
  });
  it('keeps a snapshotless legacy origin unavailable',async()=>{
    const db={query:vi.fn(async()=>({rows:[{has_origin:true,source_revision:1,source_category:'led-licht',source_intent:'Private synthetic intent.',current_title:null}],rowCount:1}))};
    const result=await new CraftInspirationService(db).get({userId:user,role:'CUSTOMER'},niche);
    expect(result.inspiration).toMatchObject({available:false,title:null});
    expect(String(db.query.mock.calls[0][0])).toContain('c.moderation_revision=o.source_moderation_revision');
  });
});
