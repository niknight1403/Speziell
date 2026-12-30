-- S87: bind each card's media and mutations to one immutable specialist/user pair.
ALTER TABLE specialist_profiles
 ADD CONSTRAINT specialist_profiles_id_user_key UNIQUE (id,user_id);

ALTER TABLE craft_cards ADD COLUMN owner_user_id uuid;
UPDATE craft_cards c SET owner_user_id=sp.user_id
 FROM specialist_profiles sp WHERE sp.id=c.specialist_id;
ALTER TABLE craft_cards ALTER COLUMN owner_user_id SET NOT NULL;
ALTER TABLE craft_cards
 DROP CONSTRAINT craft_cards_specialist_id_fkey,
 ADD CONSTRAINT craft_cards_id_owner_key UNIQUE (id,owner_user_id),
 ADD CONSTRAINT craft_cards_owner_profile_fk
   FOREIGN KEY (specialist_id,owner_user_id)
   REFERENCES specialist_profiles(id,user_id) ON DELETE CASCADE;

CREATE FUNCTION guard_craft_card_owner() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
 actor_role text;
 actor_user_id text;
 owner_user_id uuid;
BEGIN
 actor_role=COALESCE(NULLIF(current_setting('speziell.craft_actor',true),''),'SYSTEM');
 actor_user_id=NULLIF(current_setting('speziell.craft_actor_user_id',true),'');
 IF TG_OP='INSERT' THEN
   IF NEW.owner_user_id IS NULL THEN
     SELECT user_id INTO NEW.owner_user_id FROM specialist_profiles WHERE id=NEW.specialist_id;
   END IF;
   owner_user_id=NEW.owner_user_id;
 ELSE
   owner_user_id=OLD.owner_user_id;
   IF TG_OP='UPDATE' AND (NEW.specialist_id IS DISTINCT FROM OLD.specialist_id OR NEW.owner_user_id IS DISTINCT FROM OLD.owner_user_id) THEN
     RAISE EXCEPTION 'CRAFT_OWNER_IMMUTABLE' USING ERRCODE='23514';
   END IF;
 END IF;

 IF actor_role='SPECIALIST' THEN
   IF actor_user_id IS NULL OR actor_user_id<>owner_user_id::text OR NOT EXISTS(SELECT 1 FROM users WHERE id=owner_user_id AND role='SPECIALIST') THEN
     RAISE EXCEPTION 'CRAFT_OWNER_ACTOR_MISMATCH' USING ERRCODE='23514';
   END IF;
 ELSIF actor_role='ADMIN' THEN
   IF actor_user_id IS NULL OR NOT EXISTS(SELECT 1 FROM users WHERE id::text=actor_user_id AND role='ADMIN') THEN
     RAISE EXCEPTION 'CRAFT_ADMIN_ACTOR_INVALID' USING ERRCODE='23514';
   END IF;
 ELSIF actor_role<>'SYSTEM' THEN
   RAISE EXCEPTION 'CRAFT_ACTOR_REQUIRED' USING ERRCODE='23514';
 END IF;

 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER craft_card_owner_guard BEFORE INSERT OR UPDATE OR DELETE ON craft_cards
 FOR EACH ROW EXECUTE FUNCTION guard_craft_card_owner();
