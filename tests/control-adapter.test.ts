import {describe,it,expect} from 'vitest';
import {createServer} from 'node:http';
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
  it('rejects bidi controls in a synthetically returned draft from loopback',async()=>{
    const server=createServer((request,response)=>{
      let input='';request.setEncoding('utf8');request.on('data',chunk=>input+=chunk);
      request.on('end',()=>{
        const payload=JSON.parse(input) as {operation:string;nonce:string;capability:string;requestId?:string};
        response.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({
          protocol:'speziell-capability-v1',nonce:payload.nonce,capability:payload.capability,costCents:0,sideEffects:false,privateLocal:true,
          status:payload.operation==='health'?'ready':'draft_ready',operation:'prepare_only',
          ...(payload.operation==='health'?{}:{requestId:payload.requestId,draft:'Entwurf\u202everdreht'}),
        }));
      });
    });
    await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
    const address=server.address();if(!address||typeof address==='string')throw new Error('LOOPBACK_TEST_SERVER_UNAVAILABLE');
    try{
      await expect(prepareWithAdapter('engineering',env({ENDPOINT:`http://127.0.0.1:${address.port}/capability/v1`}),'Synthetische Aufgabe prüfen.','a'.repeat(64)))
        .rejects.toMatchObject({reason:'INVALID_CONTRACT'});
    }finally{
      await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
    }
  });
});
