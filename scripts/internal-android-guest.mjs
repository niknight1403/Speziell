// Start the fresh owned guest only when the real native media stage begins.
// Running the system launcher alongside several minutes of Chrome/PG tests
// produced actual launcher ANRs on constrained shared CI runners.
import {spawn,execFileSync} from 'node:child_process';
import {open,stat} from 'node:fs/promises';
import {join} from 'node:path';
import {check} from './internal-browser.mjs';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const text=(cmd,args,timeout=20000)=>execFileSync(cmd,args,{encoding:'utf8',timeout,stdio:['ignore','pipe','pipe']}).trim();
const devices=()=>text('adb',['devices']).split('\n').slice(1).filter(Boolean);
const avdName='SpeziellMediaTest';
const isOwned=serial=>/^emulator-\d+$/.test(serial)&&text('adb',['-s',serial,'emu','avd','name']).split('\n')[0].trim()===avdName;
async function stopChild(child,serial){
  if(serial){try{if(isOwned(serial)){text('adb',['-s',serial,'emu','kill'],10000);await Promise.race([new Promise(r=>child.once('exit',r)),sleep(2500)]);}}catch{/* exact spawned PID is still checked below */}}
  if(child.exitCode===null&&child.signalCode===null){
    child.kill('SIGTERM');await Promise.race([new Promise(r=>child.once('exit',r)),sleep(4000)]);
  }
  if(child.exitCode===null&&child.signalCode===null){
    child.kill('SIGKILL');await Promise.race([new Promise(r=>child.once('exit',r)),sleep(2500)]);
  }
  check(child.exitCode!==null||child.signalCode!==null,'S40_MEDIA_GUEST_PROCESS_STOP_UNVERIFIED');
  if(serial){for(let i=0;i<20&&devices().some(line=>line.split(/\s+/)[0]===serial);i++)await sleep(250);check(!devices().some(line=>line.split(/\s+/)[0]===serial),'S40_MEDIA_GUEST_ADB_REMOVAL_UNVERIFIED');}
}
export async function withFreshAndroidGuest(work){
  const runner=process.env.RUNNER_TEMP,home=process.env.ANDROID_HOME;
  const gpu=process.env.SPEZIELL_ANDROID_MEDIA_GPU;
  check(process.env.SPEZIELL_INTERNAL_TEST==='1'&&process.env.CI==='true'&&!!runner&&!!home&&['swiftshader','swangle'].includes(gpu)&&process.env.ANDROID_USER_HOME===join(runner,'speziell-media-android')&&process.env.ANDROID_AVD_HOME===join(runner,'speziell-media-android','avd'),'S40_MEDIA_GUEST_GUARD');
  check(await stat(join(process.env.ANDROID_AVD_HOME,avdName+'.avd','config.ini')).then(s=>s.isFile()).catch(()=>false),'S40_MEDIA_GUEST_AVD_MISSING');
  check(devices().length===0,'S40_MEDIA_GUEST_OTHER_DEVICE_PRESENT');
  // No test DB password, environment API keys, or service credentials are
  // passed into the emulator process.
  const env=Object.fromEntries(['PATH','HOME','TMPDIR','LANG','LC_ALL','ANDROID_HOME','ANDROID_SDK_ROOT','ANDROID_USER_HOME','ANDROID_AVD_HOME','XDG_RUNTIME_DIR'].filter(k=>process.env[k]).map(k=>[k,process.env[k]]));
  const file=await open(join(process.cwd(),'android-out','media-emulator.log'),'w',0o600);
  let child,serial,spawnError=false;
  try{
    child=spawn(join(home,'emulator','emulator'),['-avd',avdName,'-no-window','-no-audio','-no-snapshot','-no-boot-anim','-gpu',gpu,'-feature','-Vulkan','-verbose'],{env,stdio:['ignore',file.fd,file.fd]});
    child.on('error',()=>{spawnError=true;});
    for(let i=0;i<90;i++){
      check(!spawnError&&child.exitCode===null&&child.signalCode===null,'S40_MEDIA_GUEST_EXITED_BEFORE_BOOT');
      const available=devices();
      if(available.length>1)throw new Error('S40_MEDIA_GUEST_OTHER_DEVICE_PRESENT');
      if(available.length===1&&/^emulator-\d+\s+device$/.test(available[0])){
        const candidate=available[0].split(/\s+/)[0];
        let owned=false;try{owned=isOwned(candidate);}catch{}
        if(owned){
          serial=candidate;
          let completed=false;try{completed=text('adb',['-s',serial,'shell','getprop','sys.boot_completed'])==='1';}catch{}
          if(completed)break;
        }
      }
      await sleep(3000);
    }
    check(!!serial&&isOwned(serial)&&text('adb',['-s',serial,'shell','getprop','sys.boot_completed'])==='1','S40_MEDIA_GUEST_BOOT_UNVERIFIED');
    const adb=(...args)=>text('adb',['-s',serial,...args]);
    adb('shell','svc','power','stayon','true');adb('shell','input','keyevent','KEYCODE_WAKEUP');
    adb('shell','wm','dismiss-keyguard');adb('shell','input','keyevent','82');
    adb('shell','wm','size','720x1280');adb('shell','wm','density','320');
    // Actual system intent availability; do not bypass the picker. Allow
    // package manager to settle after boot before starting the fixture.
    let pickerReady=false;
    for(let i=0;i<15;i++){
      try{pickerReady=/com\.(?:google\.)?android\.documentsui\//.test(adb('shell','cmd','package','resolve-activity','--brief','-a','android.intent.action.OPEN_DOCUMENT','-c','android.intent.category.OPENABLE','-t','video/mp4'));}catch{}
      if(pickerReady)break;await sleep(1000);
    }
    check(pickerReady,'S40_MEDIA_GUEST_DOCUMENT_PICKER_UNAVAILABLE');
    console.log('PASS S40 dedicated fresh Android guest booted after browser-heavy E2Es; actual DocumentsUI intent resolves.');
    return await work(serial);
  }finally{
    try{if(child?.pid)await stopChild(child,serial);}finally{await file.close();}
  }
}
