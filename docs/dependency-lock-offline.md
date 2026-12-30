# Offline-Lockfile-Prüfung

Die vorhandene npm-Lockdatei lässt sich ohne Netzwerkzugriff und ohne Änderungen an `node_modules` vorprüfen:

```bash
npm run check:dependency-lock
npm ci --ignore-scripts --offline --dry-run --no-audit --no-fund
```

`check:dependency-lock` verlangt Lockfile-Version 3, gleiche direkte Abhängigkeiten in `package.json` und am Lockfile-Wurzeleintrag, das bestehende Runtime-Set (`fastify`, `jpeg-js`, `pg`, `zod`) sowie für jeden Paket-Eintrag eine Version, eine HTTPS-Quelle unter `registry.npmjs.org` und gültige Integrity-Metadaten. Das hält den S137-Check frei von neuen Runtime-Abhängigkeiten und zusätzlichen Paketquellen.

Der zweite Befehl ist ausdrücklich ein Offline-**Dry-Run**: npm prüft den Installationsplan gegen die Lockdatei, führt keine Installationsskripte aus und verändert die vorhandene Abhängigkeitsinstallation nicht. Er ist kein Nachweis einer vollständigen frischen Installation, falls benötigte Pakete nicht lokal gecacht sind. Ein echter Offline-Installationslauf ist nur sinnvoll, wenn der npm-Cache vollständig vorhanden ist; ohne ihn darf npm nicht auf ein Netzwerk ausweichen.
