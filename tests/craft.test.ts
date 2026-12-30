import {describe,it,expect,vi} from 'vitest';
import Fastify from 'fastify';
import {decodeMedia,cleanCraftMedia} from '../src/craft/media.js';
import {craftRoutes} from '../src/routes/craft.js';
import {execFileSync} from 'node:child_process';
import {chmod,mkdir,mkdtemp,readdir,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const user='11111111-1111-4111-8111-111111111111';
const card='22222222-2222-4222-8222-222222222222';
async function withFakeVideoTools(probe:string,ffmpeg:string|undefined,run:(scratch:string)=>Promise<void>){
  const root=await mkdtemp(join(tmpdir(),'craft-s85-tools-')),bin=join(root,'bin'),scratch=join(root,'scratch');
  await mkdir(bin);await mkdir(scratch);
  const oldPath=process.env.PATH,oldTmp=process.env.TMPDIR;
  try{
    const probePath=join(bin,'ffprobe');await writeFile(probePath,`#!/bin/sh\nprintf '%s\\n' '${probe}'\n`);await chmod(probePath,0o700);
    if(ffmpeg!==undefined){const ffmpegPath=join(bin,'ffmpeg');await writeFile(ffmpegPath,`#!/bin/sh\n${ffmpeg}\n`);await chmod(ffmpegPath,0o700);}
    process.env.PATH=`${bin}:${oldPath??''}`;process.env.TMPDIR=scratch;
    await run(scratch);
  }finally{
    if(oldPath===undefined)delete process.env.PATH;else process.env.PATH=oldPath;
    if(oldTmp===undefined)delete process.env.TMPDIR;else process.env.TMPDIR=oldTmp;
    await rm(root,{recursive:true,force:true});
  }
}
describe('Meisterstücke',()=>{
  it('rejects invalid and noncanonical binary uploads',async()=>{
    expect(decodeMedia('YQ==')).toEqual(Buffer.from('a'));
    for(const text of ['YQ','YQ=','YR==','data:foo','Y Q==','', 'A'.repeat(5_600_000)])expect(()=>decodeMedia(text)).toThrow('CRAFT_INVALID_MEDIA');
    await expect(cleanCraftMedia(Buffer.from('fake mp4'),'video/mp4')).rejects.toMatchObject({code:'CRAFT_INVALID_MEDIA'});
  });
  it('uses a genuine ffmpeg decode, removes audio and metadata, rejects overlong clips',async()=>{
    const dir=await mkdtemp(join(tmpdir(),'craft-test-'));
    try{
      const source=join(dir,'source.mp4'),over=join(dir,'long.mp4'),output=join(dir,'output.mp4');
      // Entirely synthetic moving color bars and silent PCM; no external media.
      execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=size=128x96:rate=12','-f','lavfi','-i','anullsrc=r=8000:cl=mono','-t','1','-c:v','libx264','-threads','1','-c:a','aac','-metadata','comment=PRIVATE_FIXTURE_GPS',source],{timeout:10000});
      const clean=await cleanCraftMedia(await readFile(source),'video/mp4');
      await writeFile(output,clean);
      const details=JSON.parse(execFileSync('ffprobe',['-v','error','-show_streams','-show_format','-of','json',output],{encoding:'utf8'}));
      expect(details.streams).toHaveLength(1);expect(details.streams[0].codec_name).toBe('h264');expect(Number(details.format.duration)).toBeGreaterThan(0);
      expect(clean.includes('PRIVATE_FIXTURE_GPS')).toBe(false);
      execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=size=64x64:rate=12','-t','13','-c:v','libx264','-threads','1',over],{timeout:10000});
      await expect(cleanCraftMedia(await readFile(over),'video/mp4')).rejects.toMatchObject({code:'CRAFT_INVALID_MEDIA'});
    }finally{await rm(dir,{recursive:true,force:true});}
  },40000);
  it('rejects an unavailable video codec, removes its temp directory and creates no card',async()=>{
    const probe=JSON.stringify({streams:[{codec_type:'video',codec_name:'vp9',width:32,height:24,avg_frame_rate:'24/1'}],format:{duration:'1'}});
    await withFakeVideoTools(probe,undefined,async scratch=>{
      const input=Buffer.from('0000ftypisom0000'),db={query:vi.fn(async(sql:string)=>({rows:sql.includes('FROM specialist_profiles')?[{id:card}]:sql.includes('COALESCE(sum')?[{own:0,total:0,count:0,all_count:0}]:[],rowCount:1}))};
      const app=Fastify();await app.register(craftRoutes,{db,getAuthUser:async()=>({userId:user,role:'SPECIALIST'})});
      const response=await app.inject({method:'POST',url:'/craft/cards',payload:{category:'led-licht',title:'Synthetic sample',description:'A purely synthetic controlled sample for media testing.',rights:true,mime:'video/mp4',base64:input.toString('base64')}});
      expect(response.statusCode).toBe(400);expect(response.json()).toEqual({error:'CRAFT_INVALID_MEDIA'});
      expect(db.query.mock.calls.some(([sql])=>String(sql).includes('INSERT INTO craft_cards'))).toBe(false);
      expect(await readdir(scratch)).toEqual([]);await app.close();
    });
  });
  it('cleans temporary media after the transcoder process aborts and releases its worker lock',async()=>{
    const probe=JSON.stringify({streams:[{codec_type:'video',codec_name:'h264',width:32,height:24,avg_frame_rate:'24/1'}],format:{duration:'1'}});
    await withFakeVideoTools(probe,'kill -TERM $$',async scratch=>{
      const input=Buffer.from('0000ftypisom0000');
      await expect(cleanCraftMedia(input,'video/mp4')).rejects.toMatchObject({code:'CRAFT_INVALID_MEDIA'});
      expect(await readdir(scratch)).toEqual([]);
      await expect(cleanCraftMedia(input,'video/mp4')).rejects.toMatchObject({code:'CRAFT_INVALID_MEDIA'});
      expect(await readdir(scratch)).toEqual([]);
    });
  });
  it('authenticates private favorite views and rejects client-supplied account IDs',async()=>{
    const db={query:vi.fn(async()=>({rows:[],rowCount:0}))};
    let authenticated=false;
    const app=Fastify();await app.register(craftRoutes,{db,getAuthUser:async()=>authenticated?{userId:user,role:'CUSTOMER'}:null});
    expect((await app.inject({url:'/craft/favorites?view=ids'})).statusCode).toBe(401);
    expect((await app.inject({method:'PUT',url:'/craft/favorites/'+card,payload:{saved:true}})).statusCode).toBe(401);
    expect(db.query).not.toHaveBeenCalled();authenticated=true;
    expect((await app.inject({method:'PUT',url:'/craft/favorites/'+card,payload:{saved:true,user_id:user}})).statusCode).toBe(400);
    expect(db.query).not.toHaveBeenCalled();
    const ids=await app.inject({url:'/craft/favorites?view=ids'});expect(ids.json()).toEqual({ids:[]});expect(ids.headers['cache-control']).toBe('private, no-store');
    expect(db.query).toHaveBeenCalledWith(expect.stringContaining('f.user_id=$1'),[user]);
    await app.close();
  });
  it('rejects unknown history scopes and missing or untrusted moderation tokens',async()=>{
    const db={query:vi.fn(async()=>({rows:[],rowCount:0}))};
    let role:'ADMIN'|'CUSTOMER'|'SPECIALIST'='CUSTOMER';
    const app=Fastify();await app.register(craftRoutes,{db,getAuthUser:async()=>({userId:user,role})});
    expect((await app.inject({url:'/craft/history'})).statusCode).toBe(403);
    expect((await app.inject({url:'/craft/cards/'+card+'/history'})).statusCode).toBe(403);
    role='SPECIALIST';
    expect((await app.inject({url:'/craft/history?scope=review'})).statusCode).toBe(403);
    expect((await app.inject({method:'POST',url:'/craft/cards/'+card+'/withdraw',payload:{moderationRevision:1,userId:user}})).statusCode).toBe(400);
    role='ADMIN';
    expect((await app.inject({method:'POST',url:'/craft/cards/'+card+'/review',payload:{approved:true,revision:1,reason:'reviewed'}})).statusCode).toBe(400);
    expect((await app.inject({method:'POST',url:'/craft/collections/'+card+'/review',payload:{approved:true,revision:1,reason:'privacy'}})).statusCode).toBe(400);
    expect((await app.inject({method:'POST',url:'/craft/collections/'+card+'/review',payload:{approved:false,revision:1,reason:'unbounded personal text'}})).statusCode).toBe(400);
    expect(db.query).not.toHaveBeenCalled();await app.close();
  });
  it('revalidates exact media revisions without selecting media bytes and uses private read limits',async()=>{
    const db={query:vi.fn(async(_sql:string,_params?:unknown[])=>({rows:[{ok:1}],rowCount:1}))};
    let allowed=false;
    const app=Fastify();await app.register(craftRoutes,{db,getAuthUser:async()=>allowed?{userId:user,role:'CUSTOMER'}:null});
    const path='/craft/cards/'+card+'/media';
    expect((await app.inject({method:'HEAD',url:path+'?revision=1'})).statusCode).toBe(401);
    allowed=true;
    for(const method of ['GET','HEAD'] as const)for(const query of ['', '?revision=0','?revision=1.5','?revision=2147483648','?revision=1&extra=x'])expect((await app.inject({method,url:path+query})).statusCode).toBe(400);
    expect(db.query).not.toHaveBeenCalled();
    for(let i=0;i<12;i++){
      const res=await app.inject({method:'HEAD',url:path+'?revision=2'});
      expect(res.statusCode).toBe(204);expect(res.body).toBe('');expect(res.headers['cache-control']).toBe('private, no-store');
    }
    expect(db.query).toHaveBeenLastCalledWith(expect.stringContaining('SELECT 1 FROM craft_cards'),[user,card,false,2]);
    expect(String(db.query.mock.calls.at(-1)?.[0])).toContain('FOR SHARE OF c');
    expect(db.query.mock.calls.every(([sql])=>!String(sql).includes('c.data'))).toBe(true);
    await app.close();
  });
  it('sends private media with a fixed filename and no-store',async()=>{
    const bytes=Buffer.from('synthetic video');
    const db={query:vi.fn(async()=>({rows:[{mime:'video/mp4',data:bytes}],rowCount:1}))};
    const app=Fastify();await app.register(craftRoutes,{db,getAuthUser:async()=>({userId:user,role:'CUSTOMER'})});
    const response=await app.inject('/craft/cards/'+card+'/media?revision=1');
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-disposition']).toBe('inline; filename="speziell-video.mp4"');
    expect(response.headers['content-disposition']).not.toMatch(/[\r\n]/);
    expect(response.headers['cache-control']).toBe('private, no-store');
    expect(response.body).toBe(bytes.toString());
    await app.close();
  });
  it('authenticates before accepting uploads and protects reviews',async()=>{
    const db={query:vi.fn(async()=>({rows:[],rowCount:0}))};
    let role: 'CUSTOMER'|'SPECIALIST'|'ADMIN'|null=null;
    const app=Fastify();await app.register(craftRoutes,{db,getAuthUser:async()=>role?{userId:user,role}:null});
    const missing=await app.inject({url:'/craft/cards'});expect(missing.statusCode).toBe(401);expect(missing.headers['cache-control']).toBe('private, no-store');
    expect((await app.inject({method:'POST',url:'/craft/cards',payload:{}})).statusCode).toBe(401);
    role='CUSTOMER';expect((await app.inject({url:'/craft/cards?scope=review'})).statusCode).toBe(403);
    expect((await app.inject({method:'POST',url:'/craft/cards/'+card+'/review',payload:{approved:true,revision:1,moderationRevision:1,reason:'reviewed'}})).statusCode).toBe(403);
    expect((await app.inject({method:'PUT',url:'/craft/cards/'+card,payload:{category:'led-licht',title:'Test title',description:'Synthetic controlled sample',rights:true,revision:1,moderationRevision:1}})).statusCode).toBe(403);
    role='ADMIN';expect((await app.inject({method:'POST',url:'/craft/cards/'+card+'/review',payload:{approved:true}})).statusCode).toBe(400);role='CUSTOMER';
    expect((await app.inject({method:'POST',url:'/craft/cards',payload:{category:'led-licht',title:'Test title',description:'Synthetic controlled sample',mime:'image/jpeg',base64:'YQ==',rights:true}})).statusCode).toBe(403);
    expect((await app.inject({url:'/craft/cards/'+card+'/media?revision=1'})).statusCode).toBe(404);
    expect((await app.inject({url:'/craft/cards?scope=feed'})).statusCode).toBe(200);
    await app.close();
  });
});
