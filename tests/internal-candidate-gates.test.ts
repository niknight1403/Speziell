import {afterEach,describe,it,expect} from 'vitest';
import {spawnSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,readFileSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {summarizeCandidateGates,writeCandidateGateReport} from '../scripts/internal-candidate-gates.mjs';

let tempRoot='';
afterEach(()=>{if(tempRoot){rmSync(tempRoot,{recursive:true,force:true});tempRoot='';}});

function root(){tempRoot=mkdtempSync(join(tmpdir(),'speziell-s120-'));return tempRoot;}
function put(relative:string,text:string){
  const path=join(tempRoot,relative);
  mkdirSync(dirname(path),{recursive:true});
  writeFileSync(path,text);
}

function seedBackendCycle(cycle:number){
  put(`backend/cycle${cycle}.txt`,[
    'PASS S29 actual restored server and Chromium; browser evidence accepted.',
    'PASS S29 actual pg_dump custom archive, private 700/600, SHA256 0123456789abcdef.',
    'PASS S29 actual pg_restore single transaction; canonical data identical.',
    'PASS S29 ephemeral dedicated restore PostgreSQL container removed.',
    'PASS ephemeral dedicated PostgreSQL container removed.'
  ].join('\n')+'\n');
}

function seedAndroidCycle(cycle:number,digest='a'.repeat(64)){
  const base=`cycle${cycle}`;
  put(`${base}/guest-target-verified.txt`,'PASS S119 install target is the sole owned disposable SpeziellTest emulator.\n');
  put(`${base}/candidate-test-manifest.json`,JSON.stringify({
    schema:1,candidate_only:true,package:'de.niknight1403.speziell.preview.beta4',version_code:4,
    version_name:'0.1.0-beta.4',apk_file:'Speziell-0.1.0-beta.4-intern.apk',apk_size_bytes:1234,
    apk_sha256:digest,distribution:'none',install_scope:'owned-disposable-android-guest-only'
  }));
  put(`${base}/candidate-artifact-verified.txt`,`PASS S119 exact candidate package/version/APK digest verified: ${digest}\n`);
  put(`${base}/install.txt`,'Performing Streamed Install\nSuccess\n');
  put(`${base}/installed-package.txt`,'Package [de.niknight1403.speziell.preview.beta4] versionCode=4 versionName=0.1.0-beta.4\n');
  put(`${base}/installed-apk-sha256.txt`,`${digest}\n`);
  put(`${base}/launch.txt`,'Starting: Intent { ... }\nStatus: ok\n');
  put(`${base}/app-live.xml`,'<hierarchy><node text="Neu registrieren"/><node text="Interner Test · 0.1.0-beta.4"/><node text="Anfragen"/></hierarchy>');
  put(`${base}/online-network.txt`,'Active default network: 102\n');
  put(`${base}/host-health.txt`,'{"status":"ready"}\n');
  put(`${base}/signup-ui.xml`,'<hierarchy><node text="Konto anlegen" enabled="false"/></hierarchy>');
  put(`${base}/studio-live.xml`,'<hierarchy><node text="Nutze dieselben Zugangsdaten"/></hierarchy>');
  put(`${base}/pilot-safe.txt`,'/studio/pilot 401 private, no-store\n/studio/pilot/evidence 401 private, no-store\n');
  put(`${base}/host-legal-status.json`,JSON.stringify({imprintConfigured:false,privacyConfigured:false,publicSignupAllowed:false}));
  put(`${base}/offline.txt`,'Active default network: none\n');
  put(`${base}/offline-launch.txt`,'Starting: Intent { ... }\nStatus: ok\n');
  put(`${base}/offline-ui.xml`,'<hierarchy><node text="Verbindung nicht verfügbar"/><node text="Erneut versuchen"/></hierarchy>');
  put(`${base}/recovered-network.txt`,'Active default network: 103\n');
  put(`${base}/recovered-live.xml`,'<hierarchy><node text="Neu registrieren"/></hierarchy>');
  put(`${base}/recovered-signup.xml`,'<hierarchy><node text="Konto anlegen" enabled="false"/></hierarchy>');
}

describe('S120 candidate gate report',()=>{
  it('keeps every absent gate open and makes --require-pass fail',async()=>{
    const dir=root();
    const report=await writeCandidateGateReport(dir);
    expect(report.status).toBe('open');
    expect(report.gates.browser).toMatchObject({status:'open',completed_cycles:0,executed_pass_markers:0});
    expect(report.gates.postgresql).toMatchObject({status:'open',completed_cycles:0,executed_pass_markers:0});
    expect(report.gates.android_candidate).toMatchObject({status:'open',completed_cycles:0,executed_steps:0,required_steps:22});
    expect(JSON.parse(readFileSync(join(dir,'CANDIDATE_GATES.json'),'utf8'))).toEqual(report);
    const script=fileURLToPath(new URL('../scripts/internal-candidate-gates.mjs',import.meta.url));
    const result=spawnSync(process.execPath,[script,dir,'--require-pass'],{encoding:'utf8'});
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('CANDIDATE_GATES status=open');
  });

  it('counts only present markers and complete evidence in a partial run',async()=>{
    const dir=root();
    put('backend/cycle1.txt','PASS S29 actual restored server and Chromium; one executed browser cycle.\nPASS S29 actual pg_dump custom archive.\n');
    put('cycle1/guest-target-verified.txt','PASS S119 install target is the sole owned disposable SpeziellTest emulator.\n');
    const report=await summarizeCandidateGates(dir);
    expect(report.status).toBe('open');
    expect(report.gates.browser).toMatchObject({status:'open',completed_cycles:1,executed_pass_markers:1});
    expect(report.gates.postgresql).toMatchObject({status:'open',completed_cycles:0,executed_pass_markers:1});
    expect(report.gates.android_candidate).toMatchObject({status:'open',completed_cycles:0,executed_steps:1,required_steps:22});
    expect(report.gates.android_candidate.cycles[0]).toMatchObject({status:'open',executed_steps:1,required_steps:11});
  });

  it('passes three separate gates only when both complete cycles and all checks are present',async()=>{
    const dir=root();
    for(const cycle of [1,2]){seedBackendCycle(cycle);seedAndroidCycle(cycle);}
    const report=await summarizeCandidateGates(dir);
    expect(report.status).toBe('passed');
    expect(report.gates.browser).toMatchObject({status:'passed',required_cycles:2,completed_cycles:2,executed_pass_markers:2});
    expect(report.gates.postgresql).toMatchObject({status:'passed',required_cycles:2,completed_cycles:2,executed_pass_markers:8});
    expect(report.gates.android_candidate).toMatchObject({status:'passed',required_cycles:2,completed_cycles:2,executed_steps:22,required_steps:22,same_artifact_across_cycles:true});
  });

  it('leaves Android open when otherwise complete cycles do not bind to the same APK',async()=>{
    const dir=root();
    for(const cycle of [1,2])seedBackendCycle(cycle);
    seedAndroidCycle(1,'a'.repeat(64));
    seedAndroidCycle(2,'b'.repeat(64));
    const report=await summarizeCandidateGates(dir);
    expect(report.gates.browser.status).toBe('passed');
    expect(report.gates.postgresql.status).toBe('passed');
    expect(report.gates.android_candidate).toMatchObject({status:'open',completed_cycles:2,executed_steps:22,same_artifact_across_cycles:false});
    expect(report.status).toBe('open');
  });

  it('does not follow symlinked evidence directories',async()=>{
    const dir=root();
    put('external-backend/cycle1.txt','PASS S29 actual restored server and Chromium.\n');
    symlinkSync(join(dir,'external-backend'),join(dir,'backend'),'dir');
    const report=await summarizeCandidateGates(dir);
    expect(report.gates.browser).toMatchObject({status:'open',completed_cycles:0,executed_pass_markers:0});
  });

  it('wires success and failure workflow paths to the separate gate report',()=>{
    const workflow=readFileSync('.github/workflows/android-preview.yml','utf8');
    const smoke=readFileSync('android/emulator-smoke.sh','utf8');
    const release=readFileSync('android/internal-release-manifest.py','utf8');
    expect(workflow).toContain('node scripts/internal-candidate-gates.mjs android-out --require-pass');
    expect(workflow).toContain('node scripts/internal-candidate-gates.mjs android-out');
    expect(smoke).toContain('verify-guest "$RUNNER_TEMP" "$ANDROID_USER_HOME" "$ANDROID_AVD_HOME" "$SERIAL" "$AVD_NAME" "$CONNECTED_DEVICES" "$CONFIG_PRESENT" | tee "$OUT/guest-target-verified.txt"');
    expect(release).toContain('gate_report.get("status") == "passed"');
    expect(release).toContain('guest-target-verified.txt');
    expect(release).toContain('"candidate_gate_report"');
  });
});
