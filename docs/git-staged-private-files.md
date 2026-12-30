# Lokaler Guard für staged private Dateien

Vor einem Commit kann der staged Bereich geprüft werden:

```bash
npm run check:staged-private-files
```

Der Guard liest ausschließlich im Git-Index vorgemerkte Dateien. Er verändert, stage't oder löscht keine Dateien und stellt keinen Git-Hook ein. Bei einem Fund liefert er einen Regelcode und den Pfad, aber keinen Dateiinhalt; der Exitcode ist ungleich null.

Er blockiert typische private Pfade (`.env`, private Schlüsseldateien, Android-Keystores und Datenbank-Dumps), erkannte PEM-Private-Key-Blöcke, DSNs mit nicht als Platzhalter erkannten Zugangsdaten, verbreitete Provider-Key-Formate sowie hochentropische Werte in Secret-/Token-/Passwortzuweisungen. Einfache `.sql`-Migrationen werden nicht als Dumps eingestuft; ein PostgreSQL-Custom-Archiv oder ein `pg_dump`-Textdump wird erkannt.

Bewusst dokumentierte Vorlagen bleiben möglich: `.env.example`, `.env.sample`, `.env.template` und `.env.dist` sind als Dateinamen erlaubt; Werte wie `<password>`, `{{secret:…}}`, `REDACTED` und `REPLACE_ME` gelten als Platzhalter. Eine echte `.env`, Keystore- oder Dump-Datei bleibt unabhängig vom Inhalt gesperrt.

Der Guard ist eine lokale Staging-Prüfung. Er bewertet weder nicht gestagte Dateien noch beweist er, dass ein externer Dienst oder ein Produktionssystem sicher ist.
