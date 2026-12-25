# Speziell – Backend

Benötigt Node 22 und Docker.

```bash
cp .env.example .env      # AUTH_SECRET ersetzen
npm ci --legacy-peer-deps
npm run db:up
npm run build && npm run migrate
npm start
```

In einem zweiten Terminal prüft `npm run smoke` den Ablauf von der Registrierung bis zum Abschluss.

Die Weboberfläche liegt unter http://localhost:3000; das Betriebsstudio unter
http://localhost:3000/studio. `npm run smoke` führt nach dem Start einen End-to-End-Durchlauf
für den Anfrageablauf und das Studio aus. `npm test` führt die Vitest-Tests aus.

## Wartung: verwaiste Anfragen und Gutschriften

`npm run maintenance` zeigt standardmäßig nur eine Vorschau. `npm run maintenance -- --apply`
schließt offene Anfragen, die mindestens 30 Tage inaktiv waren, und führt die vorhandene
Gutschriftfunktion für berechtigte Leads aus. Die Frist kann über `INQUIRY_EXPIRATION_DAYS`
gesetzt werden (mindestens 7 Tage). Vor der Aktivierung im Produktivbetrieb die Auswahl und
Frist prüfen.

Für einen täglichen Lauf kann der Betreiber auf dem Zielsystem z. B. folgenden Cron-Eintrag
einrichten (Pfad und Umgebungsdatei anpassen):

```cron
15 3 * * * cd /srv/speziell && npm run maintenance -- --apply >> /var/log/speziell-maintenance.log 2>&1
```

## Noch nicht enthalten bzw. konfiguriert

Es gibt keinen Checkout-Endpunkt zum Kauf von Credits/Abos, keine E-Mail-Bestätigung und keinen
Passwort-Reset. Diese Flows benötigen konfigurierte Zahlungs- bzw. E-Mail-Anbieter sowie Produkt-,
Sicherheits- und Verifizierungsregeln. Die Stripe-Webhook-Verarbeitung und Credit-LEDGER-Funktionen
sind nicht gleichbedeutend mit einem Checkout.

Admin-Konto: normal registrieren, dann in der Datenbank `UPDATE users SET role = 'ADMIN' WHERE email = '...';` ausführen.

## Produktionsstart und Reverse Proxy

`AUTH_SECRET` (mindestens 32 zufällige Zeichen) und `DATABASE_URL` müssen vor dem
Deployment am vorhandenen Dienst eingerichtet sein. Niemals Testwerte für Produktion
verwenden. Migrationen laufen serialisiert; `/health/ready` prüft die Datenbank.
Für einen verifizierten Reverse Proxy können dessen tatsächliche Adressen als
`TRUST_PROXY_CIDRS` gesetzt werden. Standardmäßig werden Forwarded-Header nicht
als Client-IP vertraut. Keine Wildcard oder pauschale Proxy-Freigabe verwenden.
