import {describe,it,expect} from 'vitest';
import {readFileSync} from 'node:fs';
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
});
