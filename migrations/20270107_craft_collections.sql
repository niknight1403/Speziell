-- A project gallery reuses existing bounded media; never copies uploaded bytes.
ALTER TABLE craft_cards ADD CONSTRAINT craft_cards_owner_key UNIQUE (id,specialist_id);
CREATE TABLE craft_collections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  specialist_id uuid NOT NULL REFERENCES specialist_profiles(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 100),
  description text NOT NULL CHECK (char_length(description) BETWEEN 15 AND 1200),
  expected_count integer NOT NULL CHECK (expected_count BETWEEN 2 AND 6),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','hidden')),
  submitted_at timestamptz NOT NULL DEFAULT now(), reviewed_at timestamptz,
  CHECK ((status='pending' AND reviewed_at IS NULL) OR (status<>'pending' AND reviewed_at IS NOT NULL)),
  UNIQUE (id,specialist_id)
);
CREATE TABLE craft_collection_items (
  collection_id uuid NOT NULL, specialist_id uuid NOT NULL, card_id uuid NOT NULL,
  position integer NOT NULL CHECK (position BETWEEN 1 AND 6),
  PRIMARY KEY(collection_id,card_id), UNIQUE(collection_id,position),
  FOREIGN KEY(collection_id,specialist_id) REFERENCES craft_collections(id,specialist_id) ON DELETE CASCADE,
  FOREIGN KEY(card_id,specialist_id) REFERENCES craft_cards(id,specialist_id) ON DELETE CASCADE
);
CREATE INDEX craft_collections_owner ON craft_collections(specialist_id,submitted_at DESC);
CREATE INDEX craft_collection_items_card ON craft_collection_items(card_id);
-- Revocation or deletion of one member invalidates the previously approved exact collection.
-- Reapproval of a member alone never republishes the collection.
CREATE FUNCTION hide_craft_collections_for_member() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN
   UPDATE craft_collections g SET status='hidden',reviewed_at=now()
    WHERE g.status='approved' AND EXISTS (SELECT 1 FROM craft_collection_items i WHERE i.collection_id=g.id AND i.card_id=OLD.id);
   RETURN OLD;
 ELSIF OLD.status='approved' AND NEW.status<>'approved' THEN
   UPDATE craft_collections g SET status='hidden',reviewed_at=now()
    WHERE g.status='approved' AND EXISTS (SELECT 1 FROM craft_collection_items i WHERE i.collection_id=g.id AND i.card_id=OLD.id);
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER craft_collection_hide_update BEFORE UPDATE OF status ON craft_cards FOR EACH ROW EXECUTE FUNCTION hide_craft_collections_for_member();
CREATE TRIGGER craft_collection_hide_delete BEFORE DELETE ON craft_cards FOR EACH ROW EXECUTE FUNCTION hide_craft_collections_for_member();
