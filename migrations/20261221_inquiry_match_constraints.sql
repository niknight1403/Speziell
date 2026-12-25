-- Vorab prüfen (muss 0 Zeilen liefern):
-- SELECT inquiry_id FROM inquiry_matches WHERE status = 'ACCEPTED' GROUP BY inquiry_id HAVING COUNT(*) > 1;
CREATE UNIQUE INDEX IF NOT EXISTS uq_inquiry_matches_one_accepted
  ON inquiry_matches (inquiry_id) WHERE status = 'ACCEPTED';
CREATE INDEX IF NOT EXISTS idx_inquiry_matches_specialist
  ON inquiry_matches (specialist_id);
