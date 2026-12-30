# Speziell: Prüfschritte vor Veröffentlichung der Betreiber- und Datenschutzhinweise

**Status: technischer Entwurf und Prüfgrundlage, keine Rechtsberatung, keine bestätigte Rechtskonformität.**
Die App bietet separate öffentliche Seiten und sichtbare Links auf Startseite, Registrierung, Studio und öffentlichen Projekt-/SEO-Seiten. Ohne bestätigte vollständige Laufzeitkonfiguration zeigt sie eine deutliche Nicht-konfiguriert-Meldung; die öffentliche Statusabfrage liefert nur drei effektive boolesche Werte. Die Seiten zeigen keine unvollständigen Betreiberwerte.

Keine echten Betreiberanschriften, Kontaktdaten oder Datenschutznachweise in GitHub, CI, Beispielkonfiguration oder APK eintragen. Nur nach Freigabe über die geschützte Hosting-Variablenverwaltung zur Laufzeit setzen. Die folgenden Werte sind bewusst **nicht** voreingestellt. Ein gesetzter Freigabewert bestätigt nur die Prüfung durch den Betreiber, keine Prüfung der inhaltlichen Rechtskonformität durch Software.

## Erforderliche Laufzeitvariablen

Impressum (alle Pflichtfelder erforderlich; Vorzeichen/Freigabedatum werden technisch validiert, Identität/Anschrift nicht extern verifiziert):

| Variable | Inhalt |
|---|---|
| LEGAL_OPERATOR_NAME | Vollständiger Name oder tatsächliche Firma mit Rechtsform, wenn einschlägig |
| LEGAL_OPERATOR_STREET | Ladungsfähige Anschrift einschließlich Hausnummer |
| LEGAL_OPERATOR_POSTAL_CODE | Tatsächliche PLZ |
| LEGAL_OPERATOR_CITY | Tatsächlicher Ort |
| LEGAL_OPERATOR_COUNTRY | Land |
| LEGAL_OPERATOR_EMAIL | Tatsächlich erreichbare öffentliche Kontakt-E-Mail |
| LEGAL_OPERATOR_PHONE | Freigegebene Telefonnummer, falls einschlägig/gewünscht; leer zulässig |
| LEGAL_IMPRINT_ADDITIONAL | Weitere tatsächlich einschlägige Pflichtangaben (Vertretung, Registergericht und Registernummer, USt-ID/W-ID, Aufsicht, Berufsrecht etc.; keine unnötigen privaten Angaben), sonst leer |
| LEGAL_IMPRINT_REVIEW_DATE | Tatsächliches Freigabedatum YYYY-MM-DD |
| LEGAL_IMPRINT_APPROVED | Erst nach vollständiger Prüfung/Freigabe exakt true |

Prüfe insbesondere Verantwortlichenidentität, ladungsfähige Anschrift, Erreichbarkeit, tatsächliche Rechtsform und alle nach § 5 DDG einschlägigen zusätzlichen Angaben. Nicht ohne Prüfung annehmen, alle Zusatzpflichten entfielen. Auszugeben ist die freigegebene Anbieterinformation; private Rohdaten oder Nachweise nicht als Umgebungswert publizieren.

Datenschutzhinweise (zusätzlich zum vollständig freigegebenen Impressum erforderlich; alle Textabschnitte als geprüfter, verständlicher deutscher Volltext; keine Rohdaten, Tokens, Vertragskopien oder Platzhalter):

| Variable | Vor Freigabe tatsächlich prüfen und eintragen |
|---|---|
| LEGAL_PRIVACY_BASES | Zu jeder Verarbeitung Zweck/Rechtsgrundlage (Art. 6 DSGVO), ggf. berechtigtes Interesse, ggf. Einwilligung/Widerruf, Gerätespeicher nach § 25 TDDDG; separat Aufruf/Logs, Konto, lokale Tokens, Matching/Standort, Kontaktvermittlung, Nachrichten, Referenzen/Fotos/Upload, Prüfungen, Abrechnung, Pilot falls eingesetzt |
| LEGAL_PRIVACY_HOSTING | Tatsächliche Hosting-/Datenbankanbieter und Rolle, Standort(e) samt Backup/Logs/Subprozessoren, verifizierte Vertrags-/Auftragsverarbeitung (Art. 28 DSGVO), öffentlich erforderliche Empfängerangaben; keine Vertragsdetails oder Zugangsdaten |
| LEGAL_PRIVACY_RECIPIENTS | Empfängerkategorien: Betrieb/Kunde, berechtigte Administrierende, technische Dienstleister, öffentliche Referenzen, ggf. Zahlungsdienstleister; tatsächliche aktive Stripe-/Mail-/Analytics-/CDN-Dienste prüfen, keine nicht vorhandenen Anbieter erfinden |
| LEGAL_PRIVACY_TRANSFERS | Tatsächliche Drittlandübermittlungen inkl. Anbieter/Subprozessoren, Rechts-/Schutzmaßnahmen und ggf. Bezugsweg für Garantien; keine pauschale EU-Speicherung oder Transferfreiheit behaupten |
| LEGAL_PRIVACY_RETENTION | Tatsächliche Speicherfristen oder Kriterien je Kategorie (Konto, technische Logs, Anfragen, Kontaktangaben, Nachrichten, Angebote, Freigaben, Fotos/PDF, Credit-/Abrechnungsdaten und Backups), Umsetzung/Löschwege; nicht nur Mindest-/Maximalwunsch |
| LEGAL_PRIVACY_RIGHTS | Tatsächlich erreichbarer Kontakt und Verfahren zur Bearbeitung/Auskunft/Berichtigung/Löschung, Widerspruch, Einschränkung, Datenübertragbarkeit, Identitätsprüfung und Widerruf; Prozesse/Verantwortung/Fallback wirklich einrichten |
| LEGAL_PRIVACY_AUTHORITY | Aktuell zuständige bzw. geeignete Datenschutzaufsicht mit Beschwerde-/Kontaktinformation nach Sitz und Verarbeitung, Zuständigkeit wirklich prüfen |
| LEGAL_PRIVACY_CONSEQUENCES | Gesetzlich/vertraglich erforderliche oder freiwillige Angaben, Folgen der Nichtbereitstellung, insbesondere Konto, optionaler Standort, Kontakte und Projektfotos |
| LEGAL_PRIVACY_AUTOMATED | Tatsächlich geprüfte Bewertung automatisierter Entscheidungen/Profiling nach Art. 22 DSGVO, Logik/Bedeutung/Folgen soweit einschlägig; nicht ungeprüft verneinen |
| LEGAL_PRIVACY_DPO_CONTACT | Erreichbarer Datenschutzbeauftragter falls erforderlich; Anwendbarkeit prüfen, leer nur wenn nicht einschlägig |
| LEGAL_PRIVACY_PILOT | Pflicht für den vorhandenen Pilot-Autopilot, auch wenn dieser noch nicht gestartet wurde: Art. 13/14 für öffentlich recherchierte Betriebe (Quellen, Kategorien, Rechtsgrundlage/Interessen, Benachrichtigung, Löschung/Widerspruch, interne Beleg-/Consent-/Statusdaten, Verknüpfungen, Empfänger und Fristen); keine personenbezogenen Daten von Kontaktpersonen im Konfigurationstext |
| LEGAL_PRIVACY_REVIEW_DATE | Tatsächliches Freigabedatum YYYY-MM-DD |
| LEGAL_PRIVACY_APPROVED | Erst nach abgeschlossener Prüfung, eingerichteten Prozessen und Freigabe exakt true |

PUBLIC_SIGNUP_APPROVED ist eine zusätzliche unabhängige Betreiberentscheidung (Standard AUS), keine automatisch abgeleitete Rechtsprüfung und kein Teil der Rechtstext-Revision des Piloten. Vor tatsächlichem öffentlichen Geschäftsbeginn die im Einzelfall nötigen Schritte der Gewerbeanmeldung, steuerlichen Registrierung und übrigen rechtlichen Freigaben prüfen.

Eine unvollständige oder syntaktisch ungültige Konfiguration führt zu einer lesbaren HTTP-200-Hinweisseite ohne teilweise hinterlegte Werte, mit no-store und noindex. Diese Statuswahl verhindert, dass der Android-WebView die Erklärung durch seine generische HTTP-Fehleranzeige verdeckt. Die Konfigurationsbereitschaft allein ist **keine Pilotfreigabe**. Das Pilot-Backend verlangt zusätzlich eine manuelle, evidenzbasierte Admin-Bestätigung zur exakten aktuellen Rechtstextfassung. Wird die Konfiguration geändert/deaktiviert, wird die operative Freigabe gesperrt; bestehende Kandidaten-/Anfragehistorie bleibt unverändert. Recherche, Import und Start sind weiterhin intern möglich. Neue öffentliche Registrierungen werden serverseitig blockiert, sofern nicht beide Rechtshinweise vollständig und freigegeben sind und zusätzlich PUBLIC_SIGNUP_APPROVED exakt true als unabhängige öffentliche Startentscheidung gesetzt wurde. Standard ist AUS; gewerbe-/steuer-/rechtliche Voraussetzungen einschließlich erforderlicher Gewerbeanmeldung und ausdrückliche Startfreigabe gesondert prüfen. Das Setzen der Rechtstexte allein aktiviert keine Registrierung. Bestehende Konten einschließlich ADMIN und ihre berechtigten API-Zugriffe bleiben unverändert. Der öffentliche Startseitenhinweis empfiehlt, bis zur Fertigstellung keine personenbezogenen Daten einzugeben; vor externen Einladungen die rechtliche Freigabe unbedingt abwarten.

## Tatsächlicher Verarbeitungsbestand im geprüften Main

| Quellpfade | Technische Tatsachen (nicht automatisch eine Rechtsgrundlage) |
|---|---|
| src/routes/core.ts, src/auth/auth.ts, migrations/20261220_base.sql | E-Mail, Rolle, Nutzer-ID, Zeitstempel, Salt und scrypt-Passworthash. Signierter Zugriffstoken 12 h, Rollenprüfung aus DB. Registrierung mit CUSTOMER/SPECIALIST; keine E-Mail-Verifizierung, kein Passwort-Reset. |
| public/app.js, public/studio/app.js, android/src/de/niknight1403/speziell/MainActivity.java | Web-App und Studio sessionStorage der aktuellen Tab-Sitzung, kein persistent gespeichertes Web-Token; Abmeldung/401 löscht das Token. WebView DOM-Storage, Standortanfrage mit Nutzerfreigabe und Systemberechtigungen, System-Dateiauswahl, Drittanbieter-Cookies deaktiviert. Kein eigenes Analytics-/Tracking-Skript in geprüften Anwendungspfaden; keine Aussage über Hosting-/Proxy-/OS-Dienste. |
| src/orders/inquiryWorkflowService.ts, migrations/20261220_base.sql, migrations/20261225_marketplace.sql | Matching mit manuell/optional via Standortfreigabe übergebenen Kundenkoordinaten, Distanz, Nische, Referenz, Tags, Bewertungen/Tarif/Antwortzeit. Kundenposition kein eigenes dauerhaftes Feld in DB; Ergebnisse, Angebote, Match-/Statushistorie bleiben gespeichert. Betriebskoordinaten und Radius werden gespeichert. Buchung/Angebot über Beteiligte. |
| src/showcase/showcaseService.ts, src/routes/speziell.ts, migrations/20261226_speziell.sql | Sonderanfrage mit Tags/Region/Beschreibung/Kontaktname, E-Mail, Telefon; Admin prüft qualifizierte Anfragen; Vorschautext maskiert Kontakte, direkte Kontaktangaben nach gültiger Credit-Freischaltung oder akzeptiertem Match. Freigabestatus öffentlicher Projekte, jederzeit Widerruf der Projektfreigabe. |
| src/studio/studioService.ts, src/studio/fileCheck.ts, src/routes/studio.ts, migrations/20261228_media.sql | JPEG/PDF bis 5 MB/Datei, höchstens 100 Dateien je Betrieb; Datenbank-Bytea, Eigentümer, Schlüssel, MIME, Zeitstempel; EXIF/XMP/GPS/Kommentar-Entfernung für JPEG, nicht für PDF. Portfolio-Foto kann sofort öffentlich sein; Projektbilder nur mit Kundenfreigabe, berechtigte Teilnehmer/Administratoren sonst entsprechend der Zugriffsregel. Projektlöschung entfernt unreferenzierte Fotos, kein vollständiger Löschautomatismus für alle Datensätze/Backups. |
| src/marketplace/marketplaceService.ts, migrations/20261225_marketplace.sql | Nachrichten mit Sender-ID, Kunde/Betrieb/Thread, Text und Zeitstempeln; Anfrage-, Quote-/Statusdaten. |
| src/monetization/webhook.ts, src/monetization/rules.ts, migrations/20261226_speziell.sql, README.md | Credit-Ledger, Freischaltungen, Gutschriften, Projekt-Boosts, Zahlungsereignis-ID und Typ bei erfolgreichem Stripe-Webhook für Credits. Ohne Webhook-Secret wird Signaturprüfung ablehnen. Kein vorhandener Checkout- oder aktiver E-Mail-Provider-Endpunkt. Tatsächlicher Produktionsstatus der Integration gesondert prüfen. |
| src/server.ts, src/db/pool.ts, railway.json | Fastify technische Request-/Fehlerprotokolle, PostgreSQL, Railway Deployment-Konfiguration. Der genaue aktuelle Betreiber-/Providervertrag, Server-/Log-/Backupregion, Auftragsverarbeitung und Drittlandzugriffe sind aus dem Quellcode nicht beweisbar. |
| src/pilot/service.ts, src/pilot/plan.ts, src/routes/pilot.ts, migrations/20261230_pilot.sql | Admin-only Pilot, private Kandidatenimporte aus öffentlichen Quellen mit Betriebsname/Ort/Nische/Quellen-URL/Evidenz; interne Zustände und dokumentierte Einwilligungen/Prüfungen, Akteur-ID, Zeitstempel, Audit und Verknüpfungen zu tatsächlich vorhandenen Betriebsprofilen und qualifizierten Anfragen. Keine automatische Akquise/Versand/Ausgaben. Widerruf bzw. Abschluss beendet Freigabe/Plan bzw. friert Kennzahlen ein, ist keine vollständige Löschung. |
| scripts/maintenance.mjs, src/marketplace/expireStaleInquiries.ts | Optionale Wartung schließt verwaiste Anfragen nach konfigurierter Frist (Standard 30 Tage), löscht sie aber nicht. Nicht automatisch geplant. Kein rechtlich verifizierter Aufbewahrungsplan nachgewiesen. Die neue private [Operator-CLI](privacy-operator.md) unterstützt Inventur und Review-Export sowie ausdrücklich bestätigte Löschung ausschließlich ungenutzter Kontozeilen; kein vollständiger Löschprozess. |

### Noch nicht aus dem Quellcode belegbar – vor öffentlichem Start prüfen

- Betreiber-/Verantwortlichenidentität, rechtliche Form, Register-/Steuerangaben (nur falls tatsächlich einschlägig), erreichbarer Kontakt.
- Geeignete Rechtsgrundlagen pro Prozess, Verarbeitungspflichten, gewählte Einwilligungs-/Widerspruchsmechanismen und tatsächliche Rechtsgrundlage der lokalen Tokens.
- Tatsächliche Hosting-/Datenbankregion, AVV/DPA, Logs/Sicherungen, Empfänger, Subprozessoren und Drittlandtransfers. Railway-Konfiguration im Repository beweist keine Vertrags- oder Datenschutzdetails.
- Festgelegte und umsetzbare Lösch-/Aufbewahrungspolitik einschließlich gesperrter/gelöschter Accounts, verbleibender Dateien/Nachweise, Nachrichten, geänderter Projekte, Protokolle und Sicherungskopien. Status CANCELED ist keine Löschung.
- Support-/Betroffenenrechteprozess; aktuelle technische Oberfläche bietet keinen Passwort-Reset und keine allgemeine Konto-/Datenlöschfunktion. Die private [Operator-CLI](privacy-operator.md) ist nur eine begrenzte technische Hilfe für geprüfte manuelle Prozesse. Kein falscher Selbstbedienungs- oder Fristablaufhinweis.
- DSGVO Art. 22 Beurteilung anhand des konkreten Geschäftsmodells. Ein automatisches Ranking existiert, aber der aktuelle Quellcode entscheidet nicht selbst über die endgültige Kundenbuchung.
- Beim vorhandenen Pilot-Autopilot zusätzlich öffentliche betriebliche Quellen und dokumentierte Einwilligungen/Status und Audit, real verknüpfte Betriebsprofile/Anfrage-IDs und regionale Nachweise berücksichtigen. Keine automatische Kontaktaufnahme. Art. 14 Informationen bei öffentlichen Quellen und echter Opt-in-/Widerspruchsprozess vor Akquise prüfen. Pilot-Freigabe im Admin-Bereich und Legal-Konfiguration müssen vor öffentlichen Einladungen beide abgeschlossen sein; nicht ungeprüft aktivieren.

## Offizielle Hinweise zur Prüfung

- [§ 5 Digital-Dienste-Gesetz](https://www.gesetze-im-internet.de/ddg/__5.html) – Anbieterinformationen.
- [DSGVO, insbesondere Art. 13, 14, 15–22, 28, 44 ff., 77](https://eur-lex.europa.eu/legal-content/DE/TXT/?uri=CELEX%3A32016R0679) – Informationspflichten, Betroffenenrechte, Auftragsverarbeitung, Drittlandübermittlungen und Beschwerdemöglichkeit.
- [§ 25 TDDDG](https://www.gesetze-im-internet.de/ttdsg/__25.html) – Informationen in Endgeräten.
- [LDI Nordrhein-Westfalen, Beschwerde](https://www.ldi.nrw.de/kontakt/ihre-beschwerde) – möglicher Ansprechpartner bei Sitz in NRW, tatsächliche Zuständigkeit prüfen.

- [Railway DPA](https://railway.com/legal/dpa), [Railway Compliance](https://docs.railway.com/enterprise/compliance), [Railway Security](https://docs.railway.com/enterprise/security), [Railway Deployment Regions](https://docs.railway.com/deployments/regions) – Anbieterunterlagen für die Betreiberprüfung. Konkrete Workspace-Regionen, tatsächliche DPA-Vereinbarung, Protokoll-/Backup-Aufbewahrung und Transfers bleiben ohne gesonderte Konto-/Vertragsprüfung unbestätigt; aus einer EU-Deploymentregion folgt nicht automatisch EU-exklusive Verarbeitung.
