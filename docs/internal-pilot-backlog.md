# Speziell – priorisiertes Backlog für den internen Pilot

## Ziel und Grenzen

Dieses Backlog bereitet den bestehenden **privaten 14-Tage-Pilot mit 0 € Zusatzbudget** vor. Es ist kein Plan für einen öffentlichen Start. Die vorhandenen Sperren für öffentliche Registrierung und Veröffentlichung bleiben aktiv. Kein automatischer Kontaktversand, Kauf/Checkout, bezahlter Scheduler oder Produktionsdatenexport wird durch diese Arbeit freigeschaltet.

Der vorhandene Pilotplan setzt bereits diese Ziele: 10 recherchierte Betriebe, geprüfte Rechts- und Einwilligungsabläufe, 3 freiwillige Feedbackgespräche, 5 aktive Betriebsprofile, 10 qualifizierte Anfragen und 3 echte Angebote. Zeitfenster und Zählregeln kommen aus [`src/pilot/plan.ts`](../src/pilot/plan.ts); sie werden in diesem Backlog nicht stillschweigend geändert.

**Prioritäten:** P0 = vor jeder Verarbeitung realer Pilotdaten; P1 = für einen belastbaren 14-Tage-Lauf; P2 = nützliche technische Pflege ohne Pilot-Blocker. Schätzungen sind relativ (S/M/L), keine verbindlichen Termine.

## S133 · Interne Pilot-Checkliste (Status-Snapshot, kein Startbeschluss)

Stand: `2026-12-30`; geprüft auf Basisrevision `8aad1651bab40259d19dcb9e9b6288051b25749e`.

Dieser Abschnitt macht bestehende Betreiber-Gates sichtbar. S133 trifft keine Pilotstartentscheidung, gibt keine Verarbeitung realer Pilotdaten frei und ändert weder Ziele, Zeitfenster noch Messregeln aus [`src/pilot/plan.ts`](../src/pilot/plan.ts).

| Gate | Status in diesem Snapshot |
|---|---|
| Pilotziele und Messregeln | Unverändert; `src/pilot/plan.ts` bleibt die maßgebliche Quelle. |
| Reale Kandidatendaten und Einwilligung | Für S133 keine realen Kandidatendaten verwendet und keine Einwilligungsbelege neu geprüft; Betreiberprüfung bleibt offen. |
| Rechts-/Datenschutzprüfung und vorgesehene Umgebung | Nicht durch S133 bestätigt; erforderliche Betreiberprüfung bleibt offen. |
| Sicherung, Aufbewahrung und tatsächlicher Restore-Postflight | S29 ist ein synthetischer Drill, kein Produktionsbackup. S126/S127 bleiben bis zu tatsächlichen Restore-Postflights blockiert. |
| Vollständiger interner E2E-Lauf | Weiterhin am `S23_UPLOAD_STATUS_201_GOT_400` blockiert; kein grüner E2E-Nachweis. |
| Öffentlicher Signup, Showcase und Release | Bleiben gesperrt; diese Checkliste löst keine Veröffentlichung oder Bereitstellung aus. |
| Betreiber-Issues | #22 und #23 bleiben offen. |

**Ergebnis:** kein Startbeschluss und keine Freigabe. Offene Betreiber-Gates müssen separat von den zuständigen Personen entschieden und belegt werden.

## P0 – vor Pilotstart

### S31 · Betriebsfreigabe und sichere Ausgangslage

**S31.1 – Private Betriebs- und Gate-Checkliste (M)**

- Einen autorisierten internen Admin-Zugang und die tatsächlich vorgesehene Pilotumgebung bestätigen.
- Aktuelle Quellrevision, erfolgreiche CI für genau diese Revision sowie migrationsfähige Datenbank prüfen. Für den geprüften Checkout `981992e` waren Typprüfung, Build und 174 Vitest-Tests erfolgreich; der PostgreSQL-/Browser- und Restore-Lauf muss zusätzlich für die vorgesehene Revision erfolgreich sein.
- Vor Pilotstart Impressum, Datenschutzhinweise und den separaten Pilot-Rechtsstatus auf die tatsächlich geprüfte Fassung abstimmen. Diese Prüfungen sind Betreiberaufgaben, kein automatischer Rechtsnachweis.
- Öffentliche Registrierung, öffentliche Showcase-Seiten und öffentliche Beta-Verteilung gesperrt lassen.

**Abnahme:** Checkliste nennt Revision, Testnachweise, verantwortliche Rolle und Gate-Status, aber keine Zugangsdaten, echten Kontaktdaten oder anderen Secrets. Kein Start, solange eine benötigte Freigabe fehlt.

**S31.2 – Produktionsdaten, Sicherung und Aufbewahrung entscheiden (L)**

- Vor echten Anfragen/Kontaktdaten klären, welche Daten in der Pilotumgebung liegen, wer Zugriff hat und welche Aufbewahrungs-/Löschregeln gelten.
- Einen Betreiberplan für Sicherung und Wiederherstellung festlegen. Der vorhandene S29-Drill gilt ausdrücklich nur für synthetische Daten und ist kein Produktionsbackup.
- Falls diese Punkte nicht bestätigt sind, Pilot zunächst nur mit synthetischen Daten proben; keine echten personenbezogenen Pilotdaten einspielen.

**Abnahme:** dokumentierte, verantwortliche Entscheidung zu Umgebung, Sicherung/Wiederherstellung und Aufbewahrung. Es wird kein Produktionsbackup durch den Test- oder CI-Workflow behauptet.

### S32 · Manuelle Kandidaten- und Einwilligungsabläufe absichern

**S32.1 – Import- und Quellenprüfung (S)**

- Die Betreiber-Checkliste an den bestehenden JSON-Import anpassen: nur neutrale geschäftliche Angaben und öffentliche Quellen; Namen/URLs vor Import prüfen; Dubletten und fehlerhafte Belege behandeln.
- Grenzen aus [`docs/pilot.md`](pilot.md) übernehmen: höchstens 50 Einträge je Import, 200 insgesamt, nur die freigegebenen Pilotnischen. Quellen werden nicht automatisch abgerufen; Import löst keine Kontaktaufnahme aus.

**S32.2 – Einwilligung und Identitäts-/Standortprüfung (M)**

- Die Statusfolge `candidate → opted_in → approved → feedback → active` samt `withdrawn` als manuelle Operator-Schritte dokumentieren.
- Tatsächliche Einwilligung vor jeder entsprechenden Freigabe belegen; Firmennamen, Identität, Standort und freiwillige Teilnahme manuell prüfen.
- Betriebsprofile nur als aktiv zählen, wenn echte Profil-ID, passende Nische und Referenzbereitschaft vorliegen; technische Bildprüfung nicht mit Nachweis von Leistung oder Bildrechten verwechseln.

**Abnahme:** jede Freigabe hat nachvollziehbare, knappe Evidenz; ohne belegte Einwilligung oder nötige Rechtsfreigabe bleibt der Status gesperrt. Das System versendet keine Nachricht.

## P1 – belastbarer 14-Tage-Lauf

### S33 · Synthetische Abnahme des Pilotpfads ergänzen

**S33.1 – Übergänge und Metriken im isolierten Test (M)**

- Die bestehende S21–S30-Testkette prüfen und nur noch nicht abgedeckte Teile des positiven, vollständig synthetischen Pilotpfads ergänzen: Import, gültige Statusübergänge, Freigabe-Gates, passende Profilaktivierung, qualifizierte Anfragezuordnung, tatsächliches Angebot und Abschluss-Snapshot.
- Negative Fälle prüfen: fehlender Opt-in, falsche Nische/Region/Frist, unpassendes Profil, geänderte Rechtsfassung und ungültige Statusfolge dürfen keine Pilotfreigabe oder Metrik erzeugen.
- Bericht und Logs auf PII, Kandidatenidentitäten, Quell-URLs, Freitextbelege, Secrets und Rohdaten prüfen; nur dafür vorgesehene synthetische Fixtures verwenden.

**Abnahme:** `SPEZIELL_INTERNAL_TEST=1 npm run test:internal:docker` und CI laufen für den geprüften Commit grün; Testdokumentation trennt klar zwischen synthetischer Abnahme und realem Pilot. Keine Testdaten oder Dumps werden veröffentlicht.

### S34 · Laufbetrieb und Abweichungen (M)

- Eine tägliche manuelle Betreiber-Checkliste für Status, offene Aufgaben, Gate-Änderungen, Kandidatenbelege und Anfragen erstellen.
- Schlafmodus berücksichtigen: der Abgleich läuft bei aktivem Dienst stündlich, beim Start und bei Dashboard-Abruf; es gibt keine garantierte Hintergrundausführung. Fällige Arbeit nach Aufwachen im Dashboard prüfen.
- Pause, Abbruch und Eskalation bei gesperrtem Gate, unklarer Einwilligung, Identitäts-/Standortzweifel, Datenabweichung oder fehlendem Betriebsnachweis dokumentieren.
- Fortschritt anhand der unveränderten Tage- und Zielwerte in `src/pilot/plan.ts` lesen. Fehlende Ziele als verfehlt/offen melden, nicht durch Schätzungen ersetzen.

**Abnahme:** Operator kann den Pilot manuell starten, pausieren, fortsetzen und kontrolliert beenden; es entstehen keine automatischen Kontakt-, Zahlungs- oder Veröffentlichungsaktionen.

### S35 · Abschluss, Entscheidung und Datenbehandlung (M)

- Nach Tag 14 den gespeicherten Abschluss-Snapshot und die getrennten aktuellen Zählungen prüfen; Abweichungen und nicht erfüllte Ziele ausdrücklich festhalten.
- Eine begründete Entscheidung `continue`, `revise` oder `stop` mit knapper Evidenz dokumentieren.
- Vor jeder Weitergabe eines Exports die in [`docs/privacy-operator.md`](privacy-operator.md) beschriebenen Identitäts-, Umfangs-, Drittpersonen- und Sicherheitsprüfungen durchführen. Die vorhandene CLI ist kein vollständiger DSAR-Prozess und behauptet keine vollständige Löschung.
- Für nicht mehr benötigte Pilotdaten nur den geprüften Betreiberprozess nutzen; keine pauschale SQL-Löschung und kein Entfernen von Daten als Ersatz für eine Aufbewahrungsentscheidung.

**Abnahme:** Abschlussbericht enthält nur freigegebene aggregierte Pilotmetriken und Entscheidung; personenbezogene Rohdaten bleiben in autorisierten internen Abläufen.

## P2 – technische Pflege nach den Pilot-Blockern

### S36 · Dokumentation und Migrationsdrift

- [`SPRINTS.md`](../SPRINTS.md) als historische Liste kennzeichnen oder durch einen Link auf dieses Backlog ergänzen; der derzeitige Standtext widerspricht der aktuellen Test- und CI-Lage.
- Migrationstracking in `src/db/migrate.ts` um Inhaltsprüfsummen und einen Drift-Test für bereits angewandte Dateien erweitern.
- PDF-Eingaben und akzeptierte Metadaten in `src/studio/fileCheck.ts` dokumentieren und geeignete Negativtests ergänzen; PDFs werden derzeit nach Präfixprüfung gespeichert, JPEGs dagegen tatsächlich dekodiert und neu kodiert.

**Abnahme:** Dokumentation spiegelt den aktuellen Stand; Änderungen bereits angewandter Migrationen werden erkannt; Upload-Vertrag und Tests beschreiben das tatsächliche Verhalten.

## Explizit außerhalb dieses Backlogs

Öffentlicher Signup, öffentliche Showcase-Freigabe, Checkout/Kreditkauf, E-Mail-Bestätigung, Passwort-Reset, automatische Kandidatenansprache, bezahlter Scheduler, öffentlicher Android-Release und ein behaupteter Produktions-Disaster-Recovery-Nachweis. Diese Themen benötigen eigene Produkt-, Betreiber- und gegebenenfalls Rechtsentscheidungen.

## Relevante vorhandene Grundlagen

- [`docs/pilot.md`](pilot.md) – 14-Tage-Ablauf, Grenzen und manuelle Freigaben
- [`docs/pilot-evidence.md`](pilot-evidence.md) – Messregeln und Snapshot-Grenzen
- [`docs/internal-test.md`](internal-test.md) – isolierte synthetische Testkette
- [`docs/backup-restore-drill.md`](backup-restore-drill.md) – synthetischer Restore-Nachweis und Produktionsgrenzen
- [`docs/specialist-readiness.md`](specialist-readiness.md) – Referenzen und Profilbereitschaft
- [`docs/privacy-operator.md`](privacy-operator.md) – begrenzter Datenschutz-Operatorprozess
