-- Bind each customer inspiration to the exact moderation approval it observed.
-- Old rows remain readable as private intent but never regain a live card link.
ALTER TABLE inquiry_craft_origins
  ADD COLUMN source_moderation_revision integer;

ALTER TABLE inquiry_craft_origins
  ADD CONSTRAINT inquiry_craft_origins_moderation_revision_positive
    CHECK (source_moderation_revision IS NULL OR source_moderation_revision > 0) NOT VALID,
  ADD CONSTRAINT inquiry_craft_origins_active_snapshot_required
    CHECK (revoked_at IS NOT NULL OR card_id IS NULL OR source_moderation_revision IS NOT NULL) NOT VALID;

-- Preserve legacy rows without guessing their historic review state. New origins
-- with a live card must carry the review snapshot; reads compare it exactly.
-- Deleting a source card can still SET NULL on card_id without blocking the FK.

CREATE OR REPLACE FUNCTION remove_withdrawn_craft_favorites() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status IS DISTINCT FROM NEW.status
     OR OLD.revision IS DISTINCT FROM NEW.revision
     OR OLD.moderation_revision IS DISTINCT FROM NEW.moderation_revision THEN
    DELETE FROM craft_favorites WHERE card_id=OLD.id;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER craft_favorites_invalidate ON craft_cards;
CREATE TRIGGER craft_favorites_invalidate
  BEFORE UPDATE OF status,revision,moderation_revision ON craft_cards
  FOR EACH ROW EXECUTE FUNCTION remove_withdrawn_craft_favorites();
