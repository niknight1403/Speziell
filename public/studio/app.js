const ERRORS = {
  CHECKOUT_UNAVAILABLE:'Der Stripe-Test ist gerade nicht erreichbar. Bitte versuche es später erneut.',
  INVALID_CREDENTIALS: 'E-Mail oder Passwort stimmt nicht.', UNAUTHORIZED: 'Bitte neu anmelden.',
  FORBIDDEN: 'Dafür fehlt dir die Berechtigung.', PROFILE_MISSING: 'Lege zuerst in der App dein Betriebsprofil an.',
  VALIDATION_FAILED: 'Bitte prüfe deine Eingaben.', INVALID_FILE: 'Nur Fotos und PDF-Dateien sind möglich.',
  COLLECTION_LIMIT:'Maximal vier eigene Galerien im Testbetrieb.', COLLECTION_NOT_READY:'Die Galerie kann erst mit allen ursprünglichen freigegebenen Arbeitsproben freigegeben werden.',
  CONTROL_WORK_UNAVAILABLE:'Aufgaben derzeit nicht verfügbar.', CONTROL_WORK_LIMIT:'Das interne Aufgabenlimit ist erreicht.', CONTROL_WORK_STATE:'Diese Aktion passt nicht zum aktuellen Aufgabenstatus.', CONTROL_REVISION_CONFLICT:'Die Aufgabe hat eine neuere Fassung. Bitte neu laden.', CONTROL_SOURCE_STALE:'Die Quelle ist nicht mehr in dieser Fassung freigegeben.', CONTROL_REQUEST_CONFLICT:'Dieser Auftrag wurde bereits mit anderen Angaben erstellt.', CONTROL_BRIEF_PRIVATE:'Bitte keine Kontakt-, Zugangsdaten oder privaten Links im Arbeitsauftrag angeben.',
  CONTROL_BUSINESS_UNAVAILABLE:'Geschäftsdaten derzeit nicht verfügbar.', FOLLOWUP_SOURCE_STALE:'Anfrage oder Angebot wurde geändert. Bitte Geschäftsdaten aktualisieren.', FOLLOWUP_REVISION_CONFLICT:'Der Entwurf ist nicht mehr in dieser Fassung verfügbar. Bitte aktualisieren.', FOLLOWUP_ALREADY_EXISTS:'Für diese Fassung existiert bereits ein interner Folgeentwurf.', FOLLOWUP_REQUEST_CONFLICT:'Dieser Auftrag wurde bereits mit anderen Angaben erstellt.', FOLLOWUP_LIMIT:'Das private Folgeentwurfslimit ist erreicht.',
  CONTROL_CENTER_UNAVAILABLE:'Systemdaten derzeit nicht verfügbar. Es werden keine Kennzahlen geschätzt.',
  UNIKATE_SAFETY_REQUIRED:'Für diese Fassung fehlt die Sicherheitserklärung.', UNIKATE_REPORT_RESOLVED:'Die Meldung wurde bereits geprüft.',
  UNIKATE_REVISION_CONFLICT:'Das Unikat wurde geändert. Bitte Studio neu laden.', UNIKATE_RIGHTS_WITHDRAWN:'Darstellungsrechte wurden zurückgezogen.', UNIKATE_NOT_READY:'Das Unikat ist nicht prüfbereit.',
  CRAFT_RIGHTS_WITHDRAWN:'Darstellungsrechte wurden zurückgezogen. Eine neue Rechtebestätigung ist erforderlich.',
  CRAFT_REVISION_CONFLICT:'Dieser Beitrag wurde geändert. Lade die aktuelle Fassung neu, bevor du prüfst oder speicherst.',
  CRAFT_INVALID_MEDIA:'Bitte ein echtes Foto oder kurzes MP4 (max. 4 MB, 12 Sekunden) wählen.', CRAFT_LIMIT:'Das kostenlose Galerie-Limit ist erreicht. Lösche einen eigenen Beitrag.', CRAFT_DUPLICATE:'Dieses Medium ist bereits eingereicht.', CRAFT_VIDEO_UNAVAILABLE:'Videoprüfung ist auf diesem Server noch nicht verfügbar.',
  NICHE_REQUIRED:'Wähle einen aktiven Fachbereich.', FILE_BUSY:'Bildprüfung ausgelastet. Bitte versuche es gleich erneut.', BAD_REQUEST: 'Die Datei ist zu groß oder ungültig (höchstens 5 MB).', FILE_LIMIT: 'Du hast die Höchstzahl von 100 Dateien erreicht.',
  SLOT_LIMIT: 'Alle Projektplätze deines Tarifs sind belegt.', DUPLICATE_PROJECT: 'Zu diesem Auftrag gibt es schon ein Projekt.',
  NO_CREDITS: 'Dafür reichen deine Credits nicht.', RATE_LIMITED: 'Zu viele Anfragen. Bitte warte eine Minute.',
  NOT_ALLOWED_NOW: 'Das ist gerade nicht möglich.', NOT_FOUND: 'Nicht gefunden.',
  PILOT_EVIDENCE_SNAPSHOT_INVALID:'Historischer Nachweis ist nicht vollständig lesbar.',
  PILOT_LEGAL_REQUIRED: 'Das rechtliche Gate ist geschlossen oder muss erneut bestätigt werden.', PILOT_LEGAL_NOTICES_REQUIRED:'Impressum und Datenschutzhinweise sind noch nicht vollständig freigegeben.', PILOT_NOT_RUNNING:'Pilot läuft nicht.', PILOT_INVALID_TRANSITION:'Diese Statusänderung ist nicht zulässig.', PILOT_FINISHED:'Der Pilot ist beendet.', PILOT_NOT_FINISHED:'Der Pilot ist noch nicht beendet.', PILOT_PROFILE_UNVERIFIED:'Kein passendes oder bereits verknüpftes Profil.', PILOT_INQUIRY_UNVERIFIED:'Keine gültige, im Pilotzeitraum qualifizierte Anfrage.', PILOT_CANDIDATE_LIMIT:'Maximal 200 Kandidaten.', PILOT_INVALID_SOURCE:'Ungültige öffentliche Quellen-URL.',
};
const KINDS = { MATERIAL: 'Material', TOOL: 'Werkzeug', CERTIFICATE: 'Zertifikat' };
const main = document.getElementById('main');
const message = document.getElementById('message');
const logout = document.getElementById('logout');
const a11y=window.SpeziellA11y;
let token = sessionStorage.getItem('studio-token');
let sessionEpoch=0;
function assertSession(epoch){if(epoch!==sessionEpoch){const e=new Error('Sitzung gewechselt');e.code='STALE_SESSION';throw e;}}
let objectUrls = [];

function say(text,error=false,moveFocus=error){message.className=error?'error':'';a11y.announce(message,text,error,moveFocus);}

/** Baut Elemente nur über textContent: Nutzereingaben werden nie als HTML gelesen. */
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c !== null));
  return node;
}

async function request(method, path, body) {
  const epoch=sessionEpoch,requestToken=token;
  const headers=requestToken?{authorization:'Bearer '+requestToken}:{};
  let payload;
  if (body instanceof Blob) { headers['content-type'] = body.type; payload = body; }
  else if (body !== undefined) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
  let res;
  try {res=await fetch(path,{method,headers,body:payload});}catch{assertSession(epoch);throw new Error('Keine Verbindung zum Server. Prüfe den aktuellen Stand, bevor du erneut sendest.');}
  assertSession(epoch);
  if(!res.ok){
    const code=(await res.json().catch(()=>({}))).error;assertSession(epoch);
    if(res.status===401&&requestToken&&token===requestToken){clearLocalSession();say('Sitzung beendet. Bitte neu anmelden.',true);}
    throw new Error(ERRORS[code] ?? 'Etwas ist schiefgelaufen. Bitte versuche es erneut.');
  }
  return res;
}
const api=async (...args)=>{const epoch=sessionEpoch;const data=await (await request(...args)).json();assertSession(epoch);return data;};

function clearLocalSession(){window.SpeziellCraft.clear();sessionEpoch++;token=null;sessionStorage.removeItem('studio-token');delete message.dataset.logoutStatus;say('');showLogin(true);return sessionEpoch;}
async function signOut(){
  const previous=token;
  const epoch=clearLocalSession();message.dataset.logoutStatus='pending';say('Lokal abgemeldet. Serverabmeldung wird bestätigt …');
  if(!previous){message.dataset.logoutStatus='confirmed';say('Abgemeldet.');return;}
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),5000);
  let confirmed=false;
  try{
    const response=await fetch('/auth/logout',{method:'POST',headers:{authorization:'Bearer '+previous},cache:'no-store',signal:controller.signal});
    const outcome=await response.json().catch(()=>null);
    confirmed=(response.status===401&&outcome?.error==='UNAUTHORIZED')||(response.ok&&outcome?.revoked===true);
  }catch{}finally{clearTimeout(timer);}
  if(epoch!==sessionEpoch||token!==null)return;
  message.dataset.logoutStatus=confirmed?'confirmed':'failed';
  if(!confirmed)say('Nur lokal abgemeldet. Die Serverabmeldung konnte nicht bestätigt werden. Die vorherige Sitzung kann bis zu ihrem Ablauf noch gültig sein.',true);
  else if(!token)say('Sitzung beendet.');
}
logout.addEventListener('click',()=>{void signOut();});

function button(text, work, quiet = false) {
  const node = el('button', { type: 'button', textContent: text, className: quiet ? 'quiet' : '' });
  node.addEventListener('click', () => run(node, work));
  return node;
}
async function run(node,work){
  if(node.disabled)return;
  const epoch=sessionEpoch,hadFocus=document.activeElement===node;
  node.disabled=true;node.setAttribute('aria-busy','true');say('Einen Moment …');
  try{const result=await work();if(epoch===sessionEpoch)say(result??'');}
  catch(err){if(epoch===sessionEpoch&&err.code!=='STALE_SESSION')say(err.message,true);}
  finally{node.disabled=false;node.removeAttribute('aria-busy');a11y.restore(node,hadFocus);}
}
function field(text, props = {}) {
  const input = el('input', { required: true, ...props });
  return { input, node: el('label', {}, text, input) };
}
function select(text, options) {
  const input = el('select', {}, ...options.map(([value, name]) => el('option', { value, textContent: name })));
  if (options[0]) input.value = options[0][0];
  return { input, node: el('label', {}, text, input) };
}
function form(fields, submitText, work) {
  const submit = el('button', { type: 'submit', textContent: submitText });
  const node = el('form', {}, ...fields.map((f) => f.node), submit);
  node.addEventListener('submit', (event) => { event.preventDefault(); return run(submit, work); });
  return a11y.bindForm(node,submitText);
}

const slug = (text) => text.trim().toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

/** Verkleinert Fotos im Browser auf höchstens 1600 Pixel; dabei entfallen auch die Aufnahmedaten. */
async function toJpeg(file) {
  let bitmap;
  try { bitmap = await createImageBitmap(file); } catch { throw new Error('Dieses Foto kann dein Browser nicht lesen. Nutze JPG oder PNG.'); }
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const canvas = el('canvas', { width: Math.round(bitmap.width * scale), height: Math.round(bitmap.height * scale) });
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.82));
  if (!blob) throw new Error('Das Foto konnte nicht umgewandelt werden.');
  return blob;
}
async function upload(input) {
  const epoch=sessionEpoch;
  const file = input.files[0];
  if (!file) throw new Error('Bitte wähle eine Datei aus.');
  const data=file.type==='application/pdf'?file:await toJpeg(file);assertSession(epoch);
  return (await api('POST','/media',data)).fileKey;
}

async function blobUrl(key) {
  const epoch=sessionEpoch;const blob=await (await request('GET', `/media/${encodeURIComponent(key)}`)).blob();assertSession(epoch);
  const url=URL.createObjectURL(blob);
  objectUrls.push(url);
  return url;
}
function photos(p) {
  return el('div', { className: 'photos' }, ...[[p.before_key, 'Vorher'], [p.after_key, 'Nachher']].map(([key, alt]) => {
    const img = el('img', { alt });
    blobUrl(key).then((url) => { img.src = url; }).catch(() => { img.alt = `${alt}: Foto nicht verfügbar`; });
    return img;
  }));
}
async function download(key) {
  const link = el('a', { href: await blobUrl(key), download: `nachweis-${key}` });
  document.body.append(link);
  link.click();
  link.remove();
}
const section = (title, ...children) => el('section', {}, el('h2', { textContent: title }), ...children);
const hint = (text) => el('p', { className: 'hint', textContent: text });
const listOr = (items, empty) => (items.length ? items : [hint(empty)]);
function show(...nodes) {
  window.SpeziellCraft.closePreviews();
  objectUrls.forEach((url)=>URL.revokeObjectURL(url));
  objectUrls=[];
  logout.hidden=!token;
  const hadContent=main.children.length>0;
  main.replaceChildren(...nodes);
  a11y.prepare(main);
  if(hadContent||token)a11y.focusHeading(main);
}
function showRecovery(){
  show(section('Verbindung wiederherstellen',hint('Deine Sitzung bleibt erhalten. Lade die Daten erneut oder melde dich ab.'),button('Erneut versuchen',load)));
}
function showLogin(moveFocus=false) {
  const email = field('E-Mail', { type: 'email', autocomplete: 'username' });
  const password = field('Passwort', { type: 'password', autocomplete: 'current-password' });
  show(section('Anmelden', hint('Nutze dieselben Zugangsdaten wie in der App.'), form([email, password], 'Anmelden', async () => {
    token = (await api('POST', '/auth/login', { email: email.input.value, password: password.input.value })).token;
    sessionEpoch++;delete message.dataset.logoutStatus;say('');
    sessionStorage.setItem('studio-token', token);
    const epoch=sessionEpoch;try{await load();}catch(err){if(epoch===sessionEpoch&&err.code!=='STALE_SESSION'){showRecovery();say(err.message,true);}}
  })));
  if(moveFocus)a11y.focusHeading(main);
}

const euros=value=>Number(value).toLocaleString('de-DE',{style:'currency',currency:'EUR'});
const bookingDate=value=>new Date(value).toLocaleDateString('de-DE',{timeZone:'Europe/Berlin'});

function balancePanel(balance){
  const rows=el('div',{className:'statement'});
  const labels={PURCHASE:'Kauf',UNLOCK:'Kontakt freigeschaltet',REFUND:'Gutschrift',BOOST:'Projekt hervorgehoben'};
  const refresh=button('Buchungen anzeigen',async()=>{
    const data=await api('GET','/studio/billing');
    refresh.textContent='Buchungen aktualisieren';
    rows.replaceChildren(...listOr(data.history.map(entry=>el('div',{},
      el('span',{},bookingDate(entry.created_at)+' · '+(labels[entry.reason]||entry.reason)),
      el('strong',{},(entry.delta>0?'+':'')+entry.delta))),'Noch keine Buchungen.'));
    if(Object.keys(data.packs).length){
      rows.append(el('h3',{},'Stripe-Testbereich'),hint('Nur Testdaten verwenden. Keine Abbuchung und keine nutzbaren Credits.'));
      if(/; wv\)/i.test(navigator.userAgent))rows.append(hint('Öffne das Studio für den Test im Browser.'));
      else for(const [credits,cents] of Object.entries(data.packs)){
        const id=crypto.randomUUID();
        rows.append(button(credits+' Test-Credits · '+euros(cents/100),async()=>{
          if(!confirm('Stripe im Testmodus öffnen? Verwende ausschließlich Testdaten.'))return;
          const session=await api('POST','/studio/test-checkout',{id,credits:Number(credits)});
          if(new URL(session.url).origin!=='https://checkout.stripe.com')throw new Error('Ungültiges Checkout-Ziel.');
          location.assign(session.url);
        }));
      }
    }
    if(data.tests.length)rows.append(el('h3',{},'Testvorgänge'),...data.tests.map(t=>el('div',{},
      el('span',{},bookingDate(t.created_at)+' · '+t.credits+' Test-Credits'),
      el('strong',{},t.paid_at?'Test bestätigt':'Unbestätigt'))));
  },true);
  const panel=section('Guthaben',el('strong',{className:'balance'},balance+' Credits'),
    hint('Eine Kontaktfreischaltung kostet 2 Credits, eine Hervorhebung 10 Credits. Hier findest du die letzten 20 Buchungen.'),refresh,rows);
  const result=new URLSearchParams(location.search).get('checkout');
  if(result==='return'||result==='cancel'){
    panel.prepend(hint(result==='cancel'?'Test abgebrochen.':'Zurück von Stripe. Den Teststatus findest du unter Buchungen.'));
    history.replaceState(null,'','/studio');
    queueMicrotask(()=>{if(panel.isConnected){panel.scrollIntoView();refresh.click();}});
  }
  return panel;
}

function monthlyFees(){
  const berlin=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Berlin',year:'numeric',month:'2-digit'}).format(new Date());
  const month=field('Abrechnungsmonat',{type:'month',value:berlin,min:'2000-01',max:'9999-12',pattern:'[0-9]{4}-[0-9]{2}'});
  const result=el('div',{className:'statement'});
  let revision=0;
  month.input.addEventListener('input',()=>{revision++;result.replaceChildren();});
  const query=form([month],'Monat auswerten',async()=>{
    const version=++revision;
    const data=await api('GET','/reports/platform-fees?month='+encodeURIComponent(month.input.value));
    if(version!==revision)return;
    const total=data.rows.reduce((sum,row)=>sum+row.orders,0);
    result.replaceChildren(el('strong',{className:'balance'},euros(data.totalFeeEur)),
      hint(data.month+' · '+total+' abgeschlossene Aufträge · '+data.rows.length+' Betriebe'),
      ...data.rows.map(row=>el('div',{},el('span',{},row.company_name+' · '+row.orders+'×'),el('strong',{},euros(row.fee_eur)))));
  });
  return section('Plattformgebühren',hint('Berechnete Provisionen aus abgeschlossenen Aufträgen nach Berliner Zeit. Zahlungseingänge werden hier nicht erfasst.'),query,result);
}
async function craftMedia(row,signal,kind='craft'){
  const epoch=sessionEpoch,requestToken=token;
  return window.SpeziellCraft.loadRemote(row,signal,requestToken,()=>assertSession(epoch),()=>{
    if(epoch===sessionEpoch&&token===requestToken){clearLocalSession();say('Sitzung beendet. Bitte neu anmelden.',true);}
  },kind);
}
function mediaBase64(blob){return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onerror=()=>reject(new Error('Datei ist nicht lesbar.'));reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.readAsDataURL(blob);});}
async function craftOwnCollections(cards,reload){
  const {collections}=await api('GET','/craft/collections?scope=own');
  const title=field('Galerietitel',{minLength:3,maxLength:100,placeholder:'z. B. Vom Rohboden zum Unikat'});
  const description=el('textarea',{required:true,minLength:15,maxLength:1200,rows:4});
  const picks=cards.map(c=>({id:c.id,input:el('input',{type:'checkbox',className:'craft-checkbox',value:c.id}),title:c.title}));
  const rights=el('input',{type:'checkbox',required:true,className:'craft-checkbox'});
  const fieldset=el('fieldset',{className:'craft-picks'},el('legend',{textContent:'Zwei bis sechs Arbeitsproben auswählen'}),...picks.map(p=>el('label',{className:'craft-rights'},p.input,p.title)));
  const submit=form([title,{input:description,node:el('label',{},'Projekt und Besonderheiten beschreiben',description)},{node:fieldset},{input:rights,node:el('label',{className:'craft-rights'},rights,'Ich darf diese Arbeitsproben gemeinsam im internen Test zeigen.')}], 'Projektgalerie anlegen',async()=>{
    const cardIds=picks.filter(p=>p.input.checked).map(p=>p.id);
    if(cardIds.length<2||cardIds.length>6||!rights.checked)throw new Error('Zwei bis sechs eigene Arbeitsproben und die Rechtebestätigung sind erforderlich.');
    await api('POST','/craft/collections',{title:title.input.value,description:description.value,cardIds,rights:true});
    return reload('Projektgalerie angelegt. Separate Admin-Prüfung erforderlich.');
  });
  submit.id='craft-collection-form';submit.querySelector('button').disabled=cards.length<2;
  return section('Projektgalerien',hint('Kombiniere zwei bis sechs vorhandene Foto- und Videobeiträge zu einem Projekt. Dateien werden nicht kopiert und bleiben beim Löschen einer Galerie erhalten. Fehlende oder widerrufene Beiträge blenden die Galerie aus.'),submit,
    ...listOr(collections.map(row=>window.SpeziellCraft.collection(row,{el,button,load:craftMedia,showStatus:true,history:craftHistory,withdraw:async(id,revision)=>{if(!confirm('Darstellungsrechte für die Galerie zurückziehen? Eine erneute Freigabe erfordert eine neue Galerie.'))return '';window.SpeziellCraft.closePreviews();await api('POST','/craft/collections/'+id+'/withdraw',{revision});return reload('Darstellungsrechte zurückgezogen.');},remove:async id=>{
      if(!confirm('Nur die Galerie löschen, einzelne Arbeitsproben behalten?'))return '';window.SpeziellCraft.closePreviews();await api('DELETE','/craft/collections/'+id);return reload('Galerie gelöscht, Arbeitsproben bleiben erhalten.');
    }})),'Noch keine Projektgalerien.'));
}
async function craftReviewCollections(){
  const {collections}=await api('GET','/craft/collections?scope=review');
  return section('Projektgalerien intern prüfen',hint('Eine Galerie wird erst nach individueller Freigabe sämtlicher ursprünglicher Arbeitsproben sichtbar.'),
    ...listOr(collections.map(row=>window.SpeziellCraft.collection(row,{el,button,load:craftMedia,showStatus:true,history:craftHistory,review:async(id,approved,revision,reason)=>{
      if(!confirm(approved?'Diese zusammengehörige Projektgalerie im internen Test freigeben?':'Diese Projektgalerie ausblenden?'))return '';
      window.SpeziellCraft.closePreviews();await api('POST','/craft/collections/'+id+'/review',{approved,revision,reason});await showAdmin();return 'Galerieprüfung gespeichert.';
    }})),'Keine Projektgalerien.'));
}
const craftHistoryLabels={submitted:'Eingereicht',edited:'Neue Fassung',approved:'Freigegeben',hidden:'Ausgeblendet',rights_withdrawn:'Darstellungsrechte zurückgezogen',member_changed:'Arbeitsprobe geändert – Galerie erneut prüfen',deleted:'Gelöscht'};
const craftReasonLabels={submitted:'Rechte bestätigt',edited:'Rechte erneut bestätigt',reviewed:'Interne Prüfung',rights_unverified:'Rechte nicht geklärt',privacy:'Datenschutz',quality:'Darstellung unzureichend',other:'Sonstiger Prüfgrund',owner_withdrawn:'Betrieb hat Rechte zurückgezogen',member_changed:'Mitglied geändert',deleted:'Löschung',system:'Technische Änderung'};
function craftHistory(kind,id,scope){
  const host=el('div',{className:'craft-history-results'});
  const load=button('Prüfverlauf laden',async()=>{
    const epoch=sessionEpoch;
    const path=kind?'/craft/'+(kind==='card'?'cards':'collections')+'/'+id+'/history':'/craft/history?scope='+scope;
    const result=await api('GET',path);assertSession(epoch);if(!host.isConnected)return '';
    host.replaceChildren(...listOr(result.events.map(event=>el('article',{className:'craft-history-event'},el('strong',{textContent:craftHistoryLabels[event.event]??'Prüfereignis'}),
      el('p',{textContent:craftReasonLabels[event.reason]??'Interne Änderung'}),el('p',{className:'craft-byline',textContent:(event.entity_type==='card'?'Meisterstück':'Galerie')+' '+event.entity_id.slice(0,8)+' · Prüfung '+event.revision+' · '+({ADMIN:'Admin',SPECIALIST:'Betrieb',SYSTEM:'System'}[event.actor_role]??'System')+' · '+new Date(event.created_at).toLocaleString('de-DE')}))), 'Noch kein protokolliertes Ereignis.'));
    if(result.more)host.append(hint('Die letzten 100 Ereignisse werden angezeigt. Ältere Vorgänge bleiben im internen Prüfbestand.'));
    return 'Prüfverlauf geladen.';
  });
  return el('details',{className:'craft-history',...(kind?{}:{id:'craft-recent-history'})},el('summary',{textContent:kind?'Prüfverlauf':'Prüfverlauf – auch gelöschte Einträge'}),load,host);
}
function craftDetailsFields(row={}){
  const materials=field('Materialien (optional)',{name:'materials',required:false,maxLength:200,value:row.materials??'',placeholder:'Welche Werkstoffe setzt du ein?'});
  const technique=field('Spezialtechnik (optional)',{name:'technique',required:false,maxLength:240,value:row.technique??'',placeholder:'Welche Methode macht deine Arbeit besonders?'});
  const applications=field('Einsatzmöglichkeiten (optional)',{name:'applications',required:false,maxLength:320,value:row.applications??'',placeholder:'Wo lässt sich deine Idee einsetzen?'});
  const fields=[materials,technique,applications];
  return {fields,inputs:fields.map(f=>f.input),values:()=>Object.fromEntries(fields.map(f=>[f.input.name,f.input.value]))};
}
function craftEdit(row,reload){
  const category=select('Art der besonderen Arbeit',window.SpeziellCraft.categories.map(([id,label])=>[id,label]));category.input.value=row.category;
  const title=field('Name deiner Idee',{name:'title',minLength:3,maxLength:100,value:row.title});
  const description=el('textarea',{name:'description',required:true,minLength:15,maxLength:1200,rows:4,value:row.description});
  const details=craftDetailsFields(row);
  const rights=el('input',{type:'checkbox',required:true,className:'craft-checkbox'});
  const edit=form([category,title,{input:description,node:el('label',{},'Was kannst du, das andere selten anbieten?',description)},...details.fields,{input:rights,node:el('label',{className:'craft-rights'},rights,'Ich bestätige, dass diese Angaben keine Kunden- oder Kontaktdaten enthalten und ich die Rechte zur internen Darstellung besitze.')}], 'Änderungen speichern & erneut prüfen',async()=>{
    window.SpeziellCraft.closePreviews();await api('PUT','/craft/cards/'+row.id,{category:category.input.value,title:title.input.value,description:description.value,...details.values(),rights:true,revision:row.revision,moderationRevision:row.moderation_revision});
    return reload('Details gespeichert. Eine neue interne Freigabe ist erforderlich.');
  });
  edit.dataset.craftEdit=row.id;
  return el('details',{className:'craft-edit'},el('summary',{textContent:'Details bearbeiten'}),hint('Foto oder Video bleiben erhalten. Mit dem Speichern wird die bisherige Freigabe aufgehoben. Zugehörige freigegebene Projektgalerien werden ausgeblendet.'),edit);
}
async function craftOwnSection(reload){
  const {cards}=await api('GET','/craft/cards?scope=own');
  const category=select('Art der besonderen Arbeit',window.SpeziellCraft.categories.map(([id,label])=>[id,label]));
  const title=field('Name deiner Idee',{minLength:3,maxLength:100,placeholder:'z. B. leuchtende Kristallwand'});
  const description=el('textarea',{required:true,minLength:15,maxLength:1200,rows:4,placeholder:'Was ist daran besonders? Materialien, Technik und möglicher Einsatz.'});
  const details=craftDetailsFields();
  const media=field('Foto oder MP4',{type:'file',accept:'image/*,video/mp4,.mp4'});
  const draft=window.SpeziellCraft.draftMedia(media.input,el);
  const rights=el('input',{type:'checkbox',required:true,className:'craft-checkbox'});
  const submit=form([category,title,{input:description,node:el('label',{},'Was kannst du, das andere selten anbieten?',description)},...details.fields,media,{node:draft.panel},{input:rights,node:el('label',{className:'craft-rights'},rights,'Ich darf diese eigene Arbeitsprobe intern zeigen. Keine Kunden-, Kontakt- oder sonstigen personenbezogenen Daten; alle nötigen Rechte liegen vor.')}], 'Meisterstück zur internen Prüfung einreichen',async()=>{
    const epoch=sessionEpoch;
    if(!rights.checked)throw new Error('Bitte Rechte bestätigen.');
    const {file,kind}=await draft.prepare();assertSession(epoch);
    const values={category:category.input.value,title:title.input.value,description:description.value,...details.values(),rights:true};
    const fields=[category.input,title.input,description,...details.inputs,rights];
    draft.lock(true);fields.forEach(f=>{f.disabled=true;});
    try{
      draft.say('Datei wird vorbereitet …','preparing');
      const blob=kind==='image'?await toJpeg(file):new Blob([file],{type:'video/mp4'});
      if(blob.size>4*1024*1024)throw new Error('Das vorbereitete Medium überschreitet 4 MB. Bitte verkleinern.');
      const base64=await mediaBase64(blob);assertSession(epoch);
      draft.say('Wird übertragen und auf dem Server geprüft. Bitte warte auf die Bestätigung.','sending');
      await api('POST','/craft/cards',{...values,mime:blob.type,base64});
      draft.say('Eingereicht, interne Prüfung ausstehend.','complete');
    }catch(error){
      if(epoch===sessionEpoch)draft.say(error.message+' Deine Angaben bleiben erhalten. Prüfe bei unklarer Übertragung zuerst deine Beiträge.','error');
      throw error;
    }finally{draft.lock(false);fields.forEach(f=>{f.disabled=false;});}
    return reload('Meisterstück eingereicht. Erst nach Admin-Freigabe im internen Test sichtbar.');
  });
  submit.id='craft-submit';
  const projectCollections=await craftOwnCollections(cards,reload);
  const own=section('Mein Handwerks-Atelier',hint('Zeige eigene Ideen als Foto oder kurzen stummen MP4-Clip (höchstens 12 Sekunden, 4 MB). Jeder Beitrag wird separat geprüft; keine öffentliche Veröffentlichung. Maximal 8 Beiträge und 8 MB gespeicherte Medien pro Betrieb.'),submit,craftHistory(null,null,'own'),
    ...listOr(cards.map(row=>window.SpeziellCraft.card(row,{el,button,load:craftMedia,showStatus:true,history:craftHistory,withdraw:async(id,moderationRevision)=>{if(!confirm('Darstellungsrechte zurückziehen? Bis zu deiner neuen Rechtebestätigung bleibt der Beitrag gesperrt.'))return '';window.SpeziellCraft.closePreviews();await api('POST','/craft/cards/'+id+'/withdraw',{moderationRevision});return reload('Darstellungsrechte zurückgezogen.');},edit:card=>craftEdit(card,reload),remove:async id=>{
      if(!confirm('Diesen Beitrag und seine Datei endgültig löschen?'))return '';window.SpeziellCraft.closePreviews();await api('DELETE','/craft/cards/'+id);return reload('Beitrag gelöscht.');
    }})),'Noch keine Meisterstücke.'));
  return [own,projectCollections];
}
async function craftAdminSection(){
  const {cards}=await api('GET','/craft/cards?scope=review');
  return section('Meisterstücke intern prüfen',hint('Prüfe echte Arbeitsproben, Rechte und Datenschutz. Freigabe gilt ausschließlich im angemeldeten Testbetrieb.'),craftHistory(null,null,'review'),...listOr(cards.map(row=>window.SpeziellCraft.card(row,{el,button,load:craftMedia,showStatus:true,history:craftHistory,review:async(id,approved,revision,moderationRevision,reason)=>{
    if(!confirm(approved?'Diesen Beitrag für angemeldete interne Tester freigeben?':'Diesen Beitrag nicht freigeben?'))return '';
    window.SpeziellCraft.closePreviews();await api('POST','/craft/cards/'+id+'/review',{approved,revision,moderationRevision,reason});await showAdmin();return 'Prüfung gespeichert.';
  }})),'Noch keine Meisterstücke zur Prüfung.'));
}

async function showSpecialist() {
  const data = await api('GET', '/studio/overview');
  const reload = async (text) => { await showSpecialist(); return text; };

  const tags = field('Spezialgebiete, mit Komma getrennt', { value: data.tags.join(', '), placeholder: 'mikrozement, treppen' });
  const freeKm = field('Kostenlose Anfahrt bis (km)', { type: 'number', min: 0, max: 500, value: data.travel?.free_km ?? 20 });
  const perKm = field('Danach pro km (€)', { type: 'number', min: 0, max: 20, step: 0.01, value: data.travel?.eur_per_km ?? 0.5 });
  const profileForm = form([tags, freeKm, perKm], 'Speichern', async () => {
    await api('PUT', '/showcase/profile', {
      tags: [...new Set(tags.input.value.split(',').map(slug).filter(Boolean))],
      freeKm: Number(freeKm.input.value), eurPerKm: Number(perKm.input.value),
    });
    return reload('Gespeichert.');
  });

  const readiness=data.readiness;
  const readyItems=readiness.niches.map(n=>hint(n.name_de+': '+n.reference_count+' / '+n.required_references+' geprüfte Referenzen – '+(n.ready?'Bereit für passende Anfragen':!n.enabled?'Inaktiv':!n.profile_valid?'Profildaten prüfen':!n.has_tags?'Spezialgebiete ergänzen':'Foto hinzufügen')));
  const coverNiche=select('Fachbereich',readiness.niches.filter(n=>n.enabled).map(n=>[n.niche_id,n.name_de]));
  const coverTitle = field('Titel', { minLength: 3, maxLength: 120 });
  const coverFile = field('Foto', { type: 'file', accept: 'image/*' });
  const coverForm = form([coverNiche,coverTitle, coverFile], 'Foto setzen', async () => {
    if(!coverNiche.input.value)throw new Error('Zuerst einen aktiven Fachbereich in der App wählen.');
    if(!coverFile.input.files[0]?.type.startsWith('image/'))throw new Error('Bitte ein echtes Bild auswählen.');
    const result=await api('PUT', '/studio/portfolio', { nicheId:coverNiche.input.value,title: coverTitle.input.value, fileKey: await upload(coverFile.input) });
    return reload(result.added?'Vorstellungsfoto gespeichert.':'Dieses Foto ist bereits vorhanden und zählt nur einmal.');
  });
  coverForm.id='reference-form';
  coverForm.querySelector('button').disabled=!coverNiche.input.value;

  const projects = data.projects.map((p) => el('div', { className: 'item' },
    el('h3', { textContent: p.title }),
    hint(p.published ? 'Öffentlich' : 'Wartet auf die Freigabe des Kunden'),
    photos(p),
    p.published && !p.boosted ? button('Diesen Monat hervorheben (10 Credits)', async () => {
      if (!confirm('10 Credits für die Hervorhebung ausgeben?')) return '';
      await api('POST', `/showcase/projects/${p.id}/boost`);
      return reload('Projekt ist hervorgehoben.');
    }) : null,
    p.boosted ? hint('In diesem Monat hervorgehoben') : null,
    button('Löschen', async () => {
      if (!confirm('Projekt und Fotos endgültig löschen?')) return '';
      await api('DELETE', `/studio/projects/${p.id}`);
      return reload('Projekt gelöscht.');
    }, true)));

  let projectForm = hint('Sobald ein Auftrag abgeschlossen ist, kannst du ihn hier als Projekt zeigen.');
  if (data.completedInquiries.length) {
    const inquiry = select('Abgeschlossener Auftrag', data.completedInquiries.map((i) =>
      [i.id, `${i.name_de}, ${new Date(i.updated_at).toLocaleDateString('de-DE')}`]));
    const title = field('Titel', { minLength: 5, maxLength: 120 });
    const tag = field('Spezialgebiet', { value: data.completedInquiries[0].slug });
    const region = field('Region oder Stadt', { value: data.profile.city });
    const room = field('Raum', { placeholder: 'Treppenhaus', minLength: 2, maxLength: 60 });
    const min = field('Budget von (€)', { type: 'number', min: 0 });
    const max = field('Budget bis (€)', { type: 'number', min: 0 });
    const days = field('Dauer in Tagen', { type: 'number', min: 1, max: 730 });
    const before = field('Vorher-Foto', { type: 'file', accept: 'image/*' });
    const after = field('Nachher-Foto', { type: 'file', accept: 'image/*' });
    projectForm = form([inquiry, title, tag, region, room, min, max, days, before, after], 'Projekt anlegen', async () => {
      if (Number(max.input.value) < Number(min.input.value)) throw new Error('Das Höchstbudget ist kleiner als das Mindestbudget.');
      await api('POST', '/showcase/projects', {
        inquiryId: inquiry.input.value, title: title.input.value, tag: slug(tag.input.value), region: slug(region.input.value),
        roomType: room.input.value, budgetMinEur: Number(min.input.value), budgetMaxEur: Number(max.input.value),
        durationDays: Number(days.input.value), beforeKey: await upload(before.input), afterKey: await upload(after.input),
      });
      return reload('Projekt angelegt. Der Kunde kann es jetzt freigeben.');
    });
  }

  const kind = select('Art', Object.entries(KINDS));
  const proofTitle = field('Bezeichnung', { minLength: 3, maxLength: 120 });
  const proofFile = field('Foto oder PDF', { type: 'file', accept: 'image/*,application/pdf' });
  const proofForm = form([kind, proofTitle, proofFile], 'Nachweis einreichen', async () => {
    await api('POST', '/showcase/proofs', { kind: kind.input.value, title: proofTitle.input.value, fileKey: await upload(proofFile.input) });
    return reload('Nachweis eingereicht. Er wird jetzt geprüft.');
  });

  const craft=await craftOwnSection(reload);
  show(
    ...craft,
    section(data.profile.company_name, hint(`Credits: ${data.credits}`), profileForm),
    section('Vorstellungsfoto und Referenzen', hint('Nur eigene, technisch geprüfte Fotos verwenden. Ein Foto ist im internen Test privat; öffentlich erst bei rechtlicher und öffentlicher Freigabe. Alte Platzhalter zählen nicht.'),...readyItems,coverForm),
    balancePanel(data.credits),
    section('Projekte', ...listOr(projects, 'Noch keine Projekte.')),
    section('Neues Projekt', projectForm),
    section('Nachweise', ...listOr(data.proofs.map((p) => el('div', { className: 'item' },
      el('h3', { textContent: `${KINDS[p.kind]}: ${p.title}` }), hint(p.verified ? 'Geprüft' : 'In Prüfung'))), 'Noch keine Nachweise.'), proofForm),
  );
}

async function showCustomer() {
  const { projects } = await api('GET', '/studio/consents');
  show(section('Projekte freigeben',
    hint('Betriebe zeigen Projekte aus deinen Aufträgen erst öffentlich, wenn du zustimmst. Du kannst das jederzeit widerrufen.'),
    ...listOr(projects.map((p) => el('div', { className: 'item' },
      el('h3', { textContent: p.title }),
      hint(`${p.company_name} · ${p.room_type} · ${p.region} · ${p.budget_min_eur}–${p.budget_max_eur} € · ${p.duration_days} Tage`),
      photos(p),
      button(p.published ? 'Freigabe widerrufen' : 'Veröffentlichung erlauben', async () => {
        await api('POST', `/showcase/projects/${p.id}/${p.published ? 'withdraw' : 'consent'}`);
        await showCustomer();
        return p.published ? 'Freigabe widerrufen.' : 'Projekt freigegeben.';
      }, p.published))), 'Im Moment gibt es nichts freizugeben.')));
}


const PILOT_STATES = { ready: 'Vorbereitung', running: 'Läuft', paused: 'Pausiert', finished: 'Beendet' };
const PILOT_TASKS = { planned: 'Geplant', ready: 'Fällig', overdue: 'Überfällig', complete: 'Nachgewiesen', blocked: 'Rechtliche Freigabe fehlt', paused: 'Pausiert', missed: 'Nicht erreicht' };
const PILOT_CANDIDATES = { candidate: 'Recherche – unkontaktiert', opted_in: 'Einwilligung dokumentiert', approved: 'Kontakt intern freigegeben (nicht versandt)', feedback: 'Feedback dokumentiert', active: 'Profil verknüpft', withdrawn: 'Ausgeschlossen/Widerrufen' };
const PILOT_ACTIONS = { opt_in: 'Vorliegende freiwillige Einwilligung dokumentieren', approve: 'Kontakt intern einzeln freigeben', feedback: 'Tatsächliches Gespräch dokumentieren', activate: 'Bestehendes Betriebsprofil verknüpfen', withdraw: 'Ausschließen / Einwilligung widerrufen' };
function noteField(text) { return field(text, { minLength: 12, maxLength: 1000, placeholder: 'Nachvollziehbarer interner Nachweis – keine personenbezogenen Daten' }); }
function canonicalEvidence(value){
  if(value===null||typeof value==='string'||typeof value==='boolean'||typeof value==='number')return JSON.stringify(value);
  if(Array.isArray(value))return '['+value.map(canonicalEvidence).join(',')+']';
  return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonicalEvidence(value[k])).join(',')+'}';
}
async function showPilotEvidence(){
  const epoch=sessionEpoch;const raw=await (await request('GET','/studio/pilot/evidence')).text();
  const envelope=JSON.parse(raw);
  if(envelope.canonicalization!=='sorted-keys-utf8-compact-json-v1'||!envelope.report||!crypto.subtle)throw new Error('Nachweisformat oder lokale Integritätsprüfung nicht verfügbar.');
  const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(canonicalEvidence(envelope.report))))).map(b=>b.toString(16).padStart(2,'0')).join('');
  assertSession(epoch);
  if(digest!==envelope.sha256)throw new Error('Nachweis konnte nicht auf Integrität geprüft werden.');
  const r=envelope.report;
  const labels={not_reconciled:'Noch kein Abgleich',current:'Abgleich entspricht dieser Messung',changes_pending:'Änderungen seit letztem Abgleich',expiry_pending:'Frist abgelaufen, Abgleich ausstehend',frozen_final:'Historischer Abschluss eingefroren'};
  const metrics=[['Recherchierte Betriebe',r.metrics.candidates],['Dokumentiertes Opt-in',r.metrics.optedIn],['Dokumentierte interne Freigaben',r.metrics.approved],['Dokumentierte Feedbackgespräche',r.metrics.feedback],['Matching-bereite aktive Profile',r.metrics.profiles],['Qualifizierte verknüpfte Anfragen',r.metrics.inquiries],['Anfragen mit nachweisbarem Angebot',r.metrics.offers]];
  const download=button('JSON-Bericht speichern',async()=>{
    // Export exactly the already displayed and locally verified response,
    // never a second request or a newly reconciled plan.
    const url=URL.createObjectURL(new Blob([raw],{type:'application/json'}));objectUrls.push(url);
    const link=el('a',{href:url,download:'Speziell-Pilotnachweis.json'});
    document.body.append(link);link.click();link.remove();return 'Geprüfter Nachweis bereitgestellt.';
  });
  const report=section('Aggregierter Pilotnachweis · Heinsberg 52525',button('Zurück zum Pilot',showPilot,true),
    hint('Schreibgeschützte Momentaufnahme. Keine Kandidaten- oder Kundendaten, keine Freitextbelege. Kein Versand, keine Zahlung; manuelle Aktivitäten außerhalb der App werden nicht erfasst.'),
    el('p',{textContent:'Status: '+PILOT_STATES[r.status.effective]+' · Tag '+r.status.day+' von 14 · '+labels[r.status.reconciliation]}),
    hint('Erfasst: '+new Date(r.capturedAt).toLocaleString('de-DE')+' · letzter Abgleich: '+(r.status.lastReconciledAt?new Date(r.status.lastReconciledAt).toLocaleString('de-DE'):'noch keiner')),
    hint(r.measurement.basis==='frozen_final_snapshot'?'Historischer Abschlussstand; aktuelle Pipeline/Audit können davon abweichen.':'Aktuelle Messung in einer schreibgeschützten Datenbank-Momentaufnahme.'),
    hint('Gate '+(r.gate.currentLegal?'aktuell rechtlich bestätigt':'gesperrt')+' · Zusatzbudget 0 €'),
    el('p',{textContent:'SHA-256 Integrität (keine Signatur oder Echtheitsgarantie):'}),
    el('code',{id:'pilot-evidence-digest',textContent:digest}),download,button('Neue Momentaufnahme laden',showPilotEvidence,true));
  report.id='pilot-evidence';
  show(report,section('Messwerte',...metrics.map(([label,count])=>hint(label+': '+count)),
    hint('Dokumentationen sind keine nachgewiesenen externen Kontakte oder Umsätze. Historische Abschlüsse behalten ihre damalige Messdefinition.')),
    section('Aufgaben',...r.tasks.map(t=>hint(t.title+' · '+PILOT_TASKS[t.status]+' · '+t.completed+'/'+t.target))),
    section('Aggregation zum Erfassungszeitpunkt',hint('Auditereignisse: '+(Object.values(r.audit.counts).reduce((a,b)=>a+b,0)+r.audit.otherCount)),
      ...Object.entries(r.currentCandidateStages).map(([stage,count])=>hint(PILOT_CANDIDATES[stage]+': '+count))));
}

const pilotAuditLabels={legal_notice_revision_invalidated:'Rechtstexte geändert',pilot_finished:'Pilot beendet',plan_reconciled:'Plan abgeglichen',control_start:'Pilot gestartet',control_pause:'Pilot pausiert',control_resume:'Pilot fortgesetzt',legal_attested:'Rechtliche Prüfung bestätigt',legal_revoked:'Rechtliche Freigabe widerrufen',candidate_imported:'Kandidat intern eingetragen',candidate_opt_in:'Einwilligung dokumentiert',candidate_approve:'Interne Freigabe dokumentiert',candidate_feedback:'Feedback dokumentiert',candidate_activate:'Profil intern verknüpft',candidate_withdraw:'Eintrag widerrufen',inquiry_linked:'Anfrage intern zugeordnet',decision_continue:'Ausweiten geprüft',decision_revise:'Überarbeitung dokumentiert',decision_stop:'Pilot gestoppt'};
function pilotAuditPanel(){
  const host=el('div',{id:'pilot-audit-history',className:'pilot-audit-history'});
  const load=async(cursor=null,previous=[])=>{
    const path='/studio/pilot/audit'+(cursor?'?cursor='+encodeURIComponent(cursor):'');
    const result=await api('GET',path);if(!host.isConnected)return '';
    const entries=result.events.map(event=>el('article',{className:'pilot-audit-event'},el('strong',{textContent:pilotAuditLabels[event.event]??'Interne Änderung'}),hint(new Date(event.createdAt).toLocaleString('de-DE'))));
    host.replaceChildren(...previous,...entries);
    if(result.nextCursor)host.append(button('Weitere Ereignisse laden',()=>load(result.nextCursor,[...previous,...entries])));
    return entries.length?'Auditseite geladen.':'Keine eigenen Auditereignisse.';
  };
  host.append(button('Auditseite laden',()=>load()));
  return section('Privates Auditprotokoll',hint('Nur deine Ereignistypen und Zeitpunkte. Keine Kandidaten-IDs, Kontaktdaten oder Freitextbelege.'),host);
}

async function showPilot() {
  const d = await api('GET', '/studio/pilot');
  const p = d.plan;
  const refresh = async (text) => { await showPilot(); return text; };
  const submit = async (path, body, text) => { await api('POST', '/studio/pilot/' + path, body); return refresh(text); };
  const controlActions = { ready: [['start','14-Tage-Pilot starten']], running: [['pause','Pausieren']], paused: [['resume','Fortsetzen']], finished: [] };
  const controls = controlActions[p.state].map(([action, label]) => button(label, async () => {
    if (!confirm(label + '? Beim Pausieren läuft die ursprüngliche Kalenderfrist weiter.')) return '';
    return submit('control', { action }, 'Pilot aktualisiert.');
  }));
  const metrics = [['Recherchierte Betriebe',p.metrics.candidates,10], ['Dokumentiertes Opt-in',p.metrics.optedIn], ['Interne Kontaktfreigaben',p.metrics.approved], ['Feedbackgespräche',p.metrics.feedback,3], ['Matching-bereite aktive Betriebsprofile',p.metrics.profiles,5], ['Qualifizierte verknüpfte Anfragen',p.metrics.inquiries,10], ['Anfragen mit nachweisbarem Angebot',p.metrics.offers,3]];
  const legalEvidence = noteField(d.legalVerified ? 'Grund für Widerruf' : 'Nachweis der geprüften Rechtstexte und des Opt-in-Prozesses');
  const legalControl = d.plan.state === 'finished' ? hint('Der historische Pilot ist beendet.') : !d.legalNoticesConfigured ? hint('Impressum und Datenschutzhinweise müssen vollständig eingerichtet und freigegeben sein. Die private Recherche bleibt verfügbar.') : form([legalEvidence], d.legalVerified ? 'Rechtliche Freigabe widerrufen' : 'Rechtliche Prüfung bestätigen', async () => {
    if (!confirm(d.legalVerified ? 'Freigabe widerrufen und bisherige Kontaktfreigaben sperren?' : 'Bestätigst du, dass Impressum, Datenschutzhinweise und der Einwilligungsprozess tatsächlich geprüft und einsatzbereit sind?')) return '';
    return submit('legal', { verified: !d.legalVerified, evidence: legalEvidence.input.value, confirmed: true }, 'Rechtliches Gate aktualisiert.');
  });
  const source = field('Private JSON-Datei', { type:'file', accept:'application/json,.json', required:false });
  const input = el('textarea', { rows: 4, maxLength: 160000, placeholder:'Alternativ hier das vorbereitete JSON-Array einfügen' });
  const importForm = form([source, {input,node:el('label',{},'JSON einfügen',input)}], 'Kandidaten privat importieren', async () => {
    const file = source.input.files[0];
    if (file && file.size > 160000) throw new Error('Datei ist zu groß.');
    let rows;
    try { rows=JSON.parse(file ? await file.text() : input.value); } catch { throw new Error('Ungültiges JSON. Erwartet wird ein Array.'); }
    if (!Array.isArray(rows) || !rows.length || rows.length > 50) throw new Error('Bitte 1–50 Kandidaten je Import übergeben.');
    const result = await api('POST','/studio/pilot/import',rows);
    return refresh(result.added + ' neu, ' + result.duplicates + ' Duplikate übersprungen. Keine Kontakte ausgelöst.');
  });
  const entries = d.candidates.map(c => {
    const choices=[];
    if (p.state === 'running') {
      if (c.status === 'candidate') choices.push('opt_in');
      if (d.canApproveOutreach && c.status === 'opted_in') choices.push('approve');
      if (d.canApproveOutreach && c.status === 'approved') choices.push('feedback');
      if (d.canApproveOutreach && c.status === 'feedback') choices.push('activate');
    }
    if (c.status !== 'withdrawn') choices.push('withdraw');
    const note = noteField('Beleg der ausgewählten Aktion (keine persönlichen Angaben)');
    const kind = select('Aktion',choices.map(x=>[x,PILOT_ACTIONS[x]]));
    const suggested = d.matchingProfiles.filter(x=>x.candidate_id===c.id);
    const profile = field('Profil-ID bei Verknüpfung', { required:false, value: suggested.length===1 ? suggested[0].profile_id : '', maxLength:36 });
    const details = el('details',{className:'pilot-detail'},el('summary',{textContent:c.name+' · '+PILOT_CANDIDATES[c.status]}),
      hint(c.city+' · '+c.niche),
      el('p',{textContent:c.evidence}),hint('Öffentliche Quelle: '+c.source_url),
      ...(suggested.length ? suggested.map(x=>hint('Namensgleiches Profil zur manuellen Kontrolle: '+x.company_name+' · '+x.city+' · '+x.postal_code+' · '+x.profile_id)) : []),
      choices.length ? form([kind,note,profile],'Aktion bestätigen', async () => {
        if (!confirm(PILOT_ACTIONS[kind.input.value]+'? '+(kind.input.value==='activate'?'Bestätige die Betriebsidentität und den regionalen Bezug. ':'')+'Es wird weder eine Nachricht gesendet noch eine Seite veröffentlicht.')) return '';
        const data = {action:kind.input.value,evidence:note.input.value,confirmed:true};
        if (kind.input.value==='activate') {
          if (!profile.input.value) throw new Error('Bitte tatsächliche Profil-ID prüfen und eintragen.');
          data.profileId=profile.input.value;
        }
        return submit('candidates/'+c.id,data,'Aktion dokumentiert.');
      }) : null);
    return details;
  });
  const iid = field('ID der tatsächlich qualifizierten Anfrage', { maxLength:36 });
  const inquiryProof = noteField('Nachweis zur freiwilligen Teilnahme und zur Region (Umkreis ≤ 30 km)');
  const links = d.canApproveOutreach ? form([iid,inquiryProof],'Echte Anfrage zuordnen',async()=>{
    if(!confirm('Bestätigst du den regionalen Bezug und die freiwillige Pilotteilnahme dieser Anfrage?')) return '';
    return submit('inquiries',{inquiryId:iid.input.value,evidence:inquiryProof.input.value,confirmed:true},'Anfrage zugeordnet.');
  }) : hint('Zuordnung erst nach gestartetem Pilot und rechtlicher Freigabe.');
  const decision = select('Entscheidung',[['continue','Ausweiten prüfen'],['revise','Überarbeiten'],['stop','Stoppen']]);
  const decisionNote = noteField('Ergebnis und Entscheidung begründen');
  const finish = p.state === 'finished' ? form([decision,decisionNote],'Entscheidung dokumentieren',async()=>{
    if(!confirm('Ergebnisentscheidung bestätigen? Sie löst keine Veröffentlichung oder Ausgabe aus.')) return '';
    return submit('decision',{decision:decision.input.value,evidence:decisionNote.input.value,confirmed:true},'Entscheidung gespeichert.');
  }) : hint('Die abschließende Entscheidung ist erst nach 14 Tagen möglich.');
  show(
    section('Pilot-Autopilot · Heinsberg 52525',button('Zurück zur Studio-Verwaltung',showAdmin,true),
      hint('Umkreis ca. 30 km · 14 Tage · Zusatzbudget 0 € · Mikrozement / Sonderanfertigung'),
      el('p',{textContent:PILOT_STATES[p.state]+' · Tag '+p.day+' von 14 · zuletzt intern abgeglichen '+new Date(d.lastTickAt).toLocaleString('de-DE')}),
      d.end ? hint('Kalenderende: '+new Date(d.end).toLocaleString('de-DE')) : hint('Der Zeitraum beginnt erst mit Startfreigabe.'),
      hint('Der Autopilot bewertet interne Aufgaben bei Serverstart, stündlich im laufenden Dienst und bei Dashboard-Aufruf. Bei Schlafmodus findet der nächste Abgleich erst beim Aufwachen statt. Kein Versand, keine Werbung, keine automatischen Registrierungen oder Ausgaben.'),
      ...controls,button('Jetzt aktualisieren',showPilot,true),button('Aggregierten Pilotnachweis laden',showPilotEvidence,true)),
    section('Reale Kennzahlen',el('div',{className:'pilot-grid'},...metrics.map(([label,count,target])=>el('div',{className:'pilot-metric'},
      el('strong',{textContent:String(count)+(target?' / '+target:'')}),hint(label)))),
      hint('Recherche und interne Freigaben sind keine Anfragen, versandten Kontakte oder Umsätze. Anfragen/Angebote werden nur aus zugeordneten realen Datensätzen gezählt.')),
    section('14-Tage-Plan',...p.tasks.map(t=>el('div',{className:'item'},el('h3',{textContent:t.title}),hint('Tag '+t.from+'–'+t.to+' · '+PILOT_TASKS[t.status]+' · '+t.completed+'/'+t.target),t.reason?hint(t.reason):null))),
    section('Rechtliches Freigabegate',el('p',{textContent:d.legalVerified?'Vom Admin für die aktuelle Fassung bestätigt – keine automatische juristische Prüfung':d.legalAttested?'Gesperrt – bisheriger Nachweis gilt nicht für die aktuelle Fassung; neue Prüfung erforderlich':'Gesperrt – keine Kontaktfreigaben oder Anfragezuordnungen'}),
      d.legalEvidence?hint('Letzter interner Nachweis: '+d.legalEvidence):null,legalControl),
    section('Private Fachbetriebs-Pipeline',hint('Import erwartet name, city, niche (mikrozement oder sonderanfertigung), sourceUrl, evidence und status: candidate. Kein Opt-in durch Import. Duplikate werden abgefangen.'),
      p.state==='finished'?null:importForm,...listOr(entries,'Noch keine Fachbetriebe recherchiert.')),
    section('Qualifizierte Anfragen',hint('Nur freiwillige, bereits real qualifizierte Anfragen. Keine Kundendetails werden hier angezeigt.'),
      ...d.availableInquiries.map(i=>button('Zuordnung vorbereiten: '+i.region+' · '+i.id,async()=>{iid.input.value=i.id; return 'Bitte Nachweis eingeben und bestätigen.';},true)),
      links,...listOr(d.linked.map(i=>hint(i.inquiry_id+' · '+i.region+' · '+i.status)),'Noch keine Anfragen im Pilot zugeordnet.')),
    section('Pilotabschluss',d.decision?hint('Vorherige Entscheidung: '+d.decision+' · '+d.decisionEvidence):null,finish),
    pilotAuditPanel()
  );
}

const centerStatus={available_local:'Lokale Datenbank erreichbar',not_configured:'Nicht eingerichtet',disabled:'Deaktiviert',blocked:'Blockiert',configured_unverified:'Konfiguriert · ungeprüft'};
const centerReasons={LOCAL_DATABASE_READ:'Interner Datenstand gelesen, keine externe Verbindung.',MISSING_CONFIGURATION:'Keine Dienstkonfiguration vorhanden.',OPERATOR_DISABLED:'Dienst absichtlich deaktiviert.',INCOMPLETE_CONFIGURATION:'Konfiguration nicht vollständig.',COST_POLICY_REQUIRED:'Strikte kostenlose Route erforderlich.',UNSAFE_CONFIGURATION:'Konfiguration erfüllt die Sicherheitsvorgaben nicht.',CONNECTION_NOT_VERIFIED:'Keine echte Verbindungs- oder Kostenprüfung erfolgt.'};
function controlCenter(data){
  const root=el('section',{id:'control-center',className:'center-shell'},el('h2',{textContent:'Speziell Systemzentrale'}));
  if(!data){root.append(hint('Systemdaten derzeit nicht verfügbar. Keine Kennzahlen geschätzt.'),button('Systemdaten erneut laden',showAdmin));return root;}
  root.append(el('div',{className:'center-intro'},el('p',{className:'center-eyebrow',textContent:'STUDIO · INTERNE STEUERUNG'}),el('h3',{textContent:'Deine Projekte an einem Ort'}),hint('Echte interne Datenstände aus Speziell. Keine Umsatzzusage und keine automatische externe Aktion.'),el('p',{className:'center-time',textContent:'Stand: '+new Date(data.observedAt).toLocaleString('de-DE')})),button('Systemdaten aktualisieren',showAdmin,true));
  const cell=(key,label)=>{const node=el('div',{className:'center-metric'},el('strong',{textContent:String(data.metrics[key])}),el('span',{textContent:label}));node.dataset.controlMetric=key;return node;};
  const jump=(target)=>{const h=document.getElementById(target)?.querySelector('h2');if(h){h.scrollIntoView({block:'start'});a11y.focus(h,true);}};
  const workflow=el('div',{className:'center-group',id:'center-workflow'},el('h3',{textContent:'Ein gemeinsamer Arbeitsablauf'}),hint('Freigegebene Arbeitsproben → interne Präsentationsentwürfe → unverbindliche Anfragen und geprüfte nächste Schritte. Jede Freigabe bleibt ausdrücklich intern.'),el('div',{className:'center-capability-grid'},
    el('article',{className:'center-capability'},el('h4',{textContent:'1. Meisterstücke & Unikate'}),hint('Echte Arbeitsproben prüfen und sichtbar machen.'),button('Meisterstücke öffnen',()=>jump('center-craft-review'),true),button('Unikate öffnen',()=>jump('unikate-review-section'),true)),
    el('article',{className:'center-capability'},el('h4',{textContent:'2. Aufgaben & Content'}),hint('Freigegebene Quelle wählen, Entwurf intern prüfen oder eine quellenfreie Aufgabe bewusst lokal übergeben.'),button('Interne Aufgaben öffnen',()=>jump('control-work-section'),true)),
    el('article',{className:'center-capability'},el('h4',{textContent:'3. Anfragen & Kalkulation'}),hint('Angebotsfassungen, Folgeentwürfe und tatsächliche Nachfrage getrennt von Rechenbeispielen prüfen.'),button('Geschäftszentrale öffnen',()=>jump('control-business-section'),true))));
  root.append(workflow);
  const group=(title,items,...actions)=>el('div',{className:'center-group'},el('h3',{textContent:title}),el('div',{className:'center-metric-grid'},...items.map(([key,label])=>cell(key,label))),...actions);
  root.append(
    group('Meisterstücke & Galerien',[['craftPending','Meisterstücke in Prüfung'],['craftApproved','Meisterstücke freigegeben'],['collectionsPending','Galerien in Prüfung'],['collectionsApproved','Galerien freigegeben']],button('Meisterstücke prüfen',()=>jump('center-craft-review'),true),button('Galerien prüfen',()=>jump('center-collections-review'),true)),
    group('Unikate & Interesse',[['unikateDraft','Private Entwürfe'],['unikatePending','Unikate in Prüfung'],['unikateApproved','Intern freigegeben'],['unikateHidden','Ausgeblendet'],['unikateReportsOpen','Offene Meldungen'],['unikateInquiriesCurrent','Aktuelle unverbindliche Anfragen'],['unikateInquiriesHistory','Anfragen gesamt inkl. Historie']],button('Unikate prüfen',()=>jump('unikate-review-section'),true),button('Meldungen prüfen',()=>jump('unikate-reports'),true)),
    group('Handwerksanfragen',[['craftInquiriesSubmitted','Eingereicht'],['craftInquiriesQuoted','Mit Angebot'],['craftInquiriesBooked','Gebucht (interner Datenstand)'],['craftInquiriesCompleted','Abgeschlossen (interner Datenstand)']]),
    group('Regionaler Pilot',[['pilotCandidates','Kandidaten'],['pilotOptedIn','Zugestimmt'],['pilotActive','Aktiv']],hint('Pilotstatus: '+({ready:'Noch nicht gestartet',running:'Läuft',paused:'Pausiert',finished:'Beendet'}[data.pilotState]??'Nicht verfügbar')),button('Pilot öffnen',showPilot,true))
  );
  const capabilities=el('div',{className:'center-group'},el('h3',{textContent:'Zusammenarbeitende Systeme'}),hint('Lokale Lesezugriffe sind verfügbar. Externe Systeme werden erst nach echter Verbindungs-, Sicherheits- und Kostenprüfung als verfügbar angezeigt.'));
  const grid=el('div',{className:'center-capability-grid'});
  for(const entry of data.capabilities){const state=centerStatus[entry.status]??'Nicht geprüft',node=el('article',{className:'center-capability'},el('h4',{textContent:entry.label}),el('p',{className:'center-state',textContent:state}),hint(entry.purpose),hint(centerReasons[entry.reason]??'Keine bestätigte Verbindung.'));node.dataset.controlCapability=entry.id;node.dataset.controlState=entry.status;grid.append(node);}
  capabilities.append(grid);root.append(capabilities);
  root.append(el('div',{className:'center-guard'},el('h3',{textContent:'Freigaben & Kosten'}),hint('Registrierung: '+(data.legal.publicSignupAllowed?'Freigegeben':'Geschlossen')+' · Impressum: '+(data.legal.imprintConfigured?'Hinterlegt':'Nicht freigegeben')+' · Datenschutz: '+(data.legal.privacyConfigured?'Hinterlegt':'Nicht freigegeben')),hint('Kennzahlen: ausschließlich lesend. Aufgaben nur intern. Externe Aktionen aus. Kostenverbindliche Freigabe und Live-Kapazität nicht verifiziert. Private KI-Anfragen nur lokal; kein kostenpflichtiger Fallback.')));
  return root;
}
const workLabels={content:'Content-Entwurf',engineering:'Entwicklungs-Checkliste',build:'Build-Checkliste',routing:'KI-/Werkzeug-Checkliste',revenue:'Umsatzplanungs-Checkliste'};
const workStates={queued:'Wartet',draft_ready:'Interner Entwurf bereit',reviewed:'Intern geprüft',paused:'Pausiert',stopped:'Gestoppt',blocked:'Quelle nicht mehr freigegeben'};
const workEvents={created:'Angelegt',prepared:'Lokal vorbereitet',reviewed:'Intern bestätigt',paused:'Pausiert',resumed:'Fortgesetzt',stopped:'Gestoppt',source_invalidated:'Quelle geändert oder widerrufen'};
function controlWorkPanel(data,sources){
  const panel=el('section',{id:'control-work-section'},el('h2',{textContent:'Interne Aufgabensteuerung'}),hint('Deine eigenen Aufgaben bleiben privat. Lokale Vorlagen und Checklisten führen keine KI, Builds, Zahlungen, Werbung oder externen Nachrichten aus. Eine interne Prüfung veröffentlicht nichts.'));
  if(!data||!sources){panel.append(hint('Aufgaben oder Quellen derzeit nicht verfügbar.'),button('Neu laden',showAdmin));return panel;}
  const options=el('select',{name:'capability',required:true},...Object.entries(workLabels).map(([value,label])=>el('option',{value,textContent:label})));
  const source=el('select',{name:'source'},el('option',{value:'',textContent:'Ohne Quelle (eigener Arbeitsauftrag)'}),...sources.map((r,i)=>el('option',{value:String(i),textContent:(r.kind==='craft'?'Meisterstück: ':'Unikat: ')+r.title+' · Fassung '+r.revision})));
  const brief=el('textarea',{name:'brief',rows:3,maxLength:500,required:true,minLength:10,placeholder:'Beschreibe die interne Aufgabe ohne persönliche Daten, Geheimnisse oder Links.'});
  const confirmed=el('input',{name:'confirmed',type:'checkbox',required:true,className:'craft-checkbox'}),submit=el('button',{type:'submit',textContent:'Private Aufgabe anlegen'});
  const form=el('form',{id:'control-work-create'},el('label',{},'Aufgabentyp',options),el('label',{},'Freigegebene interne Quelle (nur Content)',source),el('label',{},'Arbeitsauftrag',brief),el('label',{className:'craft-rights'},confirmed,'Nur interne Vorbereitung. Keine Kunden-, Kontakt- oder Zugangsdaten angeben.'),submit);
  const update=()=>{source.disabled=options.value!=='content';if(source.disabled)source.value='';brief.required=source.value==='';brief.minLength=brief.required?10:0;};options.addEventListener('change',update);source.addEventListener('change',update);update();
  const requestId=crypto.randomUUID();a11y.bindForm(form,'Private Aufgabe anlegen');
  form.addEventListener('submit',e=>{e.preventDefault();void run(submit,async()=>{if(!confirmed.checked)throw new Error('Bitte interne Vorbereitung bestätigen.');const chosen=source.value===''?null:sources[Number(source.value)];if(source.value!==''&&!chosen)throw new Error('Bitte Quelle erneut wählen.');const ref=chosen?{kind:chosen.kind,id:chosen.id,revision:chosen.revision,reviewRevision:chosen.reviewRevision}:null;await api('POST','/studio/control-work',{requestId,capability:options.value,brief:brief.value,source:ref,confirmed:true});await showAdmin();return 'Private Aufgabe gespeichert.';});});
  panel.append(hint(data.items.length+' von '+data.limit+' eigenen Aufgaben.'),hint(data.localAdapters?.length?'Lokal eingerichtete Aufgabentypen: '+data.localAdapters.map(id=>workLabels[id]??id).join(', ')+'. Der Dienst wird erst bei ausdrücklicher Übergabe geprüft; keine Live-Verbindung bestätigt.':'Keine lokale Dienstschnittstelle eingerichtet. Die internen Vorlagen bleiben verfügbar.'),hint('Für eine lokale Dienstübergabe nur einen eigenen, quellenfreien Arbeitsauftrag ohne personenbezogene Daten eingeben. Keine freigegebenen Medien oder Quelltexte automatisch an Dienste übertragen.'),form);
  if(!data.items.length)panel.append(hint('Noch keine eigenen Aufgaben.'));
  const grid=el('div',{className:'center-work-grid'});
  for(const item of data.items){const chosen=item.source&&sources.find(x=>x.kind===item.source.kind&&x.id===item.source.id&&x.revision===item.source.revision&&x.reviewRevision===item.source.reviewRevision);
    const card=el('article',{className:'center-work-card'},el('h3',{textContent:workLabels[item.capability]}),el('p',{className:'center-work-state',textContent:workStates[item.state]}),hint('Fassung '+item.revision+' · '+new Date(item.updatedAt).toLocaleString('de-DE')),
      item.source?hint('Quelle: '+(chosen?.title??'Keine aktuelle freigegebene Fassung')+' · '+item.source.revision):null,item.brief?el('p',{textContent:item.brief}):null,
      item.result?el('details',{className:'center-work-result',open:true},el('summary',{textContent:item.result.kind==='local_service_draft'?'Entwurf vom lokalen Dienst (nicht ausgeführt, ungeprüft)':item.result.kind==='local_template'?'Lokale Vorlage (keine KI-Ausführung)':'Lokale Checkliste (nicht ausgeführt)'}),el('pre',{textContent:item.result.text})):null);
    if(item.serviceAttempt)card.append(hint(item.serviceAttempt.outcome==='draft_received'?'Lokaler Dienst hat einen Entwurf geliefert; kein Build- oder Umsatzerfolg.':'Dienstanfrage abgelehnt: '+({LOCAL_APPROVAL_REQUIRED:'Lokale Freigabe fehlt',UNSUPPORTED_ENDPOINT:'Nicht zugelassener Endpunkt',NOT_CONFIGURED:'Nicht eingerichtet',INVALID_CONTRACT:'Antwort unverifiziert',RESPONSE_LIMIT:'Antwort zu groß',TIMEOUT:'Zeitlimit',UNAVAILABLE:'Dienst nicht verfügbar',PRIVATE_RESPONSE:'Vertrauliche Antwort blockiert'}[item.serviceAttempt.reason]??'Nicht verfügbar')));
    card.dataset.controlWork=item.id;card.dataset.controlWorkState=item.state;
    const action=async(kind)=>{if((kind==='review'||kind==='stop')&&!confirm(kind==='review'?'Vorlage nur intern als geprüft bestätigen? Es wird nichts veröffentlicht.':'Diese Aufgabe stoppen und Entwurf entfernen?'))return '';await api('POST','/studio/control-work/'+item.id+'/action',{revision:item.revision,action:kind});await showAdmin();return 'Aufgabenstatus gespeichert.';};
    if(item.state==='queued')card.append(button('Lokal vorbereiten',()=>action('prepare')),button('Pausieren',()=>action('pause'),true));
    if(item.state==='queued'&&!item.source&&data.localAdapters?.includes(item.capability)&&item.serviceAttempt?.revision!==item.revision)card.append(button('An lokalen Dienst übergeben',async()=>{if(!confirm('Nur diesen Arbeitsauftrag an den ausdrücklich eingerichteten lokalen Prozess übergeben? Keine Quelldaten, keine externen Aktionen, kein bezahlter Fallback.'))return '';const r=await api('POST','/studio/control-work/'+item.id+'/service-prepare',{revision:item.revision,confirmed:true});await showAdmin();return r.received?'Lokaler Dienstentwurf erhalten. Bitte prüfen.':'Dienstanfrage abgelehnt. Keine Ausführung bestätigt.';},true));
    if(item.state==='draft_ready')card.append(button('Intern als geprüft bestätigen',()=>action('review')),button('Pausieren',()=>action('pause'),true));
    if(item.state==='paused')card.append(button('Fortsetzen',()=>action('resume')));
    if(!['blocked','stopped'].includes(item.state))card.append(button('Aufgabe stoppen',()=>action('stop'),true));
    const history=el('details',{className:'center-work-history'},el('summary',{textContent:'Tatsächlicher Verlauf'}),...item.events.map(event=>hint('Fassung '+event.revision+' · '+(workEvents[event.event]??'Änderung')+' · '+(event.actorRole==='ADMIN'?'Admin':'System')+' · '+new Date(event.createdAt).toLocaleString('de-DE'))));card.append(history);grid.append(card);
  }
  panel.append(grid);return panel;
}
const businessStatus={SUBMITTED:'Eingereicht',MATCHED:'Zugeordnet',QUOTED:'Mit Angebot',draft:'Entwurf',reviewed:'Intern geprüft',stopped:'Gestoppt',stale:'Anfrage oder Angebot geändert'};
const euroCents=value=>{const n=BigInt(value),negative=n<0n,a=negative?-n:n;return (negative?'−':'')+String(a/100n).replace(/\B(?=(\d{3})+(?!\d))/g,'.')+','+String(a%100n).padStart(2,'0')+' €';};
function businessPanel(data){
  const panel=el('section',{id:'control-business-section'},el('h2',{textContent:'Geschäftszentrale'}),hint('Anfragen, Angebotsstatus und interne Kalkulation. Kein Versand, keine Zahlungen, kein bestätigter Umsatz.'));
  if(!data){panel.append(hint('Geschäftsdaten derzeit nicht verfügbar.'),button('Neu laden',showAdmin));return panel;}
  const kpi=data.snapshot;
  const metric=(key,label,value=kpi[key])=>{const node=el('div',{className:'center-metric'},el('strong',{textContent:String(value)}),el('span',{textContent:label}));node.dataset.businessMetric=key;return node;};
  panel.append(el('div',{className:'center-group'},el('h3',{textContent:'Anfragen und Angebote · tatsächlicher Datenstand'}),hint('Stand: '+new Date(kpi.observedAt).toLocaleString('de-DE')+' · interner Testbetrieb, nicht verkaufte Dienstleistungen.'),el('div',{className:'center-metric-grid'},metric('inquiriesTotal','Anfragen insgesamt'),metric('qualifiedCurrent','Qualifiziert (nicht storniert)'),metric('submitted','Eingereicht'),metric('matched','Zugeordnet'),metric('openWithQuote','Offene Anfragen mit gültiger Angebotsfassung'),metric('booked','Gebucht'),metric('completed','Abgeschlossen'),metric('linkedPilotInquiries','Verknüpfte Pilotanfragen'),metric('acceptedPricedOrders','Angenommene Aufträge mit Preis'),metric('acceptedOrderValueCents','Auftragswert (kein Plattformumsatz)',euroCents(kpi.acceptedOrderValueCents))),hint('Tatsächlicher Plattformumsatz: nicht verifiziert. Auftragswerte sind keine eigenen Einnahmen.'),button('Geschäftsdaten aktualisieren',showAdmin,true)));
  const select=el('select',{name:'inquiry',required:true},el('option',{value:'',textContent:'Bitte Anfrage wählen'}),...data.sources.map((row,index)=>el('option',{value:String(index),textContent:`${row.niche} · ${businessStatus[row.status]} · ${row.qualified?'qualifiziert':'ungeprüft'} · ${row.quoteCount} Angebote · ${row.id.slice(0,8)}`})));
  const check=el('input',{name:'confirmed',type:'checkbox',required:true,className:'craft-checkbox'}),create=el('button',{type:'submit',textContent:'Internen Folgeentwurf anlegen'}),requestId=crypto.randomUUID();
  const form=el('form',{id:'control-followup-create'},el('label',{},'Aktuelle interne Anfrage',select),el('label',{className:'craft-rights'},check,'Nur interner Prüfentwurf. Kein Kontakt, Angebot oder Versand.'),create);
  a11y.bindForm(form,'Internen Folgeentwurf anlegen');form.addEventListener('submit',e=>{e.preventDefault();void run(create,async()=>{const row=data.sources[Number(select.value)];if(select.value===''||!row||!check.checked)throw new Error('Bitte aktuelle Anfrage wählen und interne Vorbereitung bestätigen.');await api('POST','/studio/control-business/followups',{requestId,inquiryId:row.id,sourceVersion:row.sourceVersion,confirmed:true});await showAdmin();return 'Interner Folgeentwurf gespeichert.';});});
  if(!data.sources.length)create.disabled=true;
  const follow=el('div',{className:'center-group'},el('h3',{textContent:'Interne Folgeentwürfe'}),hint('Eine Vorlage pro aktueller Anfrage-/Angebotsfassung. Geänderte Fassungen sperren frühere Entwürfe. '+data.followups.length+' von '+data.followupLimit+' eigenen Entwürfen.'),form);
  for(const item of data.followups){const card=el('article',{className:'center-work-card'},el('h4',{textContent:'Anfrage '+item.inquiryId.slice(0,8)+' · '+businessStatus[item.sourceStatus]}),hint(businessStatus[item.state]+' · Fassung '+item.revision),item.template?el('p',{textContent:item.template}):hint('Der frühere Entwurf ist nicht mehr verfügbar.'));card.dataset.businessFollowup=item.id;card.dataset.businessState=item.state;
    const action=async(kind)=>{if(!confirm(kind==='review'?'Nur intern prüfen? Dies versendet nichts.':'Diesen internen Entwurf stoppen?'))return '';await api('POST','/studio/control-business/followups/'+item.id+'/action',{revision:item.revision,action:kind,confirmed:true});await showAdmin();return 'Interner Status gespeichert.';};
    if(item.state==='draft')card.append(button('Folgeentwurf intern prüfen',()=>action('review')));
    if(['draft','reviewed'].includes(item.state))card.append(button('Folgeentwurf stoppen',()=>action('stop'),true));follow.append(card);
  }panel.append(follow);
  const scenario=el('form',{id:'control-business-scenario'}),fields=[['activeClients','Monatlich betreute Betriebe','13',false],['newClients','Davon neue Betriebe','3',false],['monthlyPriceCents','Monatspreis je Betrieb (€ netto)','399',true],['setupPriceCents','Einrichtung je neuem Betrieb (€ netto)','299',true],['monthlyVariableCents','Monatliche variable Kosten je Betrieb (€)','30',true],['setupVariableCents','Variable Einrichtungskosten (€)','0',true],['fixedMonthlyCents','Monatliche Fixkosten (€)','100',true],['monthlyMinutesPerClient','Monatliche Arbeitsminuten je Betrieb','240',false],['setupMinutesPerNew','Arbeitsminuten je Neueinrichtung','180',false],['availableMinutes','Verfügbare Arbeitsminuten im Monat','9600',false],['targetContributionCents','Zielbeitrag vor Steuern (€)','5000',true]];
  for(const [name,label,value,monetary] of fields){scenario.append(el('label',{},label,el('input',{name,type:'text',inputMode:monetary?'decimal':'numeric',value,required:true,maxLength:12})));}
  const calc=el('button',{type:'submit',textContent:'Beispiel berechnen'}),result=el('div',{id:'control-business-result',role:'status'});scenario.append(calc,result);a11y.bindForm(scenario,'Beispiel berechnen');
  scenario.addEventListener('submit',e=>{e.preventDefault();void run(calc,async()=>{result.replaceChildren();const body={};for(const [name,label,,monetary] of fields){const raw=scenario.elements[name].value.trim();const m=monetary?/^(0|[1-9]\d{0,6})(?:[,.](\d{1,2}))?$/.exec(raw):/^(0|[1-9]\d{0,6})$/.exec(raw);if(!m)throw new Error('Ungültige Eingabe: '+label);body[name]=monetary?Number(m[1])*100+Number((m[2]??'').padEnd(2,'0')):Number(m[1]);}const r=await api('POST','/studio/control-business/scenario',body);const out=(key,label,value)=>{const node=el('div',{className:'center-metric'},el('strong',{textContent:String(value)}),el('span',{textContent:label}));node.dataset.scenarioMetric=key;return node;};result.append(el('h4',{textContent:'Rechenbeispiel, keine Umsatzprognose'}),el('div',{className:'center-metric-grid'},out('recurringCents','Wiederkehrender Umsatz',euroCents(r.recurringCents)),out('setupCents','Einmalige Einrichtung',euroCents(r.setupCents)),out('turnoverCents','Gesamtumsatz',euroCents(r.turnoverCents)),out('costsCents','Angegebene Betriebskosten',euroCents(r.costsCents)),out('contributionCents','Beitrag vor Steuern/Versicherung',euroCents(r.contributionCents)),out('workMinutes','Arbeitsstunden',String(Math.round(r.workMinutes/6)/10)),out('recurringContributionCents','Wiederkehrender Beitrag',euroCents(r.recurringContributionCents)),out('contributionMarginBps','Beitragsmarge',r.contributionMarginBps===null?'Nicht berechenbar':(r.contributionMarginBps/100).toLocaleString('de-DE')+' %'),out('contributionPerHourCents','Beitrag pro Arbeitsstunde',r.contributionPerHourCents===null?'Nicht berechenbar':euroCents(r.contributionPerHourCents)),out('requiredRecurringClients','Benötigte Betriebe fürs wiederkehrende Ziel',r.requiredRecurringClients??'Nicht erreichbar bei diesen Stückkosten')),hint(r.capacityExceeded?'Arbeitszeit überschreitet die verfügbare Kapazität.':'Arbeitszeit liegt innerhalb der eingegebenen Kapazität.'),hint(r.requiredRecurringCapacityExceeded===true?'Das wiederkehrende Ziel benötigt mehr Arbeitszeit als eingegeben.':r.requiredRecurringClients===null?'Das Ziel ist mit diesen Stückkosten nicht erreichbar.':'Das wiederkehrende Ziel ist nur eine Rechengröße, keine gesicherte Nachfrage.'),hint('Keine Steuer-, Versicherungs- oder private Nettoeinkommensberechnung. Beispielannahmen zuerst mit zahlenden Pilotbetrieben validieren.'));return 'Szenario berechnet.';});});
  panel.append(el('div',{className:'center-group'},el('h3',{textContent:'Speziell Studio: Preis & Kapazität'}),hint('Änderbare Beispielwerte, keine bestätigten Preise, Kosten oder Kunden. Netto ohne Umsatzsteuer, keine Gebühr oder Buchung wird geändert.'),scenario));return panel;
}

async function showAdmin() {
  const epoch=sessionEpoch;const data = await api('GET', '/studio/admin');
  const optional=path=>api('GET',path).catch(()=>{assertSession(epoch);return null;});
  const [craft,collections,unikate,reportData,center,work,sources,business]=await Promise.all([craftAdminSection(),craftReviewCollections(),api('GET','/unikate/review'),api('GET','/unikate/reports'),optional('/studio/control-center'),optional('/studio/control-work'),optional('/studio/control-work/sources'),optional('/studio/control-business')]);assertSession(epoch);
  craft.id='center-craft-review';collections.id='center-collections-review';
  const unikateReview=window.SpeziellUnikate.reviewSection(unikate,{el,button,load:(row,signal)=>craftMedia(row,signal,'unikate'),review:async(row,approved,reason)=>{
    if(!confirm(approved?'Dieses Stück ausschließlich intern freigeben?':'Dieses Unikat ausblenden?'))return '';
    window.SpeziellCraft.closePreviews();await api('POST','/unikate/listings/'+row.id+'/review',{revision:row.revision,approved,reason});await showAdmin();return 'Unikat-Prüfung gespeichert.';
  }});
  const reports=window.SpeziellUnikate.reportSection(reportData.reports,{el,button,resolve:async(row,action)=>{if(!confirm(action==='hide'?'Exakt diese gemeldete Fassung ausblenden?':'Meldung als geprüft abschließen?'))return '';window.SpeziellCraft.closePreviews();await api('POST','/unikate/reports/'+row.id+'/resolve',{action});await showAdmin();return 'Meldungsprüfung gespeichert.';}});
  show(
    controlCenter(center),businessPanel(business),controlWorkPanel(work,sources?.sources),craft,collections,unikateReview,reports,
    section('Pilot-Autopilot', hint('14-Tage-Pilot, interne Aufgaben und echte Nachweise.'), button('Pilot öffnen',showPilot)),
    monthlyFees(),
    section('Nachweise prüfen', ...listOr(data.proofs.map((p) => el('div', { className: 'item' },
      el('h3', { textContent: `${p.company_name}: ${p.title}` }), hint(KINDS[p.kind]),
      button('Datei herunterladen', () => download(p.file_key), true),
      button('Als geprüft markieren', async () => { await api('POST', `/admin/proofs/${p.id}/verify`); await showAdmin(); return 'Nachweis geprüft.'; }))),
    'Keine offenen Nachweise.')),
    section('Sonderanfragen prüfen', ...listOr(data.leads.map((l) => el('div', { className: 'item' },
      el('h3', { textContent: `${l.tags.join(', ')} · ${l.region}` }), el('p', { textContent: l.description }),
      hint(`${l.contact_name} · ${l.contact_email} · ${l.contact_phone}`),
      button('Als echt bestätigen', async () => { await api('POST', `/admin/inquiries/${l.inquiry_id}/qualify`); await showAdmin(); return 'Anfrage bestätigt.'; }))),
    'Keine offenen Sonderanfragen.')),
  );
}

async function load() {
  const { role } = await api('GET', '/studio/me');
  await ({ SPECIALIST: showSpecialist, CUSTOMER: showCustomer, ADMIN: showAdmin })[role]();
}
if(token)load().catch(err=>{if(token){showRecovery();say(err.message,true);}});
else showLogin();
