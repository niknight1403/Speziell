# Privater Datenschutz-Operator: begrenzter technischer Unterstützungsprozess

**Kein vollständiger DSAR-Automatismus, keine Rechtsberatung, keine bestätigte DSGVO-Konformität.**
Die CLI ist nur für einen hierfür autorisierten Betreiber mit sicherem Datenbankzugang und geprüfter Identität der anfragenden Person gedacht. Sie ist kein öffentlicher/API-Endpunkt. Keine Test- oder Supportdaten an Dritte senden. Keine Produktionsdatenbank für Tests benutzen.

## Ablauf bei Betroffenenanfragen

1. Anfrage im geschützten internen Vorgang erfassen; betroffene Person mit geeigneten verhältnismäßigen Mitteln identifizieren, Anfrageumfang, Datum und Frist nach Art. 12 DSGVO prüfen. Eine Ticket-Referenz ist **nur** ein Beleg, keine automatische Identitätsprüfung. Keine Identitätsdokumente oder persönlichen Kontaktdaten in Befehle, GitHub, CI oder diese CLI eingeben.
2. Tatsächlich betroffenes Konto anhand autorisierter interner Informationen eindeutig der UUID zuordnen. Kein Zugriff auf beliebige andere Konten. Bei nicht registrierten Personen, öffentlich recherchierten Pilotkandidaten ohne sichere Kontoverknüpfung oder unklarem Bezug separat gezielt bearbeiten; diese CLI automatisiert sie nicht.
3. Build und Verbindung nur auf einem geeigneten privaten Computer vorbereiten. DATABASE_URL sicher über vorhandene autorisierte Secret-Verwaltung beziehen; keine URL, Secrets oder Rohdaten ausgeben.

Die folgenden Befehle führen die **Bestandsprüfung standardmäßig nur lesend** aus:

```bash
npm run build
npm run privacy -- inventory --user-id <UUID>
npm run privacy -- export --user-id <UUID>
npm run privacy -- erase-unused --user-id <UUID>
npm run privacy -- retention --before YYYY-MM-DD
```

Inventory gibt ausschließlich Rolle und Referenz-/Blockerzahlen zurück, keine E-Mail oder Inhalte. Retention zählt Bestände vor explizit gewähltem Stichtag (UTC, Mitternacht), auch technisch verwaiste Uploads. Alter eines Kontos ist keine Inaktivitätsmessung. Es gibt keine festgelegte gesetzliche Frist oder automatische Löschung. Die bestehende Wartung schließt Anfragen ggf. nur als CANCELED, löscht sie nicht.

### Auskunft / Review-Export

Nach verifizierter Identität und dokumentiertem Vorgang einen **neuen privaten lokalen Ordner außerhalb des Repositories** vorbereiten (z. B. einen zufällig benannten Ordner mit Modus 0700, nicht synchronisieren/teilen). Die CLI akzeptiert einen absoluten, nicht vorhandenen Dateipfad, prüft Ordnerbesitz und Zugriffsrechte, erstellt atomar eine neue Datei mit Modus 0600 und überschreibt weder vorhandene Dateien noch Symlinks.

```bash
npm run privacy -- export --user-id <UUID> --execute --confirm-user <DIESELBE-UUID> \
  --verified-request <INTERNE-TICKET-ID> --output /absoluter/privater/ordner/review.json
```

Der JSON-Entwurf enthält ausdrücklich ausgewählte eigene Kontodaten und vorhandene Profil-/Referenz-/Anfragen-/Angebots-/Status-/Freigabe-/Abrechnungsdaten sowie Metadaten eigener Medien/zugehöriger Nachrichten und ggf. verknüpfter Pilotdaten. Er enthält **keine Passwort-Hashes, Zugriffstokens, fremden Nachrichtenkörper, Rohzahlungsereignisse oder Bild-/PDF-Dateiinhalte**. Kontaktdaten aus selbst eingegebenen Anfragen und eigene freie Texte können trotzdem Drittdaten enthalten. Mehr als 10.000 Zeilen je Abschnitt lösen einen manuellen Batch-Prüfblocker aus, keine stille Kürzung.

Der aktuelle, interne JSON-Vertrag wird lokal gegen Implementierungstests geprüft:

**JSON-Umschlagfelder (exakter Vertrag)**

```text
format accountId generatedAt reviewRequired scope omitted inventory records
```

**JSON-Abschnittsschlüssel (exakte `records`-Keys)**

```text
account specialistProfile specialties favorites submittedReviews wishes wishResponses ownPieces ownPieceRequests portfolio reviews tags travel proofs subscriptions ownInquiryCraftOrigins ownInquiries ownMessageReadMarkers contactConsentRecords ownInquiryDetails involvedOfferRecords involvedInquiryStatusHistory ownSentMessages involvedIncomingMessageMetadata ownMediaMetadata relatedControlFollowupMetadata ownControlFollowups ownControlWork ownControlServiceRuns ownControlWorkEvents ownUnikateAudit ownUnikateReports ownUnikateSellerProfile ownUnikateFavorites ownUnikateInquiries involvedUnikateInquiryMetadata ownUnikateDrafts ownUnikateMedia ownUnikateCreateReceipts ownCraftModeration ownCraftFavorites ownCraftCollections ownCraftCards ownShowcaseProjects customerProjectConsent testCheckouts ownCredits ownLeadUnlocks ownPaymentEventMetadata ownProjectBoosts ownLinkedPilotCandidate ownPilotOperatorMetadata ownPilotInquiryLinkMetadata ownPilotAttestationMetadata
```

**Exportierte `omitted`-Liste**

- Passwort-Hash, Tokens und technische Geheimnisse
- Nachrichteninhalte anderer Sender (manuelle Relevanz-/Drittrechte-Prüfung erforderlich)
- Dateiinhalte (nur eigene Metadaten: gezielte sichere Kopien nach Prüfung)
- Hosting-/Proxy-/Support-Logs, Sicherungen und externe Empfänger
- Öffentlich recherchierte Pilotdaten ohne eindeutige Kontoverknüpfung, weitere Fälle zur manuellen Prüfung

Vor jeder Weitergabe ist eine verantwortliche Person verpflichtet, die Vollständigkeit des Entwurfs, ggf. relevante empfangene Nachrichten und zugehörige Datei-/Foto-/PDF-Inhalte, Drittpersonenrechte, gesetzliche Ausnahmen, Logs/Sicherungen, externe Empfänger und nicht eindeutig verknüpfte Kandidaten-/Supportdaten gezielt zu prüfen. Auskunft und Datenübertragbarkeit können unterschiedliche Umfänge haben. Kein direkter Versand durch die CLI. Erst die geprüfte, erforderlichenfalls redigierte Kopie über einen sicheren verifizierten Kanal freigeben. Temporäre lokale Entwürfe anschließend entsprechend geprüfter interner Regel entfernen; Ticketabschluss dokumentieren.

### Löschung / Einschränkung

Eine Löschanfrage darf nicht pauschal als erfüllt bezeichnet werden. Art. 17/18 DSGVO und konkrete Aufbewahrungs-/Nachweis-/Vertrags-/Rechtsanspruchspflichten prüfen. Ermittlung allein, CANCELED, Ablauf des 14-Tage-Piloten, Widerruf von Projektfreigaben oder ein Zugriffsproblem sind keine vollständige Löschung.

Die CLI erlaubt ausschließlich die Löschung **einer ungenutzten Nicht-ADMIN-Kontozeile**: keinerlei Fachbetriebsprofil, Kundenanfrage, gesendete Nachricht, eigene Medien, Pilot-Audit/-Zuordnung/-Attestation. Sie verweigert bereits bei einem einzigen Bezug oder ADMIN-Rolle. Damit werden verknüpfte Auftrags-, Kredit-, Abrechnungs-, Projekt-/Nachweis- und andere relevante Datensätze nicht automatisch kaskadiert. Auch unbekannte neue Fremdschlüssel zum Benutzerkonto blockieren die Löschung bis zur erneuten Schema-Prüfung. Die Datenbanktransaktion prüft den Zustand erneut und bricht bei Änderung ab. Keine Ausführung während paralleler Schema-Migrationen; nach jeder Schemaänderung den Umfang erneut prüfen. Bei jedem komplexen Fall muss der Betreiber nach bestätigter Identität und geprüften Pflichten einen separaten gezielten Bearbeitungsweg definieren (Löschung, Berichtigung, Einschränkung, ggf. erforderliche Erhaltung konkreter Nachweise, getrennte sichere Zuordnung); keine pauschalen SQL-Befehle, keine automatische Freigabe.

Nur nach bestätigter Identität, geprüftem Einzelfall und ausdrücklicher Freigabe der tatsächlich **ungenutzten Kontozeile**:

```bash
npm run privacy -- erase-unused --user-id <UUID> --execute --confirm-user <DIESELBE-UUID> \
  --verified-request <INTERNE-TICKET-ID> --confirm-erase ERASE-UNUSED --policy-reviewed
```

Die Antwort meldet accountRowDeleted, aber ausdrücklich completeErasure=false. Technische Logs, Sicherungen, externe Daten, Support- und rechtliche Nachweise bleiben separat zu prüfen. Ohne bestätigte Lösch-/Aufbewahrungspolitik nicht ausführen. Die CLI erstellt keine Freigaben, sendet keine Nachrichten und führt keine Zahlungen aus.

## Rechtsinformationen und neue Registrierung

Neue öffentliche Registrierungen werden serverseitig und auf der Web-Oberfläche gesperrt, solange Impressum oder Datenschutzhinweise nicht konkret freigegeben und vollständig konfiguriert sind **oder** die separate Betreiberentscheidung PUBLIC_SIGNUP_APPROVED nicht exakt true ist. Letztere ist standardmäßig AUS und darf erst nach Prüfung tatsächlicher gewerbe-/steuer-/rechtlicher Voraussetzungen (z. B. erforderlicher Gewerbeanmeldung) und ausdrücklicher Startfreigabe gesetzt werden. Rechtstexte allein starten kein öffentliches Geschäft. Bestehende Konten einschließlich ADMIN können sich weiter anmelden; der bestehende Rollen-/Token-/API-Schutz bleibt unverändert. Kein automatischer öffentlicher Admin-Ersatz, keine Datenmigration oder Löschung von Altaccounts. Falls noch kein autorisierter ADMIN vorhanden ist, muss der Betreiber den sicheren internen Zugang separat nach geklärter Identität bereitstellen. Nur bei allen drei Freigaben (Impressum, Datenschutz, separater öffentlicher Start) sind neue Registrierungen möglich. Die separate Pilot-Rechtstext-/Admin-Freigabe bleibt erforderlich.

Rechtsprüfung: [DSGVO Art. 12–22, 30, 32](https://eur-lex.europa.eu/legal-content/DE/TXT/?uri=CELEX%3A32016R0679), [Speziell Rechtsinformations-Konfiguration](legal-review.md). Hosting-/DPA-/Aufbewahrungsdaten, tatsächlicher Rechtekontakt, Verfahren und Verantwortlichkeiten müssen vom Betreiber bestätigt werden. Die CLI beweist diese Prozesse nicht und ist keine Zusicherung einer Aufbewahrungsdauer.
