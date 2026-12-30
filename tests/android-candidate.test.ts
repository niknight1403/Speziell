import {afterEach,describe,it,expect} from 'vitest';
import {createHash} from 'node:crypto';
import {mkdirSync,mkdtempSync,readFileSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {auditAndroidCandidateUi,ANDROID_CANDIDATE_PACKAGE,ANDROID_MIN_TOUCH_TARGET_DP} from '../scripts/internal-android-candidate.mjs';
import {assertDisposableAndroidGuest,verifyAndroidCandidateTestManifest,writeAndroidCandidateTestManifest} from '../scripts/internal-android-artifact.mjs';

let tempRoot='';
afterEach(()=>{if(tempRoot){rmSync(tempRoot,{recursive:true,force:true});tempRoot='';}});

function fixture(){
  tempRoot=mkdtempSync(join(tmpdir(),'speziell-s119-'));
  const apkPath=join(tempRoot,'Speziell-0.1.0-beta.4-intern.apk');
  const packageDumpPath=join(tempRoot,'package.txt');
  const manifestPath=join(tempRoot,'ANDROID_CANDIDATE_TEST_MANIFEST.json');
  writeFileSync(apkPath,Buffer.from('synthetic S119 APK bytes; never installed'));
  writeFileSync(packageDumpPath,`package: name='${ANDROID_CANDIDATE_PACKAGE}' versionCode='4' versionName='0.1.0-beta.4'\n`);
  return {apkPath,packageDumpPath,manifestPath};
}

describe('separate internal Android candidate',()=>{
  it('uses the distinct Beta 4 package and version throughout the candidate build and evidence',()=>{
    const read=(name:string)=>readFileSync(name,'utf8');
    const manifest=read('android/AndroidManifest.xml');
    expect(manifest).toContain('package="de.niknight1403.speziell.preview.beta4"');
    expect(manifest).toContain('android:versionCode="4"');
    expect(manifest).toContain('android:versionName="0.1.0-beta.4"');
    expect(manifest).not.toContain('preview.beta3');
    expect(manifest).toContain('android:debuggable="false"');
    expect(manifest).toContain('android:usesCleartextTraffic="false"');
    expect(manifest).toContain('android:allowBackup="false"');
    expect(read('android/build-preview.sh')).toContain("name='de.niknight1403.speziell.preview.beta4' versionCode='4' versionName='0.1.0-beta.4'");
    expect(read('android/build-preview.sh')).toContain('internal-android-artifact.mjs write');
    expect(read('android/emulator-smoke.sh')).toContain('PACKAGE=de.niknight1403.speziell.preview.beta4');
    expect(read('android/build-media-fixture.sh')).toContain("replace('de.niknight1403.speziell.preview.beta4','de.niknight1403.speziell.fixture.s33')");
    const release=read('android/internal-release-manifest.py');
    expect(release).toContain('"package": "de.niknight1403.speziell.preview.beta4"');
    expect(release).toContain('"android_candidate_test_manifest"');
    expect(release).toContain('installed-apk-sha256.txt');
    expect(read('.github/workflows/android-preview.yml')).toContain('Speziell-Beta4-Internal-Encrypted');
  });

  it('keeps navigation targets Android-sized and leaves orientation responsive',()=>{
    const read=(name:string)=>readFileSync(name,'utf8');
    const manifest=read('android/AndroidManifest.xml');
    const native=read('android/src/de/niknight1403/speziell/MainActivity.java');
    const shared=read('public/style.css');
    const studio=read('public/studio/style.css');
    const smoke=read('android/emulator-smoke.sh');
    expect(manifest).not.toContain('android:screenOrientation=');
    expect(native).toContain('b.setMinHeight(dp(48))');
    for(const label of ['Anfragen','Studio','Neu laden'])expect(native).toContain('button("'+label+'"');
    expect(shared).toContain('input,select,textarea,button{font:inherit;min-width:0;max-width:100%;min-height:48px');
    expect(shared).toContain('.section-nav .nav-action{display:flex;flex:1 1 0;flex-direction:column;align-items:center;justify-content:center;gap:.2rem;margin:0;border:0;background:transparent;color:var(--muted);text-decoration:none;font-size:.75rem;font-weight:650;min-height:48px');
    expect(shared).toContain('summary{cursor:pointer;color:var(--green);font-weight:700;min-height:48px');
    expect(studio).toContain('.pilot-detail summary{font-weight:650;cursor:pointer;min-height:48px');
    expect(smoke).toContain('adb shell settings put system user_rotation 1');
    expect(smoke).toContain('node scripts/internal-android-candidate.mjs');
    expect(smoke).toContain('app-landscape.xml');
  });

  it('audits a landscape Android UI hierarchy and rejects undersized or portrait navigation',()=>{
    const action=(index:number,label:string,left:number,bottom=696)=>`<node index="${index}" text="${label}" class="android.widget.Button" package="${ANDROID_CANDIDATE_PACKAGE}" clickable="true" enabled="true" bounds="[${left},600][${left+220},${bottom}]" />`;
    const hierarchy=`<hierarchy rotation="1"><node index="0" text="" class="android.widget.FrameLayout" package="${ANDROID_CANDIDATE_PACKAGE}" bounds="[0,0][1280,720]">${action(1,'Anfragen',0)}${action(2,'Studio',230)}${action(3,'Neu laden',460)}</node></hierarchy>`;
    const result=auditAndroidCandidateUi(hierarchy,320);
    expect(result.widthDp).toBe(640);
    expect(result.heightDp).toBe(360);
    expect(result.targets.map(target=>target.label)).toEqual(['Anfragen','Studio','Neu laden']);
    expect(result.targets.every(target=>target.heightDp>=ANDROID_MIN_TOUCH_TARGET_DP)).toBe(true);
    expect(()=>auditAndroidCandidateUi(hierarchy.replace('[0,0][1280,720]','[0,0][720,1280]'),320)).toThrow('S108_LANDSCAPE_REQUIRED');
    expect(()=>auditAndroidCandidateUi(hierarchy.replace('[0,600][220,696]','[0,600][220,694]'),320)).toThrow('S108_TOUCH_TARGET_TOO_SMALL_ANFRAGEN');
  });

  it('binds the beta package, version, exact APK bytes, and test manifest',async()=>{
    const paths=fixture();
    const manifest=await writeAndroidCandidateTestManifest(paths.apkPath,paths.packageDumpPath,paths.manifestPath);
    const digest=createHash('sha256').update(readFileSync(paths.apkPath)).digest('hex');
    expect(manifest).toMatchObject({
      candidate_only:true,
      package:ANDROID_CANDIDATE_PACKAGE,
      version_code:4,
      version_name:'0.1.0-beta.4',
      apk_file:'Speziell-0.1.0-beta.4-intern.apk',
      apk_sha256:digest,
      distribution:'none',
      install_scope:'owned-disposable-android-guest-only'
    });
    expect(await verifyAndroidCandidateTestManifest(paths.apkPath,paths.packageDumpPath,paths.manifestPath)).toBe(digest);
  });

  it('fails closed when package metadata, APK bytes, or manifest scope changes',async()=>{
    const paths=fixture();
    await writeAndroidCandidateTestManifest(paths.apkPath,paths.packageDumpPath,paths.manifestPath);
    writeFileSync(paths.apkPath,'changed bytes');
    await expect(verifyAndroidCandidateTestManifest(paths.apkPath,paths.packageDumpPath,paths.manifestPath)).rejects.toThrow('S119_TEST_MANIFEST_MISMATCH');
    writeFileSync(paths.apkPath,'synthetic S119 APK bytes; never installed');
    writeFileSync(paths.packageDumpPath,`package: name='${ANDROID_CANDIDATE_PACKAGE}' versionCode='3' versionName='0.1.0-beta.3'\n`);
    await expect(verifyAndroidCandidateTestManifest(paths.apkPath,paths.packageDumpPath,paths.manifestPath)).rejects.toThrow('S119_PACKAGE_OR_VERSION_MISMATCH');
    writeFileSync(paths.packageDumpPath,`package: name='${ANDROID_CANDIDATE_PACKAGE}' versionCode='4' versionName='0.1.0-beta.4'\n`);
    const manifest=JSON.parse(readFileSync(paths.manifestPath,'utf8'));
    manifest.distribution='private-test-upload';
    writeFileSync(paths.manifestPath,JSON.stringify(manifest));
    await expect(verifyAndroidCandidateTestManifest(paths.apkPath,paths.packageDumpPath,paths.manifestPath)).rejects.toThrow('S119_TEST_MANIFEST_MISMATCH');
  });

  it('rejects APK symlinks and any install target beyond the one disposable CI guest',async()=>{
    const paths=fixture();
    const linkDir=join(tempRoot,'link');
    const linkPath=join(linkDir,'Speziell-0.1.0-beta.4-intern.apk');
    mkdirSync(linkDir);
    symlinkSync(paths.apkPath,linkPath);
    await expect(writeAndroidCandidateTestManifest(linkPath,paths.packageDumpPath,paths.manifestPath)).rejects.toThrow('S119_APK_FILE_INVALID');
    const valid={
      runnerTemp:'/tmp/runner',androidUserHome:'/tmp/runner/speziell-android',androidAvdHome:'/tmp/runner/speziell-android/avd',
      serial:'emulator-5554',avdName:'SpeziellTest',connectedDevices:'emulator-5554 device',configPresent:true
    };
    expect(assertDisposableAndroidGuest(valid)).toBe(true);
    expect(()=>assertDisposableAndroidGuest({...valid,serial:'R58N123456A'})).toThrow('S119_DISPOSABLE_GUEST_IDENTITY_REQUIRED');
    expect(()=>assertDisposableAndroidGuest({...valid,avdName:'PersonalPhone'})).toThrow('S119_DISPOSABLE_GUEST_IDENTITY_REQUIRED');
    expect(()=>assertDisposableAndroidGuest({...valid,connectedDevices:'emulator-5554 device\nR58N123456A device'})).toThrow('S119_DISPOSABLE_GUEST_DEVICE_SCOPE_REQUIRED');
    expect(()=>assertDisposableAndroidGuest({...valid,connectedDevices:'emulator-5554 offline'})).toThrow('S119_DISPOSABLE_GUEST_DEVICE_SCOPE_REQUIRED');
    expect(()=>assertDisposableAndroidGuest({...valid,androidAvdHome:'/tmp/other/avd'})).toThrow('S119_DISPOSABLE_GUEST_PATH_REQUIRED');
    expect(()=>assertDisposableAndroidGuest({...valid,configPresent:false})).toThrow('S119_DISPOSABLE_GUEST_PATH_REQUIRED');
  });

  it('checks guest and artifact identity before install, verifies installed bytes, and strips APKs from CI evidence',()=>{
    const smoke=readFileSync('android/emulator-smoke.sh','utf8');
    const workflow=readFileSync('.github/workflows/android-preview.yml','utf8');
    const install=smoke.indexOf('adb install -r "$APK"');
    expect(install).toBeGreaterThan(-1);
    expect(smoke.indexOf('verify-guest')).toBeLessThan(install);
    expect(smoke.indexOf('internal-android-artifact.mjs verify "$APK"')).toBeLessThan(install);
    expect(smoke.indexOf('adb() { "$ADB_BIN" -s "$SERIAL"')).toBeLessThan(install);
    expect(smoke).toContain('adb shell pm path "$PACKAGE"');
    expect(smoke).toContain('adb exec-out cat');
    expect(smoke).toContain('installed-apk-sha256.txt');
    const scrubs=[...workflow.matchAll(/rm -f android-out\/Speziell-0\.1\.0-beta\.4-intern\.apk/g)].map(match=>match.index??-1);
    expect(scrubs).toHaveLength(2);
    expect(scrubs[0]).toBeLessThan(workflow.indexOf('tar -C android-out -czf "$RUNNER_TEMP/speziell-beta4-evidence.tar.gz"'));
    expect(scrubs[1]).toBeLessThan(workflow.indexOf('tar -C android-out -czf "$RUNNER_TEMP/speziell-beta4-failure.tar.gz"'));
  });
});
