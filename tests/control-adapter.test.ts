import {describe,it,expect} from 'vitest';
import {adapterAvailable,adapterConfig,prepareWithAdapter} from '../src/control-center/adapter.js';
const p='SPEZIELL_CAPABILITY_ENGINEERING_';
const env=(changes:Record<string,string>)=>Object.fromEntries(Object.entries({ENABLED:'true',ENDPOINT:'http://127.0.0.1:31001/capability/v1',TOKEN:'synthetic-local-test-token',COST_POLICY:'strict-free',LOCAL_APPROVED:'true',...changes}).map(([k,v])=>[p+k,v]));
describe('I03 local transport authorization',()=>{
  it('requires explicit operator local approval and strict-free declaration',()=>{
    expect(adapterAvailable('engineering',env({}))).toBe(true);
    expect(adapterAvailable('engineering',env({LOCAL_APPROVED:'false'}))).toBe(false);
    expect(adapterAvailable('engineering',env({COST_POLICY:'paid'}))).toBe(false);
    expect(adapterAvailable('engineering',env({ENABLED:'false'}))).toBe(false);
    expect(adapterAvailable('content',env({}))).toBe(false);
  });
  it('accepts only explicit canonical literal IPv4 loopback and exact path, no DNS/SSRF/redirect configuration',()=>{
    for(const endpoint of ['https://example.invalid/x','http://localhost:31001/x','http://127.1:31001/x','http://2130706433:31001/x','http://127.0.0.1:80/x','http://127.0.0.1:31001/x/../y','http://127.0.0.1:31001/%78','http://127.0.0.1:31001/x?next=y','http://127.0.0.1:31001/x#y','http://127.0.0.1:31001/x/','http://user:pass@127.0.0.1:31001/x','http://[::1]:31001/x'])expect(adapterAvailable('engineering',env({ENDPOINT:endpoint})),endpoint).toBe(false);
    expect(adapterConfig('engineering',env({}))).toMatchObject({port:31001,path:'/capability/v1'});
  });
  it('rejects disallowed transport before a request can be made',async()=>{
    await expect(prepareWithAdapter('engineering',env({LOCAL_APPROVED:'false'}),'Synthetische Aufgabe prüfen.','a'.repeat(64))).rejects.toThrow('LOCAL_APPROVAL_REQUIRED');
    await expect(prepareWithAdapter('engineering',env({ENDPOINT:'https://example.invalid/capability/v1'}),'Synthetische Aufgabe prüfen.','a'.repeat(64))).rejects.toThrow('UNSUPPORTED_ENDPOINT');
    await expect(prepareWithAdapter('engineering',env({}),'synthetic-local-test-token als Auftrag','a'.repeat(64))).rejects.toThrow('PRIVATE_RESPONSE');
  });
});
