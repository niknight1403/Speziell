-- Private moderation metadata. No titles, media, free text, actor account IDs
-- or contacts are copied to history. Existing rows get a version, not a fictional review event.
ALTER TABLE craft_cards
 ADD COLUMN moderation_revision integer NOT NULL DEFAULT 1 CHECK(moderation_revision>0),
 ADD COLUMN rights_withdrawn_at timestamptz;
ALTER TABLE craft_collections
 ADD COLUMN revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 ADD COLUMN member_revision integer NOT NULL DEFAULT 1 CHECK(member_revision>0),
 ADD COLUMN rights_confirmed_at timestamptz,
 ADD COLUMN rights_withdrawn_at timestamptz;
UPDATE craft_collections SET rights_confirmed_at=submitted_at;
ALTER TABLE craft_collections ALTER COLUMN rights_confirmed_at SET DEFAULT now(), ALTER COLUMN rights_confirmed_at SET NOT NULL;
ALTER TABLE craft_cards ADD CONSTRAINT craft_card_rights_hidden CHECK(rights_withdrawn_at IS NULL OR status='hidden');
ALTER TABLE craft_collections ADD CONSTRAINT craft_collection_rights_hidden CHECK(rights_withdrawn_at IS NULL OR status='hidden');

CREATE TABLE craft_moderation_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 specialist_id uuid NOT NULL REFERENCES specialist_profiles(id) ON DELETE CASCADE,
 entity_type text NOT NULL CHECK(entity_type IN ('card','collection')),
 entity_id uuid NOT NULL,
 revision integer NOT NULL CHECK(revision>0),
 event text NOT NULL CHECK(event IN ('submitted','edited','approved','hidden','rights_withdrawn','member_changed','deleted')),
 actor_role text NOT NULL CHECK(actor_role IN ('SPECIALIST','ADMIN','SYSTEM')),
 reason text NOT NULL CHECK(reason IN ('submitted','edited','reviewed','rights_unverified','privacy','quality','other','owner_withdrawn','member_changed','deleted','system')),
 status text NOT NULL CHECK(status IN ('pending','approved','hidden','deleted')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX craft_moderation_events_owner ON craft_moderation_events(specialist_id,created_at DESC,id);
CREATE INDEX craft_moderation_events_entity ON craft_moderation_events(entity_type,entity_id,created_at DESC,id);

-- Do not change the content revision on an admin status transition. That
-- revision identifies the customer's inspiration; moderation has its own token.
CREATE FUNCTION version_craft_card_review() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.status IS DISTINCT FROM OLD.status OR NEW.revision IS DISTINCT FROM OLD.revision
    OR NEW.rights_withdrawn_at IS DISTINCT FROM OLD.rights_withdrawn_at THEN
   NEW.moderation_revision=OLD.moderation_revision+1;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER craft_card_review_version BEFORE UPDATE ON craft_cards FOR EACH ROW EXECUTE FUNCTION version_craft_card_review();
CREATE FUNCTION version_craft_collection_review() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.status IS DISTINCT FROM OLD.status OR NEW.member_revision IS DISTINCT FROM OLD.member_revision
    OR NEW.rights_withdrawn_at IS DISTINCT FROM OLD.rights_withdrawn_at THEN
   NEW.revision=OLD.revision+1;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER craft_collection_review_version BEFORE UPDATE ON craft_collections FOR EACH ROW EXECUTE FUNCTION version_craft_collection_review();

-- S32 invariant extended: a member status/content change invalidates every
-- stale review snapshot (even pending groups), and never resurrects a hidden group.
CREATE OR REPLACE FUNCTION hide_craft_collections_for_member() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN
   UPDATE craft_collections g SET member_revision=member_revision+1,
      status=CASE WHEN status='approved' THEN 'hidden' ELSE status END,
      reviewed_at=CASE WHEN status='approved' THEN now() ELSE reviewed_at END
    WHERE EXISTS (SELECT 1 FROM craft_collection_items i WHERE i.collection_id=g.id AND i.card_id=OLD.id);
   RETURN OLD;
 ELSIF OLD.status IS DISTINCT FROM NEW.status OR OLD.revision IS DISTINCT FROM NEW.revision THEN
   UPDATE craft_collections g SET member_revision=member_revision+1,
      status=CASE WHEN status='approved' THEN 'hidden' ELSE status END,
      reviewed_at=CASE WHEN status='approved' THEN now() ELSE reviewed_at END
    WHERE EXISTS (SELECT 1 FROM craft_collection_items i WHERE i.collection_id=g.id AND i.card_id=OLD.id);
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER craft_collection_hide_update ON craft_cards;
CREATE TRIGGER craft_collection_hide_update BEFORE UPDATE OF status,revision ON craft_cards FOR EACH ROW EXECUTE FUNCTION hide_craft_collections_for_member();

CREATE FUNCTION record_craft_moderation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
 kind text; entity uuid; owner uuid; ver integer; state text; action text; why text; who text;
BEGIN
 kind=CASE WHEN TG_TABLE_NAME='craft_cards' THEN 'card' ELSE 'collection' END;
 who=COALESCE(NULLIF(current_setting('speziell.craft_actor',true),''),'SYSTEM');
 why=COALESCE(NULLIF(current_setting('speziell.craft_reason',true),''),'system');
 IF TG_OP='DELETE' THEN
   entity=OLD.id; owner=OLD.specialist_id; state='deleted'; action='deleted'; why='deleted';
   IF kind='card' THEN ver=OLD.moderation_revision; ELSE ver=OLD.revision; END IF;
 ELSE
   entity=NEW.id; owner=NEW.specialist_id; state=NEW.status;
   IF kind='card' THEN ver=NEW.moderation_revision; ELSE ver=NEW.revision; END IF;
   IF TG_OP='INSERT' THEN action='submitted'; why='submitted';
   ELSIF kind='card' AND NEW.revision IS DISTINCT FROM OLD.revision THEN action='edited'; why='edited';
   ELSIF kind='collection' THEN
     IF NEW.member_revision IS DISTINCT FROM OLD.member_revision THEN action='member_changed'; why='member_changed'; who='SYSTEM'; END IF;
   END IF;
   IF action IS NULL AND TG_OP='UPDATE' THEN
     IF OLD.rights_withdrawn_at IS NULL AND NEW.rights_withdrawn_at IS NOT NULL THEN action='rights_withdrawn'; why='owner_withdrawn';
     ELSIF OLD.status IS DISTINCT FROM NEW.status THEN action=CASE WHEN NEW.status='approved' THEN 'approved' ELSE 'hidden' END;
     ELSE RETURN NEW; END IF;
   END IF;
 END IF;
 -- A cascaded deletion of the owning profile also removes its history. Do
 -- not recreate personal records for an owner already deleted.
 IF EXISTS(SELECT 1 FROM specialist_profiles WHERE id=owner) THEN
   INSERT INTO craft_moderation_events(specialist_id,entity_type,entity_id,revision,event,actor_role,reason,status)
    VALUES(owner,kind,entity,ver,action,who,why,state);
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER craft_card_moderation_history AFTER INSERT OR UPDATE OR DELETE ON craft_cards FOR EACH ROW EXECUTE FUNCTION record_craft_moderation();
CREATE TRIGGER craft_collection_moderation_history AFTER INSERT OR UPDATE OR DELETE ON craft_collections FOR EACH ROW EXECUTE FUNCTION record_craft_moderation();
