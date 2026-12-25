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

## Android 0.1.0 Beta 1

Die Android-Beta ist eine kleine native WebView-Hülle für die bereitgestellte
Speziell-Web-App mit Anfragen- und Studio-Navigation, sicherem HTTPS-Origin,
opt-in Standort, Systemdateiauswahl und Offline-Hinweis. Internet ist für
Anmeldung, Daten und Anfragen erforderlich. Kein eingebetteter API-Schlüssel,
kein alternatives Backend und kein behaupteter Offline-Marktplatz.

`android/build-preview.sh` benötigt JDK 21 und Android SDK 36.0.0; es prüft die
Origin-Regeln und erzeugt eine getrennte, nicht debuggable Preview-APK mit einer
lokal erzeugten Beta-Signatur. Diese ist **keine dauerhafte Produktions- oder
Play-Signatur**. Jede neue Build-Signatur kann eine Neuinstallation der Beta
notwendig machen; eine spätere Produktions-App benötigt einen eigenen sicher
verwalteten Signaturschlüssel. CI installiert genau die gebaute APK im Android-
Emulator und prüft öffentlich erreichbare Loginseiten und Offline-Hinweis.

## Private Datenschutz-Bearbeitung

Siehe [begrenzte Operator-CLI und Prüfprozess](docs/privacy-operator.md). Keine Produktionsdaten für Tests verwenden; Dry-run ist Standard. Neue öffentliche Registrierungen benötigen vollständig freigegebene Rechtshinweise sowie die unabhängige Betreiberentscheidung PUBLIC_SIGNUP_APPROVED=true (Standard AUS).
