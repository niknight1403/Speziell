// Generated from synthetic pixels. No source photo or personal data.
import { encode } from 'jpeg-js';
export function syntheticJpeg(seed=1){
  if(!Number.isSafeInteger(seed)||seed<0||seed>0xffffffff)throw new Error('SYNTHETIC_FIXTURE_SEED_INVALID');
  const width=32,height=24,data=Buffer.alloc(width*height*4);
  for(let i=0;i<width*height;i++){data[i*4]=(i+seed*31)%256;data[i*4+1]=(i*3+seed*19)%256;data[i*4+2]=120;data[i*4+3]=255;}
  return Buffer.from(encode({data,width,height},85).data);
}
export function attachFixtureMetadata(jpeg){
  const label=Buffer.from('Exif GPS-GEHEIM','latin1');
  return Buffer.concat([jpeg.subarray(0,2),Buffer.from([0xff,0xe1,0,label.length+2]),label,jpeg.subarray(2),Buffer.from('ANHANG')]);
}
export async function uploadSyntheticReference(base,token,nicheId,seed=1){
  const auth={authorization:'Bearer '+token};
  const upload=await fetch(base+'/media',{method:'POST',headers:{...auth,'content-type':'image/jpeg'},body:syntheticJpeg(seed)});
  if(upload.status!==201)throw Error('SYNTHETIC_MEDIA_UPLOAD_FAILED');
  const key=(await upload.json()).fileKey;
  const link=await fetch(base+'/studio/portfolio',{method:'PUT',headers:{...auth,'content-type':'application/json'},body:JSON.stringify({nicheId,title:'Synthetische CI-Referenz',fileKey:key})});
  if(!link.ok||!(await link.json()).added)throw Error('SYNTHETIC_REFERENCE_LINK_FAILED');
  return key;
}
