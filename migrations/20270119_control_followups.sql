-- I04: private operator follow-up templates only, no messaging/offer or commerce mutation.
CREATE TABLE control_followups (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 inquiry_id uuid NOT NULL REFERENCES inquiries(id) ON DELETE CASCADE,
 request_id uuid NOT NULL, source_version text NOT NULL CHECK(source_version ~ '^[0-9a-f]{64}$'),
 source_status text NOT NULL CHECK(source_status IN ('SUBMITTED','MATCHED','QUOTED')),
 source_qualified boolean NOT NULL, source_quotes int NOT NULL CHECK(source_quotes>=0),
 state text NOT NULL DEFAULT 'draft' CHECK(state IN ('draft','reviewed','stopped','stale')),
 revision int NOT NULL DEFAULT 1 CHECK(revision BETWEEN 1 AND 3),
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(owner_user_id,request_id),UNIQUE(owner_user_id,inquiry_id,source_version)
);
CREATE INDEX control_followups_owner ON control_followups(owner_user_id,updated_at DESC,id);
CREATE INDEX control_followups_inquiry ON control_followups(inquiry_id) WHERE state IN ('draft','reviewed');
CREATE FUNCTION guard_control_followup() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='INSERT' THEN
   IF NEW.state<>'draft' OR NEW.revision<>1 OR NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.owner_user_id AND role='ADMIN') THEN RAISE EXCEPTION 'FOLLOWUP_OWNER_OR_STATE' USING ERRCODE='23514'; END IF;
 ELSE
   IF ROW(NEW.id,NEW.owner_user_id,NEW.inquiry_id,NEW.request_id,NEW.source_version,NEW.source_status,NEW.source_qualified,NEW.source_quotes,NEW.created_at) IS DISTINCT FROM ROW(OLD.id,OLD.owner_user_id,OLD.inquiry_id,OLD.request_id,OLD.source_version,OLD.source_status,OLD.source_qualified,OLD.source_quotes,OLD.created_at) OR NEW.revision<>OLD.revision+1 OR NOT ((OLD.state='draft' AND NEW.state IN ('reviewed','stopped','stale')) OR (OLD.state='reviewed' AND NEW.state IN ('stopped','stale'))) THEN RAISE EXCEPTION 'FOLLOWUP_TRANSITION' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER control_followup_guard BEFORE INSERT OR UPDATE ON control_followups FOR EACH ROW EXECUTE FUNCTION guard_control_followup();
CREATE FUNCTION invalidate_control_followups(p_inquiry uuid) RETURNS void LANGUAGE sql AS $$
 UPDATE control_followups SET state='stale',revision=revision+1,updated_at=clock_timestamp() WHERE inquiry_id=p_inquiry AND state IN ('draft','reviewed');
$$;
CREATE FUNCTION control_followup_inquiry_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF ROW(NEW.status,NEW.updated_at,NEW.niche_id) IS DISTINCT FROM ROW(OLD.status,OLD.updated_at,OLD.niche_id) THEN PERFORM invalidate_control_followups(OLD.id); END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER control_followup_inquiry_update AFTER UPDATE ON inquiries FOR EACH ROW EXECUTE FUNCTION control_followup_inquiry_changed();
CREATE FUNCTION control_followup_match_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN PERFORM invalidate_control_followups(OLD.inquiry_id); RETURN OLD;
 ELSIF TG_OP='INSERT' THEN PERFORM invalidate_control_followups(NEW.inquiry_id);
 ELSIF ROW(NEW.status,NEW.quote_revision,NEW.quoted_amount_eur,NEW.inquiry_id) IS DISTINCT FROM ROW(OLD.status,OLD.quote_revision,OLD.quoted_amount_eur,OLD.inquiry_id) THEN PERFORM invalidate_control_followups(OLD.inquiry_id);IF NEW.inquiry_id<>OLD.inquiry_id THEN PERFORM invalidate_control_followups(NEW.inquiry_id);END IF;
 END IF;RETURN NEW;
END $$;
CREATE TRIGGER control_followup_match_update AFTER INSERT OR UPDATE OR DELETE ON inquiry_matches FOR EACH ROW EXECUTE FUNCTION control_followup_match_changed();
CREATE FUNCTION control_followup_details_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN PERFORM invalidate_control_followups(OLD.inquiry_id); RETURN OLD;
 ELSIF TG_OP='INSERT' THEN PERFORM invalidate_control_followups(NEW.inquiry_id);
 ELSIF NEW.qualified_at IS DISTINCT FROM OLD.qualified_at THEN PERFORM invalidate_control_followups(OLD.inquiry_id);
 END IF;RETURN NEW;
END $$;
CREATE TRIGGER control_followup_details_update AFTER INSERT OR UPDATE OR DELETE ON inquiry_details FOR EACH ROW EXECUTE FUNCTION control_followup_details_changed();
