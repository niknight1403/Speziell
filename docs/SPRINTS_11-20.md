# Sprints 11-20

> **Historischer Sprint-Snapshot** — Stand: `2026-12-30`; geprüft auf Revision `337655aae5d9bdff39f987e4bf5c795f0393fca0`. Diese Funktionsübersicht beschreibt einen früheren Projektstand und ist kein aktueller Test- oder Betriebsnachweis. Siehe [aktuelle Testbefehle und Einordnung](sprint-history.md).

| Sprint | Funktion | Endpunkt / Datei |
|---|---|---|
| 11 | Eigene Anfragen, seitenweise | GET /inquiries?limit=&cursor= |
| 12 | Angebotsvergleich | GET /inquiries/:inquiryId/quotes |
| 13 | Betrieb lehnt ab | POST /inquiries/:inquiryId/matches/:specialistId/decline |
| 14 | Nachrichten (letzte 200) | GET, POST .../matches/:specialistId/messages |
| 15 | Statusverlauf | GET /inquiries/:inquiryId/history |
| 16 | Nachrichtenlimit 20/Minute je Nutzer und Prozess | rateLimiter.ts |
| 17 | Verwaiste Anfragen schließen (Standard: nur anzeigen) | expireStaleInquiries.ts |
| 18 | Gebührenbericht (nur ADMIN) | GET /reports/platform-fees?month=2026-12 |
| 19 | Export eigener Marktplatzdaten | GET /me/export |
| 20 | Bereitschaftsprüfung | GET /health/ready |

## Einbau

1. Migration `migrations/20261225_marketplace.sql` ausführen (vor dem Deployment).
2. In der App registrieren:

```ts
await app.register(marketplaceRoutes, { db, getAuthUser });
```

## Grenzen

- `/me/export` liefert genau `userId`, `inquiries`, `businesses`, `matches`, `sentMessages` und `readMarkers`; es ist keine vollständige DSGVO-Auskunft.
- Der Gebührenbericht ist keine Rechnung.
- Ob ein abgelehnter Betrieb erneut anbieten darf, entscheidet der bestehende Angebotsweg; hier wird das nicht gesperrt.
