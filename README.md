# Speziell – Backend

Benötigt Node 22 und Docker.

```bash
cp .env.example .env      # AUTH_SECRET ersetzen
npm ci --legacy-peer-deps
npm run db:up
npm run build && npm run migrate
npm start
```

In einem zweiten Terminal prüft `npm run smoke` den Ablauf von der Registrierung bis zum Abschluss.

Die Weboberfläche liegt unter http://localhost:3000; das Betriebsstudio unter
http://localhost:3000/studio. `npm run smoke` führt nach dem Start einen End-to-End-Durchlauf
für den Anfrageablauf und das Studio aus. `npm test` führt die Vitest-Tests aus.

## Wartung: verwaiste Anfragen und Gutschriften

`npm run maintenance` zeigt standardmäßig nur eine Vorschau. `npm run maintenance -- --apply`
schließt offene Anfragen, die mindestens 30 Tage inaktiv waren, und führt die vorhandene
Gutschriftfunktion für berechtigte Leads aus. Die Frist kann über `INQUIRY_EXPIRATION_DAYS`
gesetzt werden (mindestens 7 Tage). Vor der Aktivierung im Produktivbetrieb die Auswahl und
Frist prüfen.

Für einen täglichen Lauf kann der Betreiber auf dem Zielsystem z. B. folgenden Cron-Eintrag
einrichten (Pfad und Umgebungsdatei anpassen):

```cron
15 3 * * * cd /srv/speziell && npm run maintenance -- --apply >> /var/log/speziell-maintenance.log 2>&1
```

## Noch nicht enthalten bzw. konfiguriert

Es gibt keinen Live-Checkout, kein Abo-Checkout, keine E-Mail-Bestätigung und keinen Passwort-Reset.

### Isolierter Stripe-Test im Betriebsstudio

1. Migration 20270110_checkout.sql mit dem bestehenden Migrationslauf anwenden.
2. Nur in einer isolierten Testumgebung (NODE_ENV darf nicht production sein) eine eigene Stripe-Sandbox für Speziell nutzen. PUBLIC_URL auf die HTTPS-Basisadresse ohne Pfad setzen. Für lokale Tests ist auch http://localhost:3000 erlaubt.
3. In der Sandbox die Ereignisse checkout.session.completed und checkout.session.async_payment_succeeded an /webhooks/stripe-test zustellen lassen. STRIPE_TEST_SECRET_KEY und STRIPE_TEST_WEBHOOK_SECRET ausschließlich als Server-Secrets konfigurieren. Der bisherige Live-Webhook bleibt getrennt.
4. SPEZIELL_TEST_CHECKOUT=true setzen und den Server starten. Im Browser als Betrieb mit Profil im Studio unter Guthaben die Buchungen anzeigen. Nur Stripe-Testdaten verwenden.
5. Die Testpakete stammen aus CREDIT_PACKS. Eine bestätigte Zahlung markiert ausschließlich test_checkouts.paid_at. Der Saldo im credit_ledger bleibt unverändert. Ohne gültige Bestätigung bleibt der Vorgang unbestätigt. Eine Rückkehr vom Checkout gilt nicht als Nachweis.
6. Zum Abschalten die Testoption auf false setzen. Testdaten nur in der isolierten Testdatenbank halten.

Der Admin-Monatsbericht zeigt berechnete Gebühren abgeschlossener Aufträge. Er ist kein Zahlungsabgleich. Für echte Verkäufe fehlen unter anderem freigegebene Preise, Auszahlungen und die Abwicklung von Rückerstattungen.

Admin-Konto: normal registrieren, dann in der Datenbank `UPDATE users SET role = 'ADMIN' WHERE email = '...';` ausführen.

## Produktionsstart und Reverse Proxy

`AUTH_SECRET` (mindestens 32 zufällige Zeichen) und `DATABASE_URL` müssen vor dem
Deployment am vorhandenen Dienst eingerichtet sein. Niemals Testwerte für Produktion
verwenden. Migrationen laufen serialisiert. `/health/live` meldet nur, dass der Prozess
HTTP-Anfragen beantwortet; `/health/ready` prüft zusätzlich eine Datenbankabfrage und
meldet bei DB-Ausfall `503`.
Für einen verifizierten Reverse Proxy können dessen tatsächliche Adressen als
`TRUST_PROXY_CIDRS` gesetzt werden. Standardmäßig werden Forwarded-Header nicht
als Client-IP vertraut. Keine Wildcard oder pauschale Proxy-Freigabe verwenden.

## Android 0.1.0 Beta 1

Die Android-Beta ist eine kleine native WebView-Hülle für die bereitgestellte
Speziell-Web-App mit Anfragen- und Studio-Navigation, sicherem HTTPS-Origin,
opt-in Standort, Systemdateiauswahl und Offline-Hinweis. Internet ist für
Anmeldung, Daten und Anfragen erforderlich. Kein eingebetteter API-Schlüssel,
kein alternatives Backend und kein behaupteter Offline-Marktplatz.

`android/build-preview.sh` benötigt JDK 21 und Android SDK 36.0.0; es prüft die
Origin-Regeln und erzeugt eine getrennte, nicht debuggable Preview-APK mit einer
lokal erzeugten Beta-Signatur. Diese ist **keine dauerhafte Produktions- oder
Play-Signatur**. Jede neue Build-Signatur kann eine Neuinstallation der Beta
notwendig machen; eine spätere Produktions-App benötigt einen eigenen sicher
verwalteten Signaturschlüssel. CI installiert genau die gebaute APK im Android-
Emulator und prüft öffentlich erreichbare Loginseiten und Offline-Hinweis.

## Private Datenschutz-Bearbeitung

Siehe [begrenzte Operator-CLI und Prüfprozess](docs/privacy-operator.md). Keine Produktionsdaten für Tests verwenden; Dry-run ist Standard. Neue öffentliche Registrierungen benötigen vollständig freigegebene Rechtshinweise sowie die unabhängige Betreiberentscheidung PUBLIC_SIGNUP_APPROVED=true (Standard AUS).


## Android 0.1.0 Beta 2 – **nur interner Test**

Separate Preview-App mit Package de.niknight1403.speziell.preview.beta2,
versionCode 2, versionName 0.1.0-beta.2. Beta 1 bleibt unverändert installiert.
Der in Beta 1 verwendete Preview-Schlüssel war absichtlich temporär und steht
für einen signaturgleichen In-Place-Update nicht zur Verfügung. Beta 2 wird
deshalb als separate App mit eigener temporärer Preview-Signatur gebaut; keine
Produktionssignatur, keine Garantie für spätere In-Place-Updates. Kontodaten und
die Web-/Studio-Funktionen bleiben auf dem gleichen Backend; keine lokale
Übernahme der Beta-1-WebView-Sitzung, bei Bedarf neu mit vorhandenem Konto anmelden.
Keine Deinstallation der alten App erforderlich.

Native Navigation und TLS-Origin-Beschränkung bleiben unverändert. Der System-
Dateipicker unterstützt zusätzlich explizit angeforderte JSON-Dateien für den
privaten Pilotimport (MIME- und Endungsprüfung, keine beliebigen Dateien); Fotos/
PDF bleiben wie zuvor verfügbar. Der App-Quellcode enthält keine Zugangsdaten,
keinen Betreiber-Kontakt und keine Freigabewerte. Öffentliche Registrierung bleibt
durch das live Backend standardmäßig gesperrt; diese APK hebt keine Sperren auf.
Physisches Smartphone und tatsächlicher JSON-Dateiauswahl/Importpfad sind separat
mit autorisiertem Testkonto zu prüfen, keine automatische Live-Testregistrierung.

Die interne Abnahme prüft den exakt gleichen signierten APK-Build zweimal im
Android-Emulator (Installation/Versionsdaten, öffentliche App, deaktivierter
Registrierungsbutton, Studio, Offline-Hinweis). Es werden keine Produktionskonten
erstellt, keine Nachrichten versandt und keine Rechts-/Pilotfreigaben geändert.
Im öffentlichen GitHub-Repo wird **kein neuer Release-Tag** erstellt und **keine
unverschlüsselte APK als Actions-Artefakt** veröffentlicht. Nur CMS/AES-256-GCM-
verschlüsselte Abnahme- und APK-Bundles gelangen in Actions. Die temporäre
Transport-Zertifikatsdatei in android/ ist öffentlich; ihr separater privater
Entschlüsselungsschlüssel bleibt außerhalb von Git/CI. Für spätere interne
Releases Zertifikat und Transportprozess erneut autorisieren/rotieren.

## S21: isolierte interne Testumgebung

Details und 0-€-Testablauf: [dedizierter temporärer PostgreSQL-/Browser-Test](docs/internal-test.md). Keine reale Datenbank, keine öffentliche Registrierung oder Pilotaktivierung.


## Android 0.1.0 Beta 4 – **interner Entwicklungskandidat, nicht veröffentlicht**

Der separate Kandidat `de.niknight1403.speziell.preview.beta4` (versionCode 4)
verwendet eine temporäre Preview-Signatur. Beta 1, Beta 2 und die vorhandene
Beta 3 behalten ihre bisherigen Paketidentitäten; bitte nicht deinstallieren.
Es erfolgt keine lokale Sitzungsübernahme und kein produktiver Release. Die
Kandidatenprüfung ist von Rollout, Kundenbetrieb und echter Smartphone-Abnahme getrennt.

Die Release-Abnahme prüft den exakt ausgecheckten Commit mit zwei unabhängigen
synthetischen lokalen PostgreSQL-/Chrome-Durchläufen bis S41 inklusive
Wiederherstellung und zusätzlich zweimal dieselbe signierte APK im Android-
Emulator (Installation, Netz, App, gesperrte Registrierung, Studio, geschützter
Pilot, Offline-Hinweis und echte Wiederverbindung). Eine aus der früher ausgelieferten
Quellrevision frisch signierte Beta-3-Testinstallation bleibt im dedizierten Emulator
parallel erhalten. Das belegt getrennte Pakete, nicht die Signatur oder Daten eines
privaten Handys. Der separate lokale Medien-Gast prüft die echte Android-Dateiauswahl. Frühere Gebühren-,
Datenschutz-, Kontakt-, Zahlungs- und Registrierungsregeln bleiben unverändert.
Nur die lesenden öffentlichen Endpunkte werden live geprüft, keine Anmeldung
oder Datenänderung an Produktionskonten. Die JSON-/Foto-/PDF-/MP4-Dateiauswahl und
Native-Origin-Policy werden wie bisher separat per Java-Tests geprüft.
Die physische Smartphone-Abnahme bleibt separat erforderlich.

Das CMS/AES-256-GCM-authentifiziert verschlüsselte interne Bundle enthält APK,
`SOURCE_REVISION`, `RELEASE_MANIFEST.json` und SHA-256-Prüfsummen sämtlicher
Beweisdokumente. Kein neuer Tag, keine öffentliche APK und keine Klartext-
Actions-Artefakte. Es enthält keine Datenbank-Dumps, keine Zugangsdaten und
keine privaten Schlüssel. Das bereits geprüfte Zertifikat ist nur Transport-Zertifikat;
die zugehörige Entschlüsselung bleibt privat beim Betreiber.
