-- M01: private owner drafts only. A draft cannot become a public offer or an
-- order; future moderation/availability stages require separate migrations.
CREATE TABLE unikate_listings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category text NOT NULL CHECK(category IN ('tische','moebel','leuchten','deko-kunst','keramik-glas','schmuck-textil','garten','sonstiges')),
  title text NOT NULL CHECK(char_length(title) BETWEEN 3 AND 100),
  description text NOT NULL CHECK(char_length(description) BETWEEN 15 AND 1200),
  materials text NOT NULL CHECK(char_length(materials) BETWEEN 2 AND 180),
  width_mm integer, height_mm integer, depth_mm integer,
  CHECK((width_mm IS NULL AND height_mm IS NULL AND depth_mm IS NULL) OR
        (width_mm IS NOT NULL AND height_mm IS NOT NULL AND depth_mm IS NOT NULL AND
         width_mm BETWEEN 1 AND 10000 AND height_mm BETWEEN 1 AND 10000 AND depth_mm BETWEEN 1 AND 10000)),
  price_cents integer NOT NULL CHECK(price_cents BETWEEN 1 AND 9999999),
  piece_kind text NOT NULL CHECK(piece_kind IN ('unique','series')),
  quantity_total integer NOT NULL CHECK(quantity_total BETWEEN 1 AND 10),
  quantity_available integer NOT NULL CHECK(quantity_available BETWEEN 0 AND 10 AND quantity_available<=quantity_total),
  CHECK((piece_kind='unique' AND quantity_total=1) OR (piece_kind='series' AND quantity_total BETWEEN 2 AND 10)),
  pickup boolean NOT NULL, shipping boolean NOT NULL, CHECK(pickup OR shipping),
  state text NOT NULL DEFAULT 'draft' CONSTRAINT unikate_m01_draft_only CHECK(state='draft'),
  revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
  rights_confirmed_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(id,owner_user_id)
);
CREATE INDEX unikate_listings_owner ON unikate_listings(owner_user_id,updated_at DESC,id);
-- Only opaque idempotency receipts survive a draft deletion, not listing text
-- or anything about another account. A late retry cannot recreate it.
CREATE TABLE unikate_create_receipts (
  owner_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  listing_id uuid NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(owner_user_id,request_id)
);
