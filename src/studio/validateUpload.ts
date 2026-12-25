import { Worker } from 'node:worker_threads';
import type { checkFile } from './fileCheck.js';
type Checked=ReturnType<typeof checkFile>;
let running=0;
/** Two local decode workers max; timeout and memory limits prevent an upload stalling the API. */
export async function validateUpload(input:Buffer):Promise<Checked>{
  if(input.length<1||input.length>5*1024*1024)return null;
  if(running>=2){const {ShowcaseError}=await import('../showcase/showcaseService.js');throw new ShowcaseError(503,'FILE_BUSY');}
  running++;
  let worker:Worker|undefined;
  try{
    worker=new Worker(new URL('./fileValidationWorker.js',import.meta.url),{workerData:input,resourceLimits:{maxOldGenerationSizeMb:96,maxYoungGenerationSizeMb:16}});
    return await new Promise<Checked>(resolve=>{
      let done=false;
      const finish=(value:Checked)=>{
        if(done)return;done=true;clearTimeout(timer);resolve(value);
      };
      const timer=setTimeout(()=>finish(null),5000);
      worker!.once('message',value=>finish(value?{...value,data:Buffer.from(value.data)}:null));
      worker!.once('error',()=>finish(null));
      worker!.once('exit',()=>finish(null));
    });
  }catch{return null;}
  finally{if(worker)await worker.terminate().catch(()=>{});running--;}
}
