import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

export const ANDROID_CANDIDATE_PACKAGE='de.niknight1403.speziell.preview.beta4';
export const ANDROID_MIN_TOUCH_TARGET_DP=48;
const CORE_NAVIGATION=['Anfragen','Studio','Neu laden'];

function readAttributes(tag){
  return Object.fromEntries([...tag.matchAll(/([\w:-]+)="([^"]*)"/g)].map(([,name,value])=>[name,value]));
}

function readBounds(value){
  const match=/^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$/.exec(value||'');
  return match?match.slice(1).map(Number):null;
}

export function auditAndroidCandidateUi(xml,densityDpi){
  if(typeof xml!=='string'||!xml.includes('<hierarchy')||!Number.isInteger(densityDpi)||densityDpi<120||densityDpi>1000)throw new Error('S108_UI_HIERARCHY_INVALID');
  const nodes=[...xml.matchAll(/<node\b[^>]*>/g)].map(([tag])=>readAttributes(tag));
  const scale=densityDpi/160;
  const appBounds=nodes.filter(node=>node.package===ANDROID_CANDIDATE_PACKAGE).map(node=>readBounds(node.bounds)).filter(Boolean).sort((a,b)=>(b[2]-b[0])*(b[3]-b[1])-(a[2]-a[0])*(a[3]-a[1]))[0];
  if(!appBounds)throw new Error('S108_CANDIDATE_PACKAGE_MISSING');
  const [left,top,right,bottom]=appBounds;
  if(left!==0||top!==0||right<=left||bottom<=top||right<=bottom)throw new Error('S108_LANDSCAPE_REQUIRED');
  const widthDp=(right-left)/scale,heightDp=(bottom-top)/scale;
  const targets=CORE_NAVIGATION.map(label=>{
    const node=nodes.find(item=>item.package===ANDROID_CANDIDATE_PACKAGE&&item.text===label);
    if(!node)throw new Error('S108_NAVIGATION_MISSING_'+label.toUpperCase().replace(/\s+/g,'_'));
    if(node.clickable!=='true'||node.enabled!=='true')throw new Error('S108_NAVIGATION_NOT_ACTIONABLE_'+label.toUpperCase().replace(/\s+/g,'_'));
    const bounds=readBounds(node.bounds);
    if(!bounds)throw new Error('S108_NAVIGATION_BOUNDS_MISSING_'+label.toUpperCase().replace(/\s+/g,'_'));
    const [x1,y1,x2,y2]=bounds;
    const targetWidthDp=(x2-x1)/scale,targetHeightDp=(y2-y1)/scale;
    if(x1<left||y1<top||x2>right||y2>bottom||targetWidthDp<ANDROID_MIN_TOUCH_TARGET_DP||targetHeightDp<ANDROID_MIN_TOUCH_TARGET_DP)throw new Error('S108_TOUCH_TARGET_TOO_SMALL_'+label.toUpperCase().replace(/\s+/g,'_'));
    return {label,widthDp:targetWidthDp,heightDp:targetHeightDp};
  });
  return {widthDp,heightDp,targets};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [file,densityText]=process.argv.slice(2);
  if(!file||!densityText)throw new Error('S108_USAGE');
  const result=auditAndroidCandidateUi(await readFile(file,'utf8'),Number(densityText));
  console.log(`PASS S108 Android candidate UI hierarchy: ${result.widthDp}×${result.heightDp} dp landscape; ${result.targets.length} core navigation targets are at least ${ANDROID_MIN_TOUCH_TARGET_DP} dp.`);
}
