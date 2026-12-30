import {describe,it,expect,vi} from 'vitest';
import {CraftInspirationService} from '../src/craft/inspiration.js';
const user='11111111-1111-4111-8111-111111111111',card='22222222-2222-4222-8222-222222222222',niche='33333333-3333-4333-8333-333333333333';
const source={cardId:card,revision:1,clientRequestId:user,intent:'Synthetic source intent with enough text.',confirmed:true as const};
describe('craft inquiry provenance',()=>{
  it('fails closed without an atomic transaction or customer role',async()=>{
    const db={query:vi.fn(async()=>({rows:[],rowCount:0}))};const service=new CraftInspirationService(db);
    await expect(service.create({userId:user,role:'SPECIALIST'},niche,source)).rejects.toMatchObject({status:403,code:'FORBIDDEN'});
    await expect(service.create({userId:user,role:'CUSTOMER'},niche,{...source,intent:'x'})).rejects.toMatchObject({status:400});
    await expect(service.create({userId:user,role:'CUSTOMER'},niche,source)).rejects.toMatchObject({status:503,code:'CRAFT_INSPIRATION_UNAVAILABLE'});
    expect(db.query).not.toHaveBeenCalled();
  });
});
