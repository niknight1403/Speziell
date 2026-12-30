import {createHash} from 'node:crypto';
import {lstat,readFile,writeFile} from 'node:fs/promises';
import {basename,isAbsolute,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {ANDROID_CANDIDATE_PACKAGE} from './internal-android-candidate.mjs';

export const ANDROID_CANDIDATE_APK='Speziell-0.1.0-beta.4-intern.apk';
export const ANDROID_CANDIDATE_VERSION_CODE=4;
export const ANDROID_CANDIDATE_VERSION_NAME='0.1.0-beta.4';
export const ANDROID_CANDIDATE_TEST_MANIFEST='ANDROID_CANDIDATE_TEST_MANIFEST.json';
const MANIFEST_KEYS=['schema','candidate_only','package','version_code','version_name','apk_file','apk_size_bytes','apk_sha256','distribution','install_scope'];

function fail(code){throw new Error(code);}

async function regularFile(path,code){
  try{
    const info=await lstat(path);
    if(!info.isFile()||info.isSymbolicLink()||info.size<1)fail(code);
    return info;
  }catch(error){
    if(error?.message===code)throw error;
    fail(code);
  }
}

async function textFile(path,code){
  await regularFile(path,code);
  try{return await readFile(path,'utf8');}catch{fail(code);}
}

async function inspectArtifact(apkPath,packageDumpPath){
  if(basename(apkPath)!==ANDROID_CANDIDATE_APK)fail('S119_APK_NAME_MISMATCH');
  const info=await regularFile(apkPath,'S119_APK_FILE_INVALID');
  const packageDump=await textFile(packageDumpPath,'S119_PACKAGE_DUMP_INVALID');
  const matches=[...packageDump.matchAll(/name='([^']+)' versionCode='([^']+)' versionName='([^']+)'/g)];
  if(matches.length!==1)fail('S119_PACKAGE_DUMP_INVALID');
  const [,packageName,versionCode,versionName]=matches[0];
  if(packageName!==ANDROID_CANDIDATE_PACKAGE||versionCode!==String(ANDROID_CANDIDATE_VERSION_CODE)||versionName!==ANDROID_CANDIDATE_VERSION_NAME)fail('S119_PACKAGE_OR_VERSION_MISMATCH');
  let apkSha256;
  try{apkSha256=createHash('sha256').update(await readFile(apkPath)).digest('hex');}catch{fail('S119_APK_FILE_INVALID');}
  return {package:packageName,version_code:Number(versionCode),version_name:versionName,apk_file:ANDROID_CANDIDATE_APK,apk_size_bytes:info.size,apk_sha256:apkSha256};
}

function expectedManifest(artifact){
  return {
    schema:1,
    candidate_only:true,
    package:ANDROID_CANDIDATE_PACKAGE,
    version_code:ANDROID_CANDIDATE_VERSION_CODE,
    version_name:ANDROID_CANDIDATE_VERSION_NAME,
    apk_file:ANDROID_CANDIDATE_APK,
    apk_size_bytes:artifact.apk_size_bytes,
    apk_sha256:artifact.apk_sha256,
    distribution:'none',
    install_scope:'owned-disposable-android-guest-only'
  };
}

export async function writeAndroidCandidateTestManifest(apkPath,packageDumpPath,manifestPath){
  const artifact=await inspectArtifact(apkPath,packageDumpPath);
  try{
    const info=await lstat(manifestPath);
    if(!info.isFile()||info.isSymbolicLink())fail('S119_TEST_MANIFEST_PATH_INVALID');
  }catch(error){
    if(error?.message==='S119_TEST_MANIFEST_PATH_INVALID')throw error;
    if(error?.code!=='ENOENT')fail('S119_TEST_MANIFEST_PATH_INVALID');
  }
  const manifest=expectedManifest(artifact);
  try{await writeFile(manifestPath,JSON.stringify(manifest,null,2)+'\n',{mode:0o600});}catch{fail('S119_TEST_MANIFEST_WRITE_FAILED');}
  return manifest;
}

export async function verifyAndroidCandidateTestManifest(apkPath,packageDumpPath,manifestPath){
  const artifact=await inspectArtifact(apkPath,packageDumpPath);
  const raw=await textFile(manifestPath,'S119_TEST_MANIFEST_INVALID');
  let actual;
  try{actual=JSON.parse(raw);}catch{fail('S119_TEST_MANIFEST_INVALID');}
  if(!actual||typeof actual!=='object'||Array.isArray(actual)||Object.keys(actual).sort().join('|')!==[...MANIFEST_KEYS].sort().join('|'))fail('S119_TEST_MANIFEST_INVALID');
  const expected=expectedManifest(artifact);
  if(MANIFEST_KEYS.some(key=>actual[key]!==expected[key]))fail('S119_TEST_MANIFEST_MISMATCH');
  return artifact.apk_sha256;
}

export function assertDisposableAndroidGuest({runnerTemp,androidUserHome,androidAvdHome,serial,avdName,connectedDevices,configPresent}){
  if(typeof runnerTemp!=='string'||!isAbsolute(runnerTemp)||androidUserHome!==join(runnerTemp,'speziell-android')||androidAvdHome!==join(runnerTemp,'speziell-android','avd')||configPresent!==true)fail('S119_DISPOSABLE_GUEST_PATH_REQUIRED');
  if(typeof serial!=='string'||!/^emulator-\d+$/.test(serial)||avdName!=='SpeziellTest')fail('S119_DISPOSABLE_GUEST_IDENTITY_REQUIRED');
  const lines=(Array.isArray(connectedDevices)?connectedDevices:String(connectedDevices||'').split('\n')).map(line=>String(line).trim()).filter(Boolean);
  if(lines.length!==1||lines[0]!==`${serial} device`)fail('S119_DISPOSABLE_GUEST_DEVICE_SCOPE_REQUIRED');
  return true;
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [action,...args]=process.argv.slice(2);
  if(action==='write'&&args.length===3){
    const manifest=await writeAndroidCandidateTestManifest(...args);
    console.log(`PASS S119 candidate test manifest package ${manifest.package}, version ${manifest.version_name}, APK SHA256 ${manifest.apk_sha256}.`);
  }else if(action==='verify'&&args.length===3){
    console.log(await verifyAndroidCandidateTestManifest(...args));
  }else if(action==='verify-guest'&&args.length===7){
    const [runnerTemp,androidUserHome,androidAvdHome,serial,avdName,connectedDevices,configText]=args;
    assertDisposableAndroidGuest({runnerTemp,androidUserHome,androidAvdHome,serial,avdName,connectedDevices,configPresent:configText==='true'});
    console.log('PASS S119 install target is the sole owned disposable SpeziellTest emulator.');
  }else fail('S119_USAGE');
}
