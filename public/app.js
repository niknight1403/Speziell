'use strict';
const view = document.getElementById('view');
const msg = document.getElementById('msg');
const logout = document.getElementById('logout');
let token = localStorage.getItem('token');

const ERRORS = {
  VALIDATION_FAILED: 'Bitte prüfe deine Eingaben.', INVALID_CREDENTIALS: 'E-Mail oder Passwort ist falsch.',
  EMAIL_TAKEN: 'Diese E-Mail ist bereits registriert.', LEGAL_NOTICES_REQUIRED:'Neue Registrierungen sind bis zur vollständigen Freigabe der Rechtshinweise gesperrt.', PUBLIC_SIGNUP_CLOSED:'Neue Registrierungen sind noch nicht öffentlich freigegeben.', RATE_LIMITED: 'Zu viele Versuche. Bitte kurz warten.',
  NOT_FOUND: 'Nicht gefunden.', FORBIDDEN: 'Dafür fehlt die Berechtigung.', INVALID_TRANSITION: 'Dieser Schritt ist gerade nicht möglich.',
  NOT_ALLOWED_NOW: 'Dieser Schritt ist gerade nicht möglich.', NO_ACTIVE_SUBSCRIPTION: 'Dafür ist ein aktives Abo nötig.',
};

const STATUS = { SUBMITTED: 'Eingereicht', MATCHED: 'Betriebe gefunden', QUOTED: 'Angebot liegt vor', BOOKED: 'Gebucht',
  COMPLETED: 'Erledigt', CANCELED: 'Storniert', PENDING: 'Angefragt', ACCEPTED: 'Angenommen', DECLINED: 'Abgelehnt' };

async function api(method, path, body) {
  const headers = {};
  if (body) headers['content-type'] = 'application/json';
  if (token) headers.authorization = 'Bearer ' + token;
  const res = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const json = await res.json().catch(() => ({}));
  if (res.status === 401 && token) { signOut(); }
  if (!res.ok) throw new Error(ERRORS[json.error] || 'Fehler: ' + (json.error || res.status));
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

async function run(work) {
  msg.textContent = '';
  try { await work(); } catch (err) { msg.textContent = err.message; }
}
const button = (label, work) => el('button', { type: 'button', textContent: label, onclick: () => run(work) });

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
    inputs[name] = input;
    node.append(el('label', null, text, input));
  }
  node.append(el('button', { type: 'submit', textContent: label }));
  node.onsubmit = (event) => {
    event.preventDefault();
    return run(() => submit(Object.fromEntries(Object.entries(inputs).map(([k, i]) => [k, i.value]))));
  };
  return node;
}

function signOut() { token = null; localStorage.removeItem('token'); showLogin(); }

function showLogin() {
  logout.hidden = true;
  const enter = async (path, data) => {
    token = (await api('POST', path, data)).token;
    localStorage.setItem('token', token);
    await showHome();
  };
  const registration = form([['email', 'E-Mail', 'email'], ['password', 'Passwort (mind. 10 Zeichen)', 'password'],
    ['role', 'Ich bin', 'select', 'CUSTOMER', [['CUSTOMER', 'Kunde / Kundin'], ['SPECIALIST', 'Handwerksbetrieb']]]],
    'Konto anlegen', (d) => enter('/auth/register', d));
  const signupButton=registration.querySelector('button[type=submit]');
  const fields=registration.querySelectorAll('input,select');
  const notice=el('p',{textContent:'Neue Registrierungen sind bis zur vollständigen rechtlichen und öffentlichen Freigabe gesperrt. Bestehende Konten können sich anmelden.'});
  const updateSignup=()=>{
    const ready=window.speziellPublicSignupAllowed===true;
    signupButton.disabled=!ready;
    fields.forEach(node=>{node.disabled=!ready;});
    notice.hidden=ready;
  };
  updateSignup();
  if (window.speziellPublicSignupAllowed===undefined) document.addEventListener('speziell-legal-status',updateSignup,{once:true});
  view.replaceChildren(
    box('Anmelden', form([['email', 'E-Mail', 'email'], ['password', 'Passwort', 'password']], 'Anmelden',
      (d) => enter('/auth/login', d))),
    box('Neu registrieren', notice, registration),
  );
}

async function showHome() {
  if (!token) return showLogin();
  const me = await api('GET', '/me');
  logout.hidden = false;
  const niches = (await api('GET', '/niches')).niches.map((n) => [n.id, n.name_de]);
  const list = box('Anfragen');
  const parts = [];
  if (me.role === 'CUSTOMER') {
    parts.push(box('Kein Standardbetrieb macht das?', form([['nicheId', 'Bereich', 'select', niches[0] && niches[0][0], niches]],
      'Anfrage anlegen', async (d) => showInquiry((await api('POST', '/inquiries', d)).inquiryId, me))));
  }
  if (me.role === 'SPECIALIST') {
    parts.push(box('Betriebsprofil', form([
      ['companyName', 'Firmenname', 'text'], ['postalCode', 'PLZ', 'text'], ['city', 'Ort', 'text'],
      ['latitude', 'Breitengrad', 'number'], ['longitude', 'Längengrad', 'number'],
      ['serviceRadiusKm', 'Anfahrtsradius in km', 'number', 50],
      ['nicheId', 'Nische', 'select', niches[0] && niches[0][0], niches],
      ['methodSummary', 'So arbeitest du', 'textarea'], ['portfolioTitle', 'Titel eines Referenzprojekts', 'text'],
    ], 'Profil speichern', async (d) => {
      await api('PUT', '/specialist/profile', { ...d, latitude: Number(d.latitude), longitude: Number(d.longitude),
        serviceRadiusKm: Number(d.serviceRadiusKm), portfolioImageKey: 'referenz.jpg' });
      msg.textContent = 'Profil gespeichert.';
    })));
  }
  const { items } = await api('GET', '/inquiries?limit=100');
  if (!items.length) list.append(el('p', { textContent: 'Noch keine Anfragen.' }));
  for (const item of items) {
    list.append(el('button', { type: 'button', className: 'row', onclick: () => run(() => showInquiry(item.id, me)) },
      el('strong', { textContent: item.niche }),
      el('small', { textContent: new Date(item.updated_at).toLocaleDateString('de-DE') + ' · Nr. ' + item.id.slice(0, 8) }),
      el('span', { textContent: STATUS[item.status] })));
  }
  view.replaceChildren(...parts, list);
}

const pairs = (data) => el('ul', null, ...Object.entries(data).map(([k, v]) =>
  el('li', { textContent: k + ': ' + (v !== null && typeof v === 'object' ? JSON.stringify(v) : v) })));

async function showInquiry(id, me) {
  const inquiry = await api('GET', '/inquiries/' + id);
  const open = ['SUBMITTED', 'MATCHED', 'QUOTED'].includes(inquiry.status);
  const move = async (body) => { await api('POST', '/inquiries/' + id + '/transition', body); await showInquiry(id, me); };
  const names = {};
  if (me.role !== 'SPECIALIST') {
    for (const q of (await api('GET', '/inquiries/' + id + '/quotes')).quotes) names[q.specialist_id] = q.company_name + ', ' + q.city;
  }
  const head = box('Anfrage ' + id.slice(0, 8), el('p', { textContent: 'Status: ' + STATUS[inquiry.status] }), button('Zurück', showHome));
  if (me.role === 'CUSTOMER' && inquiry.status === 'BOOKED') head.append(button('Als erledigt markieren', () => move({ targetStatus: 'COMPLETED' })));
  if (me.role === 'CUSTOMER' && (open || inquiry.status === 'BOOKED')) head.append(button('Stornieren', () => move({ targetStatus: 'CANCELED' })));
  if (me.role === 'ADMIN' && open) {
    head.append(button('Als echte Anfrage bestätigen', async () => {
      await api('POST', '/admin/inquiries/' + id + '/qualify'); msg.textContent = 'Bestätigt.';
    }));
  }
  const parts = [head];
  if (me.role === 'CUSTOMER' && inquiry.status === 'SUBMITTED') {
    const match = form([['lat', 'Breitengrad', 'number'], ['lon', 'Längengrad', 'number']], 'Spezialisten finden', async (d) => {
      const result = await api('POST', '/inquiries/' + id + '/match', { customerLat: Number(d.lat), customerLon: Number(d.lon) });
      await showInquiry(id, me);
      if (!result.matchedCount) msg.textContent = 'Noch kein passender Betrieb in deiner Nähe.';
    });
    const locate = button('Meinen Standort verwenden', () => new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition((pos) => {
        const [lat, lon] = match.querySelectorAll('input');
        lat.value = pos.coords.latitude; lon.value = pos.coords.longitude; resolve();
      }, () => reject(new Error('Standort nicht verfügbar. Bitte von Hand eintragen.')));
    }));
    parts.push(box('Wo ist das Projekt?', locate, match));
  }
  if (me.role === 'CUSTOMER' && inquiry.status === 'SUBMITTED') {
    parts.push(box('Sonderwunsch beschreiben (optional)', form([
      ['tags', 'Stichworte, mit Komma getrennt (z. B. mikrozement)', 'text'], ['region', 'Region (z. B. heinsberg)', 'text'],
      ['description', 'Beschreibung (mind. 80 Zeichen)', 'textarea'], ['contactName', 'Name', 'text'],
      ['contactEmail', 'E-Mail', 'email'], ['contactPhone', 'Telefon', 'tel'],
    ], 'Speichern', async (d) => {
      await api('POST', '/inquiries/' + id + '/details', { ...d, region: d.region.trim().toLowerCase(), tags: d.tags.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean) });
      msg.textContent = 'Gespeichert.';
    })));
  }
  for (const m of inquiry.matches) {
    const card = box(names[m.specialistId] || 'Betrieb ' + m.specialistId.slice(0, 8), el('p', {
      textContent: STATUS[m.status] + (m.quotedAmountEur === null ? '' : ' · ' + m.quotedAmountEur + ' €') }));
    if (me.role === 'CUSTOMER' && open && m.status === 'QUOTED') {
      card.append(button('Angebot annehmen', () => move({ targetStatus: 'BOOKED', specialistId: m.specialistId })));
    }
    if (me.role === 'SPECIALIST' && open && m.status !== 'DECLINED') {
      card.append(form([['amount', 'Dein Angebot in €', 'number']], 'Angebot senden',
        (d) => move({ targetStatus: 'QUOTED', specialistId: m.specialistId, quotedAmountEur: Number(d.amount) })));
      card.append(button('Ablehnen', async () => {
        await api('POST', '/inquiries/' + id + '/matches/' + m.specialistId + '/decline'); await showInquiry(id, me);
      }));
    }
    const chat = '/inquiries/' + id + '/matches/' + m.specialistId + '/messages';
    const thread = el('ul');
    const load = async () => thread.replaceChildren(...(await api('GET', chat)).messages.map((x) => el('li', { textContent: x.body })));
    let clientMessageId = crypto.randomUUID();
    card.append(button('Nachrichten laden', load), thread, form([['body', 'Nachricht', 'text']], 'Senden', async (d) => {
      await api('POST', chat, { body: d.body, clientMessageId });
      clientMessageId = crypto.randomUUID();
      await load();
    }));
    parts.push(card);
  }
  if (me.role === 'SPECIALIST') {
    const lead = box('Sonderanfrage freischalten');
    lead.append(
      button('Vorschau', async () => lead.append(pairs(await api('GET', '/leads/' + id)))),
      button('Freischalten (kostet Credits)', async () => lead.append(pairs(await api('POST', '/leads/' + id + '/unlock')))),
      button('Kontakt anzeigen', async () => lead.append(pairs(await api('GET', '/leads/' + id + '/contact')))),
    );
    parts.push(lead);
  }
  view.replaceChildren(...parts);
}

logout.onclick = signOut;
document.getElementById('home').onclick = (event) => { event.preventDefault(); run(showHome); };
run(showHome);
