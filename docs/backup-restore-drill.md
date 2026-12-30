# S29 — Portabler Backup-/Restore-Nachweis (nur synthetisch)

Dieser Drill ist ausschließlich für die S21–S29-Testkette mit synthetischen Daten gedacht und kein Produktionsbackup-Befehl.

```bash
npm ci --legacy-peer-deps
npm run build
SPEZIELL_INTERNAL_TEST=1 npm run test:internal:docker
```

Der Package-Einstieg `test:internal:docker` ruft den lokalen Docker-Wrapper auf. Er startet genau zwei getrennte PostgreSQL-16-Container mit genau einer frischen Quell-Datenbank und einer getrennten frischen Ziel-Datenbank, zufälligen Laufzeitpasswörtern, ausschließlich an `127.0.0.1` gebundenen Ports und eigener flüchtiger Ablage. Kein fremder/entfernter Docker-Daemon und kein bereits vorhandenes Ziel wird akzeptiert.

1. Alle vorherigen isolierten Funktionsprüfungen füllen die Quelle mit synthetischen Konten, Referenzen, Anfragen, Angebotsrevisionen, Nachrichten/Lesemarkern, Einwilligungen/Widerrufen, Credits, Pilot-Audit und Sitzungssperren. Der eigene Quellserver wird kontrolliert beendet; anschließend bleibt die Quelle unverändert.
2. Tatsächlicher PostgreSQL `pg_dump --format=custom --no-owner --no-acl --schema=<isoliertes Schema>` erzeugt einen portablen Custom-Archivdump. Privater neu erzeugter Ordner 0700, Archiv 0600, begrenzte Dateigröße, SHA-256-Prüfung. Ein manipuliertes Archiv und ein nicht leeres/falsches Ziel werden ausdrücklich verweigert, ohne vorhandene Daten zu löschen.
3. Nur die exakt geprüften Archivbytes werden per `pg_restore --exit-on-error --single-transaction --no-owner --no-acl` in die separat verifizierte leere Ziel-Datenbank geschrieben. Keine automatische Löschung, kein `--clean`, kein Datenbank-Override. Die bereits gespeicherten Migrationen laufen danach zweimal unverändert.
4. Noch vor dem Ziel-Zeilenfingerprint wird das exakte schema-scoped Relationeninventar aus PostgreSQL-Systemkatalogen mit der Quelle verglichen; fehlende oder zusätzliche Tabellen, Partitionen, Views, Materialized Views, Sequenzen, Foreign Tables oder Indizes brechen fail-closed ab. Danach folgen kanonische sortierte JSONB-Zeilendaten mit Längenpräfix für sämtliche Tabellen, exakte Mengen, Sequenzzustände, Struktur/Constraints/Indexes/View-Spalten und tatsächliche View-Zeilen/Funktionen/Trigger sowie SHA-256 der tatsächlichen validierten JPEG-Bildbytes. Einzige erkannte PostgreSQL-Deparse-Normalisierung: genau eine redundante, nachweislich assoziative AND-Klammerung im bekannten profile_valid-Ausdruck der Readiness-View; nur bei sonst bytegleicher Definition und identischen tatsächlichen View-Zeilen/Spalten akzeptiert. Jede andere Strukturabweichung bleibt Fehler. Die Quelle wird nach Restore und Browserprüfung erneut vollständig verglichen.
5. Ein echter restaurierter Server wird mit seiner isolierten DSN und dem nur im Testprozess erzeugten Auth-Geheimnis auf Loopback gestartet. Chromium prüft CUSTOMER/SPECIALIST/ADMIN, gebuchten Betrag und exakte Revision, Bereitschaft, private Bild-/Kontaktregeln, langes Nachrichtenpostfach und gespeicherten Lesemarker, eingefrorenen Pilotnachweis, gültige und widerrufene Sitzung. Rechtliche und öffentliche Freigaben bleiben gesperrt.
6. Nur der identitäts- und markergeprüfte eigene Quell-/Ziel-Schema wird entfernt; beide exakten temporären Container und der private Dump-/Manipulationsordner werden nachweisbar entfernt. Roharchive, Datensätze, Kennwörter oder Zugriffstokens werden weder in CI-Ausgabe noch in Git/Artefakte hochgeladen.

## Grenzen

Das belegt die logische Portabilität des tatsächlichen Speziell-Schemas und der synthetischen Daten zwischen genau zwei frischen PostgreSQL-16-Datenbanken (Quelle und Ziel), aber keinen produktiven Datenbestand, keinen echten Point-in-Time-Recovery/Disaster-Recovery-RTO und keine Wiederherstellung fremder PostgreSQL-Versionen. Laufzeit-Secrets, Auth-Geheimnisse, Infrastruktur-/Railway-Variablen oder externe Provider sind absichtlich nicht im Datenbankdump. Es wird kein automatisches Produktionsbackup erstellt; Nutzerdaten werden nicht in Git gespeichert. Ein realer Backup-/Restore-Auftrag bräuchte separat bestätigten Zugriff, Aufbewahrung/verschlüsselten privaten Speicher, geprüften Zielserver und einen expliziten produktiven Wiederherstellungsplan.
