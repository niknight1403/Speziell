ALTER TABLE pieces ADD COLUMN visibility text NOT NULL DEFAULT 'internal'
 CHECK (visibility IN ('internal','pending','approved','rejected'));
CREATE INDEX pieces_public ON pieces(created_at DESC,id) WHERE visibility='approved';
