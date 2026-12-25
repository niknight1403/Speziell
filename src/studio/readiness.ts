import type { DbExecutor } from '../billing/entitlementService.js';
export async function readSpecialistReadiness(db:DbExecutor,userId:string){
  const {rows}=await db.query<{ id:string } & Record<string,unknown>>(
    'SELECT id,company_name,postal_code,city,latitude,longitude,service_radius_km FROM specialist_profiles WHERE user_id=$1',[userId]);
  const profile=rows[0]??null;
  if(!profile)return {profile:null,niches:[],ready:false};
  const {rows:niches}=await db.query<{ready:boolean} & Record<string,unknown>>(
    'SELECT * FROM specialist_niche_readiness WHERE specialist_id=$1 ORDER BY name_de,niche_id',[profile.id]);
  return {profile,niches,ready:niches.some(n=>n.ready)};
}
