-- Fotos und Nachweise. Liegen in der Datenbank, damit sie Neustarts und Serverwechsel überstehen.
BEGIN;
CREATE TABLE media_files (
  key text PRIMARY KEY CHECK (key ~ '^[0-9a-f-]{36}\.(jpg|pdf)$'),
  owner_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mime text NOT NULL CHECK (mime IN ('image/jpeg','application/pdf')),
  data bytea NOT NULL CHECK (octet_length(data) BETWEEN 1 AND 5242880),
  created_at timestamptz NOT NULL DEFAULT NOW());
CREATE INDEX media_files_owner_idx ON media_files (owner_user_id);
CREATE INDEX showcase_before_key_idx ON showcase_projects (before_key);
CREATE INDEX showcase_after_key_idx ON showcase_projects (after_key);
CREATE INDEX portfolio_image_key_idx ON portfolio_items (image_key);
COMMIT;
