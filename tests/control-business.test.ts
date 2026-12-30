import {describe,it,expect} from 'vitest';
import {calculateScenario,scenarioSchema,followupCreateSchema,followupActionSchema,followupTemplate} from '../src/control-center/business.js';
const example={activeClients:13,newClients:3,monthlyPriceCents:39900,setupPriceCents:29900,monthlyVariableCents:3000,setupVariableCents:0,fixedMonthlyCents:10000,monthlyMinutesPerClient:240,setupMinutesPerNew:180,availableMinutes:9600,targetContributionCents:500000};
const uuid='00000000-0000-4000-8000-000000000001';
describe('I04 internal business scenarios',()=>{
 it('calculates integer cents, recurring vs one-off, direct costs, work time and target independently',()=>{
  const r=calculateScenario(scenarioSchema.parse(example));
  expect(r).toMatchObject({scope:'scenario_only',recurringCents:518700,setupCents:89700,turnoverCents:608400,costsCents:49000,contributionCents:559400,workMinutes:3660,capacityExceeded:false,recurringContributionCents:469700,requiredRecurringClients:14,requiredRecurringMinutes:3360,requiredRecurringCapacityExceeded:false});
 });
 it('keeps all configured input maxima within safe integer arithmetic and labels the result scenario-only',()=>{
  const r=calculateScenario(scenarioSchema.parse({activeClients:1000,newClients:1000,monthlyPriceCents:100_000_000,setupPriceCents:100_000_000,monthlyVariableCents:100_000_000,setupVariableCents:100_000_000,fixedMonthlyCents:100_000_000,monthlyMinutesPerClient:100_000,setupMinutesPerNew:100_000,availableMinutes:100_000,targetContributionCents:100_000_000}));
  expect(r).toMatchObject({scope:'scenario_only',recurringCents:100_000_000_000,setupCents:100_000_000_000,turnoverCents:200_000_000_000,costsCents:200_100_000_000,contributionCents:-100_000_000,workMinutes:200_000_000,capacityExceeded:true,recurringContributionCents:-100_000_000,requiredRecurringClients:null,requiredRecurringMinutes:null,requiredRecurringCapacityExceeded:null,contributionMarginBps:-5,contributionPerHourCents:-30});
  expect(Object.values(r).filter(value=>typeof value==='number').every(value=>Number.isSafeInteger(value))).toBe(true);
  expect(r).not.toHaveProperty('actualPlatformRevenueCents');
  expect(r).not.toHaveProperty('livePaymentsVerified');
 });
 it('keeps the maximum recurring-client capacity threshold safe and raises its separate capacity warning',()=>{
  const r=calculateScenario(scenarioSchema.parse({...example,activeClients:0,newClients:0,monthlyPriceCents:1,monthlyVariableCents:0,fixedMonthlyCents:100_000_000,targetContributionCents:100_000_000,monthlyMinutesPerClient:100_000,availableMinutes:100_000}));
  expect(r).toMatchObject({scope:'scenario_only',capacityExceeded:false,requiredRecurringClients:200_000_000,requiredRecurringMinutes:20_000_000_000_000,requiredRecurringCapacityExceeded:true});
  expect(Number.isSafeInteger(r.requiredRecurringMinutes)).toBe(true);
 });
 it('never invents break-even clients when contribution per client is nonpositive; reports losses and overcapacity',()=>{
  const r=calculateScenario(scenarioSchema.parse({...example,monthlyVariableCents:50000,availableMinutes:100,newClients:0}));
  expect(r.requiredRecurringClients).toBeNull();
  expect(r.requiredRecurringMinutes).toBeNull();
  expect(r.requiredRecurringCapacityExceeded).toBeNull();
  expect(r.contributionCents).toBeLessThan(0);
  expect(r.capacityExceeded).toBe(true);
  expect(calculateScenario(scenarioSchema.parse({...example,activeClients:0,newClients:0})).contributionPerHourCents).toBeNull();
 });
 it('rejects fractional and over-bound inputs, non-finite values and incoherent assumptions',()=>{
  for(const x of [{...example,newClients:14},{...example,monthlyPriceCents:399.1},{...example,activeClients:1001},{...example,fixedMonthlyCents:-1},{...example,monthlyPriceCents:'39900'},{...example,externalPayment:true}])expect(scenarioSchema.safeParse(x).success).toBe(false);
  for(const key of ['monthlyPriceCents','setupPriceCents','monthlyVariableCents','setupVariableCents','fixedMonthlyCents','targetContributionCents'])expect(scenarioSchema.safeParse({...example,[key]:100_000_001}).success).toBe(false);
  for(const key of ['monthlyMinutesPerClient','setupMinutesPerNew','availableMinutes'])expect(scenarioSchema.safeParse({...example,[key]:100_001}).success).toBe(false);
  for(const key of ['activeClients','newClients'])expect(scenarioSchema.safeParse({...example,[key]:1001}).success).toBe(false);
  for(const value of [NaN,Infinity,Number.MAX_SAFE_INTEGER+1])expect(scenarioSchema.safeParse({...example,monthlyPriceCents:value}).success).toBe(false);
 });
 it('only accepts exact source versions and explicit internal actions; never creates sendable contact details',()=>{
  expect(followupCreateSchema.safeParse({requestId:uuid,inquiryId:uuid,sourceVersion:'a'.repeat(64),confirmed:true}).success).toBe(true);
  expect(followupCreateSchema.safeParse({requestId:uuid,inquiryId:uuid,sourceVersion:'a'.repeat(32),confirmed:true}).success).toBe(false);
  expect(followupActionSchema.safeParse({revision:1,action:'send',confirmed:true}).success).toBe(false);
  expect(followupActionSchema.safeParse({revision:1,action:'review',confirmed:false}).success).toBe(false);
  expect(followupTemplate('QUOTED',true,1)).toContain('keine Freigabe zur Kontaktaufnahme');
 });
});
