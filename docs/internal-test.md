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
Wrapper verwendet einen tatsächlich neuen PostgreSQL-16-Container mit
temporärem Datenbestand, kryptographisch zufälligem Laufzeitpasswort,
zufälligem lokalen Port an **127.0.0.1**, dedizierter Datenbank, Testrolle und
distinct Testschema. Er verwendet weder DATABASE_URL aus der Anwendung noch
eine .env-Datei, kein öffentliches Docker-Portmapping und kein persistentes
Produktionsvolume. Der Wrapper entfernt ausschließlich seinen eigenen
Container und kontrolliert, dass er nicht mehr vorhanden ist. Kein
Testpasswort, Zugriffstoken oder DSN wird ausgegeben.

Alternativ für einen bereits vom Betreiber bereitgestellten **leeren, wirklich
dedizierten lokalen Wegwerf-Testdatenbankserver**:
SPEZIELL_INTERNAL_TEST=1, SPEZIELL_INTERNAL_TEST_DATABASE_URL (sicher lokal,
nicht in Chat/Git) und SPEZIELL_INTERNAL_TEST_SCHEMA setzen und
`npm run test:internal` ausführen. Harte Bedingungen:

- TCP ausschließlich explizit 127.0.0.1:PORT (kein DNS-Hostname, keine
  Verbindung zu Railway/Render, keine DSN-Query-Overrides oder Sockets).
- dedizierte Rolle speziell_internal_test und Datenbankname
  speziell_internal_test_[a-z0-9_]{8,40}; Testschema derselben Form, aber anderer Name.
- eigenes Laufzeitpasswort mindestens 16 Zeichen; DB besitzt keine
  Anwendungsrelationen in public und keine zusätzlichen Benutzerschemas.
  Bestehende Inhalte werden **nicht** gelöscht oder wiederverwendet.
- Niemals einen Tunnel zu einer echten Datenbank verwenden. Der Wrapper mit
  eigenem Container ist der bevorzugte Weg; manuell bereitgestellte Datenbank
  muss ausschließlich temporär und für S21 autorisiert sein.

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
