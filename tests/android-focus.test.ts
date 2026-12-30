import {describe,it,expect} from 'vitest';
import {androidFocus,pickerTree} from '../scripts/internal-android-focus.mjs';
const pkg='de.niknight1403.speziell.fixture.s33';
const activity='mFocusedApp=ActivityRecord{abc '+pkg+'/de.niknight1403.speziell.MainActivity}';
describe('dedicated Android system dialog classification',()=>{
  it('distinguishes the exact launcher dialog from all other ANRs',()=>{
    expect(androidFocus('mCurrentFocus=Window{1 u0 Application Not Responding: com.google.android.apps.nexuslauncher}\n'+activity,pkg)).toEqual({anr:'launcher',picker:false,fixture:false,fixtureActivity:true});
    for(const owner of [pkg,pkg+':renderer','com.android.systemui','com.google.android.apps.nexuslauncher.fake','unknown:app']){
      const state=androidFocus('mCurrentFocus=Window{1 u0 Application Not Responding: '+owner+'}\n'+activity,pkg);
      expect(state.anr).toBe(owner.startsWith(pkg)?'fixture':'other');expect(state.fixture).toBe(false);expect(state.picker).toBe(false);
    }
    expect(androidFocus('mCurrentFocus=Window{1 u0 Application Not Responding: }',pkg).anr).toBe('other');
  });
  it('requires actual current focus, not a background window or application',()=>{
    expect(androidFocus('mCurrentFocus=Window{1 u0 '+pkg+'/de.niknight1403.speziell.MainActivity}\n'+activity,pkg).fixture).toBe(true);
    expect(androidFocus('mCurrentFocus=Window{1 u0 com.google.android.documentsui/com.android.documentsui.picker.PickActivity}\n'+activity,pkg).picker).toBe(true);
    expect(androidFocus('mCurrentFocus=Window{1 u0 com.android.systemui/.StatusBar}\n'+activity,pkg).fixture).toBe(false);
    expect(pickerTree('<node package="com.google.android.documentsui"/>')).toBe(true);
    expect(pickerTree('<node package="'+pkg+'" text="com.google.android.documentsui"/>')).toBe(false);
  });
});
