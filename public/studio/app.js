const ERRORS = {
  INVALID_CREDENTIALS: 'E-Mail oder Passwort stimmt nicht.', UNAUTHORIZED: 'Bitte neu anmelden.',
  FORBIDDEN: 'Dafür fehlt dir die Berechtigung.', PROFILE_MISSING: 'Lege zuerst in der App dein Betriebsprofil an.',
  VALIDATION_FAILED: 'Bitte prüfe deine Eingaben.', INVALID_FILE: 'Nur Fotos und PDF-Dateien sind möglich.',
  BAD_REQUEST: 'Die Datei ist zu groß oder ungültig (höchstens 5 MB).', FILE_LIMIT: 'Du hast die Höchstzahl von 100 Dateien erreicht.',
  SLOT_LIMIT: 'Alle Projektplätze deines Tarifs sind belegt.', DUPLICATE_PROJECT: 'Zu diesem Auftrag gibt es schon ein Projekt.',
  NO_CREDITS: 'Dafür reichen deine Credits nicht.', RATE_LIMITED: 'Zu viele Anfragen. Bitte warte eine Minute.',
  NOT_ALLOWED_NOW: 'Das ist gerade nicht möglich.', NOT_FOUND: 'Nicht gefunden.',
};
const KINDS = { MATERIAL: 'Material', TOOL: 'Werkzeug', CERTIFICATE: 'Zertifikat' };
const main = document.getElementById('main');
const message = document.getElementById('message');
const logout = document.getElementById('logout');
let token = sessionStorage.getItem('studio-token');
let objectUrls = [];

function say(text, error = false) { message.textContent = text; message.className = error ? 'error' : ''; }

/** Baut Elemente nur über textContent: Nutzereingaben werden nie als HTML gelesen. */
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c !== null));
  return node;
}

async function request(method, path, body) {
  const headers = token ? { authorization: `Bearer ${token}` } : {};
  let payload;
  if (body instanceof Blob) { headers['content-type'] = body.type; payload = body; }
  else if (body !== undefined) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
  let res;
  try { res = await fetch(path, { method, headers, body: payload }); } catch { throw new Error('Keine Verbindung zum Server.'); }
  if (!res.ok) {
    const code = (await res.json().catch(() => ({}))).error;
    if (res.status === 401 && token) signOut();
    throw new Error(ERRORS[code] ?? 'Etwas ist schiefgelaufen. Bitte versuche es erneut.');
  }
  return res;
}
const api = async (...args) => (await request(...args)).json();

function signOut() { token = null; sessionStorage.removeItem('studio-token'); showLogin(); }
logout.addEventListener('click', () => { say(''); signOut(); });

function button(text, work, quiet = false) {
  const node = el('button', { type: 'button', textContent: text, className: quiet ? 'quiet' : '' });
  node.addEventListener('click', () => run(node, work));
  return node;
}
async function run(node, work) {
  node.disabled = true;
  say('Einen Moment …');
  try { say((await work()) ?? ''); } catch (err) { say(err.message, true); } finally { node.disabled = false; }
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
  return node;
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
  const file = input.files[0];
  if (!file) throw new Error('Bitte wähle eine Datei aus.');
  return (await api('POST', '/media', file.type === 'application/pdf' ? file : await toJpeg(file))).fileKey;
}

async function blobUrl(key) {
  const url = URL.createObjectURL(await (await request('GET', `/media/${encodeURIComponent(key)}`)).blob());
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
  objectUrls.forEach((url) => URL.revokeObjectURL(url));
  objectUrls = [];
  logout.hidden = !token;
  main.replaceChildren(...nodes);
}

function showLogin() {
  const email = field('E-Mail', { type: 'email', autocomplete: 'username' });
  const password = field('Passwort', { type: 'password', autocomplete: 'current-password' });
  show(section('Anmelden', hint('Nutze dieselben Zugangsdaten wie in der App.'), form([email, password], 'Anmelden', async () => {
    token = (await api('POST', '/auth/login', { email: email.input.value, password: password.input.value })).token;
    sessionStorage.setItem('studio-token', token);
    await load();
  })));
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

  const coverTitle = field('Titel', { minLength: 3, maxLength: 120 });
  const coverFile = field('Foto', { type: 'file', accept: 'image/*' });
  const coverForm = form([coverTitle, coverFile], 'Foto setzen', async () => {
    await api('PUT', '/studio/portfolio', { title: coverTitle.input.value, fileKey: await upload(coverFile.input) });
    return reload('Vorstellungsfoto gespeichert.');
  });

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

  show(
    section(data.profile.company_name, hint(`Credits: ${data.credits}`), profileForm),
    section('Vorstellungsfoto', hint('Dieses Foto ist sofort öffentlich abrufbar.'), coverForm),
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

async function showAdmin() {
  const data = await api('GET', '/studio/admin');
  show(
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
if (token) load().catch((err) => { say(err.message, true); if (token) show(button('Erneut versuchen', load)); });
else showLogin();
