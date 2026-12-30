import {describe,it,expect} from 'vitest';
import {readFileSync} from 'node:fs';
import {auditAndroidCandidateUi,ANDROID_CANDIDATE_PACKAGE,ANDROID_MIN_TOUCH_TARGET_DP} from '../scripts/internal-android-candidate.mjs';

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
    expect(read('android/emulator-smoke.sh')).toContain('PACKAGE=de.niknight1403.speziell.preview.beta4');
    expect(read('android/build-media-fixture.sh')).toContain("replace('de.niknight1403.speziell.preview.beta4','de.niknight1403.speziell.fixture.s33')");
    expect(read('android/internal-release-manifest.py')).toContain('"package": "de.niknight1403.speziell.preview.beta4"');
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
});
