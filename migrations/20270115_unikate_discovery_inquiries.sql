-- M03: authenticated discovery only, no public listing or commerce.
CREATE TABLE unikate_seller_profiles (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 owner_user_id uuid NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
 display_label text NOT NULL DEFAULT 'Anbieter im internen Test' CHECK(char_length(display_label) BETWEEN 3 AND 60),
 region text NOT NULL DEFAULT '' CHECK(char_length(region)<=80),
 updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO unikate_seller_profiles(owner_user_id) SELECT DISTINCT owner_user_id FROM unikate_listings ON CONFLICT DO NOTHING;
CREATE TABLE unikate_favorites (
 user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 listing_id uuid NOT NULL REFERENCES unikate_listings(id) ON DELETE CASCADE,
 saved_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,listing_id)
);
CREATE INDEX unikate_favorites_listing ON unikate_favorites(listing_id);
CREATE TABLE unikate_inquiries (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 buyer_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 seller_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 listing_id uuid, original_listing_id uuid NOT NULL,
 listing_revision integer NOT NULL CHECK(listing_revision>0),
 reference_price_cents integer NOT NULL CHECK(reference_price_cents BETWEEN 1 AND 9999999),
 client_request_id uuid NOT NULL,
 message text NOT NULL CHECK(char_length(message) BETWEEN 10 AND 600),
 state text NOT NULL DEFAULT 'open' CHECK(state IN ('open','withdrawn')),
 created_at timestamptz NOT NULL DEFAULT now(), withdrawn_at timestamptz,
 contact_name text CHECK(char_length(contact_name)<=80), contact_email text CHECK(char_length(contact_email)<=254), contact_phone text CHECK(char_length(contact_phone)<=40),
 contact_granted_at timestamptz, contact_revoked_at timestamptz,
 FOREIGN KEY(listing_id,seller_user_id) REFERENCES unikate_listings(id,owner_user_id) ON DELETE SET NULL (listing_id),
 UNIQUE(buyer_user_id,client_request_id),
 CHECK(buyer_user_id<>seller_user_id), CHECK(listing_id IS NULL OR listing_id=original_listing_id),
 CHECK((state='open' AND withdrawn_at IS NULL) OR (state='withdrawn' AND withdrawn_at IS NOT NULL)),
 CHECK((contact_granted_at IS NOT NULL AND contact_revoked_at IS NULL AND contact_email IS NOT NULL AND state='open') OR
        ((contact_granted_at IS NULL OR contact_revoked_at IS NOT NULL) AND contact_name IS NULL AND contact_email IS NULL AND contact_phone IS NULL))
);
CREATE UNIQUE INDEX unikate_open_inquiry_revision ON unikate_inquiries(buyer_user_id,original_listing_id,listing_revision) WHERE state='open';
CREATE INDEX unikate_inquiries_buyer ON unikate_inquiries(buyer_user_id,created_at DESC,id);
CREATE INDEX unikate_inquiries_seller ON unikate_inquiries(seller_user_id,created_at DESC,id);
CREATE INDEX unikate_inquiries_listing ON unikate_inquiries(listing_id);
-- Exact listing revisions are revoked synchronously; reapproval never
-- resurrects a saved item or grant. History survives without media, title,
-- or contact information. The ordinary listing delete cascades favorites.
CREATE FUNCTION invalidate_unikate_interest() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN
   UPDATE unikate_inquiries SET contact_name=NULL,contact_email=NULL,contact_phone=NULL,contact_revoked_at=now()
    WHERE listing_id=OLD.id AND contact_granted_at IS NOT NULL AND contact_revoked_at IS NULL;
   RETURN OLD;
 ELSIF OLD.state='approved' AND (NEW.state<>'approved' OR NEW.revision<>OLD.revision OR (OLD.quantity_available>0 AND NEW.quantity_available=0)) THEN
   DELETE FROM unikate_favorites WHERE listing_id=OLD.id;
   UPDATE unikate_inquiries SET contact_name=NULL,contact_email=NULL,contact_phone=NULL,contact_revoked_at=now()
    WHERE listing_id=OLD.id AND contact_granted_at IS NOT NULL AND contact_revoked_at IS NULL;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER unikate_interest_invalidate BEFORE UPDATE OF state,revision,quantity_available ON unikate_listings FOR EACH ROW EXECUTE FUNCTION invalidate_unikate_interest();
CREATE TRIGGER unikate_interest_delete BEFORE DELETE ON unikate_listings FOR EACH ROW EXECUTE FUNCTION invalidate_unikate_interest();
-- Defense-in-depth for direct data writes as well as the application lock.
CREATE FUNCTION require_unikate_approved_favorite() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM unikate_listings WHERE id=NEW.listing_id AND state='approved') THEN
   RAISE EXCEPTION 'UNIKATE_FAVORITE_NOT_APPROVED' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER unikate_favorite_visible BEFORE INSERT OR UPDATE ON unikate_favorites FOR EACH ROW EXECUTE FUNCTION require_unikate_approved_favorite();
CREATE FUNCTION require_unikate_current_inquiry() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='INSERT' AND NOT EXISTS(SELECT 1 FROM unikate_listings WHERE id=NEW.listing_id AND owner_user_id=NEW.seller_user_id AND state='approved' AND revision=NEW.listing_revision AND price_cents=NEW.reference_price_cents AND quantity_available>0) THEN
   RAISE EXCEPTION 'UNIKATE_INQUIRY_NOT_CURRENT' USING ERRCODE='23514';
 END IF;
 IF NEW.contact_granted_at IS NOT NULL AND NEW.contact_revoked_at IS NULL AND NOT EXISTS(SELECT 1 FROM unikate_listings WHERE id=NEW.listing_id AND owner_user_id=NEW.seller_user_id AND state='approved' AND revision=NEW.listing_revision AND quantity_available>0) THEN
   RAISE EXCEPTION 'UNIKATE_CONTACT_NOT_CURRENT' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER unikate_inquiry_current BEFORE INSERT OR UPDATE OF contact_granted_at,contact_revoked_at,contact_email,contact_name,contact_phone ON unikate_inquiries FOR EACH ROW EXECUTE FUNCTION require_unikate_current_inquiry();
