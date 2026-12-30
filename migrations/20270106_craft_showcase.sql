-- A distinct, internal innovation gallery, not a public project or price listing.
-- Media is owned through the specialist profile; each card holds one bounded asset.
CREATE TABLE craft_cards (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 specialist_id uuid NOT NULL REFERENCES specialist_profiles(id) ON DELETE CASCADE,
 category text NOT NULL CHECK (category IN ('besondere-boeden','fugenlos-stein-marmor','led-licht','wasser-glas','bewegliche-boeden','eigene-innovation')),
 title text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 100),
 description text NOT NULL CHECK (char_length(description) BETWEEN 15 AND 1200),
 mime text NOT NULL CHECK (mime IN ('image/jpeg','video/mp4')),
 data bytea NOT NULL CHECK (octet_length(data) BETWEEN 1 AND 3145728),
 digest text NOT NULL CHECK (digest ~ '^[0-9a-f]{64}$'),
 rights_confirmed_at timestamptz NOT NULL DEFAULT now(),
 submitted_at timestamptz NOT NULL DEFAULT now(),
 reviewed_at timestamptz,
 status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','hidden')),
 CHECK ((status='pending' AND reviewed_at IS NULL) OR (status<>'pending' AND reviewed_at IS NOT NULL)),
 UNIQUE (specialist_id,digest)
);
CREATE INDEX craft_cards_feed ON craft_cards(status, submitted_at DESC, id);
CREATE INDEX craft_cards_owner ON craft_cards(specialist_id,submitted_at DESC);
