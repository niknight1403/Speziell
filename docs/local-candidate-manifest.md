# Lokales Kandidatenmanifest

`buildLocalCandidateManifest` in `scripts/local-candidate-manifest.mjs` ist ein reiner lokaler Metadaten-Builder. Er erhält die lokale 40-stellige Quellrevision, den Arbeitsbaumstatus, Artefaktbytes und Testergebnisse; das Manifest speichert nur die Revision, den SHA-256-Digest, die Bytezahl, begrenzte Teststatuswerte und den Arbeitsbaumstatus. Artefaktbytes und Rohlogs werden nicht ausgegeben oder gespeichert.

Die Unit-Tests verlangen Ergebnisse für Unit-Tests, Typecheck und Build. Ein sauberer Arbeitsbaum plus ausschließlich bestandene eingetragene Gates ergibt nur `local_candidate`. Fehlt der saubere Status (`Dirty tree`), ist die explizite Quellrevision erforderlich und muss exakt der lokalen Revision entsprechen; das Ergebnis bleibt trotzdem `blocked`, weil Änderungen im Arbeitsbaum nicht als Commitbestandteil ausgegeben werden. Fehlende oder nicht bestandene Gates bleiben blockiert.

Der Helper liest keine GitHub-Daten, schreibt kein Manifest, führt kein Artefakt aus und besitzt keine Push-, PR- oder Release-Operation. S138 erzeugt und veröffentlicht daher keinen Kandidaten; es prüft nur die lokale Manifestbildung.
