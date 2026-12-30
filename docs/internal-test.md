# Speziell S21 – isolierter interner Test (0 € Zusatzbudget)

**Ausschließlich synthetische, temporäre Daten; kein öffentlicher Start.**
Diese Testumgebung ist getrennt von Railway, öffentlichen Registrierungen und dem
realen Pilot. Sie aktiviert keine rechtlichen Betreiberfreigaben, keine
Kontaktaufnahme, keine Marketing-/Zahlungsfunktionen und keine realen Konten.

## Lokaler reproduzierbarer Test oder CI

Voraussetzungen: Node 22, vorhandene npm-Abhängigkeiten, Docker mit lokalem
Zugriff, OpenSSL und installiertes Chrome/Chromium (bei abweichendem Pfad
CHROME_BIN setzen). Die bestehende PostgreSQL-16-Image-Nutzung ist
genau dieselbe Testtechnik wie die vorhandene CI; kein bezahlter Datenbankdienst.

```bash
npm ci --legacy-peer-deps
npm run build
SPEZIELL_INTERNAL_TEST=1 npm run test:internal:docker
```

Ohne das exakte Opt-in wird vor Docker/DB-Netzwerkzugriff abgebrochen. Der
Wrapper verwendet zwei tatsächlich neue PostgreSQL-16-Container mit
temporären Datenbeständen, kryptographisch zufälligen Laufzeitpasswörtern,
verschiedenen zufälligen lokalen Ports an **127.0.0.1**, getrennten dedizierten
Quell- und Ziel-Datenbanken, Testrolle und eindeutigem Testschema. Er verwendet weder DATABASE_URL aus der Anwendung noch
eine .env-Datei, kein öffentliches Docker-Portmapping und kein persistentes
Produktionsvolume. Der Wrapper entfernt ausschließlich die beiden eigenen
Container und kontrolliert, dass beide nicht mehr vorhanden sind. Kein
Testpasswort, Zugriffstoken oder DSN wird ausgegeben.

Der vollständige interne Test seit S29 verlangt zusätzlich einen eigens
erzeugten Restore-Container. `npm run test:internal` ist deshalb nur der
interne Teil des Docker-Wrappers, kein alternativer Weg für eine vorhandene
Datenbank. Harte Bedingungen:

- TCP ausschließlich explizit 127.0.0.1:PORT (kein DNS-Hostname, keine
  Verbindung zu Railway/Render, keine DSN-Query-Overrides oder Sockets).
- dedizierte Rolle speziell_internal_test, getrennte Datenbanken mit Namen
  speziell_internal_test_[a-z0-9_]{8,40} und eindeutigem Testschema, jeweils
  auf exakt dem eigenen Container verifiziert.
- eigene Laufzeitpasswörter mindestens 16 Zeichen; beide Datenbanken müssen
  vor dem jeweiligen initialen Aufbau bzw. Restore leer sein. Bestehende
  Inhalte werden **nicht** gelöscht oder wiederverwendet.
- Niemals einen Tunnel zu einer echten Datenbank verwenden. Ausschließlich
  die beiden vom Wrapper erzeugten temporären Container sind zulässig.

Die Anwendung wird mit generiertem AUTH_SECRET lokal ausschließlich an
127.0.0.1 gebunden. BIND_HOST ist dafür explizit gesetzt; produktiver
Standard 0.0.0.0 bleibt unverändert. Child-Prozesse erhalten eine enge
Umgebungs-Whitelist; keine vorhandenen Betreiber-, Hosting-, Stripe- oder
anderen Produktions-Variablen. LEGAL_IMPRINT_APPROVED, LEGAL_PRIVACY_APPROVED
und PUBLIC_SIGNUP_APPROVED bleiben im Test explizit false.

## Was S21 tatsächlich prüft

1. Parser-Negativtests (kein Netzwerk): fehlendes Opt-in, fehlende dedizierte
   DSN, normales DB-Schema, falsche Rolle/DB, fehlender expliziter Port,
   Remote-Hosts, DNS-Aliase, DSN-Query und Suchpfad-Injektion.
2. Tatsächliche PostgreSQL-Identität, leere DB, echte Ablehnung einer
   temporären fremden Relation im Test (Rollback) und eindeutige markierte
   Schemainitialisierung. Originalmigrationen zweimal nur in diesem Schema;
   identischer Suchpfad und vollständige Migrationsliste.
3. Je genau ein synthetisches Konto CUSTOMER, SPECIALIST, ADMIN mit
   zufälligem Passwort und derselben scrypt-Hash-Funktion wie die echte
   Anmeldung. Nur ein minimales reales synthetisches Fachbetriebsprofil,
   kein erfundenes Portfolio, kein öffentlicher Seed-Endpunkt.
4. Tatsächlicher lokaler HTTP-Server: beide Rechtstexte unfreigegeben und
   Registrierung geschlossen. Ein synthetischer Registrierungsversuch wird
   mit 503 abgelehnt; Kontozahl bleibt drei.
5. Echte Chromium-Formularanmeldung jeder Rolle (keine Token-Injektion),
   rollenabhängige App- und Studio-Ansicht und Navigation, lokale Abmeldung,
   anonyme/fremde Pilotzugriffe 401/403. Frisches isoliertes Browserprofil je
   Rolle, Page-Netzwerk nur Loopback zulässig. Keine echten Konten im Browser.
6. Pilot-Dashboard für ADMIN bleibt Vorbereitung/gesperrt; keine
   Attestation, kein Start, keine Kandidaten, Anfragen, Nachrichten oder
   Credit-Bewegungen. Interner Abgleich der synthetischen Planansicht ist
   zulässig.
7. Kindserver und Browser beenden; nur das eigene, am Marker und DB-Identität
   erneut geprüfte Testschema entfernen, DB wieder leer; Docker-Container
   entfernt. Bei unklarer Identität/Marker oder nicht verifizierter Bereinigung
   bricht der Lauf ab und meldet den Blocker, keine pauschale Löschung.

## S113: parallele E2E-Fixtures

Mit `SPEZIELL_INTERNAL_TEST_S113_ONLY=1` endet der reale interne Lauf nach den
S21-/S22-Prüfungen. Die späteren Suiten werden dabei ausdrücklich übersprungen;
der übliche `finally`-Pfad prüft trotzdem die DB-Identität und UUID-Marker, löscht
nur das eigene Schema und beendet die eigenen Container. Für die parallele
Abnahme zwei Prozesse gleichzeitig starten:

```bash
SPEZIELL_INTERNAL_TEST=1 SPEZIELL_INTERNAL_TEST_S113_ONLY=1 npm run test:internal:docker &
first=$!
SPEZIELL_INTERNAL_TEST=1 SPEZIELL_INTERNAL_TEST_S113_ONLY=1 npm run test:internal:docker &
second=$!
wait "$first"; first_status=$?
wait "$second"; second_status=$?
test "$first_status" -eq 0 && test "$second_status" -eq 0
```

Das ist ein gezielter Isolationsnachweis und ersetzt nicht den vollständigen
`npm run test:internal:docker`-Lauf. Der Browser-Harness verwendet `CHROME_BIN`,
falls gesetzt, sonst `google-chrome`, `chromium` oder `chromium-browser`.

## S114: sichere E2E-Fehlerberichte

`scripts/internal-test-report.mjs` gibt ausschließlich eine feste Allowlist von
Fixture-Fehlercodes aus; beliebige `message`-, `code`-, `cause`- oder
`stderr`-Inhalte werden durch `INTERNAL_FAILURE` ersetzt. Der Hauptlauf und der
separate PostgreSQL-Migrationstest verwenden denselben sicheren Report. Die
S27-/S28-/S29-Suite-Catches reichen keine rohen Fehlermeldungen mehr weiter.
Die Docker-Hülle unterdrückt CLI-Stderr und meldet feste Codes für Start-,
Port- und Readiness-Fehler.

`tests/internal-test-report.test.ts` legt synthetische Passwort-, DSN-, Name-,
E-Mail-, Telefon-, Request-Body-, SQL- und Child-Stderr-Canaries in Nachrichten,
Codes und verschachtelte Fehler; es erfasst auch die Ausgabe eines Prozesses mit
unbehandeltem Fehler. Der direkte Fehlerpfad des Hauptläufers mit absichtlich
abgewiesenem Remote-DSN meldet nur `INTERNAL_TEST_FAILURE:UNSAFE_INTERNAL_TEST_DSN`.
Der vollständige interne E2E-Lauf bleibt davon getrennt am bekannten
`S23_UPLOAD_STATUS_201_GOT_400` blockiert und gilt nicht als bestanden.

## S115: aktive Loopback-Netzwerk-Whitelist

`npm run test:internal` führt zuerst `scripts/test-internal-network-guards.mjs`
aus. Der Node-Preflight ersetzt Fetch-, HTTP(S)-, TCP-/TLS-, DNS- und WebSocket-
Transporte durch lokale Mocks: numerische Loopback-Ziele erreichen die Mocks,
Nicht-Loopback-Hosts und -IPs müssen vorher mit dem festen Code
`INTERNAL_NETWORK_NON_LOOPBACK_BLOCKED` abbrechen. Der Chromium-Preflight ruft
einen ausschließlich auf `127.0.0.1` gebundenen Testserver auf; CDP-Fetch-
Interception muss zwei synthetische Fremdziel-Probes blockieren und den
Browser-Helper danach fail-closed beenden. Es werden keine externen Requests
gesendet.

Anschließend laden der Haupt-E2E-Lauf, seine Node-Kindprozesse und der separate
PostgreSQL-Migrationstest den Preload `scripts/internal-network-preload.mjs`.
Zulässig sind in diesen Node-Prozessen HTTP(S), Fetch, TCP/TLS, WebSocket und
DNS ausschließlich an `127.0.0.1` oder `::1`; der Browser-Helper erlaubt nur
die lokale App-Origin sowie `data:` und `about:blank`. Die Whitelist wird nicht
aus Umgebungsvariablen erweitert. Die reguläre Suite behält ihre bestehenden
isolierten DB-/App-Identitätsprüfungen; der Guard ersetzt diese nicht.

## S116: reproduzierbare synthetische Fixtures

`scripts/synthetic-jpeg.mjs` begrenzt JPEG-Seeds auf nichtnegative Ganzzahlen;
derselbe Seed erzeugt byteidentische Bytes, ein anderer Seed ein anderes Bild.
`scripts/synthetic-fixture.mjs` erzeugt deterministische UUIDv5-IDs mit
getrennten Fixture-Arten und Seeds. Der interne E2E-Runner weist Konto-IDs
sequenziell und reproduzierbar zu; zufällige Lauf-/Cleanup-Marker bleiben davon
getrennt. Profil- und Anfrageorte verwenden nur eine zentrale neutrale
Testkonfiguration ohne reale Namen oder Adressen.

`node scripts/test-synthetic-fixtures.mjs` prüft identische Bytes für denselben
Seed, unterschiedliche Bytes für verschiedene Seeds, fehlende EXIF-Daten,
ungültige Seeds, reproduzierbare UUIDs, Eindeutigkeit über mehrere Arten und
Seeds sowie die neutrale Ortskonfiguration. Der Test läuft vor den S115-Guards
in `npm run test:internal`.

## S117: Rollenkomposition bei geschlossenen Gates

`scripts/internal-s117-composition.mjs` ist in `scripts/test-migration-integrity-postgres.mjs`
nach dem Readiness-Check eingebunden. Die reale isolierte PostgreSQL-16-DB,
Fastify-App auf `127.0.0.1` und Chromium prüfen Customer-, Specialist-Owner- und
Admin-Anmeldungen. Der App-Kindprozess erhält den Loopback-Netzwerk-Preload;
Test-Checkout ist explizit deaktiviert, Stripe-Testschlüssel und Webhook-Secret
sind leer, Rechtsfreigaben und öffentliche Registrierung bleiben `false`.

Die Komposition prüft den Rechtsstatus, verweigerte Registrierung ohne neuen
DB-Account, geschlossenes öffentliches Showcase, leere Billing-Packs, 404 für
Test-Checkout und Test-Webhook ohne Checkout-/Credit-Änderung, `403 LOCKED` für
Kontakt ohne aktive Einwilligung, echte Browser-Logins aller drei Rollen,
verwehrten Admin-Deep-Link für den Owner und den weiterhin gesperrten Admin-Pilot.
Bereinigt werden nur die eigenen Test-IDs. Der Lauf meldete `PASS S117 isolated
PostgreSQL/Loopback/Chromium composition`.

`npm run test:migration-integrity:postgres`, `npm run typecheck`, `npm run build`,
`npm test` (49 Dateien/349 Tests), die synthetischen Fixture- und S115-Netzwerk-
und internen DSN-Guards, Node-Syntaxprüfungen und `git diff --check` bestanden.
Der separate vollständige interne E2E-Lauf bleibt am vorhandenen
`S23_UPLOAD_STATUS_201_GOT_400` blockiert; dieser S117-Nachweis ersetzt ihn nicht.

## S118: Cleanupfehler als BLOCKER mit Laufmarker

`scripts/internal-test-cleanup.mjs` beendet zuerst den eigenen Appserver und die
Test-DB-Verbindung. Nur wenn beides bestätigt wurde, stimmen eigene
PostgreSQL-Identität und genau ein gespeicherter UUID-Laufmarker, wird exakt das
eigene Schema entfernt und der dedizierte DB-Zustand erneut geprüft. Scheitert
Stopp, Verbindungsschluss, Identitäts-/Markerprüfung, Schema-Drop oder Postflight,
bleibt die Bereinigung nicht-grün; bei unsicherem Serverstopp wird das Schema
nicht angefasst. `internal-test.mjs` gibt dafür nur
`INTERNAL_TEST_CLEANUP_UNVERIFIED marker=<UUID>` aus, keine rohe Fehlermeldung.

`npm run test:internal:cleanup` injiziert in einem eigenen Child-Prozess einen
Fehler beim exakten `DROP SCHEMA` und verlangt Exitcode 1 mit dem zuvor gesetzten
eigenen Marker. Der Test prüft die aufgezeichneten SQL-Befehle auf genau dieses
Schema, keine Datenbank-weite Löschung, keinen Rohfehler-Canary und dass ein
fehlgeschlagener Serverstopp jede Schema-Löschung verhindert. Zusätzlich
kontrolliert er, dass die Docker-Hülle ausschließlich die beiden eigenen
Container-IDs stoppt/entfernt und Cleanup-Blocker mit dem Laufmarker ausgibt.
Der Probe-Test verwendet weder DB, Docker noch externe Netzwerkziele.

`npm run test:internal:cleanup`, `npm run test:migration-integrity:postgres`,
`npm test` (49 Dateien/349 Tests), Typecheck, Build, Fixture-/S115-Netzwerk-/DSN-
Guards, Node-/Shell-Syntaxprüfungen und `git diff --check` bestanden. Der
separate vollständige interne E2E-Lauf bleibt am S23-Fehler
`S23_UPLOAD_STATUS_201_GOT_400` blockiert; S21/S22-Docker wurde mangels lokalem
`postgres:16`-Image nicht gestartet.

## S119: Android-Proof an exakt das getestete APK binden

`android/build-preview.sh` erzeugt nach `aapt2 dump badging` die lokale
`ANDROID_CANDIDATE_TEST_MANIFEST.json` mit Beta-4-Paket, Versioncode/-name,
APK-Dateigröße und SHA-256. `android/emulator-smoke.sh` verifiziert Paket,
Version, Manifest und den APK-Digest vor jeder Installation. Die Installation
ist an genau ein unter `RUNNER_TEMP` angelegtes `SpeziellTest`-AVD gebunden;
physische Geräte, andere AVDs und mehrere verbundene Geräte brechen vorher ab.
Nach der Installation liest der Test die tatsächlichen `base.apk`-Bytes aus dem
Guest zurück und verlangt denselben SHA-256 wie beim gebauten Kandidaten.

Nach erfolgreichem Test wird ausschließlich die exakt benannte APK-Datei vor
dem Erstellen des verschlüsselten Beweisarchivs entfernt; der Fehlerpfad entfernt
dieselbe Datei ebenfalls. Das Archiv behält Manifest, Paket-/Versionsnachweis
und Hashes, aber keine APK-Bytes. Die Release-Beweismetadaten binden beide
Guest-Zyklen an denselben Kandidaten-Hash.

`npm run test:android:candidate` prüft mit synthetischen APK-Bytes die Bindung
von Paket, Version, Digest und Manifest, Ablehnung geänderter Bytes/Metadaten,
Symlinks und falscher Installationsziele sowie die Prüfungsreihenfolge und
APK-Entfernung vor den CI-Archiven. Der synthetische Test installiert nichts.
In dieser Sandbox sind Android-SDK und `adb` nicht vorhanden; das echte Beta-4-
APK samt installiertem Guest-Digest wurde hier nicht ausgeführt.

## Grenzen

S21 beweist reproduzierbaren isolierten Einstieg; noch keine vollständige
Kundenanfrage-/Matching-/Angebots-/Nachrichtenabnahme, keine Produktion,
keine physische Android-Abnahme und keine Datenschutz-Rechtskonformität.
Nachfolgende Sprints können dieselben geschützten Testhelfer erweitern.
Bei gewaltsam beendetem manuellem Test vor Cleanup bleibt ggf. ausschließlich
das markierte dedizierte Wegwerf-Schema zurück; nicht gegen eine vorhandene
Datenbank erneut laufen und keine beliebigen Schemas entfernen.

## S29 zusätzlicher Restore-Drill
Der vollständige interne Test verwendet jetzt die Docker-Hülle und zwei getrennte frische PostgreSQL-Datenbanken. Der direkte Node-Test erwartet zusätzlich die von der Hülle erzeugten lokalen Ziel- und Container-Identitäten; ohne diese bricht er vor Quellwrites ab. Siehe [Backup-/Restore-Nachweis](backup-restore-drill.md). Es wird kein Archiv veröffentlicht.

### Authentische Login-Grenzen im isolierten Test

Die Produktionsgrenze (10 Anmeldungen pro 60 Sekunden je IP/E-Mail) bleibt unverändert. S27 prüft auf einem eigenen frischen Loopback-Prozess zehn erfolgreiche Anmeldungen, die elfte mit HTTP 429 und die weiterhin mögliche Anmeldung eines anderen synthetischen Kontos. S27 und S28 laufen anschließend jeweils in ihrem eigenen entsprechend gestarteten und wieder gestoppten Prozess, mit derselben markierten Testdatenbank und demselben Test-Signaturschlüssel. So verbrauchen vorausgehende, unabhängige Testfälle nicht versehentlich das Anmeldebudget. Die Browser-Anmeldung prüft genau einen echten POST an `/auth/login`, HTTP 200, die sichtbare Abmeldefunktion und die echte serverseitige Rolle; bei Fehlern werden lediglich Status und DOM-Flags ohne Zugangsdaten ausgegeben. Kein Warten auf ein zufälliges Rate-Limit-Zeitfenster, kein Retry und kein Produktions-Override.
