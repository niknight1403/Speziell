import type { LegalConfig, Imprint } from './config.js';
import { escapeHtml as esc } from '../showcase/pages.js';

export const legalNavigation = '<nav class="legal-nav" aria-label="Rechtliche Informationen"><a href="/">Anfragen</a><a href="/studio">Studio</a><a href="/impressum">Impressum</a><a href="/datenschutz">Datenschutzhinweise</a></nav>';
function page(title:string, contents:string): string {
  return '<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>'+esc(title)+' – Speziell</title><link rel="stylesheet" href="/legal.css"></head><body class="legal-page">'+legalNavigation+'<main><h1>'+esc(title)+'</h1>'+contents+'</main><footer>Speziell · Handwerk für Sonderwünsche</footer></body></html>';
}
function text(title:string, body:string): string {
  return '<section><h2>'+esc(title)+'</h2><p class="legal-text">'+esc(body)+'</p></section>';
}
function incomplete(name:string): string {
  return '<section class="legal-incomplete" role="status"><h2>Noch nicht vollständig konfiguriert</h2><p>'+esc(name)+' sind noch nicht vollständig hinterlegt und vom Betreiber zur Veröffentlichung bestätigt. Bitte registriere dich bis zur Fertigstellung nicht neu und gib keine personenbezogenen Daten ein. Die technische Bereitstellung dieser Seite ist keine Bestätigung der Rechtskonformität.</p></section>';
}
function address(i:Imprint) {
  return '<address class="legal-text">'+esc(i.name)+'\n'+esc(i.street)+'\n'+esc(i.postalCode+' '+i.city)+'\n'+esc(i.country)+'\nE-Mail: '+esc(i.email)+(i.phone?'\nTelefon: '+esc(i.phone):'')+'</address>';
}
export function imprintPage(c:LegalConfig):string {
  const i=c.imprint;
  if (!i) return page('Impressum',incomplete('Die Betreiberangaben'));
  return page('Impressum','<section><h2>Anbieter / Kontakt</h2>'+address(i)+'</section>'+
    (i.additional?text('Weitere Anbieterangaben',i.additional):'')+
    '<p class="legal-date">Stand der Betreiberangaben: '+esc(i.reviewedOn)+'</p>');
}
export function privacyPage(c:LegalConfig):string {
  const i=c.imprint,p=c.privacy;
  if (!i || !p) return page('Datenschutzhinweise',incomplete('Die Datenschutzhinweise'));
  return page('Datenschutzhinweise',
    '<section><h2>Verantwortlicher / Kontakt</h2>'+address(i)+'<p>Weitere Angaben zum Anbieter stehen im <a href="/impressum">Impressum</a>.</p></section>'+
    (p.dpo?text('Datenschutzbeauftragte / Datenschutzbeauftragter',p.dpo):'')+
    '<p>Diese Hinweise beschreiben die Verarbeitung in der Speziell-Web-App, im Betriebsstudio und in der Android-Vorabversion, die dieselbe Web-App anzeigt.</p>'+
    text('Aufruf und technische Verarbeitung','Beim Aufruf werden Verbindungsdaten wie IP-Adresse, Anfragepfad, Zeit, Antwortstatus und technische Fehler verarbeitet, um die Seiten auszuliefern und den Betrieb zu sichern. Der Anwendungsserver protokolliert technische Anfragen und Fehler. Die Angaben zum Hosting und zur Aufbewahrung folgen unten.')+
    text('Konto, Anmeldung und Gerätespeicher','Für das Konto werden E-Mail-Adresse, Nutzer-ID, Rolle, Erstellungsdatum und ein mit Salt abgeleiteter Passwort-Hash gespeichert. Der Server stellt bei Anmeldung ein signiertes Zugriffstoken aus (Gültigkeit 12 Stunden). Die Web-App hält es im localStorage, das Studio im sessionStorage. Bei Abmeldung oder einer 401-Antwort mit vorhandenem Token wird es entfernt; ohne Abmeldung kann das Web-App-Token im Gerätespeicher bleiben. Die Android-Version verwendet den lokalen Speicher ihrer WebView. Die Anwendung enthält keine eigenen Tracking- oder Analyse-Skripte und setzt keine eigenen Tracking-Cookies. Ein E-Mail-Bestätigungsverfahren und ein automatischer Passwort-Reset sind derzeit nicht Teil der Anwendung.')+
    text('Fachbetriebsprofil und regionale Suche','Betriebe hinterlegen Unternehmensname, Ort, PLZ, Koordinaten, Anfahrtsradius, Tätigkeitsbereiche, Arbeitsweise, Referenzen, Reisekosten, gegebenenfalls Nachweise sowie Profil-, Bewertungs- und Angebotsinformationen. Kundinnen und Kunden können für die Suche Koordinaten manuell eingeben oder den Standort per Browser bzw. Android ausdrücklich erlauben. Die aktuelle Kundenposition wird für die Entfernungssuche an den Server übergeben und in der Anwendungsdatenbank nicht als eigenes dauerhaftes Standortfeld gespeichert. Ergebnisse und Anfragestatus bleiben gespeichert. Die Android-Standortfreigabe kann abgelehnt oder über die Geräteeinstellungen aufgehoben werden. Die Standortfunktion kann die Standortdienste des Gerätes bzw. Browsers verwenden.')+
    text('Anfragen, Nachrichten und Kontakte','Für Sonderanfragen werden Nische, Stichworte, Region, Beschreibung und, wenn diese Zusatzfunktion genutzt wird, Kontaktname, E-Mail und Telefonnummer gespeichert. Anfragen, Angebote, Beträge, Zuordnungen, Nachrichten und Statusverläufe werden für die Vermittlung und Kommunikation verarbeitet. Betreiber-Administratoren können echte Anfragen prüfen. Zugeordnete Betriebe erhalten eine Vorschau; die Anwendung soll Kontaktangaben aus dem Vorschautext maskieren. Ein berechtigter Betrieb kann die hinterlegten Ansprechpartnerdaten nach erfolgreicher Credit-Freischaltung oder nach Annahme seines Angebots einsehen. Die sichtbaren Daten können bei Beteiligten weiter verarbeitet werden. Bitte keine unnötigen persönlichen oder besonders sensiblen Angaben in freien Texten hinterlegen.')+
    text('Referenzen, Fotos und Nachweisdateien','Betriebe können JPEG-Fotos und PDF-Nachweise auswählen und hochladen. Dateien, Dateischlüssel, Eigentümerzuordnung, Typ und Zeitstempel werden in der Anwendungsdatenbank gespeichert. JPEG-Metadaten wie EXIF/GPS, XMP und Kommentare werden bei der Verarbeitung entfernt, PDF-Inhalte werden dadurch nicht anonymisiert. Vorstellungsbilder können unmittelbar öffentlich sichtbar werden. Projektfotos und Projektangaben aus abgeschlossenen Aufträgen werden für ein Projekt erst nach Freigabe durch den zugehörigen Kunden veröffentlicht; ein Widerruf sperrt den späteren öffentlichen Zugriff auf das Projekt, kann aber bereits angefertigte Kopien Dritter nicht zurückholen. Bilder, die unabhängig davon als Vorstellungsbilder veröffentlicht wurden, können weiterhin öffentlich sichtbar sein. Vor der Freigabe sind die betreffenden Dateien nach den implementierten Zugriffsregeln für berechtigte Beteiligte und Administratoren zugänglich. Ein Beweis-/Nachweisdokument ist nicht als öffentliche PDF-Datei vorgesehen. Ein Betrieb kann eigene Projekte löschen; zugehörige Fotos werden gelöscht, sofern sie nicht anderweitig referenziert sind.')+
    text('Credits und Zahlungsstatus','Die Plattform speichert Credit-Bewegungen, Freischaltungen, Gutschriften, Hervorhebungen, Angebotsbeträge und gegebenenfalls Abostatus. Der Quellcode enthält einen Stripe-Webhook zur Prüfung signierter Zahlungsereignisse, der bei einer gültigen und dafür konfigurierten Integration unter anderem Ereignis-ID, Typ und zur Credit-Buchung erforderliche Zuordnungen auswertet. Einen Checkout zum Erwerb von Credits oder Abos bietet die derzeitige Anwendung nicht an. Ob und welche Zahlungsintegration für diesen Betrieb tatsächlich aktiv ist, steht in den Angaben zu Empfängern unten.')+
    text('Rechtsgrundlagen und berechtigte Interessen',p.bases)+
    text('Hosting, Datenbank und Auftragsverarbeitung',p.hosting)+
    text('Empfänger und weitere Verarbeitung durch Dritte',p.recipients)+
    text('Pilotbetrieb und öffentliche Unternehmensquellen','Im internen Pilot-Autopilot können berechtigte Administrierende öffentlich recherchierte Betriebsnamen, Orte, Nischen, Quellen-URLs und Leistungsnachweise importieren, einen zeitlich begrenzten Pilotplan verwalten und den Status von Betrieben, Einwilligungsnachweisen und Einzelprüfungen dokumentieren. Import allein ist keine Einwilligung, löst keine Kontaktaufnahme aus und der Server ruft die Quellen nicht automatisch ab. Bei tatsächlich geprüfter freiwilliger Teilnahme können vorhandene Betriebsprofile und qualifizierte Anfragen intern verknüpft werden; daraus werden Kennzahlen ermittelt. Es werden Zeitstempel, interne Belege und Administrations-/Pilotereignisse gespeichert. Der Ablauf versendet selbst keine Nachrichten und führt keine Zahlungen oder Registrierungen aus. '+p.pilot)+
    text('Drittlandübermittlungen und Schutzmaßnahmen',p.transfers)+
    text('Aufbewahrung und Löschung',p.retention)+
    text('Erforderliche / freiwillige Angaben',p.consequences)+
    text('Automatisierte Auswahl und Entscheidungen','Vorschläge im Matching werden aus Nische, Entfernung, verfügbaren Referenzen, Stichworten und weiteren Kriterien wie Bewertungen, Tarif oder Antwortzeit gebildet. Die Beteiligten geben Angebote ab, nehmen Angebote an oder entscheiden über Freigaben. '+p.automated)+
    text('Deine Rechte','Unter den gesetzlichen Voraussetzungen bestehen Rechte auf Auskunft, Berichtigung, Löschung, Einschränkung der Verarbeitung, Datenübertragbarkeit und Widerspruch. Beruht eine Verarbeitung auf Einwilligung, ist sie für die Zukunft widerrufbar; die bis dahin erfolgte Verarbeitung wird dadurch nicht rückwirkend rechtswidrig. '+p.rights)+
    text('Beschwerderecht bei einer Datenschutzaufsicht','Es besteht das Recht, sich nach den gesetzlichen Voraussetzungen bei einer Datenschutzaufsicht zu beschweren. '+p.authority)+
    '<p class="legal-date">Stand der Hinweise: '+esc(p.reviewedOn)+'</p>');
}
