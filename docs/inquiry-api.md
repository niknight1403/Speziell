# Anfrage-API

| Endpunkt | Wer | Zweck |
|---|---|---|
| GET /inquiries/:id | Auftraggeber, ADMIN, vorgeschlagener Betrieb (nur eigener Treffer) | Status und Angebote |
| POST /inquiries/:id/match | Auftraggeber, ADMIN | Matching starten |
| POST /inquiries/:id/transition QUOTED | vorgeschlagener Betrieb, ADMIN | Angebot (max. 2 Nachkommastellen) |
| ... BOOKED / COMPLETED | Auftraggeber, ADMIN | Buchen, abnehmen |
| ... CANCELED | Auftraggeber, ADMIN, gebuchter Betrieb | Stornieren |

## Fehler
400 VALIDATION_FAILED (auch unbekannte Felder), 401 UNAUTHORIZED, 403 FORBIDDEN, 404 NOT_FOUND,
409 INVALID_TRANSITION / NO_VALID_QUOTE / NO_ACTIVE_SUBSCRIPTION, 422 MISSING_QUOTE, 500 INTERNAL_SERVER_ERROR
