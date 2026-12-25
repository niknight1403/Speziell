# Privater Pilot-Autopilot (Heinsberg 52525)

Im **Studio** mit einem vorhandenen ADMIN-Konto anmelden, „Pilot öffnen“ wählen,
private Kandidaten-JSON importieren und den 14-Tage-Pilot starten. Das Zusatzbudget
beträgt unveränderlich 0 €. Der Autopilot berechnet Fortschritt und Aufgaben aus
einem persistenten Pilotplan. Ein interner Abgleich läuft bei Start, einmal je
Stunde während der Dienst aktiv ist und bei einem Dashboard-Abruf. Im Schlafmodus
besteht keine garantierte Hintergrundausführung; der nächste Start holt fällige
Schritte nach. Pause verhindert neue operative Freigaben, verlängert aber nicht
den Kalenderzeitraum. Der Pilot endet nach 14 Tagen.

Der JSON-Import erwartet ein Array (höchstens 50 Einträge je Import, insgesamt 200):
`{"name":"Beispielbetrieb","city":"Heinsberg","niche":"mikrozement","sourceUrl":"https://example.org/leistungen","evidence":"Öffentliche Leistungsbeschreibung geprüft","status":"candidate"}`.
Zulässige Nischen sind `mikrozement` und `sonderanfertigung`.
Nur neutrale geschäftliche Recherchedaten importieren, keine privaten Angaben.
Normalisierte Namen und URLs werden dedupliziert. Quellen werden **nicht**
automatisch aufgerufen, es wird niemand automatisch kontaktiert.

Die öffentlichen Betreiber- und Datenschutzhinweise müssen vollständig bestätigt und konfiguriert sein (siehe [Rechtsinformationen](legal-review.md)). Die Freigabe ist an deren genaue Fassung gebunden; wenn diese geändert oder deaktiviert wird, sperrt der Backend-Abgleich künftige Freigaben und Anfragezuordnungen, ohne bestehende Kandidaten-/Anfragedaten zu löschen. Private Recherche, Import und Start bleiben verfügbar. Vor Kontaktfreigaben muss ein Admin die tatsächlich geprüften Rechtstexte und
den Opt-in-Prozess nachvollziehbar bestätigen. Diese Bestätigung ist keine
automatische Rechtsprüfung oder Rechtstextgenerator. Kandidaten werden erst
nach vorliegender dokumentierter Einwilligung einzeln freigegeben; ein Freigabe-
Datensatz sendet keine Nachrichten. Feedback wird manuell belegt, aktive
Betriebsprofile erfordern eine echte Profil-ID mit normalisiert passendem Firmennamen und hinterlegten Koordinaten innerhalb 30 km der ungefähren Stadtmitte. Der Admin muss die tatsächliche Identität und Lage zusätzlich prüfen. Qualifizierte
Anfragen werden nach Prüfung der freiwilligen Teilnahme und des regionalen
Bezugs (ca. 30 km) einzeln einer vorhandenen qualifizierten Anfrage im Zeitfenster
zugeordnet; Angebote zählen konservativ als unterschiedliche verknüpfte Anfragen
mit tatsächlichem Angebot und Statushistorie im Pilotzeitraum. Nach Ablauf wird
der erste finale Abgleich gespeichert und eine begründete Entscheidung ermöglicht.
Es gibt keine Bezahl-, Versand-, Veröffentlichungs- oder Registrierungsautomation
und keine automatisch behaupteten Kunden, Aufträge oder Umsätze.
