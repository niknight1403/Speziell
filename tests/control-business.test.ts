import {describe,it,expect} from 'vitest';
import {calculateScenario,scenarioSchema,followupCreateSchema,followupActionSchema,followupTemplate} from '../src/control-center/business.js';
const example={activeClients:13,newClients:3,monthlyPriceCents:39900,setupPriceCents:29900,monthlyVariableCents:3000,setupVariableCents:0,fixedMonthlyCents:10000,monthlyMinutesPerClient:240,setupMinutesPerNew:180,availableMinutes:9600,targetContributionCents:500000};
const uuid='00000000-0000-4000-8000-000000000001';
describe('I04 internal business scenarios',()=>{
 it('calculates integer cents, recurring vs one-off, direct costs, work time and target independently',()=>{
  const r=calculateScenario(scenarioSchema.parse(example));expect(r).toMatchObject({scope:'scenario_only',recurringCents:518700,setupCents:89700,turnoverCents:608400,costsCents:49000,contributionCents:559400,workMinutes:3660,capacityExceeded:false,recurringContributionCents:469700,requiredRecurringClients:14,requiredRecurringMinutes:3360});
 });
 it('never invents break-even clients when contribution per client is nonpositive; reports losses and overcapacity',()=>{
  const r=calculateScenario(scenarioSchema.parse({...example,monthlyVariableCents:50000,availableMinutes:100,newClients:0}));expect(r.requiredRecurringClients).toBeNull();expect(r.requiredRecurringMinutes).toBeNull();expect(r.contributionCents).toBeLessThan(0);expect(r.capacityExceeded).toBe(true);
  expect(calculateScenario(scenarioSchema.parse({...example,activeClients:0,newClients:0})).contributionPerHourCents).toBeNull();
 });
 it('rejects fractional, excessive, negative, malformed and incoherent assumptions',()=>{
  for(const x of [{...example,newClients:14},{...example,monthlyPriceCents:399.1},{...example,activeClients:1001},{...example,fixedMonthlyCents:-1},{...example,monthlyPriceCents:'39900'},{...example,externalPayment:true}])expect(scenarioSchema.safeParse(x).success).toBe(false);
 });
 it('only accepts exact source versions and explicit internal actions; never creates sendable contact details',()=>{
  expect(followupCreateSchema.safeParse({requestId:uuid,inquiryId:uuid,sourceVersion:'a'.repeat(64),confirmed:true}).success).toBe(true);
  expect(followupCreateSchema.safeParse({requestId:uuid,inquiryId:uuid,sourceVersion:'a'.repeat(32),confirmed:true}).success).toBe(false);
  expect(followupActionSchema.safeParse({revision:1,action:'send',confirmed:true}).success).toBe(false);
  expect(followupActionSchema.safeParse({revision:1,action:'review',confirmed:false}).success).toBe(false);
  expect(followupTemplate('QUOTED',true,1)).toContain('keine Freigabe zur Kontaktaufnahme');
 });
});
