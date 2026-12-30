import {createHash} from 'node:crypto';
import {z} from 'zod';
import type {DbExecutor} from '../billing/entitlementService.js';
import type {Actor} from '../marketplace/marketplaceService.js';
import {ShowcaseError} from '../showcase/showcaseService.js';
import {adapterAvailable,AdapterFailure,prepareWithAdapter} from './adapter.js';
import type {IntegrationEnv} from './registry.js';
import {maskContacts} from '../monetization/rules.js';
import {containsUnsafeUnicodeControls,safeText} from '../text/safeText.js';
const revision=z.number().int().min(1).max(2147483647);
const capability=z.enum(['content','engineering','build','routing','revenue']);
const sourceSchema=z.discriminatedUnion('kind',[
 z.object({kind:z.literal('craft'),id:z.string().uuid(),revision,reviewRevision:revision}).strict(),
 z.object({kind:z.literal('unikate'),id:z.string().uuid(),revision,reviewRevision:z.null()}).strict(),
]);
export const createWorkSchema=z.object({requestId:z.string().uuid(),capability,brief:safeText(0,500,true),source:sourceSchema.nullable(),confirmed:z.literal(true)}).strict().refine(v=>(v.source===null?v.brief.length>=10:v.capability==='content'));
export const servicePrepareSchema=z.object({revision,confirmed:z.literal(true)}).strict();
export const workActionSchema=z.object({revision,action:z.enum(['prepare','review','pause','resume','stop'])}).strict();
type Source=z.infer<typeof sourceSchema>;type Create=z.infer<typeof createWorkSchema>;type Action=z.infer<typeof workActionSchema>;
type State='queued'|'draft_ready'|'reviewed'|'paused'|'stopped'|'blocked';
type Row={id:string;capability:z.infer<typeof capability>;brief:string|null;source_kind:Source['kind']|null;source_id:string|null;source_revision:number|null;source_review_revision:number|null;state:State;paused_from:'queued'|'draft_ready'|null;revision:number;result_kind:'local_template'|'local_checklist'|'local_service_draft'|null;result_text:string|null;created_at:Date;updated_at:Date;request_hash:string;service_attempt?:{revision:number;outcome:string;reason:string|null;createdAt:Date}|null;events?:{revision:number;event:string;actorRole:string;createdAt:Date}[]};
type SourceData={id:string;kind:Source['kind'];revision:number;review_revision:number|null;title:string;description:string;materials:string;technique:string};
const FIELDS=`w.id,w.capability,w.brief,w.source_kind,w.source_id,w.source_revision,w.source_review_revision,w.state,w.paused_from,w.revision,w.result_kind,w.result_text,w.created_at,w.updated_at,w.request_hash,(SELECT jsonb_build_object('revision',r.work_revision,'outcome',r.outcome,'reason',r.reason,'createdAt',r.created_at) FROM control_service_runs r WHERE r.work_id=w.id AND r.owner_user_id=w.owner_user_id ORDER BY r.work_revision DESC LIMIT 1) AS service_attempt`;
const EVENTS="(SELECT COALESCE(jsonb_agg(jsonb_build_object('revision',x.revision,'event',x.event,'actorRole',x.actor_role,'createdAt',x.created_at) ORDER BY x.revision DESC),'[]'::jsonb) FROM (SELECT revision,event,actor_role,created_at FROM control_work_events e WHERE e.work_id=w.id AND e.owner_user_id=w.owner_user_id ORDER BY revision DESC LIMIT 50) x) AS events";
const LOCK=1851716091,MAX_OWN=40,MAX_TOTAL=200;
const credentialLike=/\b(?:Bearer\s+|sk[-_](?:proj[-_])?|gh[pousr]_|AIza|xox[baprs]-)[A-Za-z0-9_-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:postgres(?:ql)?|mysql):\/\/[^\s]+|\b(?:api[_ -]?key|password|token|secret)\s*[:=]\s*\S+/i;
function admin(actor:Actor){if(actor.role!=='ADMIN')throw new ShowcaseError(403,'FORBIDDEN');}
export function normalizedBrief(value:string){const s=value.trim();if(s.length>500||containsUnsafeUnicodeControls(s,true)||maskContacts(s)!==s||credentialLike.test(s))throw new ShowcaseError(400,'CONTROL_BRIEF_PRIVATE');return s;}
function sourceText(value:string){const s=maskContacts(value);return credentialLike.test(s)?'[Vertraulicher Inhalt entfernt]':s;}
function ref(row:Row):Source|null{if(row.source_kind==='craft')return {kind:'craft',id:row.source_id!,revision:row.source_revision!,reviewRevision:row.source_review_revision!};if(row.source_kind==='unikate')return {kind:'unikate',id:row.source_id!,revision:row.source_revision!,reviewRevision:null};return null;}
function safe(row:Row){return {id:row.id,capability:row.capability,brief:row.brief,source:ref(row),state:row.state,pausedFrom:row.paused_from,revision:row.revision,result:row.result_kind&&row.result_text?{kind:row.result_kind,text:row.result_text}:null,createdAt:row.created_at,updatedAt:row.updated_at,serviceAttempt:row.service_attempt??null,events:row.events??[]};}
async function lock<T>(db:DbExecutor,work:(tx:DbExecutor)=>Promise<T>){if(!db.transaction)throw new ShowcaseError(503,'CONTROL_WORK_UNAVAILABLE');return db.transaction(async tx=>{await tx.query('SELECT pg_advisory_xact_lock($1)',[LOCK]);await tx.query("SELECT set_config('speziell.control_actor','ADMIN',true)");return work(tx);});}
async function currentSource(db:DbExecutor,source:Source):Promise<SourceData|null>{
  // Source lock is acquired before locking the task row; source triggers use the same order.
  const query=source.kind==='craft'?"SELECT id,'craft'::text AS kind,revision,moderation_revision AS review_revision,title,description,materials,technique FROM craft_cards WHERE id=$1 AND revision=$2 AND moderation_revision=$3 AND status='approved' AND rights_withdrawn_at IS NULL FOR SHARE":"SELECT id,'unikate'::text AS kind,revision,NULL::integer AS review_revision,title,description,materials,''::text AS technique FROM unikate_listings WHERE id=$1 AND revision=$2 AND state='approved' AND rights_withdrawn_at IS NULL FOR SHARE";
  return (await db.query<SourceData>(query,source.kind==='craft'?[source.id,source.revision,source.reviewRevision]:[source.id,source.revision])).rows[0]??null;
}
const checklists:Record<Exclude<z.infer<typeof capability>,'content'>,string[]>= {engineering:['Anforderungen und akzeptierte Änderungen festlegen.','Berechtigung, Datenzugriff und Abhängigkeiten prüfen.','Reale Tests und Änderungsnachweis verlangen.'],build:['Exakte Quellrevision und Prüfumgebung festlegen.','Build- und Testprotokoll sowie Artefaktsignatur verifizieren.','Kein Merge oder Deployment ohne die erforderliche Freigabe.'],routing:['Aufgabe und erforderliche Fähigkeiten festlegen.','Kostenfreie Route, Quoten und private lokale Ausführung prüfen.','Fehler, Ausweichrouten und echte Antwort verifizieren; kein bezahlter Fallback.'],revenue:['Annahmen und tatsächliche Nachfrage getrennt erfassen.','Bruttoumsatz, Kosten und Arbeitszeit getrennt rechnen.','Vor Veränderung von Preisen, Zahlungen oder Veröffentlichung Freigabe einholen.']};
export function prepareLocal(kind:z.infer<typeof capability>,brief:string,source:SourceData|null){
  if(kind==='content'){
    const lines=['Interne Entwurfsvorlage · lokal, keine KI-Ausführung oder Veröffentlichung.',...(source?['Titel: '+sourceText(source.title),'Beschreibung: '+sourceText(source.description),...(source.materials?['Material: '+sourceText(source.materials)]:[]),...(source.technique?['Technik: '+sourceText(source.technique)]:[])]:['Titel und Bildmaterial: noch festzulegen.']),...(brief?['Arbeitsauftrag: '+brief]:[]),'Vor Nutzung: Rechte, sachliche Angaben und Freigabe prüfen. Keine Qualitäts- oder Umsatzversprechen hinzufügen.'];
    return {kind:'local_template' as const,text:lines.join('\n')};
  }
  return {kind:'local_checklist' as const,text:['Lokale Checkliste · nicht ausgeführte Aufgaben.', 'Arbeitsauftrag: '+brief,...checklists[kind].map((s,i)=>`${i+1}. ${s}`),'Keine externe Ausführung, kein Test- oder Umsatzerfolg behauptet.'].join('\n')};
}
async function getRow(db:DbExecutor,actor:Actor,id:string,forUpdate=false){
  const row=(await db.query<Row>(`SELECT ${FIELDS},${EVENTS} FROM control_work_items w WHERE w.id=$1 AND w.owner_user_id=$2${forUpdate?' FOR UPDATE OF w':''}`,[id,actor.userId])).rows[0];
  if(!row)throw new ShowcaseError(404,'NOT_FOUND');return row;
}
export class ControlWorkService{
  constructor(private readonly db:DbExecutor,private readonly env:IntegrationEnv=process.env){}
  async sources(actor:Actor){admin(actor);const {rows}=await this.db.query<{id:string;kind:Source['kind'];revision:number;review_revision:number|null;title:string}>(`SELECT id,kind,revision,review_revision,title FROM (
    SELECT id,'craft'::text AS kind,revision,moderation_revision AS review_revision,title,submitted_at AS changed FROM craft_cards WHERE status='approved' AND rights_withdrawn_at IS NULL
    UNION ALL SELECT id,'unikate'::text,revision,NULL::integer,title,updated_at FROM unikate_listings WHERE state='approved' AND rights_withdrawn_at IS NULL
  ) s ORDER BY changed DESC,id LIMIT 80`);return {sources:rows.map(r=>({kind:r.kind,id:r.id,revision:r.revision,reviewRevision:r.review_revision,title:sourceText(r.title)}))};}
  async list(actor:Actor){admin(actor);const {rows}=await this.db.query<Row>(`SELECT ${FIELDS},${EVENTS} FROM control_work_items w WHERE w.owner_user_id=$1 ORDER BY w.updated_at DESC,w.id LIMIT $2`,[actor.userId,MAX_OWN]);return {items:rows.map(safe),limit:MAX_OWN,localAdapters:capability.options.filter(id=>adapterAvailable(id,this.env))};}
  async get(actor:Actor,id:string){admin(actor);return {item:safe(await getRow(this.db,actor,id))};}
  async create(actor:Actor,input:Create){
    admin(actor);const brief=normalizedBrief(input.brief),source=input.source?{...input.source,id:input.source.id.toLowerCase()}:null;
    if(!source&&brief.length<10||source&&input.capability!=='content')throw new ShowcaseError(400,'VALIDATION_FAILED');
    const hash=createHash('sha256').update(JSON.stringify([input.capability,brief,source?.kind??null,source?.id??null,source?.revision??null,source?.reviewRevision??null])).digest('hex');
    return lock(this.db,async tx=>{
      const existing=(await tx.query<{id:string;request_hash:string}>('SELECT id,request_hash FROM control_work_items WHERE owner_user_id=$1 AND request_id=$2',[actor.userId,input.requestId])).rows[0];
      if(existing){if(existing.request_hash!==hash)throw new ShowcaseError(409,'CONTROL_REQUEST_CONFLICT');return {item:safe(await getRow(tx,actor,existing.id)),replayed:true};}
      if(source&&!await currentSource(tx,source))throw new ShowcaseError(409,'CONTROL_SOURCE_STALE');
      const counts=(await tx.query<{own:number;total:number}>('SELECT count(*) FILTER(WHERE owner_user_id=$1)::int AS own,count(*)::int AS total FROM control_work_items',[actor.userId])).rows[0]!;
      if(counts.own>=MAX_OWN||counts.total>=MAX_TOTAL)throw new ShowcaseError(409,'CONTROL_WORK_LIMIT');
      const created=(await tx.query<{id:string}>(`INSERT INTO control_work_items(owner_user_id,request_id,request_hash,capability,brief,source_kind,source_id,source_revision,source_review_revision) SELECT id,$2,$3,$4,$5,$6,$7,$8,$9 FROM users WHERE id=$1 AND role='ADMIN' RETURNING id`,[actor.userId,input.requestId,hash,input.capability,brief,source?.kind??null,source?.id??null,source?.revision??null,source?.reviewRevision??null])).rows[0];
      if(!created)throw new ShowcaseError(403,'FORBIDDEN');return {item:safe(await getRow(tx,actor,created.id)),replayed:false};
    });
  }
  async servicePrepare(actor:Actor,id:string,input:z.infer<typeof servicePrepareSchema>){
    admin(actor);if(!this.db.transaction)throw new ShowcaseError(503,'CONTROL_WORK_UNAVAILABLE');
    // Row-only lock: no shared queue lock across bounded local HTTP. No source-linked task is eligible.
    return this.db.transaction(async tx=>{
      const row=await getRow(tx,actor,id,true);
      if(row.revision!==input.revision||row.state!=='queued'||row.source_id!==null||row.revision>=50)throw new ShowcaseError(409,'CONTROL_SERVICE_STATE');
      if((await tx.query('SELECT 1 FROM control_service_runs WHERE work_id=$1 AND owner_user_id=$2 AND work_revision=$3',[id,actor.userId,row.revision])).rows.length)throw new ShowcaseError(409,'CONTROL_SERVICE_ALREADY_ATTEMPTED');
      const requestId=createHash('sha256').update(row.id+':'+row.revision).digest('hex');
      let draft:string;try{draft=await prepareWithAdapter(row.capability,this.env,row.brief!,requestId);}
      catch(error){const reason=error instanceof AdapterFailure?error.reason:'UNAVAILABLE';
        await tx.query("INSERT INTO control_service_runs(work_id,owner_user_id,work_revision,outcome,reason) VALUES($1,$2,$3,'refused',$4)",[id,actor.userId,row.revision,reason]);
        return {item:safe(await getRow(tx,actor,id)),received:false};}
      await tx.query("INSERT INTO control_service_runs(work_id,owner_user_id,work_revision,outcome) VALUES($1,$2,$3,'draft_received')",[id,actor.userId,row.revision]);
      await tx.query("SELECT set_config('speziell.control_actor','ADMIN',true)");
      await tx.query("UPDATE control_work_items SET state='draft_ready',result_kind='local_service_draft',result_text=$3,revision=revision+1,updated_at=now() WHERE id=$1 AND owner_user_id=$2",[id,actor.userId,draft]);
      return {item:safe(await getRow(tx,actor,id)),received:true};
    });
  }
  async action(actor:Actor,id:string,input:Action){
    admin(actor);return lock(this.db,async tx=>{
      const snapshot=await getRow(tx,actor,id),source=ref(snapshot),data=source&&input.action!=='stop'?await currentSource(tx,source):null;
      const row=await getRow(tx,actor,id,true);
      if(row.state==='stopped'||row.state==='blocked')throw new ShowcaseError(409,'CONTROL_WORK_STATE');
      // A stop is monotonic: a concurrently completed prepare or pause must not defeat the operator's stop.
      if(row.revision!==input.revision&&!(input.action==='stop'&&input.revision<row.revision))throw new ShowcaseError(409,'CONTROL_REVISION_CONFLICT');
      if(source&&!data&&input.action!=='stop'){
        await tx.query("UPDATE control_work_items SET state='blocked',revision=revision+1,brief=NULL,result_kind=NULL,result_text=NULL,paused_from=NULL,updated_at=now() WHERE id=$1 AND owner_user_id=$2",[id,actor.userId]);return {item:safe(await getRow(tx,actor,id))};
      }
      if(row.revision>=50&&input.action!=='stop')throw new ShowcaseError(409,'CONTROL_WORK_LIMIT');
      let state:State,pausedFrom:Row['paused_from']=null,resultKind=row.result_kind,resultText=row.result_text,brief=row.brief;
      switch(input.action){
        case 'prepare':{if(row.state!=='queued')throw new ShowcaseError(409,'CONTROL_WORK_STATE');const result=prepareLocal(row.capability,row.brief??'',data);state='draft_ready';resultKind=result.kind;resultText=result.text;break;}
        case 'review':if(row.state!=='draft_ready')throw new ShowcaseError(409,'CONTROL_WORK_STATE');state='reviewed';break;
        case 'pause':if(row.state!=='queued'&&row.state!=='draft_ready')throw new ShowcaseError(409,'CONTROL_WORK_STATE');state='paused';pausedFrom=row.state;break;
        case 'resume':if(row.state!=='paused'||!row.paused_from)throw new ShowcaseError(409,'CONTROL_WORK_STATE');state=row.paused_from;break;
        case 'stop':state='stopped';resultKind=null;resultText=null;brief=null;break;
      }
      await tx.query('UPDATE control_work_items SET state=$3,paused_from=$4,result_kind=$5,result_text=$6,brief=$7,revision=revision+1,updated_at=now() WHERE id=$1 AND owner_user_id=$2',[id,actor.userId,state,pausedFrom,resultKind,resultText,brief]);
      return {item:safe(await getRow(tx,actor,id))};
    });
  }
}
