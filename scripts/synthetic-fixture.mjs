import {createHash} from 'node:crypto';

const DNS_NAMESPACE=Buffer.from('6ba7b8109dad11d180b400c04fd430c8','hex');
const FIXTURE_NAME_PREFIX='speziell/internal-fixture/v1\0';
const kindPattern=/^[a-z][a-z0-9_-]{0,31}$/;

export const syntheticFixtureLocation=Object.freeze({
  postalCode:'00000',
  city:'Fixture City',
  region:'fixture-region',
  latitude:0,
  longitude:0
});

export function syntheticFixtureUuid(kind,seed){
  if(typeof kind!=='string'||!kindPattern.test(kind))throw new Error('SYNTHETIC_FIXTURE_KIND_INVALID');
  if(typeof seed!=='string'||seed.length===0||seed.length>128||seed!==seed.trim()||/[\u0000-\u001f\u007f]/u.test(seed))
    throw new Error('SYNTHETIC_FIXTURE_SEED_INVALID');
  const canonicalSeed=seed.normalize('NFKC');
  const bytes=createHash('sha1').update(DNS_NAMESPACE).update(FIXTURE_NAME_PREFIX+kind+'\0'+canonicalSeed,'utf8').digest().subarray(0,16);
  bytes[6]=(bytes[6]&0x0f)|0x50;
  bytes[8]=(bytes[8]&0x3f)|0x80;
  const hex=bytes.toString('hex');
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
}
