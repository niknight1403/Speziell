// Pure classification of the dedicated guest's actual window focus.
// Only an exact launcher dialog is recoverable; all other ANRs fail closed.
const LAUNCHER='com.google.android.apps.nexuslauncher';
const PICKERS=['com.google.android.documentsui','com.android.documentsui'];
export function androidFocus(windows,pkg){
  const current=windows.split('\n').find(line=>line.includes('mCurrentFocus='))||'';
  const focused=windows.split('\n').find(line=>line.includes('mFocusedApp='))||'';
  const dialog=current.includes('Application Not Responding:');
  const owner=dialog?current.match(/Application Not Responding:\s+([A-Za-z0-9._:]+)(?=[\s}]|$)/)?.[1]:null;
  const anr=dialog?(owner===LAUNCHER?'launcher':owner===pkg||owner?.startsWith(pkg+':')?'fixture':'other'):'none';
  const picker=anr==='none'&&PICKERS.some(p=>current.includes(p+'/'));
  const fixture=anr==='none'&&current.includes(pkg+'/');
  return {anr,picker,fixture,fixtureActivity:focused.includes(pkg+'/')};
}
export function pickerTree(xml){
  return PICKERS.some(p=>xml.includes('package="'+p+'"'));
}
