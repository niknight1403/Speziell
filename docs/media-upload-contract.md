# Lokaler Medien-Uploadvertrag

Der gemeinsame lokale Dateiprüfer begrenzt Uploads auf 5 MiB. JPEGs werden anhand ihrer Marker und Frame-Dimensionen vor dem Decode geprüft, mit begrenzten Ressourcen dekodiert und aus den Pixeln neu kodiert. Eine gültige EXIF-Orientierung wird vor dem Entfernen des EXIF-Blocks auf die Pixel angewendet; GPS- und sonstige EXIF-Daten gelangen nicht in die neu kodierte Datei.

PDFs werden nur anhand eines Headers am Dateianfang akzeptiert: `%PDF-` gefolgt von einer einstelligen Versionsform `Ziffer.Ziffer` und CR oder LF. Akzeptierte PDF-Bytes werden unverändert weitergegeben. Das ist eine Headerprüfung, keine vollständige PDF-Validierung: Struktur, Seitenbaum, eingebettete Dateien und aktive Inhalte werden nicht geprüft oder bereinigt; es gibt auch keinen Malware-Scan. Ein akzeptierter Upload ist daher kein Nachweis, dass sich das Dokument sicher öffnen lässt.

Die synthetischen Grenz- und Spoofing-Fixtures liegen in `tests/studio.test.ts`; sie belegen den implementierten Headervertrag einschließlich der bewusst begrenzten Aussagekraft.
