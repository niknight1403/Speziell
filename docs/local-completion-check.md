# S140: Lokale Abschlussprüfung

Der reproduzierbare Bundle-Befehl ist:

```bash
npm run test:local:completion
```

Er läuft fail-fast und sequenziell: Unit-Tests (`npm test`), Typecheck, Build, Lockfile-Guard, Guard für gestagte private Dateien sowie die vier dokumentierten internen Prüfungen für synthetische Fixtures, Cleanup, Loopback-Netzwerk und Parser-/DSN-Opt-in. Die konkrete Reihenfolge und der Abbruch beim ersten Fehler sind in `tests/local-completion-check.test.ts` vertraglich geprüft.

Voraussetzungen sind Node gemäß `package.json`, installierte vorhandene Abhängigkeiten und Chromium. Für Chromium kann `CHROME_BIN` gesetzt werden; andernfalls verwendet der Guard seine dokumentierte lokale Suche. Der Runner übergibt an Kindprozesse nur eine enge Umgebungs-Allowlist, setzt npm auf Offline-Modus und gibt insbesondere keine Datenbank-URL, Provider-Schlüssel, internen E2E-Opt-ins oder `NODE_OPTIONS` weiter.

Der Loopback-Netzwerk-Guard startet nur einen lokalen Server auf `127.0.0.1`; seine synthetischen Fremdziel-Probes müssen vor dem Netzwerkzugriff blockiert werden. Der Bundle-Befehl ruft weder `npm run test:internal` noch `npm run test:internal:docker` oder den PostgreSQL-Migrationstest auf. Daher startet er keine Docker-Container, verbindet sich nicht mit einer Datenbank und wertet keinen vollständigen E2E-Lauf als bestanden.

Der Runner installiert nichts, erstellt keinen Report, ändert keine Git-Konfiguration und führt weder Commit noch Push, PR, Merge oder Deployment aus. Der vorhandene Build schreibt wie üblich in das ignorierte `dist/`-Verzeichnis. Ein staged-only Guard prüft ausschließlich den Git-Index zum Zeitpunkt seines Laufs; vor dem Commit ist er deshalb zusätzlich auf den tatsächlich gestagten Änderungen auszuführen.

Die bestehende Abgrenzung des gated internen Tests bleibt maßgeblich: [Interne-Testgrenzen](internal-test.md). S140 ersetzt keinen ausstehenden PostgreSQL-/Chromium-/Restore-Postflight und keinen vollständigen E2E-Nachweis.
