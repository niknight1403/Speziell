# S141: Evidenz-Audit S42–S141

Der lokale Audit-Befehl ist:

```bash
npm run report:sprint-range-audit
```

Er liest die Statuszeilen aus `docs/SPEZIELL_EVOLUTION_S42-S141.md`, verlangt genau einen Datensatz für jede Sprint-ID S42–S141 und ordnet sie der Reihe nach den genau 100 linearen First-Parent-Commits von `main` bis `HEAD` zu. Die Commits müssen eindeutige Hashes haben; wenn ein Betreff eine Sprint-ID nennt, muss sie an derselben Position stehen. Die 22 historischen Betreffe ohne Sprint-ID sind als exakte, sprintgebundene Ausnahmen abgebildet; unbekannte oder veränderte Titel bleiben nicht zugeordnet. Für `done` muss der Ledger-Eintrag einen dokumentierten Testbefehl enthalten; `blocked` benötigt eine konkrete Blockerbegründung. Fehlende, doppelte, falsch zugeordnete oder unbelegte Einträge werden nicht grün.

Der Audit prüft außerdem den Branch `autonomous-s42-s141`, die Gleichheit von lokalem `main` und `origin/main` und dass Issues #22 und #23 im Ledger weiterhin offen als Betreiber-Gates markiert sind. Er verändert weder Dateien noch Git-Referenzen und kontaktiert keine externen Dienste. Exitcode 0 bedeutet, dass alle 100 Sprints nachweislich `done` sind; Exitcode 1 liefert einen validen, aber nicht vollständig grünen Auditbericht; Exitcode 2 bedeutet, dass der Auditinput oder lokale Git-Nachweis nicht lesbar ist.

Die Statuszeile ist kein Ersatz für den zugrunde liegenden Testlauf. Sie verknüpft die dokumentierte Evidence mit dem eindeutigen lokalen Sprint-Commit. Der aktuelle vollständige Audit muss S110 (fehlende Android-Systemdateiauswahl) und S126/S127 (ausstehende tatsächliche Restore-Postflights) als blockiert ausweisen; der getrennte interne E2E-Lauf bleibt am `S23_UPLOAD_STATUS_201_GOT_400` blockiert. Der Audit fasst diese bekannten Blocker nicht als abgeschlossene Sprints um.
