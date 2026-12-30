'use strict';
const view = document.getElementById('view');
const msg = document.getElementById('msg');
const logout = document.getElementById('logout');
const a11y=window.SpeziellA11y;
const notice=(text,error=false,moveFocus=error)=>a11y.announce(msg,text,error,moveFocus);
try{localStorage.removeItem('token');}catch{}
let token = sessionStorage.getItem('token');
let preferredNiche='',preferredPiece='';
let sessionEpoch=0, destination='home';
let craftGalleryRequest=0;
function assertSession(epoch){if(epoch!==sessionEpoch){const e=new Error('Sitzung gewechselt');e.code='STALE_SESSION';throw e;}}

const ERRORS = {
  INVALID_WISH:'Prüfe Länge, Budget und Freigabe. Entferne Kontaktdaten und lange Ziffernfolgen.',
  WISH_UNAVAILABLE:'Bitte prüfe dein Betriebsprofil. Der Wunsch muss aktiv und noch unbeantwortet sein.',
  PROFILE_REQUIRED:'Bitte speichere zuerst dein Betriebsprofil.', PIECE_CHANGED:'Schon angefragt oder nicht mehr verfügbar. Bitte aktualisieren.',
  VALIDATION_FAILED: 'Bitte prüfe deine Eingaben.', INVALID_CREDENTIALS: 'E-Mail oder Passwort ist falsch.',
  EMAIL_TAKEN: 'Diese E-Mail ist bereits registriert.', LEGAL_NOTICES_REQUIRED:'Neue Registrierungen sind bis zur vollständigen Freigabe der Rechtshinweise gesperrt.', PUBLIC_SIGNUP_CLOSED:'Neue Registrierungen sind noch nicht öffentlich freigegeben.', RATE_LIMITED: 'Zu viele Versuche. Bitte kurz warten.',
  NOT_FOUND: 'Nicht gefunden.', FORBIDDEN: 'Dafür fehlt die Berechtigung.', INVALID_TRANSITION: 'Dieser Schritt ist gerade nicht möglich.',
  STALE_QUOTE:'Dieses Angebot wurde geändert. Bitte prüfe die aktuelle Fassung.', NO_VALID_QUOTE:'Dieses Angebot ist nicht mehr verfügbar.', MISSING_QUOTE:'Bitte lade das Angebot neu und prüfe den aktuellen Betrag.',
  DETAILS_REQUIRED:'Bitte speichere zuerst die Projektdetails.', CONTACT_CONSENT_REQUIRED:'Dieser Betrieb hat noch keine Kontaktfreigabe.', LOCKED:'Die Kontaktdaten sind nicht freigegeben.',
  CRAFT_INSPIRATION_UNAVAILABLE:'Dieses Meisterstück wurde geändert oder ist nicht mehr verfügbar. Bitte lade die Galerie neu und wähle erneut.',
  CRAFT_INSPIRATION_CONFLICT:'Diese Anfrage wurde möglicherweise bereits angelegt. Prüfe deine Anfragen, bevor du eine neue startest.',
  UNIKATE_SAFETY_REQUIRED:'Die Sicherheitserklärung fehlt für diese Fassung.', UNIKATE_REPORT_CONFLICT:'Diese Fassung wurde von dir bereits gemeldet.', UNIKATE_REPORT_LIMIT:'Das interne Meldelimit ist erreicht.', UNIKATE_REPORT_RESOLVED:'Diese Meldung wurde bereits geprüft.', UNIKATE_CURSOR_INVALID:'Die Ergebnisliste hat sich geändert. Bitte suche erneut.', UNIKATE_INQUIRY_CONFLICT:'Diese Anfrage besteht bereits oder wurde zurückgezogen. Bitte prüfe deine Anfragen.', UNIKATE_INQUIRY_LIMIT:'Das interne Anfragelimit wurde erreicht.',
  UNIKATE_MEDIA_REQUIRED:'Bitte füge mindestens ein eigenes Foto oder Video hinzu.', UNIKATE_MEDIA_LIMIT:'Das interne Medienlimit ist erreicht.', UNIKATE_MEDIA_DUPLICATE:'Dieses Medium ist bereits vorhanden.', UNIKATE_RIGHTS_WITHDRAWN:'Bitte bestätige die Darstellungsrechte erneut im Entwurf.', UNIKATE_NOT_READY:'Dieser Eintrag ist nicht in der erforderlichen Prüfstufe.', CRAFT_INVALID_MEDIA:'Bitte ein echtes Foto oder kurzes MP4 wählen.', FILE_BUSY:'Medienprüfung ausgelastet. Bitte erneut versuchen.',
  UNIKATE_LIMIT:'Das interne Entwurfslimit ist erreicht.', UNIKATE_REQUEST_CONFLICT:'Dieser Entwurf wurde bereits angelegt, geändert oder gelöscht. Bitte lade die Entwurfsübersicht neu.',
  UNIKATE_REVISION_CONFLICT:'Der Entwurf wurde geändert. Bitte lade die aktuelle Fassung neu.', UNIKATE_UNAVAILABLE:'Entwürfe sind derzeit nicht verfügbar. Bitte erneut versuchen.',
  CRAFT_CURSOR_INVALID:'Die Ergebnisliste hat sich geändert. Bitte wende den Filter erneut an.',
  BAD_CURSOR:'Nachrichtenliste hat sich geändert. Bitte neu laden.', DUPLICATE_MESSAGE_ID:'Diese Nachrichtenkennung wurde bereits verwendet. Bitte prüfe die Nachrichten.',
  NOT_ALLOWED_NOW: 'Dieser Schritt ist gerade nicht möglich.', NO_ACTIVE_SUBSCRIPTION: 'Dafür ist ein aktives Abo nötig.',
};

const STATUS = { SUBMITTED: 'Eingereicht', MATCHED: 'Betriebe gefunden', QUOTED: 'Angebot liegt vor', BOOKED: 'Gebucht',
  COMPLETED: 'Erledigt', CANCELED: 'Storniert', PENDING: 'Angefragt', ACCEPTED: 'Angenommen', DECLINED: 'Abgelehnt' };

async function api(method, path, body) {
  const epoch=sessionEpoch,requestToken=token;
  const headers = {};
  if (body) headers['content-type'] = 'application/json';
  if (requestToken) headers.authorization = 'Bearer ' + requestToken;
  let res;
  try{res=await fetch(path,{method,headers,body:body?JSON.stringify(body):undefined});}catch{assertSession(epoch);throw new Error('Keine Verbindung zum Server. Prüfe den aktuellen Stand, bevor du erneut sendest.');}
  const json=await res.json().catch(()=>({}));assertSession(epoch);
  if(res.status===401&&requestToken&&token===requestToken){clearLocalSession();notice('Sitzung beendet. Bitte neu anmelden.',true);}
  if (!res.ok) {const err=new Error(ERRORS[json.error] || 'Fehler: ' + (json.error || res.status));err.code=json.error;err.status=res.status;throw err;}
  return json;
}

// Inhalte werden nur als Text eingefügt (kein innerHTML).
function el(tag, props, ...children) {
  const node = document.createElement(tag);
  Object.assign(node, props || {});
  for (const child of children) if (child !== null && child !== undefined) node.append(child);
  return node;
}
const box = (title, ...children) => el('section', null, el('h2', { textContent: title }), ...children);
const SVG_NS='http://www.w3.org/2000/svg';
const iconPaths={
  gem:'M3 9 8 3h8l5 6-9 12Z M3 9h18 M8 3l4 18 4-18',
  mark:'M3 16 12 3 21 16 M7 16h10 M4 20h16 M9 10h6',
  arrow:'M4 12h15m-6-6 6 6-6 6',
  home:'M3 11 12 4 21 11 M5 10v10h14V10 M10 20v-6h4v6',
  inbox:'M7 5h10a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3Z M4 12h5l2 3h2l2-3h5 M8 5V3m8 2V3',
  studio:'M4 4h16v16H4Z M4 10h16 M10 10v10 M14 7h3',
  micro:'M6 3h12a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3Z M4 18 18 4 M9 17l4-4 M4 11l7-7m2 16 7-7',
  custom:'M3 20h18M5 20V4h14v16M5 9h14M12 9v11M9 13v3m6-3v3',
  acoustic:'M3 11h2l2-5 3 12 4-14 3 13 2-6h2',
  tiles:'M3 3h8v8H3Z M13 3h8v8h-8Z M3 13h8v8H3Z M13 13h8v8h-8Z M5 5l4 4m6 6 4 4',
  heritage:'M3 21h18M5 21V10a7 7 0 0 1 14 0v11M9 21V11a3 3 0 0 1 6 0v10',
  craft:'M4 4h16v16H4Z M4 10h16 M10 4v16',
  gem:'M12 3 21 9 12 21 3 9Z M3 9h18 M12 3 8 9l4 12 4-12Z',
};
// Local authored vector art. All dynamic labels are text nodes.
function svgIcon(name) {
  const svg=document.createElementNS(SVG_NS,'svg');
  svg.setAttribute('viewBox','0 0 24 24');
  svg.setAttribute('aria-hidden','true');
  svg.setAttribute('focusable','false');
  svg.classList.add('ui-icon');
  const path=document.createElementNS(SVG_NS,'path');
  path.setAttribute('d',iconPaths[name] || iconPaths.craft);
  path.setAttribute('fill','none');
  path.setAttribute('stroke','currentColor');
  path.setAttribute('stroke-width','1.75');
  path.setAttribute('stroke-linecap','round');
  path.setAttribute('stroke-linejoin','round');
  svg.append(path);
  return svg;
}
function atelierArt() {
  const svg=document.createElementNS(SVG_NS,'svg');
  svg.setAttribute('viewBox','0 0 140 175');
  svg.setAttribute('aria-hidden','true');
  svg.setAttribute('focusable','false');
  svg.classList.add('atelier-art');
  for(const [d,fill] of [
    ['M2 142 66 169 132 131 68 108Z','#a0aa94'],
    ['M12 143V35L63 5v157Z','#c2c6b7'],
    ['M63 5l60 18v129L63 169Z','#889782'],
    ['M20 153V60l43 20v87Z','#8a6038'],
    ['M63 80l65-36v95l-65 28Z','#b38b5d'],
    ['M20 60l61-35 47 19-65 36Z','#e3cda4'],
    ['M71 88l47-25v15L71 105Z','#8a6038'],
    ['M71 114l47-26v15L71 130Z','#8a6038'],
    ['M71 140l47-26v15L71 156Z','#8a6038'],
    ['M29 65v85l1.5 .7v-85ZM38 69v85l1.5 .7v-85ZM47 73v85l1.5 .7v-85ZM56 77v85l1.5 .7v-85Z','#69492d'],
  ]) {
    const path=document.createElementNS(SVG_NS,'path');
    path.setAttribute('d',d);path.setAttribute('fill',fill);svg.append(path);
  }
  return svg;
}
const nicheOrder=['mikrozement','sonderanfertigung','akustikbau','historische-fliesen','denkmalschutz'];
const nicheIcons={mikrozement:'micro',sonderanfertigung:'custom',akustikbau:'acoustic','historische-fliesen':'tiles',denkmalschutz:'heritage'};
function customerHome(niches,me) {
  const ordered=[...niches].sort((a,b)=>{
    const rank=x=>nicheOrder.includes(x.slug)?nicheOrder.indexOf(x.slug):nicheOrder.length;
    return rank(a)-rank(b)||a.name_de.localeCompare(b.name_de,'de');
  });
  const chosen=ordered.findIndex(n=>n.id===preferredNiche);
  if(chosen>0)ordered.unshift(...ordered.splice(chosen,1));
  preferredNiche='';
  const control=el('form',{className:'project-start'});
  const submit=el('button',{type:'submit',className:'hero-action',disabled:ordered.length===0},
    'Neue Anfrage',svgIcon('arrow'));
  const selection=el('p',{id:'selected-niche',className:'field-hint',textContent:ordered[0]?'Ausgewählt: '+ordered[0].name_de:'Kein Fachbereich ausgewählt.'});
  submit.setAttribute('aria-describedby',selection.id);
  const submitAfter=el('button',{type:'submit',className:'niche-submit',disabled:ordered.length===0},'Ausgewählten Fachbereich anfragen');
  submitAfter.setAttribute('aria-describedby',selection.id);
  const hero=el('section',{className:'atelier-hero'},
    el('div',{className:'hero-content'},
      el('p',{className:'eyebrow',textContent:'Nicht von der Stange'}),
      el('h1',{className:'hero-title'},'Handwerk, das nicht jeder kann.'),
      el('p',{className:'hero-copy',textContent:'Entdecke Meisterstücke und besondere Fähigkeiten.'})),
    atelierArt(),submit);
  const fields=el('fieldset',{className:'niche-fieldset'},
    el('legend',{className:'section-title'},'Fachbereiche'),
    el('p',{className:'field-hint',textContent:'Wähle einen Bereich für deine Anfrage.'}));
  const chips=el('div',{className:'niche-chips'});
  for(const [index,niche] of ordered.entries()) {
    const radio=el('input',{type:'radio',name:'nicheId',value:niche.id,required:true,checked:index===0});
    chips.append(el('label',{className:'niche-chip'},radio,svgIcon(nicheIcons[niche.slug]),el('span',{textContent:niche.name_de})));
  }
  fields.append(chips,selection,submitAfter);
  chips.addEventListener('change',()=>{
    const selected=fields.querySelector('input[name=nicheId]:checked');
    const label=ordered.find(x=>x.id===selected?.value)?.name_de;
    selection.textContent=label?'Ausgewählt: '+label:'Kein Fachbereich ausgewählt.';
  });
  if(!ordered.length)fields.append(el('p',{textContent:'Derzeit sind keine Fachbereiche verfügbar. Bitte versuche es später erneut.'}));
  control.append(hero,fields);
  a11y.bindForm(control,'Neue Anfrage');
  let busy=false;
  control.addEventListener('submit',event=>{
    event.preventDefault();
    const selected=fields.querySelector('input[name=nicheId]:checked');
    if(busy||!selected)return;
    const nicheId=selected.value;
    busy=true; submit.disabled=true; submitAfter.disabled=true; fields.disabled=true;control.setAttribute('aria-busy','true');
    return run(async()=>{
      try{await showInquiry((await api('POST','/inquiries',{nicheId})).inquiryId,me);}
      finally{busy=false; submit.disabled=false; submitAfter.disabled=false; fields.disabled=false;control.removeAttribute('aria-busy');}
    });
  });
  const guide=el('section',{className:'project-guide'},
    el('h2',{textContent:'Dein Projekt in 3 Schritten'}),
    el('ol',{className:'project-steps'},...['Fachbereich und Projekt wählen','Anfrage beschreiben','Passende Angebote vergleichen'].map((label,index)=>
      el('li',null,el('span',{className:'step-number',textContent:'0'+(index+1)}),el('span',{textContent:label})))));
  return [control,guide];
}
const nav=document.getElementById('section-nav');
function markNav(active) {
  for(const item of nav.querySelectorAll('[data-nav]')){
    if(item.dataset.nav===active)item.setAttribute('aria-current','page');
    else item.removeAttribute('aria-current');
  }
}
function initNav(){
  const target=(kind,label,icon)=>{
    const b=el('button',{type:'button',className:'nav-action'},svgIcon(icon),el('span',{textContent:label}));
    b.dataset.nav=kind;
    b.addEventListener('click',()=>runControl(b,async()=>{
      if(kind==='wishes'){await showWishes();return;}
      if(kind==='pieces'){await showPieces();return;}
      if(kind==='messages'){await showMessageInbox();return;}
      if(kind==='unikate'){await showUnikate();return;}
      await showHome(kind!=='inquiries');
      if(kind==='inquiries'){
        a11y.focusHeading(document.getElementById('inquiry-list'));
        markNav('inquiries');
      }
    }));
    return b;
  };
  nav.replaceChildren(target('home','Start','home'),target('pieces','Unikate entdecken','gem'),target('unikate','Meine Unikate','gem'),target('wishes','Wünsche','heritage'),target('inquiries','Anfragen','inbox'),target('messages','Nachrichten','inbox'),
    el('a',{href:'/studio',className:'nav-action'},svgIcon('studio'),el('span',{textContent:'Studio'})));
}


async function run(work) {
  const epoch=sessionEpoch;notice('');
  try{await work();}catch(err){
    if(epoch===sessionEpoch&&err.code!=='STALE_SESSION'){
      if(token&&!view.children.length)showRecovery();
      notice(err.message,true);
    }
  }
}
async function runControl(node,work){
  if(node.disabled)return;
  const hadFocus=document.activeElement===node;
  node.disabled=true;node.setAttribute('aria-busy','true');
  try{await run(work);}
  finally{node.disabled=false;node.removeAttribute('aria-busy');a11y.restore(node,hadFocus);}
}
function button(label,work){
  const node=el('button',{type:'button',textContent:label});
  node.onclick=()=>runControl(node,work);
  return node;
}

function form(fields, label, submit) {
  const inputs = {};
  const node = el('form');
  for (const [name, text, type, value, options] of fields) {
    let input;
    if (type === 'select') {
      input = el('select', null, ...options.map(([v, t]) => el('option', { value: v, textContent: t })));
    } else if (type === 'textarea') {
      input = el('textarea', { rows: 4, required: true });
    } else {
      input = el('input', { type, required: true });
      if (type === 'number') input.step = 'any';
    }
    if (value !== undefined && value !== null) input.value = value;
    input.name=name;
    if(type==='email'&&name==='email')input.autocomplete='username';
    if(type==='password')input.autocomplete=label==='Konto anlegen'?'new-password':'current-password';
    if(type==='email'&&name==='contactEmail')input.autocomplete='email';
    if(type==='tel')input.autocomplete='tel';
    if(name==='contactName')input.autocomplete='name';
    if(name==='postalCode')input.autocomplete='postal-code';
    inputs[name] = input;
    node.append(el('label', null, text, input));
  }
  const submitButton=el('button',{type:'submit',textContent:label});
  node.append(submitButton);
  node.onsubmit=event=>{
    event.preventDefault();
    return runControl(submitButton,()=>submit(Object.fromEntries(Object.entries(inputs).map(([k,i])=>[k,i.value]))));
  };
  return a11y.bindForm(node,label);
}

function clearLocalSession(preserveStored=false){window.SpeziellCraft.clear();sessionEpoch++;token=null;if(!preserveStored)sessionStorage.removeItem('token');delete msg.dataset.logoutStatus;notice('');showLogin(true);return sessionEpoch;}
window.addEventListener('storage',event=>{if(event.key==='token'&&token&&event.newValue!==token){clearLocalSession(true);notice('Sitzung in einem anderen Tab gewechselt. Bitte neu anmelden.',true);}});
async function signOut(){
  const previous=token;
  const epoch=clearLocalSession();msg.dataset.logoutStatus='pending';notice('Lokal abgemeldet. Serverabmeldung wird bestätigt …');
  if(!previous){msg.dataset.logoutStatus='confirmed';notice('Abgemeldet.');return;}
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),5000);
  let confirmed=false;
  try{
    const response=await fetch('/auth/logout',{method:'POST',headers:{authorization:'Bearer '+previous},cache:'no-store',signal:controller.signal});
    const outcome=await response.json().catch(()=>null);
    confirmed=(response.status===401&&outcome?.error==='UNAUTHORIZED')||(response.ok&&outcome?.revoked===true);
  }catch{}finally{clearTimeout(timer);}
  if(epoch!==sessionEpoch||token!==null)return;
  msg.dataset.logoutStatus=confirmed?'confirmed':'failed';
  if(!confirmed)notice('Nur lokal abgemeldet. Die Serverabmeldung konnte nicht bestätigt werden. Die vorherige Sitzung kann bis zu ihrem Ablauf noch gültig sein.',true);
  else if(!token)notice('Sitzung beendet.');
}

function showLogin(moveFocus=false) {
  logout.hidden = true;
  nav.hidden = true;
  view.className='auth-layout';
  const enter = async (path, data) => {
    token = (await api('POST', path, data)).token;
    sessionEpoch++;delete msg.dataset.logoutStatus;notice('');
    sessionStorage.setItem('token', token);
    const epoch=sessionEpoch;try{if(destination==='pieces')await showPieces();else if(destination==='wishes')await showWishes();else await showHome();}catch(err){if(epoch===sessionEpoch&&err.code!=='STALE_SESSION'){showRecovery();notice(err.message,true);}}
  };
  const registration = form([['email', 'E-Mail', 'email'], ['password', 'Passwort (mind. 10 Zeichen)', 'password'],
    ['role', 'Ich bin', 'select', 'CUSTOMER', [['CUSTOMER', 'Kunde / Kundin'], ['SPECIALIST', 'Handwerksbetrieb']]]],
    'Konto anlegen', (d) => enter('/auth/register', d));
  const signupButton=registration.querySelector('button[type=submit]');
  const fields=registration.querySelectorAll('input,select');
  const registrationNotice=el('p',{textContent:'Neue Registrierungen sind bis zur vollständigen rechtlichen und öffentlichen Freigabe gesperrt. Bestehende Konten können sich anmelden.'});
  const updateSignup=()=>{
    const ready=window.speziellPublicSignupAllowed===true;
    signupButton.disabled=!ready;
    fields.forEach(node=>{node.disabled=!ready;});
    registrationNotice.hidden=ready;
  };
  updateSignup();
  if (window.speziellPublicSignupAllowed===undefined) document.addEventListener('speziell-legal-status',updateSignup,{once:true});
  destination='home';preferredPiece='';preferredNiche='';
  const heading=el('h2',null,'Anmelden');
  const login=el('section',{id:'entry'},heading,form([['email','E-Mail','email'],['password','Passwort','password']],'Anmelden',d=>enter('/auth/login',d)));
  function choose(kind){
    destination=kind;
    heading.textContent=kind==='wishes'?'Für die Wunschbörse anmelden':kind==='pieces'?'Für Unikate anmelden':'Für Handwerk anmelden';
    login.querySelector('input').focus();
    login.scrollIntoView({block:'center'});
  }
  const finder=el('section',{className:'finder',hidden:true});
  async function explore(kind){
    if(kind==='pieces'&&!window.speziellPublicSignupAllowed)return choose(kind);
    finder.hidden=false;
    finder.replaceChildren(el('h2',null,kind==='home'?'Was möchtest du verändern?':'Aus den Werkstätten'));
    a11y.focusHeading(finder);
    if(kind==='home'){
      const ideas={
        sonderanfertigung:['Möbel nach Maß','Esstisch, Einbauschrank oder Lampe nach deiner Skizze'],
        akustikbau:['Weniger Hall','Akustikpaneele für Büro, Wohnzimmer oder Musikraum'],
        mikrozement:['Fugenlose Flächen','Bad, Küchenwand oder Boden in Betonoptik'],
        'historische-fliesen':['Alte Fliesen retten','Fehlende Stücke nachfertigen und Muster ergänzen'],
        denkmalschutz:['Altbau erhalten','Stuck, Türen und historische Details restaurieren']
      };
      const {niches}=await api('GET','/niches');
      if(!finder.isConnected||finder.firstChild.textContent!=='Was möchtest du verändern?')return;
      const options=el('div',{className:'ideas'});
      for(const n of niches){
        const [title,copy]=ideas[n.slug]||[n.name_de,'Projekt mit einem Fachbetrieb besprechen'];
        const option=button('',()=>{preferredNiche=n.id;choose('home');heading.textContent=n.name_de+' · Anmelden';});
        option.append(svgIcon(nicheIcons[n.slug]),el('strong',null,title),el('span',null,copy));
        options.append(option);
      }
      finder.append(niches.length?options:el('p',null,'Zurzeit sind keine Fachbereiche aktiv.'));
    }else{
      const cards=el('div',{className:'piece-grid'});
      const more=button('Weitere Stücke laden',load);
      const headingNode=finder.firstChild;
      finder.append(button('Zum Konto',()=>choose('pieces')),cards,more);
      async function load(){
        const data=await api('GET','/discover?offset='+cards.children.length);
        if(!finder.isConnected||finder.firstChild!==headingNode)return;
        for(const item of data.items){
          const card=pieceCard(item,'GUEST',null);
          card.lastChild.append(button('Zum Anfragen anmelden',()=>{preferredPiece=item.id;choose('pieces');}));
          cards.append(card);
        }
        more.hidden=!data.more;
        if(!cards.children.length)cards.append(el('p',null,'Noch keine öffentlichen Einzelstücke. Du kannst dein Wunschstück auch anfertigen lassen.'),button('Projekt starten',()=>explore('home')));
      }
      await load();
    }
  }
  const welcome=el('section',{className:'welcome-panel'},
    el('p',{className:'eyebrow'},'Speziell  /  Handwerk & Design'),
    el('h1',null,'Von Hand.',el('br'),el('em',null,'Für dich.')),
    el('p',null,'Finde den passenden Betrieb für deine Idee oder entdecke handgefertigte Einzelstücke.'),
    button('Handwerk finden',()=>explore('home')),button('Unikate entdecken',()=>explore('pieces')),button('Wunschbörse',()=>window.speziellPublicSignupAllowed?showWishes():choose('wishes')));
  view.replaceChildren(welcome,finder,login,box('Neu registrieren',el('p',null,'Suche als Kunde oder biete als Betrieb deine Fähigkeiten und Einzelstücke an.'),registrationNotice,registration));
  a11y.prepare(view);
  if(moveFocus)a11y.focusHeading(view);
}
function showRecovery(){
  logout.hidden=false;nav.hidden=true;
  view.className='auth-layout';
  view.replaceChildren(box('Verbindung wiederherstellen',el('p',{textContent:'Deine Sitzung bleibt erhalten. Lade die Daten erneut oder melde dich ab.'}),button('Erneut versuchen',()=>showHome())));
  a11y.prepare(view);
}
async function showHome(moveFocus=true) {
  window.SpeziellCraft.closePreviews();
  craftGalleryRequest++;
  if (!token) return showLogin(moveFocus);
  const me = await api('GET', '/me');
  logout.hidden = false;
  nav.querySelector('[data-nav=messages]').hidden=me.role==='ADMIN';
  nav.querySelector('[data-nav=unikate]').hidden=me.role==='ADMIN';
  const activeNiches=(await api('GET','/niches')).niches;
  const niches=activeNiches.map(n=>[n.id,n.name_de]);
  const list=box(me.role==='CUSTOMER'?'Meine Anfragen':'Anfragen');
  list.id='inquiry-list';
  list.classList.add('inquiry-list');
  const parts=[];
  if(me.role==='CUSTOMER')parts.push(...customerHome(activeNiches,me));
  parts.splice(me.role==='CUSTOMER'?1:0,0,box('Einzigartiges Handwerk entdecken',el('p',{textContent:'Meisterstücke, außergewöhnliche Materialien und innovative Techniken. Echte Arbeiten von Betrieben, keine erfundenen Beispiele.'}),button('Meisterstücke ansehen',()=>showCraftGallery(me)),button('Meine Merkliste',()=>showCraftFavorites(me))));
  if(me.role!=='ADMIN')parts.push(box('Unikate entdecken',el('p',{textContent:'Selbstgebaute Tische, besondere Leuchten und einzigartige Stücke. Lege deine eigenen privaten Entwürfe an.'}),button('Meine Unikate',()=>showUnikate(me))));
  if (me.role === 'SPECIALIST') {
    const readiness=await api('GET','/specialist/readiness');
    const p=readiness.profile||{}, selected=readiness.niches[0];
    parts.push(box('Zeige, was dich besonders macht',el('p',{textContent:'Stelle deine eigene Technik als Foto oder Kurzvideo im Studio vor.'}),el('a',{href:'/studio',textContent:'Mein Handwerks-Atelier öffnen'})));
    const statusBox=box('Bereit für passende Anfragen?',el('p',{id:'specialist-readiness',textContent:readiness.ready?'Mindestens ein Fachbereich ist bereit. Treffer hängen zusätzlich von Anfrage, Stichworten und Entfernung ab.':'Noch nicht bereit. Ergänze dein Profil, Spezialgebiete und echte Referenzfotos im Studio.'}));
    for(const n of readiness.niches)statusBox.append(el('p',{textContent:n.name_de+': '+n.reference_count+' / '+n.required_references+' geprüfte Referenzen · '+(n.ready?'Bereit':!n.enabled?'Fachbereich nicht aktiv':!n.profile_valid?'Profildaten prüfen':!n.has_tags?'Spezialgebiete im Studio ergänzen':'Referenzfoto im Studio ergänzen')}));
    statusBox.append(el('a',{href:'/studio',textContent:'Referenzen im Studio verwalten'}));
    parts.push(statusBox,box('Betriebsprofil', form([
      ['companyName', 'Firmenname', 'text',p.company_name], ['postalCode', 'PLZ', 'text',p.postal_code], ['city', 'Ort', 'text',p.city],
      ['latitude', 'Breitengrad', 'number',p.latitude], ['longitude', 'Längengrad', 'number',p.longitude],
      ['serviceRadiusKm', 'Anfahrtsradius in km', 'number',p.service_radius_km??50],
      ['nicheId', 'Nische', 'select', selected?.niche_id??(niches[0] && niches[0][0]), niches],
      ['methodSummary', 'So arbeitest du', 'textarea',selected?.method_summary_de],
    ], 'Profil speichern', async (d) => {
      await api('PUT', '/specialist/profile', { ...d, latitude: Number(d.latitude), longitude: Number(d.longitude),
        serviceRadiusKm: Number(d.serviceRadiusKm) });
      await showHome();notice('Profil gespeichert. Referenzfotos im Studio ergänzen.');
    })));
  }
  const { items } = await api('GET', '/inquiries?limit=100');
  if(!items.length)list.append(el('div',{className:'empty-state'},svgIcon('inbox'),
    el('div',null,el('strong',{textContent:'Noch keine Anfragen.'}),el('p',{textContent:'Deine Projekte erscheinen hier.'}))));
  for (const item of items) {
    list.append(el('button', { type: 'button', className: 'row', onclick: () => run(() => showInquiry(item.id, me)) },
      el('strong', { textContent: item.niche }),
      el('small', { textContent: new Date(item.updated_at).toLocaleDateString('de-DE') + ' · Nr. ' + item.id.slice(0, 8) }),
      el('span', { textContent: STATUS[item.status] })));
  }
  view.className=me.role==='CUSTOMER'?'customer-layout':'account-layout';
  view.replaceChildren(...parts,list);
  a11y.prepare(view);
  nav.hidden=false;
  markNav('home');
  if(moveFocus)a11y.focusHeading(view);
}

async function showUnikate(knownMe=null,filters={}){
  window.SpeziellCraft.closePreviews();
  const epoch=sessionEpoch,requestId=++craftGalleryRequest,oldView=view.firstElementChild;
  const me=knownMe??await api('GET','/me');assertSession(epoch);
  if(me.role!=='CUSTOMER'&&me.role!=='SPECIALIST')return showHome();
    const catalogPath=cursor=>{
    if(filters.favorite)return '/unikate/favorites';
    const p=new URLSearchParams(Object.entries(filters).filter(([k,v])=>k!=='favorite'&&v!==undefined&&v!==''));
    if(cursor)p.set('cursor',cursor);return '/unikate/catalog?'+p.toString();
  };
  const [result,catalog,sellerData,inbox,history,reportData,sellerInfo]=await Promise.all([api('GET','/unikate/listings'),api('GET',catalogPath()),api('GET','/unikate/sellers/me'),api('GET','/unikate/inquiries'),api('GET','/unikate/history'),api('GET','/unikate/reports'),filters.seller?api('GET','/unikate/sellers/'+encodeURIComponent(filters.seller)):null]);assertSession(epoch);
  if(sellerInfo)catalog.sellerProfile=sellerInfo.seller;
  if(requestId!==craftGalleryRequest||view.firstElementChild!==oldView)return;
  const save=async(row,data)=>{
    window.SpeziellCraft.closePreviews();await api(row?'PUT':'POST',row?'/unikate/listings/'+encodeURIComponent(row.id):'/unikate/listings',data);
    assertSession(epoch);if(requestId!==craftGalleryRequest)return;
    await showUnikate(me,filters);notice('Privater Entwurf gespeichert. Nichts veröffentlicht.');
  };
  const remove=async(row)=>{
    if(!confirm('Diesen privaten Entwurf endgültig löschen? Es wird kein Verkauf ausgelöst.'))return;
    window.SpeziellCraft.closePreviews();await api('DELETE','/unikate/listings/'+encodeURIComponent(row.id)+'?revision='+row.revision);
    assertSession(epoch);if(requestId!==craftGalleryRequest)return;
    await showUnikate(me,filters);notice('Privater Entwurf gelöscht.');
  };
  const mutate=async(method,path,data,message)=>{
    assertSession(epoch);if(requestId!==craftGalleryRequest)return;
    window.SpeziellCraft.closePreviews();await api(method,path,data);assertSession(epoch);
    if(requestId!==craftGalleryRequest)return;
    await showUnikate(me,filters);notice(message);
  };
  const upload=(row,data)=>mutate('POST','/unikate/listings/'+encodeURIComponent(row.id)+'/media',data,'Eigenes Medium gespeichert. Interne Prüfung erforderlich.');
  const removeMedia=(row,asset)=>{if(!confirm('Dieses Medium entfernen? Die interne Freigabe wird dadurch zurückgesetzt.'))return;return mutate('DELETE','/unikate/listings/'+encodeURIComponent(row.id)+'/media/'+encodeURIComponent(asset.id)+'?revision='+row.revision,undefined,'Medium entfernt.');};
  const submit=(row,sellerKind)=>mutate('POST','/unikate/listings/'+encodeURIComponent(row.id)+'/submit',{revision:row.revision,rights:true,safety:true,sellerKind},'Zur internen Prüfung eingereicht.');
  const withdraw=row=>{if(!confirm('Darstellungsrechte für dieses Unikat zurückziehen?'))return;return mutate('POST','/unikate/listings/'+encodeURIComponent(row.id)+'/withdraw',{revision:row.revision},'Darstellungsrechte zurückgezogen.');};
  const pause=row=>{if(!confirm('Weitere unverbindliche Anfragen stoppen und das Stück aus dem internen Katalog nehmen? Bestehende Kontaktfreigaben werden widerrufen. Kein Verkauf wird ausgelöst.'))return;const {category,title,description,materials,dimensions,priceCents,pieceKind,quantityTotal,pickup,shipping,revision}=row;return mutate('PUT','/unikate/listings/'+encodeURIComponent(row.id),{category,title,description,materials,dimensions,priceCents,pieceKind,quantityTotal,quantityAvailable:0,pickup,shipping,revision,rights:true},'Anfragen gestoppt. Das Stück ist wieder ein privater Entwurf.');};
  const load=(row,signal)=>craftGalleryMedia(row,signal,'unikate');
  const setFavorite=(row,saved)=>mutate('PUT','/unikate/favorites/'+encodeURIComponent(row.id),{saved},saved?'Unikat gemerkt.':'Aus Merkliste entfernt.');
  const saveSeller=data=>mutate('PUT','/unikate/sellers/me',data,'Anbieterprofil gespeichert.');
  const grant=(row,data)=>mutate('PUT','/unikate/inquiries/'+encodeURIComponent(row.id)+'/contact',data,'Kontakt nur diesem Anbieter freigegeben.');
  const revoke=row=>mutate('DELETE','/unikate/inquiries/'+encodeURIComponent(row.id)+'/contact',undefined,'Kontaktfreigabe widerrufen.');
  const withdrawInquiry=row=>{if(!confirm('Diese unverbindliche Anfrage zurückziehen?'))return;return mutate('POST','/unikate/inquiries/'+encodeURIComponent(row.id)+'/withdraw',{},'Anfrage zurückgezogen.');};
  const nodes=window.SpeziellUnikate.page({...result,catalog,filters,profile:sellerData.profile,inquiries:inbox.inquiries,reports:reportData.reports,events:history.events},{el,button,runControl,a11y,save,remove,upload,removeMedia,submit,withdraw,pause,load,
    saveSeller,grant,revoke,withdrawInquiry,setFavorite,search:f=>showUnikate(me,f),showFavorites:()=>showUnikate(me,{favorite:true}),
    openSeller:id=>showUnikate(me,{seller:id}),openDetail:row=>showUnikateDetail(me,row.id,filters),
    loadMore:async cursor=>{const next=await api('GET',catalogPath(cursor));assertSession(epoch);return requestId===craftGalleryRequest?next:null;},back:()=>showHome()});
  view.className='unikate-layout';view.replaceChildren(...nodes);nav.hidden=false;logout.hidden=false;markNav('unikate');a11y.prepare(view);a11y.focusHeading(view);
}
async function showUnikateDetail(me,id,filters={}){
  window.SpeziellCraft.closePreviews();
  const epoch=sessionEpoch,requestId=++craftGalleryRequest,oldView=view.firstElementChild;
  const {listing}=await api('GET','/unikate/catalog/'+encodeURIComponent(id));assertSession(epoch);
  if(requestId!==craftGalleryRequest||view.firstElementChild!==oldView)return;
  const setFavorite=async(row,saved)=>{await api('PUT','/unikate/favorites/'+encodeURIComponent(row.id),{saved});assertSession(epoch);if(requestId===craftGalleryRequest)await showUnikateDetail(me,id,filters);};
  const request=async data=>{
    const result=await api('POST','/unikate/inquiries',data);assertSession(epoch);if(requestId!==craftGalleryRequest)return;
    await showUnikate(me,filters);const node=view.querySelector('[data-unikate-inquiry="'+result.inquiry.id+'"] h3');if(node)a11y.focus(node,true);
    notice('Unverbindliche interne Anfrage gespeichert. Keine Kontaktfreigabe oder Zahlung.');
  };
  const nodes=window.SpeziellUnikate.detail(listing,{el,button,runControl,a11y,load:(row,signal)=>craftGalleryMedia(row,signal,'unikate'),openSeller:id=>showUnikate(me,{seller:id}),setFavorite,request,report:async data=>{await api('POST','/unikate/reports',data);assertSession(epoch);if(requestId===craftGalleryRequest){await showUnikate(me,filters);notice('Interne Meldung gespeichert.');}},back:()=>showUnikate(me,filters)});
  view.className='unikate-layout';view.replaceChildren(...nodes);markNav('unikate');a11y.prepare(view);a11y.focusHeading(view);
}
async function craftGalleryMedia(row,signal,kind='craft'){
  const epoch=sessionEpoch,requestToken=token;
  return window.SpeziellCraft.loadRemote(row,signal,requestToken,()=>assertSession(epoch),()=>{
    if(epoch===sessionEpoch&&token===requestToken){clearLocalSession();notice('Sitzung beendet. Bitte neu anmelden.',true);}
  },kind);
}
function craftFavoriteControls(initialIds,onChange){
  const saved=new Set(initialIds),controls=new Map(),busy=new Set();
  function update(id){
    const state=saved.has(id);
    for(const {node,title} of controls.get(id)||[]){
      node.textContent=state?'Aus Merkliste entfernen':'Merken';node.setAttribute('aria-pressed',String(state));
      node.setAttribute('aria-label',(state?'Aus Merkliste entfernen: ':'Merken: ')+title);node.disabled=busy.has(id);
    }
  }
  return row=>{
    const node=button('',async()=>{
      const id=row.id;if(busy.has(id))return;busy.add(id);update(id);
      try{
        const result=await api('PUT','/craft/favorites/'+encodeURIComponent(id),{saved:!saved.has(id)});
        if(typeof result.saved!=='boolean')throw new Error('Merkliste konnte nicht bestätigt werden.');
        if(result.saved)saved.add(id);else saved.delete(id);
        onChange?.(id,result.saved);
      }finally{busy.delete(id);update(id);}
    });
    node.classList.add('craft-favorite');node.dataset.favoriteCard=row.id;
    if(!controls.has(row.id))controls.set(row.id,[]);controls.get(row.id).push({node,title:row.title});update(row.id);return node;
  };
}
async function showInspiredInquiry(me,row){
  window.SpeziellCraft.closePreviews();
  if(me.role!=='CUSTOMER'||row.status!=='approved')throw new Error('Diese Inspiration ist nicht verfügbar.');
  const epoch=sessionEpoch,requestId=++craftGalleryRequest,oldView=view.firstElementChild;
  const {niches}=await api('GET','/niches');assertSession(epoch);
  if(requestId!==craftGalleryRequest||view.firstElementChild!==oldView)return;
  const clientRequestId=crypto.randomUUID(),confirmed=el('input',{type:'checkbox',required:true,className:'craft-checkbox',id:'craft-inspiration-confirm'});
  const control=form([['nicheId','Fachbereich für dein Projekt','select','',[['','Bitte auswählen'],...niches.map(n=>[n.id,n.name_de])]],['intent','Was möchtest du für dein Projekt übernehmen oder verändern? (ohne Kontaktdaten)','textarea','']], 'Anfrage als Inspiration starten',async input=>{
    if(!confirmed.checked)throw new Error('Bitte bestätige die Verwendung als Inspiration.');
    const result=await api('POST','/inquiries',{nicheId:input.nicheId,inspiration:{cardId:row.id,revision:row.revision,moderationRevision:row.moderation_revision,clientRequestId,intent:input.intent,confirmed:true}});
    await showInquiry(result.inquiryId,me);
  });
  control.id='craft-inspiration-form';control.elements.nicheId.required=true;control.elements.intent.minLength=10;control.elements.intent.maxLength=500;
  const submit=control.querySelector('button[type=submit]');submit.disabled=niches.length===0;
  submit.insertAdjacentElement('beforebegin',el('label',{className:'craft-rights',htmlFor:confirmed.id},confirmed,'Dieses Meisterstück ist nur meine Inspiration. Ich erteile keine Kontaktfreigabe und beauftrage keinen Betrieb.'));
  const panel=box('Projekt aus Meisterstück starten',el('div',{className:'craft-inspiration-summary'},el('span',{className:'craft-category',textContent:'Deine Inspiration'}),el('h3',{textContent:row.title}),el('p',{textContent:'Du wählst selbst einen Fachbereich. Passende Betriebe werden später anhand deiner Projektdetails und Standortdaten gesucht. Der Betrieb des Meisterstücks wird nicht automatisch bevorzugt.'})),button('Zurück zu Meisterstücken',()=>showCraftGallery(me)),control);
  if(!niches.length)panel.append(el('p',{textContent:'Derzeit kein Fachbereich verfügbar.'}));
  view.className='account-layout';view.replaceChildren(panel);a11y.prepare(view);a11y.focusHeading(view);
}
async function showCraftFavorites(me){
  window.SpeziellCraft.closePreviews();
  const epoch=sessionEpoch,requestId=++craftGalleryRequest,oldView=view.firstElementChild;
  const {cards}=await api('GET','/craft/favorites');assertSession(epoch);
  if(requestId!==craftGalleryRequest||view.firstElementChild!==oldView)return;
  const grid=el('div',{className:'craft-grid',id:'craft-favorites-cards'}),count=el('p',{className:'craft-byline'});count.setAttribute('role','status');count.setAttribute('aria-live','polite');
  const items=new Map();const updateCount=()=>{count.textContent=items.size?items.size+' gemerkt':'Deine Merkliste ist leer.';};
  const content=box('Meine Merkliste',el('p',{textContent:'Nur für dich sichtbar. Zurückgezogene oder gelöschte Meisterstücke werden automatisch entfernt.'}),button('Zurück zu Meisterstücken',()=>showCraftGallery(me)),count,grid);
  const favorite=craftFavoriteControls(cards.map(c=>c.id),(id,saved)=>{if(!saved&&content.isConnected){items.get(id)?.remove();items.delete(id);updateCount();a11y.focus(count,true);}});
  for(const row of cards){const item=window.SpeziellCraft.card(row,{el,button,load:craftGalleryMedia,openProfile:id=>showCraftGallery(me,{specialist:id}),favorite,startInquiry:me.role==='CUSTOMER'?r=>showInspiredInquiry(me,r):null});items.set(row.id,item);grid.append(item);}
  updateCount();view.className='account-layout';view.replaceChildren(content);a11y.prepare(view);a11y.focusHeading(view);
}
async function showCraftGallery(me,filters={category:'',q:''}) {
  window.SpeziellCraft.closePreviews();
  const epoch=sessionEpoch,requestId=++craftGalleryRequest,oldView=view.firstElementChild;
  const {category='',q='',specialist=''}=filters;
  const path=(kind,cursor)=>{const p=new URLSearchParams({scope:'feed'});if(category)p.set('category',category);if(q)p.set('q',q);if(specialist)p.set('specialist',specialist);if(cursor)p.set('cursor',cursor);return '/craft/'+kind+'?'+p.toString();};
  const [data,groups,profileData,favorites]=await Promise.all([api('GET',path('cards')),api('GET',path('collections')),specialist?api('GET','/craft/specialists/'+encodeURIComponent(specialist)):null,api('GET','/craft/favorites?view=ids')]);
  const profile=profileData?.profile;
  assertSession(epoch);if(requestId!==craftGalleryRequest||view.firstElementChild!==oldView)return;
  const filter=el('select',{name:'category'},el('option',{value:'',textContent:'Alle Ideen'}),...window.SpeziellCraft.categories.map(([value,text])=>el('option',{value,textContent:text})));filter.value=category;
  const search=el('input',{type:'search',name:'q',maxLength:100,placeholder:'z. B. Glas, Licht, Holz',value:q,autocomplete:'off'});
  const apply=el('button',{type:'submit',textContent:'Filter anwenden'});
  const controls=el('form',{id:'craft-discovery-filter',className:'craft-discovery-filter'},el('label',{},'Ideen suchen',search),el('label',{},'Fachbereich',filter),el('div',{className:'craft-discovery-actions'},apply,button('Filter zurücksetzen',()=>showCraftGallery(me,{specialist}))));
  controls.dataset.appliedQuery=q;
  controls.addEventListener('submit',event=>{event.preventDefault();return runControl(apply,()=>showCraftGallery(me,{category:filter.value,q:search.value.trim(),specialist}));});
  a11y.bindForm(controls,'Handwerksideen entdecken');
  const load=craftGalleryMedia,favorite=craftFavoriteControls(favorites.ids);
  const openProfile=specialist?null:id=>showCraftGallery(me,{specialist:id});
  const startInquiry=me.role==='CUSTOMER'?r=>showInspiredInquiry(me,r):null;
  const profileHero=profile?el('div',{id:'craft-profile-hero',className:'craft-profile-hero'},
    el('p',{className:'eyebrow',textContent:'Werkstattprofil · interner Einblick'}),el('h3',{textContent:profile.company_name}),
    el('p',{textContent:'Region: '+profile.region}),
    el('div',{className:'craft-profile-stats'},...[[profile.card_count,'Freigegebene Meisterstücke'],[profile.collection_count,'Freigegebene Galerien']].map(([value,label])=>el('div',{},el('strong',{textContent:String(value)}),el('span',{textContent:label})))),
    el('div',{className:'craft-profile-categories'},...profile.categories.map(id=>el('span',{className:'craft-category',textContent:window.SpeziellCraft.categories.find(c=>c[0]===id)?.[1]??'Eigene Innovation'}))),
    el('p',{textContent:'Betrieb und Region sind Eigenangaben. Diese Übersicht zeigt ausschließlich intern freigegebene Arbeiten, keine geprüften Berufsabschlüsse oder Zusicherung der Qualität.'})):null;
  const content=box(profile?'Werkstatt entdecken':'Meisterstücke · Handwerksideen',profileHero,el('p',{textContent:'Interne Galerie. Nur freigegebene, von Betrieben eingereichte Arbeiten. Keine bestätigte Einzigartigkeits- oder Qualitätsgarantie.'}),
    button('Zurück zur Startseite',()=>showHome()),button('Meine Merkliste',()=>showCraftFavorites(me)),profile?button('Alle Meisterstücke',()=>showCraftGallery(me)):null,controls);
  function resultSection(kind,label,initial,key,render,empty,moreLabel){
    const grid=el('div',{className:kind==='cards'?'craft-grid':'craft-collections',id:'craft-discovery-'+kind});
    const count=el('p',{className:'craft-byline',textContent:''});count.setAttribute('role','status');count.setAttribute('aria-live','polite');
    const seen=new Set();let cursor=initial.nextCursor;
    function append(items){
      for(const row of items){if(seen.has(row.id))continue;seen.add(row.id);grid.append(render(row));}
      count.textContent=seen.size?seen.size+' angezeigt'+(cursor?' · weitere verfügbar':''):'Keine passenden Ergebnisse';
    }
    append(initial[key]);if(!seen.size)grid.append(el('p',{className:'empty-state',textContent:empty}));
    const more=button(moreLabel,async()=>{
      if(!cursor)return;const next=await api('GET',path(kind,cursor));assertSession(epoch);
      if(requestId!==craftGalleryRequest||!content.isConnected)return;
      cursor=next.nextCursor;append(next[key]);more.hidden=!cursor;
      if(more.hidden&&document.activeElement===more)a11y.focus(count,true);
    });more.hidden=!cursor;
    return el('div',{className:'craft-discovery-results'},el('h3',{textContent:label}),count,grid,more);
  }
  content.append(resultSection('collections','Projektgalerien',groups,'collections',r=>window.SpeziellCraft.collection(r,{el,button,load,openProfile,favorite,startInquiry}),'Noch keine passenden intern freigegebenen Projektgalerien.','Mehr Projektgalerien'));
  content.append(resultSection('cards','Einzelne Meisterstücke',data,'cards',r=>window.SpeziellCraft.card(r,{el,button,load,openProfile,favorite,startInquiry}),'Noch keine passenden intern freigegebenen Meisterstücke.','Mehr Meisterstücke'));
  if(me.role==='SPECIALIST')content.append(el('a',{href:'/studio',textContent:'Eigene Arbeit einreichen'}));
  view.className='account-layout';view.replaceChildren(content);a11y.prepare(view);a11y.focusHeading(view);
}

const pairs = (data) => el('ul', null, ...Object.entries(data).map(([k, v]) =>
  el('li', { textContent: k + ': ' + (v !== null && typeof v === 'object' ? JSON.stringify(v) : v) })));

async function showMessageInbox(){
  window.SpeziellCraft.closePreviews();
  craftGalleryRequest++;
  const me=await api('GET','/me');
  if(me.role==='ADMIN'){await showHome();return;}
  const list=box('Nachrichten',el('p',{textContent:'Private Nachrichten zu deinen Anfragen. Keine externen Benachrichtigungen.'}));
  list.id='message-inbox';
  const entries=el('div',{className:'message-inbox-items'});
  const inboxState=el('p',{className:'message-state',textContent:'Postfach wird geladen.'});inboxState.setAttribute('role','status');inboxState.setAttribute('aria-atomic','true');
  const more=el('button',{type:'button',textContent:'Weitere Gespräche',hidden:true});
  let cursor=null,busy=false;
  async function load(append=false){
    if(busy)return;busy=true;more.disabled=true;
    try{
      const data=await api('GET','/messages/inbox?limit=20'+(append&&cursor?'&cursor='+encodeURIComponent(cursor):''));
      if(!append)entries.replaceChildren();
      for(const row of data.items){
        if([...entries.children].some(node=>node.dataset.thread===row.inquiry_id+':'+row.specialist_id))continue;
        const b=button(me.role==='CUSTOMER'?row.company_name+' · '+row.niche:row.niche+' · Nr. '+row.inquiry_id.slice(0,8),
          ()=>showInquiry(row.inquiry_id,me,row.specialist_id));
        b.className='row';b.dataset.thread=row.inquiry_id+':'+row.specialist_id;
        b.append(el('span',{textContent:row.unreadCount?row.unreadCount+' ungelesen':'Gelesen'}),el('small',{textContent:new Date(row.last_message_at).toLocaleString('de-DE')}));
        entries.append(b);
      }
      if(!entries.children.length)entries.append(el('p',{textContent:'Noch keine Nachrichten.'}));
      cursor=data.nextCursor;more.hidden=!cursor;
      inboxState.textContent=entries.querySelectorAll('button[data-thread]').length+' Gespräche geladen.'+(cursor?' Weitere Gespräche verfügbar.':'');
      if(append&&!cursor)a11y.focus(inboxState);
    }finally{busy=false;more.disabled=false;}
  }
  more.onclick=()=>run(()=>load(true));
  list.append(inboxState,button('Postfach aktualisieren',()=>load(false)),entries,more);
  view.className='account-layout';view.replaceChildren(list);
  a11y.prepare(view);nav.hidden=false;markNav('messages');a11y.focusHeading(view);
  await load();
}

function threadPanel(chat,me,writable){
  const panel=el('div',{className:'message-thread'});
  const heading=el('h3',{textContent:'Nachrichten'});
  const thread=el('ol',{className:'message-list'});
  const state=el('p',{className:'message-state',textContent:'Nachrichten noch nicht geladen.'});
  state.setAttribute('role','status');state.setAttribute('aria-live','polite');state.setAttribute('aria-atomic','true');
  const older=el('button',{type:'button',textContent:'Ältere Nachrichten laden',hidden:true});
  const read=el('button',{type:'button',textContent:'Bis hier gelesen markieren',hidden:true});
  let cursor=null,newest=null,busy=false,pending=null;
  const render=x=>{
    const row=el('li',{className:'message-item'},el('strong',{textContent:x.mine?'Ich':'Gegenüber'}),
      el('small',{textContent:new Date(x.created_at).toLocaleString('de-DE')}),el('p',{textContent:x.body}));
    row.dataset.messageId=x.id;
    return row;
  };
  function showState(data){
    state.textContent=data.unreadCount===null?'Nur Lesezugriff':data.unreadCount+' ungelesen';
    read.hidden=me.role==='ADMIN'||!newest;read.disabled=data.lastReadMessageId===newest;
  }
  async function load(append=false){
    if(busy)return;busy=true;older.disabled=true;read.disabled=true;
    try{
      const data=await api('GET',chat+'?limit=50'+(append&&cursor?'&cursor='+encodeURIComponent(cursor):''));
      if(!append){thread.replaceChildren();newest=data.messages.at(-1)?.id??null;}
      const known=new Set([...thread.children].map(node=>node.dataset.messageId));
      const rows=data.messages.filter(x=>!known.has(x.id)).map(render);
      if(append)thread.prepend(...rows);else thread.append(...rows);
      cursor=data.nextCursor;older.hidden=!cursor;showState(data);
    }finally{busy=false;older.disabled=false;}
  }
  const latest=button('Nachrichten laden',()=>load(false));
  older.onclick=()=>run(()=>load(true));
  read.onclick=()=>run(async()=>{
    if(!newest||busy)return;
    const data=await api('POST',chat+'/read',{messageId:newest});showState(data);a11y.focus(state);
  });
  panel.append(heading,state,latest,older,read,thread);
  if(writable){
    const send=form([['body','Nachricht','textarea']],'Senden',async d=>{
      const body=d.body.trim();if(!body)return;
      if(!pending||pending.body!==body)pending={body,id:crypto.randomUUID()};
      await api('POST',chat,{body,clientMessageId:pending.id});
      pending=null;send.elements.body.value='';
      await load(false);
      notice('Nachricht gesendet.');
    });
    send.elements.body.maxLength=2000;
    panel.append(send);
  }else panel.append(el('p',{textContent:'Dieser Gesprächsverlauf ist nur lesbar.'}));
  return {panel,load};
}

async function showInquiry(id, me, openThreadId=null) {
  window.SpeziellCraft.closePreviews();
  craftGalleryRequest++;
  let selectedThread=null;
  const inquiry = await api('GET', '/inquiries/' + id);
  const open = ['SUBMITTED', 'MATCHED', 'QUOTED'].includes(inquiry.status);
  const move = async body => {
    try{await api('POST','/inquiries/'+id+'/transition',body);}
    catch(err){
      if(body.targetStatus==='BOOKED'&&[409,422].includes(err.status)){
        await showInquiry(id,me);notice('Angebot geändert oder nicht mehr verfügbar. Bitte prüfe den aktuellen Stand. Diese Bestätigung wurde nicht übernommen.',true);return;
      }
      if(body.targetStatus==='CANCELED'&&err.status===409){await showInquiry(id,me);notice('Anfrage wurde zwischenzeitlich geändert. Bitte erneut prüfen.',true);return;}
      throw err;
    }
    await showInquiry(id,me);
  };
  const names = {};
  if (me.role !== 'SPECIALIST') {
    for (const q of (await api('GET', '/inquiries/' + id + '/quotes')).quotes) names[q.specialist_id] = q.company_name + ', ' + q.city;
  }
  const head = box('Anfrage ' + id.slice(0, 8), el('p', { textContent: 'Status: ' + STATUS[inquiry.status] }), button('Zurück', showHome));
  if (me.role === 'CUSTOMER' && inquiry.status === 'BOOKED') head.append(button('Als erledigt markieren', () => move({ targetStatus: 'COMPLETED' })));
  if (me.role === 'CUSTOMER' && (open || inquiry.status === 'BOOKED')) head.append(button('Stornieren', () => move({ targetStatus: 'CANCELED',expectedStatus:inquiry.status })));
  if (me.role === 'ADMIN' && open) {
    head.append(button('Als echte Anfrage bestätigen', async () => {
      await api('POST', '/admin/inquiries/' + id + '/qualify'); notice('Bestätigt.');
    }));
  }
  const parts = [head];
  const [intake,origin]=me.role==='CUSTOMER'?await Promise.all([api('GET','/inquiries/'+id+'/details'),api('GET','/inquiries/'+id+'/inspiration')]):[null,null];
  const inspiration=origin?.inspiration;
  if(inspiration){
    const category=window.SpeziellCraft.categories.find(c=>c[0]===inspiration.category)?.[1]??'Handwerksidee';
    const panel=box('Deine Inspiration',el('p',{textContent:inspiration.available?inspiration.title:'Ursprüngliche Arbeitsprobe nicht mehr sichtbar.'}),
      el('p',{className:'craft-byline',textContent:category+' · Fassung '+inspiration.revision}),el('p',{textContent:inspiration.intent}),el('p',{textContent:'Nur für dich. Kein Kontakt, kein Auftrag und keine automatische Bevorzugung.'}));panel.id='inquiry-inspiration';
    panel.append(button('Inspiration entfernen',async()=>{if(!confirm('Diese Inspiration entfernen? Deine Projektdetails bleiben unverändert.'))return;await api('DELETE','/inquiries/'+id+'/inspiration');panel.remove();a11y.focusHeading(head);notice('Inspiration entfernt. Deine Projektdetails bleiben unverändert.');}));parts.push(panel);
  }
  if (me.role==='CUSTOMER' && inquiry.status==='SUBMITTED') {
    const d=intake.details;
    const detailsForm=form([
      ['tags','Stichworte, mit Komma getrennt (z. B. mikrozement)','text',d?.tags.join(', ')],
      ['region','Region (z. B. heinsberg)','text',d?.region],
      ['description','Beschreibung (mind. 80 Zeichen, ohne persönliche Kontaktdaten)','textarea',d?.description??inspiration?.intent],
      ['contactName','Name','text',d?.contactName],['contactEmail','E-Mail','email',d?.contactEmail],
      ['contactPhone','Telefon','tel',d?.contactPhone]
    ],'Projektdetails speichern',async data=>{
      await api('POST','/inquiries/'+id+'/details',{...data,region:data.region.trim().toLowerCase(),tags:data.tags.split(',').map(t=>t.trim().toLowerCase()).filter(Boolean)});
      await showInquiry(id,me);notice('Projektdetails gespeichert. Noch keine Kontaktfreigabe.');
    });
    detailsForm.id='inquiry-details';
    detailsForm.elements.description.minLength=80;detailsForm.elements.description.maxLength=3000;
    detailsForm.elements.region.minLength=2;detailsForm.elements.region.maxLength=40;
    detailsForm.elements.contactName.minLength=2;detailsForm.elements.contactName.maxLength=100;
    detailsForm.elements.contactEmail.maxLength=200;
    detailsForm.elements.contactPhone.minLength=7;detailsForm.elements.contactPhone.maxLength=25;
    const detailStatus=el('p',{id:'details-status',textContent:d?'Gespeichert – bis zum Matching bearbeitbar.':'Speichere zuerst die Projektdetails.'});
    parts.push(box('Projekt beschreiben',detailStatus,el('p',{textContent:'Name, E-Mail und Telefon werden privat gespeichert. Erst du entscheidest je Betrieb über die Freigabe.'}),detailsForm));
  }
  if (me.role === 'CUSTOMER' && inquiry.status === 'SUBMITTED' && intake.details) {
    const match = form([['lat', 'Breitengrad', 'number'], ['lon', 'Längengrad', 'number']], 'Spezialisten finden', async (d) => {
      const result = await api('POST', '/inquiries/' + id + '/match', { customerLat: Number(d.lat), customerLon: Number(d.lon) });
      await showInquiry(id, me);
      if (!result.matchedCount) notice('Noch kein passender Betrieb in deiner Nähe.');
    });
    const locate = button('Meinen Standort verwenden', () => new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition((pos) => {
        const [lat, lon] = match.querySelectorAll('input');
        lat.value = pos.coords.latitude; lon.value = pos.coords.longitude; resolve();
      }, () => reject(new Error('Standort nicht verfügbar. Bitte von Hand eintragen.')));
    }));
    match.id='project-location';
    const locationButton=match.querySelector('button[type=submit]');
    const invalidate=()=>{locationButton.disabled=true;notice('Bitte speichere die geänderten Projektdetails zuerst.');};
    // The form is not mounted yet; bind on its actual instance.
    parts.find(p=>p.querySelector('#inquiry-details'))?.querySelector('#inquiry-details').addEventListener('input',invalidate);
    parts.push(box('Wo ist das Projekt?', locate, match));
  }
  for (const m of inquiry.matches) {
    const recipient=intake?.recipients.find(r=>r.specialistId===m.specialistId);
    const offerAmount=m.quotedAmountEur===null?'':new Intl.NumberFormat('de-DE',{style:'currency',currency:'EUR'}).format(m.quotedAmountEur);
    const card = box(recipient?recipient.companyName+', '+recipient.city:names[m.specialistId] || 'Betrieb ' + m.specialistId.slice(0, 8), el('p', {
      textContent: STATUS[m.status] + (m.quotedAmountEur === null ? '' : ' · ' + offerAmount) }));
    if(me.role==='CUSTOMER'&&inquiry.status==='COMPLETED'&&m.status==='ACCEPTED'){
      if(m.rating)card.append(el('strong',null,'Deine Bewertung: '+m.rating+' von 5 Sternen'));
      else{
        const review=form([['rating','Wie zufrieden bist du mit der Arbeit?','select','',
          [['','Sterne wählen'],...[5,4,3,2,1].map(n=>[String(n),n+' '+(n===1?'Stern':'Sterne')])]]],
          'Bewertung abgeben',async d=>{
            await api('POST','/inquiries/'+id+'/review',{rating:Number(d.rating)});
            await showInquiry(id,me);notice('Danke für deine Bewertung.');
          });
        review.elements.rating.required=true;
        card.append(el('p',null,'Du kannst diesen Auftrag einmal bewerten. Die Sterne zählen zum Durchschnitt des Betriebs.'),review);
      }
    }
    if(recipient && intake.details && recipient.status!=='DECLINED' && inquiry.status!=='CANCELED'){
      const consentStatus=el('p',{className:'contact-permission',textContent:recipient.granted?'Kontaktfreigabe erteilt.':'Keine Kontaktfreigabe.'});
      const setConsent=async granted=>{
        await api('PUT','/inquiries/'+id+'/contact-consent/'+m.specialistId,{granted});
        await showInquiry(id,me);
        notice(granted?'Kontaktfreigabe erteilt.':'Kontaktfreigabe widerrufen.');
      };
      card.append(consentStatus,el('p',{textContent:'Name, E-Mail und Telefon nur für diesen Betrieb und diese Anfrage, sichtbar nach Freischaltung oder Buchung. Keine Freigabe durch Matching oder Angebotsannahme. Widerruf sperrt neue Abrufe, bereits erhaltene Daten können nicht zurückgerufen werden.'}),button(recipient.granted?'Kontaktfreigabe widerrufen':'Kontakt für diesen Betrieb freigeben',()=>setConsent(!recipient.granted)));
    }
    if (me.role === 'CUSTOMER' && open && m.status === 'QUOTED') {
      if(m.quoteRevision && m.quotedAmountEur!==null){
        const accept=button('Angebot über '+offerAmount+' annehmen',()=>move({targetStatus:'BOOKED',specialistId:m.specialistId,quoteRevision:m.quoteRevision,acceptedAmountEur:m.quotedAmountEur}));
        accept.dataset.action='accept-quote';accept.dataset.specialistId=m.specialistId;
        card.append(el('p',{textContent:'Du bestätigst genau diesen angezeigten Betrag. Es wird keine Zahlung ausgelöst.'}),accept);
      }else card.append(el('p',{textContent:'Dieses ältere Angebot benötigt eine neue Fassung vom Betrieb.'}),button('Anfrage neu laden',()=>showInquiry(id,me)));
    }
    if (me.role === 'SPECIALIST' && open && m.status !== 'DECLINED') {
      card.append(form([['amount', 'Dein Angebot in €', 'number']], 'Angebot senden',
        (d) => move({ targetStatus: 'QUOTED', specialistId: m.specialistId, quotedAmountEur: Number(d.amount) })));
      card.append(button('Ablehnen', async () => {
        await api('POST', '/inquiries/' + id + '/matches/' + m.specialistId + '/decline'); await showInquiry(id, me);
      }));
    }
    const chat='/inquiries/'+id+'/matches/'+m.specialistId+'/messages';
    const conversation=threadPanel(chat,me,me.role!=='ADMIN'&&inquiry.status!=='CANCELED'&&m.status!=='DECLINED');
    card.dataset.thread=m.specialistId;
    card.append(conversation.panel);
    if(openThreadId===m.specialistId)selectedThread=conversation;
    parts.push(card);
  }
  if (me.role === 'SPECIALIST') {
    const lead = box('Sonderanfrage freischalten',el('p',{textContent:'Kontaktdaten nur bei ausdrücklicher Freigabe des Kunden für deinen Betrieb und gültiger Freischaltung oder Buchung.'}));
    lead.append(
      button('Vorschau', async () => lead.append(pairs(await api('GET', '/leads/' + id)))),
      button('Freischalten (kostet Credits)', async () => lead.append(pairs(await api('POST', '/leads/' + id + '/unlock')))),
      button('Kontakt anzeigen', async () => {lead.querySelector('.contact-result')?.remove();const result=pairs(await api('GET', '/leads/' + id + '/contact'));result.className='contact-result';lead.append(result);}),
    );
    parts.push(lead);
  }
  view.className='account-layout';
  view.replaceChildren(...parts);
  a11y.prepare(view);
  nav.hidden=false;
  markNav('inquiries');
  if(selectedThread){await selectedThread.load();a11y.focusHeading(selectedThread.panel);}
  else a11y.focusHeading(view);
}

initNav();
logout.onclick=signOut;
document.getElementById('home').onclick = (event) => { event.preventDefault(); run(()=>showHome(true)); };
run(()=>showHome(false));

async function scaledPhoto(file){
  const bitmap=await createImageBitmap(file);
  const canvas=el('canvas');
  const scale=Math.min(1,1400/Math.max(bitmap.width,bitmap.height));
  canvas.width=Math.max(1,Math.round(bitmap.width*scale));
  canvas.height=Math.max(1,Math.round(bitmap.height*scale));
  const ctx=canvas.getContext('2d');
  ctx.fillStyle='white';
  ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
  bitmap.close();
  for(const quality of [.86,.72,.55]){
    const photo=canvas.toDataURL('image/jpeg',quality).split(',')[1];
    if(photo.length<=950000)return photo;
  }
  throw new Error('Das Foto ist zu groß. Bitte wähle einen kleineren Ausschnitt.');
}

function pieceEditor(categories){
  const editor=form([['title','Titel (3–90 Zeichen)','text'],['category','Kategorie','select',null,categories.map(c=>[c,c])],
    ['details','Material, Maße und Übergabe (10–1200 Zeichen)','textarea'],
    ['price','Preis in Euro','number'],['photo','Eigenes Foto','file']],
    'Unikat einstellen',async d=>{
      const photo=await scaledPhoto(editor.elements.photo.files[0]);
      await api('POST','/pieces',{title:d.title,category:d.category,details:d.details,cents:Math.round(Number(d.price)*100),photo});
      await showPieces();notice('Dein Unikat ist eingestellt.');
    });
  Object.assign(editor.elements.price,{min:'0.01',max:'999999.99',step:'0.01'});
  editor.elements.photo.accept='image/jpeg,image/png,image/webp';
  return el('details',{className:'editor'},el('summary',null,'＋ Unikat anbieten'),
    el('p',null,'Für angemeldete Mitglieder sichtbar. Verwende nur eigene Bilder und keine privaten Kontaktdaten.'),editor);
}

function pieceCard(p,role,observer,onSaved,profile=false){
  const path='/pieces/'+p.id;
  const image=el('img',{alt:p.title});
  image.dataset.path=path+'/photo';
  if(observer)observer.observe(image);
  else {image.loading='lazy';image.src='/discover/'+p.id+'/photo';}
  const price=new Intl.NumberFormat('de-DE',{style:'currency',currency:'EUR'}).format(p.cents/100);
  const body=el('div',{className:'piece-body'},el('small',null,p.category+' · '+p.city),
    el('h2',null,p.title),el('strong',null,price),el('p',null,p.company_name),
    el('p',{className:'description'},p.details));
  if(!profile&&role!=='GUEST')body.append(button('Werkstatt ansehen',()=>showPieces(p.maker,p.company_name)));
  if(role!=='GUEST'){
    const save=button('',async()=>{
      const result=await api('PUT',path+'/favorite',{saved:!p.saved});
      p.saved=result.saved;update();onSaved();
    });
    function update(){
      save.textContent=p.saved?'♥ Gemerkt':'♡ Merken';
      save.setAttribute('aria-pressed',String(p.saved));
      save.setAttribute('aria-label',(p.saved?'Aus Merkliste entfernen: ':'Merken: ')+p.title);
    }
    save.className='save-piece';update();body.prepend(save);
    if(p.total)body.append(el('p',{className:'stars'},'★ '+p.stars.toLocaleString('de-DE',{minimumFractionDigits:1})+' / 5 · '+p.total+(p.total===1?' bewerteter Auftrag':' bewertete Aufträge')));
    if(p.km!=null)body.append(el('small',null,'Betrieb ca. '+p.km+' km entfernt'));
  }
  const visibility=async action=>{
    await api('POST',path+'/visibility',{action});await showPieces();
  };
  if(role==='ADMIN'&&['pending','approved'].includes(p.visibility)){
    if(p.visibility==='pending')body.append(button('Öffentlich freigeben',()=>visibility('approve')));
    body.append(button('Öffentliche Anzeige sperren',()=>visibility('reject')));
  }
  if(p.mine){
    const labels={internal:'Nur für Mitglieder',pending:'In Prüfung',approved:'Für öffentliche Anzeige freigegeben',rejected:'Öffentliche Anzeige abgelehnt'};
    body.append(el('p',null,labels[p.visibility]));
    if(p.visibility==='internal')body.append(button('Für öffentliche Galerie einreichen',async()=>{
      if(confirm('Ich habe die Bildrechte und stimme zu, dass Foto, Inserat, Betriebsname und Ort nach Prüfung öffentlich im Internet erscheinen.'))await visibility('submit');
    }));
    else if(p.visibility!=='rejected')body.append(button('Öffentliche Anzeige zurückziehen',()=>visibility('withdraw')));
    body.append(el('h3',null,'Kaufanfragen ('+p.requests.length+')'));
    for(const r of p.requests)body.append(el('p',null,r.message,el('br'),r.email));
    body.append(button('Inserat entfernen',async()=>{
      if(!confirm('Inserat mit Foto und allen Kaufanfragen endgültig löschen?'))return;
      await api('POST',path+'/close');await showPieces();
    }));
  }else if(role==='CUSTOMER'){
    if(p.requests.length)body.append(el('strong',null,'Angefragt · Antwort per E-Mail'),button('Anfrage zurückziehen',async()=>{
      if(!confirm('Nachricht und E-Mail aus dieser Anfrage löschen? Bereits gelesene Daten können beim Betrieb verbleiben.'))return;
      await api('POST',path+'/withdraw');await showPieces();
    }));
    else{
      const consent=el('input',{type:'checkbox',required:true});
      const ask=form([['message','Deine Nachricht (3–600 Zeichen)','textarea']],'Kaufanfrage senden',async d=>{
        await api('POST',path+'/request',{...d,consent:consent.checked});
        await showPieces();notice('Kaufanfrage gesendet. Der Betrieb kann per E-Mail antworten.');
      });
      ask.lastElementChild.before(el('label',{className:'consent'},consent,' Meine Konto-E-Mail für diesen Betrieb freigeben.'));
      body.append(el('details',null,el('summary',null,'Unverbindlich anfragen'),ask));
    }
  }
  return el('section',{className:'piece'},image,body);
}

async function showPieces(maker=null,company=''){
  const {role}=await api('GET','/me');
  nav.querySelector('[data-nav=messages]').hidden=role==='ADMIN';
  const feed=await api('GET','/pieces');
  const items=maker?feed.items.filter(p=>p.maker===maker):feed.items;
  const portfolio=el('div',{className:'portfolio'});
  if(maker){
    portfolio.append(button('Alle Unikate',()=>showPieces()));
    if(window.speziellPublicSignupAllowed){
      const data=await api('GET','/specialists/'+maker+'/showcase');
      if(data.tags.length)portfolio.append(el('p',null,data.tags.map(t=>t.tag).join(' · ')));
      for(const proof of data.verifiedProofs)portfolio.append(el('p',null,'Geprüfter Nachweis · '+proof.title));
      if(data.projects.length){
        portfolio.append(el('h2',null,'Referenzprojekte'));
        const gallery=el('div',{className:'piece-grid'});
        for(const p of data.projects)gallery.append(el('a',{href:'/projects/'+p.id},el('img',{src:'/media/'+p.after_key,alt:p.title,loading:'lazy'}),p.title));
        portfolio.append(gallery);
      }
    }
  }
  const categories=['Möbel','Licht','Keramik','Schmuck','Textilien','Kunst','Garten','Sonstiges'];
  const priority=preferredPiece;
  preferredPiece='';
  const budget=el('input',{type:'number',min:'0',step:'0.01',placeholder:'Beliebig'});
  const order=el('select',null,...['Neueste zuerst','Preis aufsteigend','Preis absteigend','Für dich'].map(t=>el('option',null,t)));
  const mine=el('input',{type:'checkbox'});
  const saved=el('input',{type:'checkbox'});
  const radius=el('select',null,...[0,10,25,50,100,200].map(n=>el('option',{value:String(n)},n?n+' km':'Überall')));
  let geoVersion=0;
  function clearGeo(){
    geoVersion++;radius.value='0';radius.disabled=false;
    for(const item of items)delete item.km;
  }
  radius.onchange=()=>run(async()=>{
    if(!Number(radius.value)){clearGeo();render();return;}
    const version=++geoVersion,epoch=sessionEpoch;
    radius.disabled=true;
    try{
      const coords=await new Promise((ok,fail)=>{
        const error=()=>fail(new Error('Standort nicht verfügbar. Du kannst im Suchfeld einen Ort eingeben.'));
        if(!navigator.geolocation)return error();
        navigator.geolocation.getCurrentPosition(pos=>ok(pos.coords),error,{timeout:10000,maximumAge:0});
      });
      if(!radius.isConnected||version!==geoVersion||epoch!==sessionEpoch)return;
      const nearby=await api('POST','/pieces/nearby',{lat:Math.round(coords.latitude*50)/50,lon:Math.round(coords.longitude*50)/50});
      if(!radius.isConnected||version!==geoVersion)return;
      const km=new Map(nearby.items.map(row=>[row.id,row.km]));
      for(const item of items)item.km=km.get(item.id);
      render();
    }catch(error){
      if(version!==geoVersion||!radius.isConnected)return;
      clearGeo();render();throw error;
    }finally{if(version===geoVersion)radius.disabled=false;}
  });
  const grid=el('div',{className:'piece-grid'});
  const search=el('input',{type:'search',placeholder:'Titel, Material oder Ort'});
  const category=el('select',null,...['Alle Kategorien',...categories].map(c=>el('option',null,c)));
  const count=el('p',{role:'status'});
  const observer=new IntersectionObserver(entries=>{
    for(const {target,isIntersecting} of entries){
      if(!isIntersecting)continue;
      observer.unobserve(target);
      const epoch=sessionEpoch;
      fetch(target.dataset.path,{headers:{authorization:'Bearer '+token}}).then(async response=>{
        if(!response.ok)throw new Error();
        const blob=await response.blob();
        if(!target.isConnected||epoch!==sessionEpoch)return;
        const url=URL.createObjectURL(blob);
        target.onload=target.onerror=()=>URL.revokeObjectURL(url);
        target.src=url;
      }).catch(()=>{target.alt='Foto nicht verfügbar';});
    }
  },{rootMargin:'500px'});

  const cleanup=new MutationObserver(()=>{if(!grid.isConnected){observer.disconnect();cleanup.disconnect();}});
  function render(){
    observer.disconnect();
    const favorites=items.filter(p=>p.saved);
    const results=items.filter(p=>(!saved.checked||p.saved)&&(!Number(radius.value)||p.km<=Number(radius.value))&&(!mine.checked||(role==='ADMIN'?p.visibility==='pending':role==='SPECIALIST'?p.mine:p.requests.length))&&
      (!budget.value||p.cents<=Math.round(Number(budget.value)*100))&&(!category.selectedIndex||category.value===p.category)&&
      [p.title,p.details,p.city,p.company_name].join(' ').toLowerCase().includes(search.value.trim().toLowerCase()));
    if(order.selectedIndex===3){
      const interests=new Set(favorites.map(p=>p.category));
      const score=p=>Number(interests.has(p.category)&&!p.saved&&!p.mine);
      results.sort((a,b)=>score(b)-score(a));
    }else if(order.selectedIndex)results.sort((a,b)=>(a.cents-b.cents)*(order.selectedIndex===1?1:-1));

    else if(priority)results.sort((a,b)=>Number(b.id===priority)-Number(a.id===priority));
    count.textContent=results.length?results.length+' Treffer':items.length?'Keine Treffer. Passe die Filter an.':'Noch keine Unikate eingestellt.';
    if(order.selectedIndex===3&&results.length)count.textContent+=favorites.length?' · Zuerst weitere Stücke aus deinen Lieblingskategorien.':' · Merke dir ein Stück für persönliche Vorschläge.';
    grid.replaceChildren(...results.map(p=>pieceCard(p,role,observer,()=>{if(saved.checked||order.selectedIndex===3)render();},!!maker)));
  }
  saved.onchange=search.oninput=category.onchange=budget.oninput=order.onchange=mine.onchange=render;
  const reset=button('Filter löschen',()=>{
    search.value=budget.value='';category.selectedIndex=order.selectedIndex=0;mine.checked=saved.checked=false;clearGeo();render();
  });
  view.className='gallery';
  view.replaceChildren(el('div',{className:'gallery-head'},el('p',{className:'eyebrow'},'Handgemacht'),el('h1',null,maker?company:'Unikate'),
    el('p',null,'Einzelstücke direkt aus der Werkstatt. Kauf und Übergabe vereinbart ihr persönlich.')),
    ...(maker?[portfolio]:role==='SPECIALIST'?[pieceEditor(categories)]:[]),
    el('div',{className:'filters'},el('label',null,'Suche',search),el('label',null,'Kategorie',category),button('Aktualisieren',()=>showPieces(maker,company))),
    el('div',{className:'filters'},el('label',null,'Maximalpreis (€)',budget),el('label',null,'Sortierung',order),reset),
    el('div',{className:'discovery-controls'},
      el('label',null,'Umkreis',radius),
      el('label',{className:'consent'},saved,' Meine Favoriten'),
      el('label',{className:'consent'},mine,role==='SPECIALIST'?' Meine Inserate':role==='ADMIN'?' Zur Prüfung':' Meine Kaufanfragen')),
    el('small',null,'Für die Umkreissuche wird dein Standort gerundet übertragen. Die Luftlinie zum Betrieb ist ein Näherungswert.'),
    count,grid,
    role==='CUSTOMER'?button('Lieber nach Maß anfertigen lassen',async()=>{
      const {niches}=await api('GET','/niches');
      const custom=niches.find(n=>n.slug==='sonderanfertigung');
      if(!custom)throw new Error('Sonderanfertigungen sind momentan nicht verfügbar.');
      preferredNiche=custom.id;await showHome();notice('Sonderanfertigung ist ausgewählt. Starte deine Anfrage, wenn du bereit bist.');
    }):null);
  cleanup.observe(view,{childList:true});
  render();nav.hidden=false;logout.hidden=false;markNav('pieces');a11y.prepare(view);a11y.focusHeading(view);
}

async function showWishes(){
  const role=token?(await api('GET','/me')).role:'GUEST';
  const cards=el('div',{className:'piece-grid'});
  const more=button('Weitere Wünsche laden',load);
  const own=el('input',{type:'checkbox'});
  const search=el('input',{type:'search',placeholder:'Projekt oder Region'});
  const count=el('p',{role:'status'});
  const records=new Map();
  let offset=0;
  async function load(){
    const data=await api('GET','/wishes?offset='+offset);
    offset+=data.items.length;
    for(const w of data.items)records.set(w.id,w);
    more.hidden=!data.more;render();
  }
  function render(){
    const list=[...records.values()].filter(w=>
      (!own.checked||(role==='ADMIN'?w.status==='pending':role==='CUSTOMER'?w.mine:w.responses.length))&&
      [w.title,w.region,w.description].join(' ').toLowerCase().includes(search.value.trim().toLowerCase()));
    cards.replaceChildren(...list.map(w=>wishCard(w,role)));
    count.textContent=list.length?list.length+' Wünsche'+(more.hidden?'':' in dieser Auswahl'):records.size?'Keine passenden Wünsche in der Auswahl.':'Noch keine Wünsche verfügbar.';
  }
  await load();
  search.oninput=own.onchange=render;
  const intro=el('div',{className:'gallery-head'},el('p',{className:'eyebrow'},'Auf Maß gemacht'),
    el('h1',null,'Wunschbörse'),el('p',null,'Beschreibe dein Vorhaben. Betriebe können dir privat antworten. Du entscheidest, wen du kontaktierst.'));
  view.className='gallery';
  view.replaceChildren(intro);
  if(role==='GUEST'){
    view.append(button('Zur Wunschbörse anmelden',()=>{showLogin();destination='wishes';document.querySelector('#entry input').focus();}));
  }else{
    nav.hidden=false;logout.hidden=false;markNav('wishes');
    nav.querySelector('[data-nav=messages]').hidden=role==='ADMIN';
    if(role==='CUSTOMER')view.append(wishEditor());
    view.append(el('label',{className:'consent'},own,role==='ADMIN'?' Zur Prüfung':role==='CUSTOMER'?' Meine Wünsche':' Meine Antworten'));
  }
  view.append(el('label',null,'Wünsche durchsuchen',search),count,cards,more,button('Aktualisieren',showWishes));
  a11y.prepare(view);a11y.focusHeading(view);
}

function wishEditor(){
  const consent=el('input',{type:'checkbox',required:true});
  const editor=form([['title','Was suchst du? (5–90 Zeichen)','text'],['region','Stadt oder Region','text'],
    ['budget','Budget in ganzen Euro','number'],['description','Material, Maße und Wünsche (30–1200 Zeichen)','textarea']],
    'Zur Prüfung einreichen',async d=>{
      await api('POST','/wishes',{...d,budget:Number(d.budget),consent:consent.checked});
      await showWishes();notice('Dein Wunsch wartet auf Prüfung.');
    });
  Object.assign(editor.elements.budget,{min:'1',max:'1000000',step:'1'});
  Object.assign(editor.elements.title,{minLength:5,maxLength:90});
  Object.assign(editor.elements.region,{minLength:2,maxLength:60});
  Object.assign(editor.elements.description,{minLength:30,maxLength:1200});
  editor.lastChild.before(el('label',{className:'consent'},consent,' Titel, Region, Budget und Beschreibung dürfen nach Prüfung bis zu 30 Tage öffentlich im Internet erscheinen.'));
  return el('details',{className:'editor'},el('summary',null,'＋ Wunsch einstellen'),
    el('p',null,'Bitte keine Namen, Adressen oder Kontaktdaten eintragen.'),editor);
}

function wishCard(w,role){
  const path='/wishes/'+w.id;
  const expired=Date.parse(w.expires_at)<=Date.now();
  const card=el('section',{className:'wish-card'},el('small',null,w.region+' · bis '+new Date(w.expires_at).toLocaleDateString('de-DE')),
    el('h2',null,w.title),el('strong',null,'Budget '+w.budget.toLocaleString('de-DE')+' €'),el('p',{className:'description'},w.description));
  if(w.status)card.append(el('small',null,expired?'Abgelaufen':({approved:'Freigegeben',pending:'In Prüfung',rejected:'Abgelehnt'})[w.status]));
  if(role==='ADMIN'&&!expired){
    const review=async approve=>{await api('POST',path+'/review',{approve});await showWishes();};
    if(w.status==='pending')card.append(button('Wunsch freigeben',()=>review(true)));
    if(w.status!=='rejected')card.append(button('Wunsch sperren',()=>review(false)));
  }
  for(const r of w.responses||[]){
    card.append(el('div',{className:'reply'},el('strong',null,r.company+' · '+r.city),el('p',null,r.message),el('p',null,r.email),
      button('Werkstatt ansehen',()=>showPieces(r.maker,r.company))));
  }
  if(w.mine||role==='SPECIALIST'&&w.responses.length){
    const label=w.mine?'Wunsch mit Antworten löschen':'Antwort zurückziehen';
    card.append(button(label,async()=>{
      if(!confirm(label+'? Bereits gelesene Daten können bei Beteiligten verbleiben.'))return;
      await api('DELETE',path);await showWishes();
    }));
  }else if(role==='SPECIALIST'&&w.status==='approved'&&!expired){
    const consent=el('input',{type:'checkbox',required:true});
    const editor=form([['message','Deine Antwort (5–600 Zeichen)','textarea']],'Antwort senden',async d=>{
      await api('POST',path+'/respond',{...d,consent:consent.checked});
      await showWishes();notice('Deine Antwort ist beim Auftraggeber sichtbar.');
    });
    Object.assign(editor.elements.message,{minLength:5,maxLength:600});
    editor.lastChild.before(el('label',{className:'consent'},consent,' Meine Konto-E-Mail für diesen Auftraggeber freigeben.'));
    card.append(el('details',null,el('summary',null,'Privat antworten'),editor));
  }
  return card;
}
