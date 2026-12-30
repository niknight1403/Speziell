# Speziell Evolution – S42–S141

Diese private Roadmap setzt die bereits dokumentierten S32–S41, M01–M05 und I01–I05 fort. Sie zählt keine davon erneut. Der Umfang bleibt beim existierenden Speziell-Produkt: private interne Nutzung, synthetische Testdaten, lokaler €0-Test, keine Deployment-, Hosting-, Rechts-, Betreiber-, Preis- oder Veröffentlichungsentscheidung. Keine neuen Provider, bezahlten Dienste, echten Pilotdaten, echten externen Nachrichten, Zahlungsabläufe oder öffentlichen Freigaben. Issue-Gates #22 und #23 bleiben Betreiberentscheidungen und sind nicht Teil dieser Roadmap.

Jeder Sprint ist sequenziell. Der jeweilige Abnahmepunkt verlangt ausführbaren Code und einen passenden Test, nicht bloß Dokumentation. Ein Sprint gilt nur mit tatsächlich ausgeführten, passenden grünen Tests als erledigt. Bei einer fehlenden Voraussetzung wird dieser Sprint als BLOCKIERT festgehalten; abhängige spätere Ziele werden nicht vorgezogen. Die Tabelle ist ein Plan und keine Behauptung, dass die späteren Sprints umgesetzt wurden.

## S42–S51 · Migrationen und Startinvarianten

| Sprint | Ziel | Abnahme (ausführbarer Nachweis) |
|---|---|---|
| S42 | Änderungen an angewandten SQL-Migrationen erkennen | Migrationstracking speichert SHA-256 der exakten Quelldatei; erneut ausgeführte Migrationen sind idempotent; Abweichung einer angewandten Datei und fehlende angewandte Datei werden vor neuen Migrationen fail-closed abgelehnt. Unit-Negativtests und echter isolierter PostgreSQL-Test vergleichen jeden gespeicherten Digest mit der Datei. Legacy-Einträge ohne Digest werden als einmalige, ausdrücklich dokumentierte Baseline behandelt. |
| S43 | Startkonfiguration deterministisch validieren | Tabelle zulässiger und sicherheitskritischer Konfiguration; Unit-Tests decken fehlende, ungültige und widersprüchliche Werte ab; Fehler enthalten weder Secret-Werte noch vollständige DSNs. Bestehender Produktionsstandard bleibt unverändert. |
| S44 | Bereitschaftsstatus ohne Secret-Lecks absichern | Tests für `/health/ready` belegen Statuscode/-schema bei erreichbarer und unerreichbarer Datenbank; Antwort und Logs enthalten keine DSN-, Token- oder Auth-Secret-Fragmente. |
| S45 | Transaktionsgrenzen des DB-Helpers regressionsfest machen | Fake-Executor-Tests zeigen exakt BEGIN/COMMIT, Rollback bei Fehler und Erhalt des ursprünglichen Fehlers bei Rollbackfehler; Client wird in allen Fällen freigegeben. |
| S46 | Migrationstracking gegen parallele Aufrufe prüfen | Zwei reale isolierte Prozesse starten konkurrierend; Advisory Lock verhindert doppelte Ausführung, jede Datei wird genau einmal vermerkt, Struktur bleibt vollständig. Nur die interne Wegwerf-DB ist zulässig. |
| S47 | Schema- und Constraint-Inventar driftfest prüfen | Tests vergleichen tatsächlich geladene Tabellen/Constraints mit einer aus Migrationen erzeugten Referenz; unerwartete oder fehlende benannte Invarianten lösen Fehler aus, ohne produktive Daten zu verändern. |
| S48 | Datenbankfehlercodes an API-Grenzen vereinheitlichen | Unit-/Route-Tests zeigen, dass ausgewählte Constraint- und Verbindungsfehler nur stabile begrenzte Fehler liefern; SQL, Stack und Parameter fehlen in Antwort und Log. |
| S49 | Sequenz- und UUID-Referenzen nach Restore absichern | Synthetischer Restore-Test erzeugt anschließend neue Datensätze und prüft eindeutige IDs, FKs und Sequenzfortschritt ohne Konflikt oder manuelle Löschung. |
| S50 | Migrationsreihenfolge und Dateinamen validieren | Isolierter Test lehnt doppelte/unsortierte oder ungültig benannte Migrationseinträge ab und verifiziert deterministische Sortierung der vorhandenen Dateien. |
| S51 | Deploymentfreie DB-Vorabprüfung bereitstellen | Read-only Prüffunktion meldet nur Schema-/Migrationsstatus, führt keine Migration aus und enthält keine DSN; Tests beweisen keine DDL-/DML-Schreiboperation. Kein neues Deployment-Skript. |

## S52–S61 · Anmeldung, Sitzung und Rollen

| Sprint | Ziel | Abnahme (ausführbarer Nachweis) |
|---|---|---|
| S52 | Bearer-Token-Parsing auf Grenzfälle testen | Tests für fehlenden, mehrfachen, abgeschnittenen, übergroßen und falsch formatierten Header zeigen konsistente 401/400-Antworten ohne Token-Echo. |
| S53 | Signatur- und Ablaufprüfungen eigenschaftsbasiert ergänzen | Synthetische Tokens mit geänderten Claims, Signatur, Ablauf und Zukunftszeit werden abgelehnt; gültiger Token bleibt rückwärtskompatibel. |
| S54 | Widerrufene Sitzungen in allen authentifizierten Pfaden blockieren | Route-Matrix testet API- und Studio-Endpunkte nach tatsächlichem Widerruf; kein mutierender Handler wird erreicht. |
| S55 | Session-Hardening gegen Parallelität testen | Reale DB-Transaktion widerruft während eines parallel geschützten Zugriffs; der festgelegte Lock-/Recheck-Pfad verhindert stale Erfolg. |
| S56 | Rollenmatrix für Endpunkte maschinenlesbar festhalten | Tests erzeugen aus der bestehenden Route-Matrix anonyme/CUSTOMER/SPECIALIST/ADMIN-Fälle; unbekannte Route oder Rollenabweichung bricht ab. |
| S57 | Login-Drosselung speicherbegrenzt nachweisen | Kontrollierte Uhr-Tests zeigen Ablauf/Verdrängung übergroßer Schlüsselbestände und korrekte Isolation von synthetischen IP-/E-Mail-Schlüsseln. |
| S58 | Account-Identifier-Normalisierung konsistent prüfen | Anmeldung und Registrierung nutzen identische Normalisierung; Tests für Unicode, Leerzeichen und Groß-/Kleinschreibung belegen Duplikatschutz ohne Rückgabe fremder Kontodaten. |
| S59 | Passwortfehlerantworten nicht unterscheidbar machen | Tests vergleichen unbekanntes Konto, falsches Passwort und gesperrte Registrierung hinsichtlich Status, Fehlerform und Kontozahl. |
| S60 | Sensible Auth-Header aus Logs und Fehlern ausschließen | Capture-Logger-Tests senden synthetische Authorization-/Cookie-Werte und beweisen, dass Rohwerte nicht protokolliert werden. |
| S61 | Auth-Routen im Browser mit tastaturbasierter Bedienung prüfen | Browser-Test meldet Anmeldung, Fehler, Abmeldung und Fokusreihenfolge; kein Token im DOM, URL oder dauerhaftem lokalen Speicher. |

## S62–S71 · Datenschutz und Datenintegrität

| Sprint | Ziel | Abnahme (ausführbarer Nachweis) |
|---|---|---|
| S62 | Datenschutzexport tabellenweise auf Eigentumsgrenzen prüfen | Synthetischer Zwei-Konten-Test zeigt ausschließlich eigene Inhalte und erlaubte Beteiligungsmetadaten; Passworthashes, Tokens, fremde Nachrichtenkörper und Medienbytes fehlen. |
| S63 | Export-Snapshot konsistent lesen | Parallele synthetische Änderung während Export beweist einen konsistenten Snapshot oder klaren Konflikt; kein stiller Mischzustand. |
| S64 | Retention-Inventar auf neu eingeführte FK-Tabellen prüfen | Schema-Test erkennt unbekannte Benutzer-FKs und blockiert die ungenutzte Konto-Löschung bis zur expliziten Prüfung; keine pauschale Kaskade. |
| S65 | Atomare sichere Exportdatei weiter regressionsfest machen | Tests verweigern vorhandene Datei, Symlink, fremden Ordner und unsichere Modi; erfolgreiche Datei ist neu, atomar, Modus 0600 und enthält synthetische Daten. |
| S66 | Lösch- und Widerrufsfolgen je Datenmodell dokumentieren und testen | Für bestehende Favoriten, Medien, Kontakte, Aufgaben und Unikate gelten tatsächliche FK-/Trigger-Tests; Historie bleibt nur gemäß vorhandener minimaler Regeln erhalten. |
| S67 | Idempotenz-Keys gegen Wiederverwendung mit anderem Inhalt schützen | Gleicher Key/gleicher normalisierter Request replayt; gleicher Key/abweichender Request liefert Konflikt. Paralleltest verwendet synthetische IDs. |
| S68 | UTC-Zeitstempel und Microsecond-Cursor vereinheitlichen | Grenztests über gleiche Millisekunden mit unterschiedlichen Mikrosekunden und UUIDs beweisen stabile Sortierung und keine Doppeleinträge. |
| S69 | Eingabe-/Ausgabegrenzen gegen Unicode-Steuerzeichen testen | Validierung lehnt gefährliche Steuer-/Bidirektionalzeichen oder normalisiert nur ausdrücklich definierte Felder; sichere Anzeige bleibt Text, kein HTML. |
| S70 | Private Cache-Richtlinie für personenbezogene API-Antworten prüfen | Route-Matrix belegt `private, no-store` für Auth-, Kontakt-, Studio- und Exportdaten und geeignete öffentliche statische Ressourcen getrennt. |
| S71 | Datenschutz-Dokumentation gegen implementierte Exportfelder prüfen | Synthetischer Test vergleicht dokumentierte Kategorien mit dem Export-Schema und bricht bei undokumentiertem Feld oder behauptetem Ausschlussfehler ab. |

## S72–S81 · API- und Eingabegrenzen

| Sprint | Ziel | Abnahme (ausführbarer Nachweis) |
|---|---|---|
| S72 | Maximale JSON-Anfragegröße pro sensibler Route festlegen | Fastify-Tests belegen frühe Ablehnung übergroßer Bodies, normale bestehende Requests funktionieren, Antwort enthält keinen Payload-Ausschnitt. |
| S73 | Datei-Upload-Header und tatsächliche Bytes gegeneinander prüfen | Synthetische Uploadtests weisen MIME-/Endungsspoofing und abweichende Längen zurück, bevor dauerhafte Medienreferenzen entstehen. |
| S74 | Content-Disposition für private Downloads absichern | Tests belegen festes, bereinigtes Dateinamenschema, keine CR/LF-Injektion und korrekte No-store-Header. |
| S75 | CORS- und Origin-Grenzen regressionsfest machen | Tests mit synthetischen Fremd-Origin-/Preflight-Anfragen belegen aktuelle geschlossene Same-origin-Regel; keine neue erlaubte Origin. |
| S76 | CSRF-relevante Browseraktionen systematisch inventarisieren | Route-Tests weisen für Cookie-authentifizierte mutierende Aktionen die vorhandenen Schutzmechanismen nach; wo Token-Auth die Grenze ist, dokumentiert der Test sie ausdrücklich. |
| S77 | Fehlercodes statt roher DB-Fehler an allen Studio-Routen erzwingen | Inject-Tests mit synthetischem SQL-Fehler sehen nur begrenzte Codes; Logs enthalten keinen SQL-Text oder bind-Parameter. |
| S78 | Pagination-Grenzen aller Listen einheitlich erzwingen | Grenztests für negative, übergroße und nichtnumerische Limits beweisen Höchstgrenze und stabile leere Antworten. |
| S79 | Cursor-Manipulationen fail-closed behandeln | Tests verändern Filterbindung, Signatur/Format und UUID; ungültige Cursor liefern keinen ungebundenen Offset-Fallback. |
| S80 | SQL-Filter-Literalität bei Suchbegriffen schützen | Integrationstest mit `%`, `_`, Quotes und Unicode bestätigt wörtliche Suche, begrenzte Ergebnisse und keine Query-Formänderung. |
| S81 | API-Verträge auf unerwartete Felder schließen | Schema-Tests weisen zusätzliche sicherheitsrelevante Eingabefelder ab oder ignorieren sie gemäß dokumentiertem Vertrag; Mass-Assignment ist ausgeschlossen. |

## S82–S91 · Medien, Meisterstücke und Unikate

| Sprint | Ziel | Abnahme (ausführbarer Nachweis) |
|---|---|---|
| S82 | Tatsächliche Bildvalidierung für beschädigte JPEGs härten | Fuzz-/Grenzfixtures für abgeschnittene Marker, übergroße Dimensionen und ungültige Bytes werden abgelehnt; gültiges synthetisches Bild dekodiert und neu kodiert. |
| S83 | PDF-Uploadvertrag auf Inhaltsprüfung präzisieren | Synthetische PDF-Fixtures mit gültigem und gefälschtem Präfix prüfen tatsächliches Verhalten; Beschränkung und fehlende Malware-/Inhaltsgarantie werden sichtbar dokumentiert. |
| S84 | Medienmetadatenentfernung über Orientierungen testen | Synthetische JPEGs mit EXIF-Orientierung/GPS werden ohne GPS veröffentlicht; dekodierte Orientierung bleibt nachvollziehbar. |
| S85 | Videodauer-/Codecfehler und Prozessabbruch testen | Isolierte lokale FFmpeg-Probe oder vorhandener Validator bei fehlendem Codec/Timeout/Abbruch räumt temporäre Dateien auf und erzeugt keinen sichtbaren Medieneintrag. |
| S86 | Medienzugriff an exakte Freigaberevision binden | Reale DB-Tests mit parallelem Entzug/Edit blockieren veraltete GET/HEAD und senden keine Bytes nach Sperre. |
| S87 | Eigentümerfremde Medienänderungen durch DB-Constraints absichern | Zwei synthetische Nutzer plus direkte DB-Versuche belegen Composite-FKs/Trigger und unveränderte Datensätze bei Ablehnung. |
| S88 | Galerien und Sammlungen gegen verwaiste Mitglieder testen | Edit, Delete, Review-Revoke und Restore erhalten keine versteckten Mitglieder; bestehende Medien-Löschregeln bleiben genau eingehalten. |
| S89 | Favoriten und Inspiration ohne Wiederauferstehung prüfen | Nach Moderationsentzug, Revision und Löschung liefern API, UI und Restore keine alte Favoriten-/Inspiration-Freigabe. |
| S90 | Unikate-Katalogfilter nach Grenzwerten und Revisionswechsel prüfen | Echte SQL-/Browser-Tests verifizieren genehmigte aktuelle Revision, Preis-/Verfügbarkeitsfilter und ungültige Cursor. |
| S91 | Medien- und Moderationszustände in Accessibility-Statusmeldungen abbilden | Browser-/Accessibility-Test zeigt Upload-, Review-, Fehler- und Widerrufsstatus programmatisch erfassbar, ohne nur Farbe oder Animation. |

## S92–S101 · Studio und interne Arbeitsabläufe

| Sprint | Ziel | Abnahme (ausführbarer Nachweis) |
|---|---|---|
| S92 | Studio-Admin-Navigation gegen Rollen- und Direktzugriff testen | Echte Browser- und API-Tests belegen ADMIN-only Screens, Deep-link-403 und keine nicht-administrativen Count-Leaks. |
| S93 | Control-Center-Metriken semantisch und fehlersicher darstellen | Tatsächlicher DB-Ausfall führt zu klarer nicht-fabrizierter Fehlermeldung, kein alter Erfolgssnapshot wird als aktuell angezeigt. |
| S94 | Capability-Registry-Zustände vollständig und nicht irreführend abbilden | Tests verifizieren lokal verfügbar, nicht eingerichtet, blockiert und ungeprüft ohne Provideraufruf oder ausgedachte Fähigkeit. |
| S95 | Aufgaben-Queue bei doppelter und paralleler Studio-Aktion prüfen | Zwei reale Admin-Sitzungen belegen Idempotenz, Owner-Scope, genaue Revision und kein Duplikat/Statussprung. |
| S96 | Quellenwiderruf für alle internen Entwurfszustände synchronisieren | PostgreSQL-Tests ändern/entziehen jede unterstützte Quellart während Prepare/Review; Ergebnis und Entwurf werden fail-closed invalidiert. |
| S97 | Folgeentwurf-Workflow gegen veraltete Angebotsrevision absichern | Reale qualifizierte synthetische Anfrage mit Preis-/Statuswechsel sperrt alten Draft; keine Angebots- oder Kontaktänderung. |
| S98 | Wirtschaftsszenario auf Cent-Arithmetik und Eingabeüberläufe prüfen | Randfalltests belegen ganzzahlige Cent-/Minutenrechnung, Maximalwerte und Warnungen; keine Umsatzzahl außer realen lokalen Datensätzen. |
| S99 | Studio-Formulare bei Netzwerkfehlern nachvollziehbar machen | Browser-Tests mit tatsächlichem Loopback-Abbruch zeigen Fehler, Retry nur explizit, keine doppelte Mutation und fokussierbaren Status. |
| S100 | Admin-Audit-Ansicht datensparsam und paginiert machen | Synthetische Historie beweist Rollen-/Eigentumsisolation, begrenzte Seite und Ausschluss von Kontaktdaten, freien Texten und Geheimnissen. |
| S101 | Interne Workflow-Aktionen mit Stop/Pause zuverlässig beenden | Paralleltest pausiert/stoppt echte synthetische Arbeit; spätere Wiederholung kann keinen gestoppten Entwurf reaktivieren. |

## S102–S111 · Web, Mobile und Accessibility

| Sprint | Ziel | Abnahme (ausführbarer Nachweis) |
|---|---|---|
| S102 | Fokusreihenfolge über Login, App und Studio prüfen | Browser-Tastaturtest folgt sichtbarer DOM-/Fokusreihenfolge, kein Fokusverlust nach Navigation oder Modal-Schluss. |
| S103 | Kontrast und Statusfarben auf bestehenden UI-Zuständen messen | Automatisierter Kontrasttest für vorhandene zentrale Seiten; Abweichung erzeugt konkrete betroffene Selektoren statt Pauschalpass. |
| S104 | 200%-Textzoom ohne Verlust zentraler Aktionen prüfen | Browser-Reflow bei 320, 390 und 844 Pixeln plus Zoom zeigt keine abgeschnittenen Formulare/Bedienaktionen. |
| S105 | Screenreader-Namen für Icon-/Bildaktionen vervollständigen | Accessibility-Tree-Test weist sprechende Namen, Rollen und Zustände für vorhandene Kernaktionen nach. |
| S106 | Validierungsfehler mit Feld und Fokus verbinden | Browser-Tests für mehrere Felder verknüpfen Fehlermeldung programmatisch und bewegen Fokus in den fehlerhaften Zustand. |
| S107 | Reduced-motion respektieren | Browser emuliert `prefers-reduced-motion`; Bewegung wird reduziert ohne Fortschritts- oder Statusverlust. |
| S108 | Android-WebView-Touchziele und Querformat prüfen | Bestehende lokale Kandidatenautomation prüft Kernnavigation, mindestens fest definierte Touchzielgröße und Querformat; kein physisches Gerät behauptet. |
| S109 | Offline-/Wiederverbindung für nicht mutierende Ansichten prüfen | Loopback-Netzwerkblock zeigt expliziten Offlinezustand; Verbindung liefert aktuelle Daten statt still veralteter Anzeige. |
| S110 | Datei-Auswahl und Abbruch auf Android regressionsfest halten | Isolierte echte System-Dateiauswahl-Fixture prüft Abbruch, Oversize und gültigen synthetischen Dateiablauf ohne Produktionsserver. |
| S111 | UI-Sprache und Datums-/Geldformat an vorhandene Locale koppeln | Deterministische Tests für vorhandene deutsche Formate und UTC-Daten; keine erfundenen Wechselkurse oder Preisinterpretation. |

## S112–S121 · Testsystem und synthetische End-to-End-Abnahme

| Sprint | Ziel | Abnahme (ausführbarer Nachweis) |
|---|---|---|
| S112 | Tests mit unnötigen Echtzeit-Wartefenstern entflattern | Betroffene Tests nutzen kontrollierte Uhr/Condition-Waits; wiederholter lokaler Lauf zeigt stabile Grenzbedingungen, keine sleep-basierte Erfolgserwartung. |
| S113 | E2E-Fixtures eindeutiger pro Prozess isolieren | Parallele synthetische E2E-Läufe verwenden getrennte zufällige DBs/Schemas/Ports und entfernen ausschließlich eigene Markerressourcen. |
| S114 | E2E-Ausgaben auf sensible Inhalte scannen | Testbericht und Fehlerpfade werden mit Canary-Strings für Passwörter, DSN und synthetische Kontakte geprüft; nur sichere Fehlercodes bleiben. |
| S115 | Netzwerk-Whitelist der internen Tests aktiv verifizieren | Instrumentierter Browser/Node-Test bricht bei jedem Nicht-Loopback-Ziel ab; bestehende isolierte Suite bleibt ohne externe Calls. |
| S116 | Fixture-Generatoren reproduzierbar und nicht kollidierend machen | Gleicher Seed ergibt identische neutrale Fixturebytes; verschiedene IDs bleiben nicht überläappend; keine realen Namen/Adressen. |
| S117 | Admin-/Owner-/Customer-E2E-Szenario als isolierte Komposition prüfen | Echte Loopback-App, PostgreSQL und Browser testen den bestehenden Rollenfluss und bleiben bei allen öffentlichen/legal/payment/contact Gates geschlossen. |
| S118 | Fehlerhafte Testbereinigung als BLOCKER sichtbar machen | Injizierter Cleanup-Fehler führt zu nicht-grünem Teststatus mit eigener Markerkennung; keine pauschale Container-/Schema-Löschung. |
| S119 | Android-Proof auf exakt gebautes Artefakt binden | Lokaler Candidate-Test vergleicht Paket, Version, APK-Digest und Testmanifest; keine Verteilung oder Installation außerhalb des Wegwerf-Gasts. |
| S120 | Browser- und native Candidate-Gates klar trennen | Testbericht zählt nur tatsächlich ausgeführte Browser-/PG- und Android-Schritte; ausgelassene Gates erscheinen offen, nie als Erfolg. |
| S121 | Vollständigen internen Testlauf als reproduzierbaren Bericht zusammenfassen | Synthetischer Lauf erzeugt lokale maschinenlesbare Zusammenfassung mit Revision, Teststatus und Tabellenzahlen, ohne Rohdaten, Zugangsdaten oder Archiv. |

## S122–S131 · Restore, Datenbank- und Betriebsrobustheit

| Sprint | Ziel | Abnahme (ausführbarer Nachweis) |
|---|---|---|
| S122 | Restore auf fehlende/zusätzliche Relationen fail-closed prüfen | Isolierte Quelle/Ziel-DB mit absichtlicher Schemaabweichung wird vor Datenvergleich als Fehler erkannt. |
| S123 | Restore auf Trigger-/View-/Constraint-Drift prüfen | Synthetischer Restore-Vergleich weist jede konkrete Abweichung aus und akzeptiert nur die bereits explizit dokumentierte PostgreSQL-Deparse-Normalisierung. |
| S124 | Backup-/Restore-Hash-Manipulation erneut negativ testen | Geändertes Archivbyte, falscher Digest und falsches Ziel werden ohne Überschreiben vorhandener DB-Daten abgelehnt. |
| S125 | Archiv-/Tempdatei-Berechtigungen prüfen | Lokaler Drill weist 0700-Verzeichnis, 0600-Datei und bestätigte Entfernung des exakt eigenen temporären Verzeichnisses nach. |
| S126 | Restore-Postflight mit tatsächlichen App-Readiness-Checks ergänzen | Restaurierter Loopback-Server besteht minimale Lese-/Rollen-/No-store-Checks; kein echter DB-Endpunkt wird verwendet. |
| S127 | Restore-Postflight für Medienbytes und Metadaten erweitern | Synthetische JPEG-Bytes/Digest stimmen; Testdateien enthalten keine EXIF-GPS-Canaries und kein Medieninhalt geht in Logs. |
| S128 | Pool-Timeouts und ausstehende Requests testen | Kontrollierter DB-Stall belegt Timeout, sichere Fehlerantwort und erfolgreiche anschließende Wiederherstellung ohne hängende Client-Leaks. |
| S129 | Health-/Readiness-Abgrenzung bei DB-Ausfall testen | Health und Readiness unterscheiden dokumentiert Prozesslebendigkeit und nutzbare Datenbank; keine Zugangsdaten erscheinen. |
| S130 | Wartungsjobs gegen parallele Webaktionen serialisieren | Zwei isolierte Prozesse und Test-Uhr belegen Locking/idempotente Zustandsübergänge; bestehende Daten bleiben unangetastet. |
| S131 | Datenbank-Indizes anhand der realen Querypläne prüfen | Synthetischer Datensatz und `EXPLAIN` bestätigen gezielte vorhandene Indexnutzung; keine unbelegte Performancegarantie oder Produktionsmessung. |

## S132–S141 · Dokumentation und Abschlussqualität

| Sprint | Ziel | Abnahme (ausführbarer Nachweis) |
|---|---|---|
| S132 | Historische Sprintdokumente eindeutig von aktuellen Tests trennen | Doc-test prüft Datum/Revision und verweist auf aktuelle Testbefehle; frühere Erfolgsaussagen bleiben als historische Evidence gekennzeichnet. |
| S133 | Interne Pilotcheckliste ohne Pilotstartentscheidungen aktualisieren | Strukturtest prüft keine geänderten Pilotziele, keine echten Kandidatendaten und sichtbare Betreiber-Gates; nichts wird freigegeben. |
| S134 | Restore-Dokumentation gegen tatsächliche Testschritte abgleichen | Doc-contract-test findet verwendete Commands, Datenbankanzahl, Loopback- und Produktionsgrenzen direkt im Testcode; kein Produktionsbackup behauptet. |
| S135 | API- und DB-Sicherheitsinvarianten verlinkt dokumentieren | Test-/Doku-Index verweist auf konkrete Source-/Testpfade; gebrochene lokale Referenz schlägt fehl. |
| S136 | Secrets- und private-Dateien im Git-Workflow prüfen | Lokaler Guard erkennt typische Schlüssel-/DSN-/Keystore- und Dump-Artefakte in gestagten Änderungen; absichtlich dokumentierte Platzhalter bleiben erlaubt. |
| S137 | Abhängigkeiten mit offline vorhandener Lockdatei validieren | `npm ci --ignore-scripts` oder dokumentierter vorhandener Offline-Pfad plus Lockfile-Prüfung; keine neue Laufzeitabhängigkeit und kein Anbieter. |
| S138 | Release-Kandidatenmanifest auf genaue lokale Revision begrenzen | Manifest-Unit-Tests erfordern sauberen Status oder explizite Quellrevision, Digest und Testresultate; kein Push/PR/Release ausgelöst. |
| S139 | Nicht bestandene und nicht ausgeführte Gates sichtbar halten | Berichtsgenerator unterscheidet `done`, `in progress`, `blocked`, `remaining`; unbekannte/fehlende Evidence ist nicht grün. |
| S140 | Reproduzierbare lokale Abschlussprüfung bündeln | Lokaler Check führt Typecheck, Build, Unit- und dokumentierte interne Guards aus, ohne externe Dienste oder automatische Änderungen. |
| S141 | Gesamte S42–S141-Reihe auf tatsächliche Evidenz auditieren | Audit-Test listet genau 100 Sprint-IDs, ordnet jedem Status Commit/Testbeleg zu, bestätigt offene Betreiber-Gates und verweigert jede nicht nachgewiesene Fertigmeldung. Keine Veröffentlichung. |

## Ausführungsstatus

- **done:** S42 — isolierter PostgreSQL-16-Test bestätigte 33 Digests, Idempotenz, Legacy-Baseline und fail-closed bei Drift/fehlender Datei. S43 — `parseStartupConfig` integriert; 12 gezielte Tests prüfen Defaults, Pflichtfelder, Grenzwerte, Proxy-/URL-Validierung, Präzedenz und secret-freie Fehler. S44 — `/health/ready` liefert exakt `ok`/`unavailable`, ohne Rohfehler in Antwort oder Logs. S45 — Tests bestätigen BEGIN/COMMIT, Rollback, Erhalt des Originalfehlers trotz Rollback-/Commitfehler und Clientfreigabe. S46 — zwei echte Migrator-Prozesse liefen gleichzeitig gegen eine zweite isolierte PostgreSQL-16-Wegwerf-DB; 34 Einträge/Digests stimmten überein, jede Migration wurde genau einmal vermerkt. S47 — tatsächliches Inventar von 53 Tabellen und 310 benannten Constraints stimmte mit direktem Replay aller Migrationen in einer zweiten isolierten PostgreSQL-16-Datenbank überein; eine zusätzliche Tabelle und ein entfernter Constraint wurden erkannt und rückgängig gemacht. S48 — zentrale API-Fehlerklassifizierung liefert für Integritäts- und Verbindungsfehler nur stabile 409/503-Codes; Routentests bestätigen, dass SQL, Stack, Details und Parameter weder in Antwort noch Logs gelangen. S49 — lokales PostgreSQL-16-Custom-Archiv in eine frische Wegwerf-DB wiederhergestellt; danach erzeugte UUIDs, FKs, History-`bigserial` und Nachrichten-Sequenz wurden ohne manuelle Bereinigung erfolgreich geprüft. S50 — gemeinsamer Validator lehnt ungültige Namen, Duplikate und unsortierte Ausführungspläne ab; Runtime und PostgreSQL-Harness sortieren die aktuellen 33 Migrationen sowie synthetische Parallel-Proben deterministisch. S51 — `inspectMigrationPreflight` liefert nur stabile Schema-/Migrationsstatus und Zähler; sechs Tests belegen SELECT-only-Abfragen, sichere Fehlercodes und fehlende Schreibpfade. Echte PostgreSQL-Abnahme in `READ ONLY` bestätigte `ready` und `changes_needed` ohne Ledgeränderung oder DDL. S52 — doppelte rohe Authorization-Header werden über Logout und den zentralen Auth-Guard zurückgewiesen; fehlende, abgeschnittene, übergroße und fehlerhafte Header liefern 401 ohne Token-Echo, ungültiger Logout-Body 400 ohne DB-Aufruf. S53 — synthetische Payload- und Signaturänderungen scheitern trotz weiterhin parsebarer Claims; Ablauf direkt an der Grenze und zu weit in der Zukunft werden abgewiesen, während gültige Legacy- und neue Tokens kompatibel bleiben. S54 — nach echtem `/auth/logout`-Widerruf liefern sieben API-/Studio-Routen 401; der Test weist nach, dass der Widerruf gespeichert wird und keine weitere DML-/Mutationsabfrage folgt. S55 — Auth-Guard und Logout serialisieren tokenbezogen per PostgreSQL-Transaktions-Advisory-Lock; der echte PostgreSQL-16-Race-Test bestätigte den Lock-Wartezustand in `pg_stat_activity` und `null` beim Auth-Recheck nach Commit des Widerrufs. S56 — vier deklarierte Endpunkt-Policies für Wunsch-Erstellung, -Review, -Antwort und Studio-Identität erzeugen 16 Rollenfälle für ANONYMOUS/CUSTOMER/SPECIALIST/ADMIN; ein Route-Inventar verwirft unbekannte Methoden oder Pfade und Statusabweichungen schlagen fehl. S57 — kontrollierte Uhrtests bestätigen die harte Obergrenze von 10.000 Login-Schlüsseln, Ablehnung neuer Schlüssel bei vollem Bestand, Freigabe nach Fensterablauf sowie kollisionsfreie Isolation synthetischer IP-/E-Mail-Tupel. S58 — Login und Registrierung nutzen dasselbe NFC-/Trim-/Lowercase-E-Mail-Schema; beide übergeben denselben kanonischen Wert an die DB. Unicode-Adressen werden in beiden Routen vor DB-Zugriff abgelehnt; ein simulierter Duplikatkonflikt liefert ausschließlich `EMAIL_TAKEN` ohne E-Mail, Nutzer-ID oder Token. S59 — unbekanntes Konto und falsches Passwort liefern denselben 401-Status, Fehlerbody und No-Store-Header; gesperrte Registrierung liefert `PUBLIC_SIGNUP_CLOSED`, führt keinen Insert aus und lässt die synthetische Kontenzahl unverändert. Regression: `npm test` (33 Dateien/278 Tests), `npm run typecheck`, `npm run build`, 16 interne Guards und kombiniertes PostgreSQL-Abnahmeskript bestanden; `git diff --check` sauber.
- **done:** S60 — gemeinsame Fastify-Logger-Redaction für Authorization, Cookie, Set-Cookie, Passwort und Body-Token; Capture-Logger-Tests mit synthetischen Werten bestätigen, dass Rohwerte weder in Logs noch in den 401-/400-Fehlerantworten erscheinen. Regression: `npm test` (34 Dateien/279 Tests), `npm run typecheck`, `npm run build`, 16 interne Guards und isolierter PostgreSQL-16-Harness bestanden; `git diff --check` sauber.
- **done:** S61 — `npm run test:auth-browser` besteht im echten loopback Chromium: Tastatur-Fokusfolge, falsches Passwort (401), erfolgreiche Anmeldung/Rolle, tokenfreie DOM-/URL-/localStorage-Prüfungen, Entfernung eines synthetischen Legacy-localStorage-Tokens beim Start und Enter-Abmeldung mit genau einem Server-Widerruf. Token wird tabgebunden in `sessionStorage` gespeichert. Regression: `npm test` (34 Dateien/279 Tests), `npm run typecheck`, `npm run build`, 16 interne Guards, isolierter PostgreSQL-16-Harness und `node --check` für die geänderten Browser-Harness-Skripte bestanden; `git diff --check` sauber.
- **done:** S62 — isolierter PostgreSQL-16-Zwei-Konten-Test prüft alle 54 Exportsektionen: neue Konten erhalten trotz vorhandener fremder Fixture-Daten in allen Datenabschnitten nur leere Arrays; danach bleiben eigene Anfrage-, Nachrichten- und Medieninhalte getrennt, während nur freigegebene Beteiligungsmetadaten erscheinen. Passwort-Hashes, Token/Digest, fremde Nachrichtentexte und Medienbytes fehlen. `npm run test:migration-integrity:postgres` und `node --check scripts/test-migration-integrity-postgres.mjs` bestanden; `git diff --check` sauber.
- **done:** S63 — Pool-basierte Exporte laufen in einer read-only REPEATABLE-READ-Transaktion. Der isolierte PostgreSQL-16-Test hielt den Export nach Snapshot-Beginn an, commitete parallel E-Mail- und Nachrichtenänderungen und belegte: Live-Daten sahen die Änderungen, der Export behielt konsistent alte Kontodaten, Nachrichtenanzahl und Nachrichtentext. Regression: `npm test` (34 Dateien/279 Tests), `npm run typecheck`, `npm run build`, 16 interne Guards, loopback Chromium sowie `npm run test:migration-integrity:postgres` mit S62/S63-Parallelabnahme bestanden; `node --check` und `git diff --check` sauber.
- **done:** S64 — `retentionInventory` zählt alte Wünsche und Pilot-Anfrageverknüpfungen. Im isolierten PostgreSQL-16-Harness blieben bekannte Referenzen erkannt und manuelle Löschung gesperrt; eine synthetische neue `ON DELETE CASCADE`-Benutzer-FK wurde als unbekannt erkannt, `schemaReviewRequired` blockierte die Löschung und Konto/Referenz blieben erhalten. Regression: `npm run typecheck`, `npm test` (34 Dateien/279 Tests), `npm run build`, 16 interne Guards, `node --check` und `npm run test:migration-integrity:postgres` bestanden; `git diff --check` sauber.
- **done:** S65 — Private Exportpfad- und Dateischreiblogik in testbare Helper ausgelagert. Fünf lokale Tests prüfen Repository-/öffentliche Verzeichnisse, Modus 0600, synthetischen Inhalt, vorhandene Datei und Symlink, konkurrierende exklusive Erstellung (genau ein vollständiges Ergebnis) sowie Bereinigung nach Serialisierungsfehler. Regression: `npm run typecheck`, `npm test` (35 Dateien/284 Tests), `npm run build`, 16 interne Guards, CLI-Syntax/Hilfe und `git diff --check` bestanden.

- **done:** S66 — Lokale PostgreSQL-16-Abnahmen prüfen Craft-Favoriten-Kaskaden bei Nutzer-/Kartenlöschung und Statusentzug, Consent-Kaskade bei Match-Löschung, Unikate-Medieninvalidierung, Kontaktwiderruf, Listing-Löschfolgen, inhaltsfreie minimale Audit-Historie sowie Sperren/Bereinigung sourcegebundener Control-Work-Inhalte und Event-Kaskade. `npm run test:migration-integrity:postgres`, `node --check`, `npm run typecheck`, `npm test` (35 Dateien/284 Tests), `npm run build`, 16 interne Guards und `git diff --check` bestanden.

- **done:** S67 — Follow-up-Requests normalisieren UUID-Keys und Inquiry-IDs vor Replay-Vergleich und Persistenz. Der isolierte PostgreSQL-16-Test belegt denselben normalisierten Request bei anderer UUID-Schreibweise, Konflikt bei geändertem Source-Inhalt und einen parallelen Doppelrequest mit genau einer Erstellung und einem Replay derselben ID. `npm run test:migration-integrity:postgres`, `node --check`, `npm run typecheck`, `npm test` (35 Dateien/284 Tests), `npm run build`, 16 interne Guards und `git diff --check` bestanden.
- **done:** S68 — Gemeinsamer DB-Helper formatiert UTC-Zeitstempel mit exakt sechs Mikrosekunden und validiert Craft-, Collections-, Unikate- und Marketplace-Cursor einheitlich. Der echte PostgreSQL-16-Craft-Feed-Test paginiert vier synthetische Einträge innerhalb derselben Millisekunde mit abweichenden Mikrosekunden und UUID-Ties: Reihenfolge stabil, alle Datensätze exakt einmal. `npm run test:migration-integrity:postgres`, `node --check`, `npm run typecheck`, `npm test` (35 Dateien/286 Tests), `npm run build`, 16 interne Guards und `git diff --check` bestanden.
- **done:** S69 — Gemeinsame C0/C1- und Bidi-Control-Prüfung in Route-, Service-, Katalog- und Adaptergrenzen integriert. Synthetische Tests belegen Ablehnung vor DB-Zugriff, vollständige Bidi-Blöcke, erlaubte Textzeilenumbrüche und unveränderte Markup-Zeichen als Text. `npm run typecheck`, `npm test` (36 Dateien/294 Tests), `npm run build`, 16 interne Guards, isolierter PostgreSQL-16-Harness, Node-Syntaxprüfung und `git diff --check` bestanden.
- **done:** S70 — Auth-, Kontakt-, Studio-, Medien-, Identitäts- und Exportantworten werden in einer Fastify-Routenmatrix als `private, no-store` geprüft; öffentliche Assets bleiben getrennt auf `no-cache`, der öffentliche Rechtsstatus auf `no-store`. Fehlende Cache-Header an Studio-APIs und `/specialist/profile` ergänzt. `npm run typecheck`, `npm test` (37 Dateien/296 Tests), `npm run build`, 16 interne Guards, isolierter PostgreSQL-16-Harness, Node-Syntaxprüfung und `git diff --check` bestanden.
- **done:** S71 — Der lokale Contract-Test gleicht JSON-Umschlag, alle Review-Export-Abschnittsschlüssel und die `omitted`-Liste mit `privacy-operator.md` ab, prüft die behaupteten Ausschlüsse gegen die synthetisch ausgeführten Querypfade und hält die begrenzte `/me/export`-Feldliste synchron; dabei `userId` und `readMarkers` als zuvor undokumentierte Felder ergänzt. `npm run typecheck`, `npm run build`, `npm test` (38 Dateien/299 Tests), 16 interne Guards und `git diff --check` bestanden.
- **done:** S72 — `POST`-, `PUT`- und `PATCH`-Routen erhalten ohne ausdrückliche Ausnahme ein Fastify-Limit von 64 KiB; Medien-, Import- und Webhookrouten behalten explizite größere Grenzen. Synthetische Inject-Tests belegen frühe 413-Ablehnung vor dem Handler ohne Body-Canary, normale `/auth/login`-Validierung und einen PDF-Upload über 64 KiB unter seiner 5-MiB-Grenze. `npm run typecheck`, `npm run build`, `npm test` (39 Dateien/301 Tests), 16 interne Guards und `git diff --check` bestanden.
- **done:** S73 — Der Studio-Upload vergleicht den normalisierten `Content-Type` mit dem nach Bytes geprüften MIME und eine vorhandene `Content-Length` mit der tatsächlichen Buffer-Länge; Abweichungen führen vor dem Medien-INSERT zu `INVALID_FILE`. Ein irreführender `.pdf`-Dateiname ändert den inhaltsbasierten `.jpg`-Schlüssel nicht. `npm run typecheck`, `npm run build`, `npm test` (39 Dateien/302 Tests), 16 interne Guards und `git diff --check` bestanden.
- **blocked:** die umfassende Docker-/Browser-Restore-Suite bleibt in dieser Umgebung nicht verfügbar; `npm run test:internal` ist opt-in-gated und benötigt die Docker-Fixture. Der zusätzliche Einzeltest `scripts/test-refund-policy.mjs` konnte ohne lokalen PostgreSQL-Dienst auf `localhost:5432` nicht starten. S47- und S49-spezifische PostgreSQL-Abnahmen bestanden lokal; S48 wurde mit Routentests abgenommen.
- **remaining:** S74–S141 bleiben offen und werden ausschließlich sequenziell bearbeitet; kein späterer Sprint zählt ohne eigenen ausgeführten Abnahmetest als erledigt.

Alle Änderungen bleiben lokal im Branch `autonomous-s42-s141`. `main` und `origin/main` bleiben unangetastet; kein Push, PR, Merge, Issue-Update, Deployment, öffentlicher Zugriff, externer Dienst oder echter Pilotdatensatz. Issues #22 und #23 bleiben offen; sie sind Betreiber-Gates und keine Sprint-Abnahme.
