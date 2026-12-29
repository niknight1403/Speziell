-- M04: private moderation, self-declaration (not certification), bounded audit.
ALTER TABLE unikate_listings ADD COLUMN seller_kind text CHECK(seller_kind IN ('private','business')),
 ADD COLUMN safety_confirmed_at timestamptz, ADD COLUMN safety_revision integer;
-- Existing reviewed items have no safety declaration. Do not invent one.
UPDATE unikate_listings SET state='draft',revision=revision+1,submitted_at=NULL,reviewed_at=NULL,review_reason=NULL,updated_at=now()
 WHERE state IN ('pending','approved');
ALTER TABLE unikate_listings ADD CONSTRAINT unikate_safety_current CHECK(
 (state IN ('pending','approved') AND seller_kind IS NOT NULL AND safety_confirmed_at IS NOT NULL AND safety_revision IS NOT NULL AND safety_revision=revision)
 OR (state IN ('draft','hidden') AND seller_kind IS NULL AND safety_confirmed_at IS NULL AND safety_revision IS NULL));
ALTER TABLE unikate_listings DROP CONSTRAINT unikate_listings_review_reason_check;
ALTER TABLE unikate_listings ADD CONSTRAINT unikate_review_reason_valid CHECK(review_reason IN ('reviewed','rights_unverified','privacy','quality','other','owner_withdrawn','safety','restricted','misleading'));
CREATE FUNCTION unikate_reset_safety() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='UPDATE' AND ROW(NEW.category,NEW.title,NEW.description,NEW.materials,NEW.width_mm,NEW.height_mm,NEW.depth_mm,NEW.price_cents,NEW.piece_kind,NEW.quantity_total,NEW.quantity_available,NEW.pickup,NEW.shipping) IS DISTINCT FROM ROW(OLD.category,OLD.title,OLD.description,OLD.materials,OLD.width_mm,OLD.height_mm,OLD.depth_mm,OLD.price_cents,OLD.piece_kind,OLD.quantity_total,OLD.quantity_available,OLD.pickup,OLD.shipping) AND (NEW.state<>'draft' OR NEW.revision<>OLD.revision+1) THEN
   RAISE EXCEPTION 'UNIKATE_CHANGED_CONTENT_REQUIRES_DRAFT' USING ERRCODE='23514';
 END IF;
 IF NEW.state IN ('draft','hidden') THEN
   NEW.seller_kind=NULL; NEW.safety_confirmed_at=NULL; NEW.safety_revision=NULL;
 ELSIF TG_OP='UPDATE' AND NEW.state='approved' AND OLD.state='pending' AND NEW.revision=OLD.revision+1 THEN
   NEW.seller_kind=OLD.seller_kind; NEW.safety_confirmed_at=OLD.safety_confirmed_at; NEW.safety_revision=NEW.revision;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER unikate_safety_reset BEFORE INSERT OR UPDATE ON unikate_listings FOR EACH ROW EXECUTE FUNCTION unikate_reset_safety();
CREATE TABLE unikate_audit_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 listing_id uuid NOT NULL, revision integer NOT NULL CHECK(revision>0),
 event text NOT NULL CHECK(event IN ('created','edited','price_changed','media_changed','submitted','approved','hidden','withdrawn','deleted')),
 actor_role text NOT NULL CHECK(actor_role IN ('CUSTOMER','SPECIALIST','ADMIN','SYSTEM')),
 reason text CHECK(reason IN ('reviewed','rights_unverified','privacy','quality','other','owner_withdrawn','safety','restricted','misleading')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX unikate_audit_owner_time ON unikate_audit_events(owner_user_id,created_at DESC,id);
CREATE FUNCTION record_unikate_audit() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE own uuid; lid uuid; rev integer; ev text; why text; actor text;
BEGIN
 actor=coalesce(nullif(current_setting('speziell.unikate_actor',true),''),'SYSTEM');
 IF TG_OP='DELETE' THEN own=OLD.owner_user_id; lid=OLD.id; rev=OLD.revision; ev='deleted';
 ELSIF TG_OP='INSERT' THEN own=NEW.owner_user_id; lid=NEW.id; rev=NEW.revision; ev='created';
 ELSE
  IF NEW.revision=OLD.revision THEN RETURN NEW; END IF;
  own=NEW.owner_user_id; lid=NEW.id; rev=NEW.revision; why=NEW.review_reason;
  ev=CASE WHEN NEW.rights_withdrawn_at IS NOT NULL AND OLD.rights_withdrawn_at IS NULL THEN 'withdrawn'
   WHEN NEW.state='pending' THEN 'submitted' WHEN NEW.state='approved' THEN 'approved'
   WHEN NEW.state='hidden' AND OLD.state<>'hidden' THEN 'hidden'
   WHEN NEW.price_cents<>OLD.price_cents THEN 'price_changed'
   WHEN current_setting('speziell.unikate_event',true)='media_changed' OR pg_trigger_depth()>1 THEN 'media_changed' ELSE 'edited' END;
 END IF;
 -- Cascading account deletion must not recreate references to a deleted user.
 IF EXISTS(SELECT 1 FROM users WHERE id=own) THEN
   INSERT INTO unikate_audit_events(owner_user_id,listing_id,revision,event,actor_role,reason) VALUES(own,lid,rev,ev,actor,why);
   DELETE FROM unikate_audit_events WHERE id IN (SELECT id FROM unikate_audit_events WHERE owner_user_id=own ORDER BY created_at DESC,id OFFSET 1000);
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END $$;
CREATE TRIGGER unikate_audit AFTER INSERT OR UPDATE OR DELETE ON unikate_listings FOR EACH ROW EXECUTE FUNCTION record_unikate_audit();
CREATE TABLE unikate_reports (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), reporter_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 listing_id uuid REFERENCES unikate_listings(id) ON DELETE SET NULL, original_listing_id uuid NOT NULL,
 listing_revision integer NOT NULL CHECK(listing_revision>0),
 reason text NOT NULL CHECK(reason IN ('safety','restricted','rights_unverified','privacy','misleading','other')),
 status text NOT NULL DEFAULT 'open' CHECK(status IN ('open','reviewed','hidden')),
 created_at timestamptz NOT NULL DEFAULT now(), resolved_at timestamptz,
 UNIQUE(reporter_user_id,original_listing_id,listing_revision),
 CHECK(listing_id IS NULL OR listing_id=original_listing_id),
 CHECK((status='open' AND resolved_at IS NULL) OR (status<>'open' AND resolved_at IS NOT NULL))
);
CREATE INDEX unikate_reports_reporter ON unikate_reports(reporter_user_id,created_at DESC,id);
CREATE INDEX unikate_reports_queue ON unikate_reports(status,created_at,id);
CREATE FUNCTION require_unikate_current_report() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM unikate_listings WHERE id=NEW.listing_id AND state='approved' AND revision=NEW.listing_revision AND owner_user_id<>NEW.reporter_user_id) THEN
  RAISE EXCEPTION 'UNIKATE_REPORT_NOT_CURRENT' USING ERRCODE='23514';
 END IF; RETURN NEW;
END $$;
CREATE TRIGGER unikate_report_current BEFORE INSERT ON unikate_reports FOR EACH ROW EXECUTE FUNCTION require_unikate_current_report();
