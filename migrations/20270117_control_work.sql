-- I02: durable, owner-bound local work preparation. Never external execution.
CREATE TABLE control_work_items (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 request_id uuid NOT NULL, request_hash text NOT NULL CHECK(request_hash ~ '^[0-9a-f]{64}$'),
 capability text NOT NULL CHECK(capability IN ('content','engineering','build','routing','revenue')),
 brief text CHECK(char_length(brief)<=500),
 source_kind text CHECK(source_kind IN ('craft','unikate')),source_id uuid,source_revision int CHECK(source_revision>0),source_review_revision int CHECK(source_review_revision>0),
 state text NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','draft_ready','reviewed','paused','stopped','blocked')),
 paused_from text CHECK(paused_from IN ('queued','draft_ready')),
 revision int NOT NULL DEFAULT 1 CHECK(revision>0),
 result_kind text CHECK(result_kind IN ('local_template','local_checklist')),result_text text CHECK(char_length(result_text) BETWEEN 1 AND 3000),
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(owner_user_id,request_id),UNIQUE(id,owner_user_id),
 CHECK((source_kind IS NULL AND source_id IS NULL AND source_revision IS NULL AND source_review_revision IS NULL) OR
       (capability='content' AND source_kind IS NOT NULL AND source_id IS NOT NULL AND source_revision IS NOT NULL AND ((source_kind='craft' AND source_review_revision IS NOT NULL) OR (source_kind='unikate' AND source_review_revision IS NULL)))),
 CHECK((state='paused' AND paused_from IS NOT NULL) OR (state<>'paused' AND paused_from IS NULL)),
 CHECK((state IN ('draft_ready','reviewed') OR (state='paused' AND paused_from='draft_ready')) = (result_kind IS NOT NULL AND result_text IS NOT NULL)),
 CHECK((result_kind IS NULL)=(result_text IS NULL)),
 CHECK((state IN ('stopped','blocked') AND brief IS NULL) OR (state NOT IN ('stopped','blocked') AND brief IS NOT NULL AND (source_id IS NOT NULL OR char_length(brief)>=10)))
);
CREATE INDEX control_work_owner ON control_work_items(owner_user_id,updated_at DESC,id);
CREATE INDEX control_work_source ON control_work_items(source_kind,source_id) WHERE source_id IS NOT NULL;
CREATE TABLE control_work_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), work_id uuid NOT NULL, owner_user_id uuid NOT NULL,
 revision int NOT NULL CHECK(revision>0), event text NOT NULL CHECK(event IN ('created','prepared','reviewed','paused','resumed','stopped','source_invalidated')),
 actor_role text NOT NULL CHECK(actor_role IN ('ADMIN','SYSTEM')),created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(work_id,owner_user_id) REFERENCES control_work_items(id,owner_user_id) ON DELETE CASCADE,
 UNIQUE(work_id,revision)
);
CREATE INDEX control_work_event_owner ON control_work_events(owner_user_id,work_id,revision DESC);
CREATE FUNCTION guard_control_work() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='INSERT' THEN
   IF NEW.state<>'queued' OR NEW.revision<>1 OR NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.owner_user_id AND role='ADMIN') THEN RAISE EXCEPTION 'CONTROL_WORK_OWNER_OR_STATE' USING ERRCODE='23514'; END IF;
   IF NEW.source_kind='craft' THEN
      PERFORM id FROM craft_cards WHERE id=NEW.source_id AND status='approved' AND rights_withdrawn_at IS NULL AND revision=NEW.source_revision AND moderation_revision=NEW.source_review_revision FOR SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION 'CONTROL_SOURCE_CURRENT' USING ERRCODE='23514'; END IF;
   ELSIF NEW.source_kind='unikate' THEN
      PERFORM id FROM unikate_listings WHERE id=NEW.source_id AND state='approved' AND rights_withdrawn_at IS NULL AND revision=NEW.source_revision FOR SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION 'CONTROL_SOURCE_CURRENT' USING ERRCODE='23514'; END IF;
   END IF;
 ELSE
   IF ROW(NEW.id,NEW.owner_user_id,NEW.request_id,NEW.request_hash,NEW.capability,NEW.source_kind,NEW.source_id,NEW.source_revision,NEW.source_review_revision,NEW.created_at) IS DISTINCT FROM ROW(OLD.id,OLD.owner_user_id,OLD.request_id,OLD.request_hash,OLD.capability,OLD.source_kind,OLD.source_id,OLD.source_revision,OLD.source_review_revision,OLD.created_at) OR NEW.revision<>OLD.revision+1 THEN RAISE EXCEPTION 'CONTROL_WORK_IMMUTABLE_OR_REVISION' USING ERRCODE='23514'; END IF;
   IF NOT ((OLD.state='queued' AND NEW.state IN ('draft_ready','paused','stopped','blocked')) OR (OLD.state='draft_ready' AND NEW.state IN ('reviewed','paused','stopped','blocked')) OR (OLD.state='paused' AND NEW.state IN (OLD.paused_from,'stopped','blocked')) OR (OLD.state='reviewed' AND NEW.state IN ('stopped','blocked'))) THEN RAISE EXCEPTION 'CONTROL_WORK_TRANSITION' USING ERRCODE='23514'; END IF;
   IF OLD.revision>=50 AND NEW.state NOT IN ('stopped','blocked') THEN RAISE EXCEPTION 'CONTROL_WORK_LIMIT' USING ERRCODE='23514'; END IF;
   IF NEW.state='paused' AND NEW.paused_from<>OLD.state THEN RAISE EXCEPTION 'CONTROL_WORK_PAUSE' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER control_work_guard BEFORE INSERT OR UPDATE ON control_work_items FOR EACH ROW EXECUTE FUNCTION guard_control_work();
CREATE FUNCTION record_control_work_event() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE event_name text; actor text;
BEGIN
 IF TG_OP='INSERT' THEN event_name='created'; ELSE
  event_name=CASE NEW.state WHEN 'blocked' THEN 'source_invalidated' WHEN 'stopped' THEN 'stopped' WHEN 'paused' THEN 'paused' WHEN 'reviewed' THEN 'reviewed' WHEN 'queued' THEN 'resumed' WHEN 'draft_ready' THEN CASE WHEN OLD.state='paused' THEN 'resumed' ELSE 'prepared' END END;
 END IF;
 actor=CASE WHEN NEW.state='blocked' THEN 'SYSTEM' WHEN current_setting('speziell.control_actor',true)='ADMIN' THEN 'ADMIN' ELSE 'SYSTEM' END;
 INSERT INTO control_work_events(work_id,owner_user_id,revision,event,actor_role) VALUES(NEW.id,NEW.owner_user_id,NEW.revision,event_name,actor);
 RETURN NEW;
END $$;
CREATE TRIGGER control_work_event AFTER INSERT OR UPDATE ON control_work_items FOR EACH ROW EXECUTE FUNCTION record_control_work_event();
-- Lock order: the originating source is locked first by the source service.
-- Source withdrawal/edit/delete clears derived text and appends a real event.
CREATE FUNCTION invalidate_control_craft_source() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN
  UPDATE control_work_items SET state='blocked',revision=revision+1,brief=NULL,result_kind=NULL,result_text=NULL,paused_from=NULL,updated_at=now() WHERE source_kind='craft' AND source_id=OLD.id AND state NOT IN ('stopped','blocked');RETURN OLD;
 ELSIF NEW.status<>'approved' OR NEW.rights_withdrawn_at IS NOT NULL OR NEW.revision<>OLD.revision OR NEW.moderation_revision<>OLD.moderation_revision OR ROW(NEW.title,NEW.description,NEW.materials,NEW.technique,NEW.applications) IS DISTINCT FROM ROW(OLD.title,OLD.description,OLD.materials,OLD.technique,OLD.applications) THEN
  UPDATE control_work_items SET state='blocked',revision=revision+1,brief=NULL,result_kind=NULL,result_text=NULL,paused_from=NULL,updated_at=now() WHERE source_kind='craft' AND source_id=OLD.id AND state NOT IN ('stopped','blocked');
 END IF;RETURN NEW;
END $$;
CREATE TRIGGER control_work_craft_update AFTER UPDATE ON craft_cards FOR EACH ROW EXECUTE FUNCTION invalidate_control_craft_source();
CREATE TRIGGER control_work_craft_delete BEFORE DELETE ON craft_cards FOR EACH ROW EXECUTE FUNCTION invalidate_control_craft_source();
CREATE FUNCTION invalidate_control_unikate_source() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN
  UPDATE control_work_items SET state='blocked',revision=revision+1,brief=NULL,result_kind=NULL,result_text=NULL,paused_from=NULL,updated_at=now() WHERE source_kind='unikate' AND source_id=OLD.id AND state NOT IN ('stopped','blocked');RETURN OLD;
 ELSIF NEW.state<>'approved' OR NEW.rights_withdrawn_at IS NOT NULL OR NEW.revision<>OLD.revision THEN
  UPDATE control_work_items SET state='blocked',revision=revision+1,brief=NULL,result_kind=NULL,result_text=NULL,paused_from=NULL,updated_at=now() WHERE source_kind='unikate' AND source_id=OLD.id AND state NOT IN ('stopped','blocked');
 END IF;RETURN NEW;
END $$;
CREATE TRIGGER control_work_unikate_update AFTER UPDATE ON unikate_listings FOR EACH ROW EXECUTE FUNCTION invalidate_control_unikate_source();
CREATE TRIGGER control_work_unikate_delete BEFORE DELETE ON unikate_listings FOR EACH ROW EXECUTE FUNCTION invalidate_control_unikate_source();
