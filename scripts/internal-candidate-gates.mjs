import {lstat,mkdir,readFile,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const CYCLES=[1,2];
const ANDROID_STEPS=[
  'guest_target','candidate_manifest','preinstall_digest','install_success','installed_version',
  'installed_digest','live_ui','signup_disabled','studio_login','public_pilot_gates','offline_recovery'
];
const PACKAGE='de.niknight1403.speziell.preview.beta4';
const VERSION_NAME='0.1.0-beta.4';
const APK_NAME='Speziell-0.1.0-beta.4-intern.apk';
const GUEST_PASS='PASS S119 install target is the sole owned disposable SpeziellTest emulator.';
const PASS_LINE=/^PASS /;

async function readEvidence(root,relative){
  try{
    const rootInfo=await lstat(root);
    if(!rootInfo.isDirectory()||rootInfo.isSymbolicLink())return null;
    const parts=relative.split(/[\\/]+/);
    if(parts.some(part=>!part||part==='.'||part==='..'))return null;
    let path=root;
    for(const [index,part] of parts.entries()){
      path=join(path,part);
      const info=await lstat(path);
      if(info.isSymbolicLink())return null;
      if(index<parts.length-1?!info.isDirectory():!info.isFile())return null;
    }
    return await readFile(path,'utf8');
  }catch{return null;}
}

function linesOf(text){return typeof text==='string'?text.split(/\r?\n/).map(line=>line.trim()).filter(Boolean):[];}
function hasNode(xml,label,disabled=false){
  if(typeof xml!=='string')return false;
  return [...xml.matchAll(/<node\b[^>]*>/g)].some(([node])=>node.includes(`text="${label}"`)&&(!disabled||node.includes('enabled="false"')));
}

async function backendGate(root,kind){
  const cycleResults=[];
  let executedPassMarkers=0;
  for(const cycle of CYCLES){
    const lines=linesOf(await readEvidence(root,`backend/cycle${cycle}.txt`));
    const relevant=lines.filter(line=>PASS_LINE.test(line)&&(
      kind==='browser'?line.includes('Chromium'):/PostgreSQL|pg_dump|pg_restore/.test(line)
    ));
    executedPassMarkers+=relevant.length;
    const completed=kind==='browser'
      ? lines.some(line=>line.startsWith('PASS S29 actual restored server and Chromium'))
      : lines.some(line=>line.startsWith('PASS S29 actual pg_dump'))
        && lines.some(line=>line.startsWith('PASS S29 actual pg_restore single transaction'))
        && lines.includes('PASS S29 ephemeral dedicated restore PostgreSQL container removed.')
        && lines.includes('PASS ephemeral dedicated PostgreSQL container removed.');
    cycleResults.push({cycle,status:completed?'passed':'open',executed_pass_markers:relevant.length});
  }
  const completedCycles=cycleResults.filter(result=>result.status==='passed').length;
  return {status:completedCycles===CYCLES.length?'passed':'open',required_cycles:CYCLES.length,completed_cycles:completedCycles,executed_pass_markers:executedPassMarkers,cycles:cycleResults};
}

async function androidCycle(root,cycle){
  const base=`cycle${cycle}`;
  const read=name=>readEvidence(root,`${base}/${name}`);
  const [guestText,manifestText,verifiedText,installText,packageText,installedDigestText,launchText,appText,onlineNetworkText,hostHealthText,signupText,studioText,pilotText,legalText,offlineText,offlineLaunchText,offlineUiText,recoveredNetworkText,recoveredLiveText,recoveredSignupText]=await Promise.all([
    read('guest-target-verified.txt'),read('candidate-test-manifest.json'),read('candidate-artifact-verified.txt'),
    read('install.txt'),read('installed-package.txt'),read('installed-apk-sha256.txt'),read('launch.txt'),read('app-live.xml'),
    read('online-network.txt'),read('host-health.txt'),read('signup-ui.xml'),read('studio-live.xml'),read('pilot-safe.txt'),read('host-legal-status.json'),
    read('offline.txt'),read('offline-launch.txt'),read('offline-ui.xml'),read('recovered-network.txt'),read('recovered-live.xml'),read('recovered-signup.xml')
  ]);
  let manifest=null;
  try{manifest=JSON.parse(manifestText??'');}catch{}
  const manifestValid=!!manifest&&manifest.schema===1&&manifest.candidate_only===true&&manifest.package===PACKAGE
    &&manifest.version_code===4&&manifest.version_name===VERSION_NAME&&manifest.apk_file===APK_NAME
    &&Number.isInteger(manifest.apk_size_bytes)&&manifest.apk_size_bytes>0&&/^[a-f0-9]{64}$/.test(manifest.apk_sha256??'')
    &&manifest.distribution==='none'&&manifest.install_scope==='owned-disposable-android-guest-only';
  const digest=manifestValid?manifest.apk_sha256:'';
  const verifiedMatch=/^PASS S119 exact candidate package\/version\/APK digest verified: ([a-f0-9]{64})$/.exec((verifiedText??'').trim());
  const legal=parseLegalStatus(legalText);
  const pilotLines=linesOf(pilotText);
  const checks={
    guest_target:(guestText??'').trim()===GUEST_PASS,
    candidate_manifest:manifestValid,
    preinstall_digest:!!verifiedMatch&&verifiedMatch[1]===digest,
    install_success:linesOf(installText).some(line=>line==='Success'),
    installed_version:typeof packageText==='string'&&packageText.includes(PACKAGE)&&/versionCode=4(?:\s|$)/m.test(packageText)&&packageText.includes(`versionName=${VERSION_NAME}`),
    installed_digest:!!digest&&(installedDigestText??'').trim()===digest,
    live_ui:typeof launchText==='string'&&launchText.includes('Status: ok')&&typeof onlineNetworkText==='string'
      &&/Active default network: [0-9]+/.test(onlineNetworkText)&&typeof hostHealthText==='string'&&hostHealthText.trim().length>0
      &&typeof appText==='string'&&appText.includes('Neu registrieren')&&appText.includes(`Interner Test · ${VERSION_NAME}`)&&appText.includes('Anfragen'),
    signup_disabled:hasNode(signupText,'Konto anlegen',true),
    studio_login:typeof studioText==='string'&&studioText.includes('Nutze dieselben Zugangsdaten')
      &&! /14-Tage-Pilot starten|Pilot öffnen/.test(studioText),
    public_pilot_gates:legal&&legal.publicSignupAllowed===false&&legal.imprintConfigured===false&&legal.privacyConfigured===false
      &&pilotLines.length===2&&pilotLines[0]==='/studio/pilot 401 private, no-store'&&pilotLines[1]==='/studio/pilot/evidence 401 private, no-store',
    offline_recovery:typeof offlineText==='string'&&offlineText.includes('Active default network: none')
      &&typeof offlineLaunchText==='string'&&offlineLaunchText.includes('Status: ok')
      &&typeof offlineUiText==='string'&&offlineUiText.includes('Verbindung nicht verfügbar')&&offlineUiText.includes('Erneut versuchen')
      &&typeof recoveredNetworkText==='string'&&/Active default network: [0-9]+/.test(recoveredNetworkText)
      &&typeof recoveredLiveText==='string'&&recoveredLiveText.includes('Neu registrieren')
      &&hasNode(recoveredSignupText,'Konto anlegen',true)
  };
  const executedSteps=ANDROID_STEPS.filter(step=>checks[step]).length;
  return {cycle,checks,executed_steps:executedSteps,required_steps:ANDROID_STEPS.length,apk_sha256:manifestValid?digest:null};
}

function parseLegalStatus(text){
  try{
    const value=JSON.parse(text??'');
    if(!value||typeof value!=='object'||Array.isArray(value))return null;
    return value;
  }catch{return null;}
}

export async function summarizeCandidateGates(outDir){
  const root=resolve(outDir);
  const [browser,postgresql]=await Promise.all([backendGate(root,'browser'),backendGate(root,'postgresql')]);
  const androidCycles=await Promise.all(CYCLES.map(cycle=>androidCycle(root,cycle)));
  const executedSteps=androidCycles.reduce((sum,cycle)=>sum+cycle.executed_steps,0);
  const requiredSteps=ANDROID_STEPS.length*CYCLES.length;
  const completedCycles=androidCycles.filter(cycle=>cycle.executed_steps===ANDROID_STEPS.length).length;
  const digests=androidCycles.filter(cycle=>cycle.apk_sha256).map(cycle=>cycle.apk_sha256);
  const sameArtifact=digests.length===CYCLES.length&&new Set(digests).size===1;
  const androidCandidate={
    status:completedCycles===CYCLES.length&&sameArtifact?'passed':'open',
    required_cycles:CYCLES.length,
    completed_cycles:completedCycles,
    executed_steps:executedSteps,
    required_steps:requiredSteps,
    required_steps_per_cycle:ANDROID_STEPS.length,
    same_artifact_across_cycles:sameArtifact,
    cycles:androidCycles.map(({cycle,executed_steps,required_steps})=>({cycle,status:executed_steps===required_steps?'passed':'open',executed_steps,required_steps}))
  };
  const gates={browser,postgresql,android_candidate:androidCandidate};
  return {schema:1,status:Object.values(gates).every(gate=>gate.status==='passed')?'passed':'open',gates};
}

export async function writeCandidateGateReport(outDir){
  const root=resolve(outDir);
  await mkdir(root,{recursive:true});
  const rootInfo=await lstat(root);
  if(!rootInfo.isDirectory()||rootInfo.isSymbolicLink())throw new Error('CANDIDATE_GATE_REPORT_DIRECTORY_INVALID');
  const output=join(root,'CANDIDATE_GATES.json');
  try{
    const existing=await lstat(output);
    if(!existing.isFile()||existing.isSymbolicLink())throw new Error('CANDIDATE_GATE_REPORT_PATH_INVALID');
  }catch(error){if(error?.message==='CANDIDATE_GATE_REPORT_PATH_INVALID')throw error;if(error?.code!=='ENOENT')throw new Error('CANDIDATE_GATE_REPORT_PATH_INVALID');}
  const report=await summarizeCandidateGates(root);
  try{await writeFile(output,JSON.stringify(report,null,2)+'\n',{mode:0o600});}catch{throw new Error('CANDIDATE_GATE_REPORT_WRITE_FAILED');}
  return report;
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const args=process.argv.slice(2);
  const requirePass=args.includes('--require-pass');
  const paths=args.filter(value=>value!=='--require-pass');
  if(paths.length>1)throw new Error('CANDIDATE_GATE_REPORT_USAGE');
  const report=await writeCandidateGateReport(paths[0]??'android-out');
  console.log(`CANDIDATE_GATES status=${report.status} browser=${report.gates.browser.status}:${report.gates.browser.completed_cycles}/${report.gates.browser.required_cycles} postgresql=${report.gates.postgresql.status}:${report.gates.postgresql.completed_cycles}/${report.gates.postgresql.required_cycles} android=${report.gates.android_candidate.status}:${report.gates.android_candidate.executed_steps}/${report.gates.android_candidate.required_steps}`);
  if(requirePass&&report.status!=='passed')process.exitCode=1;
}
