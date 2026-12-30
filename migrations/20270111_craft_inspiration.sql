-- A customer's own inspiration is NOT a match, booking, or contact grant.
-- Keep minimal historical provenance after a media deletion or withdrawal.
ALTER TABLE inquiries ADD CONSTRAINT inquiries_customer_owner_key UNIQUE (id,customer_id);
CREATE TABLE inquiry_craft_origins (
  inquiry_id uuid PRIMARY KEY,
  customer_id uuid NOT NULL,
  client_request_id uuid NOT NULL,
  original_card_id uuid NOT NULL,
  card_id uuid REFERENCES craft_cards(id) ON DELETE SET NULL,
  source_revision integer NOT NULL CHECK (source_revision>0),
  source_category text NOT NULL CHECK(source_category IN ('besondere-boeden','fugenlos-stein-marmor','led-licht','wasser-glas','bewegliche-boeden','eigene-innovation')),
  source_intent text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), revoked_at timestamptz,
  FOREIGN KEY(inquiry_id,customer_id) REFERENCES inquiries(id,customer_id) ON DELETE CASCADE,
  UNIQUE(customer_id,client_request_id),
  CHECK(card_id IS NULL OR card_id=original_card_id),
  CHECK((revoked_at IS NULL AND char_length(source_intent) BETWEEN 10 AND 500) OR (revoked_at IS NOT NULL AND source_intent='' AND card_id IS NULL))
);
CREATE INDEX inquiry_craft_origins_card ON inquiry_craft_origins(card_id);
