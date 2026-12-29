-- M02: internal-only media and review, no checkout/public commerce.
ALTER TABLE unikate_listings DROP CONSTRAINT unikate_m01_draft_only;
ALTER TABLE unikate_listings
 ADD COLUMN submitted_at timestamptz,
 ADD COLUMN reviewed_at timestamptz,
 ADD COLUMN review_reason text CHECK(review_reason IN ('reviewed','rights_unverified','privacy','quality','other','owner_withdrawn')),
 ADD COLUMN rights_withdrawn_at timestamptz,
 ADD CONSTRAINT unikate_state_valid CHECK(state IN ('draft','pending','approved','hidden')),
 ADD CONSTRAINT unikate_state_metadata CHECK(
   (state='draft' AND submitted_at IS NULL AND reviewed_at IS NULL AND review_reason IS NULL) OR
   (state='pending' AND submitted_at IS NOT NULL AND reviewed_at IS NULL AND review_reason IS NULL) OR
   (state='approved' AND submitted_at IS NOT NULL AND reviewed_at IS NOT NULL AND review_reason IS NOT NULL AND review_reason='reviewed') OR
   (state='hidden' AND reviewed_at IS NOT NULL AND review_reason IS NOT NULL AND review_reason<>'reviewed')),
 ADD CONSTRAINT unikate_withdrawn_rights CHECK(rights_withdrawn_at IS NULL OR (state='hidden' AND review_reason='owner_withdrawn'));
CREATE TABLE unikate_media (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 listing_id uuid NOT NULL, owner_user_id uuid NOT NULL,
 mime text NOT NULL CHECK(mime IN ('image/jpeg','video/mp4')),
 data bytea NOT NULL CHECK(octet_length(data) BETWEEN 1 AND 3145728),
 digest text NOT NULL CHECK(digest ~ '^[0-9a-f]{64}$'),
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(listing_id,owner_user_id) REFERENCES unikate_listings(id,owner_user_id) ON DELETE CASCADE,
 UNIQUE(listing_id,digest)
);
CREATE INDEX unikate_media_listing ON unikate_media(listing_id,created_at,id);
CREATE INDEX unikate_media_owner ON unikate_media(owner_user_id);
CREATE INDEX unikate_catalog_state ON unikate_listings(state,updated_at DESC,id);
CREATE FUNCTION require_unikate_review_media() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.state IN ('pending','approved') AND NOT EXISTS(SELECT 1 FROM unikate_media WHERE listing_id=NEW.id AND owner_user_id=NEW.owner_user_id) THEN
   RAISE EXCEPTION 'UNIKATE_REVIEW_MEDIA_REQUIRED' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER unikate_review_requires_media BEFORE INSERT OR UPDATE OF state ON unikate_listings FOR EACH ROW EXECUTE FUNCTION require_unikate_review_media();
-- Media are immutable. Changes to the exact set invalidate approval and
-- revision even when a file is removed by a database maintenance action.
CREATE FUNCTION invalidate_unikate_media_review() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE lid uuid; own uuid;
BEGIN
 IF TG_OP='UPDATE' THEN RAISE EXCEPTION 'UNIKATE_MEDIA_IMMUTABLE' USING ERRCODE='23514'; END IF;
 IF TG_OP='INSERT' THEN lid=NEW.listing_id; own=NEW.owner_user_id; ELSE lid=OLD.listing_id; own=OLD.owner_user_id; END IF;
 UPDATE unikate_listings SET revision=revision+1,updated_at=now(),
    state=CASE WHEN rights_withdrawn_at IS NULL THEN 'draft' ELSE 'hidden' END,
    submitted_at=CASE WHEN rights_withdrawn_at IS NULL THEN NULL ELSE submitted_at END,
    reviewed_at=CASE WHEN rights_withdrawn_at IS NULL THEN NULL ELSE reviewed_at END,
    review_reason=CASE WHEN rights_withdrawn_at IS NULL THEN NULL ELSE review_reason END
 WHERE id=lid AND owner_user_id=own;
 IF TG_OP='INSERT' THEN RETURN NEW; END IF;
 RETURN OLD;
END $$;
CREATE TRIGGER unikate_media_immutable BEFORE UPDATE ON unikate_media FOR EACH ROW EXECUTE FUNCTION invalidate_unikate_media_review();
CREATE TRIGGER unikate_media_version AFTER INSERT OR DELETE ON unikate_media FOR EACH ROW EXECUTE FUNCTION invalidate_unikate_media_review();
