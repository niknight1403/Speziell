/** Generic contracts only: never serialize endpoint addresses, credentials or
 * provider names. I01 classifies configuration, not remote-service health.
 * Actual probes/adapters are separate and must prove safe, free operation. */
import { containsUnsafeUnicodeControls } from '../text/safeText.js';
export const externalCapabilities=[
  {id:'content',prefix:'SPEZIELL_CAPABILITY_CONTENT',label:'Content-Studio',purpose:'Interne Präsentations- und Textentwürfe'},
  {id:'engineering',prefix:'SPEZIELL_CAPABILITY_ENGINEERING',label:'Entwicklungs-Agenten',purpose:'Begrenzte Entwicklungsaufträge und nachvollziehbare Ergebnisse'},
  {id:'build',prefix:'SPEZIELL_CAPABILITY_BUILD',label:'Build-Runner',purpose:'Prüfbare Build- und Testaufträge'},
  {id:'routing',prefix:'SPEZIELL_CAPABILITY_ROUTING',label:'KI- und Werkzeug-Routing',purpose:'Kostenlimitierte Modell- und Werkzeugrouten, privat nur lokal'},
  {id:'revenue',prefix:'SPEZIELL_CAPABILITY_REVENUE',label:'Umsatzplanung',purpose:'Interne Kennzahlen und geprüfte Erlösszenarien'},
] as const;
export type CapabilityId=typeof externalCapabilities[number]['id'];
export type IntegrationEnv=Readonly<Record<string,string|undefined>>;
export type RegistryStatus='available_local'|'not_configured'|'disabled'|'blocked'|'configured_unverified';
export type CapabilityView={id:CapabilityId|'craft'|'unikate'|'inquiries'|'pilot';label:string;purpose:string;status:RegistryStatus;reason:string;connectionVerified:boolean;scope:'local'|'external';costVerified:boolean};
const loopback=new Set(['127.0.0.1','[::1]']);
function endpointIsSyntacticallySafe(raw:string){
  // Syntactic gate only, not host authorization, DNS/SSRF or health proof.
  if(raw.length>1024||raw.trim()!==raw||raw.includes(' ')||containsUnsafeUnicodeControls(raw))return false;
  try{const u=new URL(raw);return !u.username&&!u.password&&!u.search&&!u.hash&&(u.protocol==='https:'||u.protocol==='http:'&&loopback.has(u.hostname));}catch{return false;}
}
export function configuredCapabilities(env:IntegrationEnv):CapabilityView[]{
  return externalCapabilities.map(({id,prefix,label,purpose})=>{
    const enabled=env[prefix+'_ENABLED'],endpoint=env[prefix+'_ENDPOINT'],token=env[prefix+'_TOKEN'],cost=env[prefix+'_COST_POLICY'];
    const base={id,label,purpose,scope:'external' as const,connectionVerified:false,costVerified:false};
    if(enabled==='false')return {...base,status:'disabled',reason:'OPERATOR_DISABLED'};
    if(!enabled&&!endpoint&&!token&&!cost)return {...base,status:'not_configured',reason:'MISSING_CONFIGURATION'};
    if(enabled!=='true'||!endpoint||!token||!cost)return {...base,status:'blocked',reason:'INCOMPLETE_CONFIGURATION'};
    if(cost!=='strict-free')return {...base,status:'blocked',reason:'COST_POLICY_REQUIRED'};
    if(!endpointIsSyntacticallySafe(endpoint)||token.length<16||token.length>2048||token.includes(' ')||containsUnsafeUnicodeControls(token))return {...base,status:'blocked',reason:'UNSAFE_CONFIGURATION'};
    return {...base,status:'configured_unverified',reason:'CONNECTION_NOT_VERIFIED'};
  });
}
/** Local read-only views exist in the same service/DB, not new deployments.
 * The caller adds them only after a successful actual database snapshot. */
export function localCapabilities():CapabilityView[]{
  return ([
    ['craft','Meisterstücke','Interne Projekt- und Medienprüfung'],
    ['unikate','Unikate','Interner Katalog und unverbindliche Anfragen'],
    ['inquiries','Handwerksanfragen','Interne Nachfrage und Angebotsstatus'],
    ['pilot','Pilot','Interne Pilotsteuerung und Nachweise'],
  ] as const).map(([id,label,purpose])=>({id,label,purpose,status:'available_local',reason:'LOCAL_DATABASE_READ',connectionVerified:true,scope:'local',costVerified:false}));
}
