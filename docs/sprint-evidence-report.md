# Sprint-Evidence-Bericht

`npm run --silent report:sprint-evidence -- evidence.json` liest einen lokalen JSON-Evidence-Eingang und schreibt den Bericht als parsebares JSON nach stdout. Der Bericht deckt immer S42–S141 ab und unterscheidet `done`, `in_progress`, `blocked` und `remaining`.

Jeder Eintrag nutzt eine Sprint-ID (`S42` bis `S141`) und einen dieser Statuswerte. Für `done` verlangt der Generator einen 40-stelligen lokalen Commit, mindestens ein benanntes Testergebnis und ausschließlich `passed`-Ergebnisse; der Commit muss außerdem in der lokalen Git-Revisionstabelle vorkommen. Commit-Wiederverwendung, doppelte Sprint-Einträge, fehlende Einträge, unbekannte Statuswerte, fehlender Commit oder fehlende/nicht bestandene Tests werden zu `remaining` zurückgestuft. Ein Eintrag mit fehlender oder unbekannter Evidenz bleibt `remaining` und kann nie als `done` zählen. `blocked` bleibt getrennt sichtbar und benötigt einen Grund; `in_progress` wird nicht als fertig gezählt.

Der Generator führt keine Tests aus und verändert weder Repository noch Eingabedatei. Er prüft nur die Form der übermittelten Evidence und die lokale Existenz der angegebenen Commit-Hashes; der Bericht ersetzt keine fachliche Prüfung der Testergebnisse. Ein nicht vollständig mit belegten Einträgen abgedeckter Bereich kann nie den Gesamtstatus `done` erhalten.
