# Historische Sprint-Dokumente und aktuelle Tests

Einordnung erstellt am `2026-12-30`, geprüft auf Basisrevision `337655aae5d9bdff39f987e4bf5c795f0393fca0`.

## Archivierte Sprint-Dokumente

| Dokument | Historische Einordnung |
|---|---|
| [Sprints 11–20](SPRINTS_11-20.md) | Frühere Funktionsübersicht. Die Liste beschreibt damalige Endpunkte und Dateien, nicht deren aktuellen Implementierungs- oder Teststatus. |
| [Speziell Evolution S32–S41](SPEZIELL_EVOLUTION_S32-S41.md) | Historische Planung und damalige CI-/Kandidaten-Evidence. Die aufgeführten Pass-Angaben beziehen sich auf die jeweils genannten damaligen Revisionen und Läufe; sie sind keine aktuellen Testergebnisse oder Betriebsfreigaben. |

## API- und Datenbanksicherheitsinvarianten

Die Tabelle verlinkt aktuelle Implementierungs- und Testpfade als Einstiegspunkte. Sie dokumentiert, wo die Verträge liegen, nicht den Erfolg eines gerade ausgeführten Integrationslaufs.

| Invariante | Implementierung | Tests |
|---|---|---|
| Rollen- und Routenautorisierung | [`src/routes/wishes.ts`](../src/routes/wishes.ts), [`src/routes/studio.ts`](../src/routes/studio.ts) | [`tests/authorization-matrix.test.ts`](../tests/authorization-matrix.test.ts) |
| Bearer-Authentifizierung und CSRF-Grenze | [`src/auth/auth.ts`](../src/auth/auth.ts), [`src/routes/core.ts`](../src/routes/core.ts) | [`tests/auth.test.ts`](../tests/auth.test.ts), [`tests/csrf-auth.test.ts`](../tests/csrf-auth.test.ts) |
| Sitzungswiderruf | [`src/auth/revocations.ts`](../src/auth/revocations.ts) | [`tests/session-revocation.test.ts`](../tests/session-revocation.test.ts) |
| DB-Transaktionen und Rollback | [`src/db/transaction.ts`](../src/db/transaction.ts) | [`tests/db-transaction.test.ts`](../tests/db-transaction.test.ts) |
| Migrationsreihenfolge und Checksum-Drift | [`src/db/migrationIntegrity.ts`](../src/db/migrationIntegrity.ts) | [`tests/migration-integrity.test.ts`](../tests/migration-integrity.test.ts) |

## Aktuelle lokale Testbefehle

Diese Befehle sind die reproduzierbaren Einstiegspunkte des Repositorys. Ihre Nennung allein behauptet nicht, dass ein Lauf erfolgreich war; den jeweiligen Laufstatus separat festhalten.

```bash
npm test
npm run typecheck
npm run build
npm run test:migration-integrity:postgres
npm run test:internal:candidate-gates
```

Der PostgreSQL-Integrationsbefehl startet einen lokalen PostgreSQL-16-/Loopback-/Chromium-Harness mit temporären synthetischen Daten. Für Aufbau, Opt-in und Grenzen des separaten vollständigen internen E2E-Laufs siehe [interne Testgrenzen](internal-test.md).

Zum Stand dieser Einordnung bleibt der separate vollständige interne E2E-Lauf am `S23_UPLOAD_STATUS_201_GOT_400` blockiert und zählt nicht als bestanden. Historische Erfolgsangaben in archivierten Sprint-Dokumenten ändern diesen Status nicht.
