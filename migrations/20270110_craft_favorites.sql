-- Private, bounded-by-gallery favorites. Do not retain withdrawn or edited
-- content as a live favorite, and never resurrect it on reapproval.
CREATE TABLE craft_favorites (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  card_id uuid NOT NULL REFERENCES craft_cards(id) ON DELETE CASCADE,
  saved_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(user_id,card_id)
);
CREATE INDEX craft_favorites_card ON craft_favorites(card_id);
CREATE INDEX craft_favorites_user_time ON craft_favorites(user_id,saved_at DESC,card_id);
CREATE FUNCTION remove_withdrawn_craft_favorites() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.status='approved' AND NEW.status<>'approved' THEN
   DELETE FROM craft_favorites WHERE card_id=OLD.id;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER craft_favorites_invalidate BEFORE UPDATE OF status ON craft_cards FOR EACH ROW EXECUTE FUNCTION remove_withdrawn_craft_favorites();
