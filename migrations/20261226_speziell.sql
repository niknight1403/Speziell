-- Nach 20261225_marketplace.sql ausführen. Annahme: id-Spalten sind uuid.
BEGIN;
CREATE TABLE specialist_tags (
  specialist_id uuid NOT NULL REFERENCES specialist_profiles(id) ON DELETE CASCADE,
  tag text NOT NULL CHECK (tag ~ '^[a-z0-9-]{2,40}$'),
  PRIMARY KEY (specialist_id, tag));
CREATE INDEX specialist_tags_tag_idx ON specialist_tags (tag);
CREATE TABLE specialist_travel (
  specialist_id uuid PRIMARY KEY REFERENCES specialist_profiles(id) ON DELETE CASCADE,
  free_km int NOT NULL CHECK (free_km BETWEEN 0 AND 500),
  eur_per_km numeric(5,2) NOT NULL CHECK (eur_per_km BETWEEN 0 AND 20));
CREATE TABLE specialist_proofs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  specialist_id uuid NOT NULL REFERENCES specialist_profiles(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('MATERIAL','TOOL','CERTIFICATE')),
  title text NOT NULL, file_key text NOT NULL,
  verified_at timestamptz);
CREATE TABLE showcase_projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  specialist_id uuid NOT NULL REFERENCES specialist_profiles(id) ON DELETE CASCADE,
  inquiry_id uuid REFERENCES inquiries(id) ON DELETE SET NULL,
  tag text NOT NULL CHECK (tag ~ '^[a-z0-9-]{2,40}$'),
  region text NOT NULL CHECK (region ~ '^[a-z0-9-]{2,60}$'),
  title text NOT NULL, room_type text NOT NULL,
  budget_min_eur int NOT NULL CHECK (budget_min_eur >= 0),
  budget_max_eur int NOT NULL,
  duration_days int NOT NULL CHECK (duration_days BETWEEN 1 AND 730),
  before_key text NOT NULL, after_key text NOT NULL,
  consent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  CHECK (budget_max_eur >= budget_min_eur),
  UNIQUE (specialist_id, inquiry_id));
CREATE INDEX showcase_public_idx ON showcase_projects (tag, region) WHERE consent_at IS NOT NULL;
CREATE TABLE inquiry_details (
  inquiry_id uuid PRIMARY KEY REFERENCES inquiries(id) ON DELETE CASCADE,
  tags text[] NOT NULL CHECK (cardinality(tags) BETWEEN 1 AND 5),
  region text NOT NULL, description text NOT NULL,
  contact_name text NOT NULL, contact_email text NOT NULL, contact_phone text NOT NULL,
  qualified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT NOW());
CREATE TABLE credit_ledger (
  id bigserial PRIMARY KEY,
  specialist_id uuid NOT NULL REFERENCES specialist_profiles(id),
  delta int NOT NULL CHECK (delta <> 0),
  reason text NOT NULL CHECK (reason IN ('PURCHASE','UNLOCK','REFUND','BOOST')),
  ref_key text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT NOW());
CREATE INDEX credit_ledger_specialist_idx ON credit_ledger (specialist_id);
CREATE TABLE lead_unlocks (
  inquiry_id uuid NOT NULL REFERENCES inquiries(id) ON DELETE CASCADE,
  specialist_id uuid NOT NULL REFERENCES specialist_profiles(id),
  credits int NOT NULL CHECK (credits > 0),
  unlocked_at timestamptz NOT NULL DEFAULT NOW(),
  refunded_at timestamptz,
  PRIMARY KEY (inquiry_id, specialist_id));
CREATE TABLE project_boosts (
  month date NOT NULL, tag text NOT NULL,
  project_id uuid NOT NULL REFERENCES showcase_projects(id) ON DELETE CASCADE,
  PRIMARY KEY (month, tag));
CREATE TABLE billing_events (
  event_id text PRIMARY KEY, type text NOT NULL,
  received_at timestamptz NOT NULL DEFAULT NOW());

-- Atomar: Sperre je Anfrage und je Betrieb, höchstens 3 Freischaltungen je Anfrage.
CREATE FUNCTION unlock_lead(p_inquiry uuid, p_specialist uuid, p_price int) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext(p_inquiry::text));
  PERFORM pg_advisory_xact_lock(hashtext(p_specialist::text));
  IF EXISTS (SELECT 1 FROM lead_unlocks WHERE inquiry_id = p_inquiry AND specialist_id = p_specialist AND refunded_at IS NULL) THEN RETURN 'OK'; END IF;
  IF EXISTS (SELECT 1 FROM lead_unlocks WHERE inquiry_id = p_inquiry AND specialist_id = p_specialist) THEN RETURN 'REFUNDED'; END IF;
  IF NOT EXISTS (SELECT 1 FROM inquiry_details d JOIN inquiries i ON i.id = d.inquiry_id
      JOIN inquiry_matches m ON m.inquiry_id = i.id AND m.specialist_id = p_specialist
      WHERE i.id = p_inquiry AND d.qualified_at IS NOT NULL AND i.status IN ('MATCHED','QUOTED') AND m.status <> 'DECLINED')
    THEN RETURN 'NOT_ALLOWED_NOW'; END IF;
  IF (SELECT count(*) FROM lead_unlocks WHERE inquiry_id = p_inquiry AND refunded_at IS NULL) >= 3 THEN RETURN 'LEAD_FULL'; END IF;
  IF (SELECT COALESCE(sum(delta),0) FROM credit_ledger WHERE specialist_id = p_specialist) < p_price THEN RETURN 'NO_CREDITS'; END IF;
  INSERT INTO lead_unlocks (inquiry_id, specialist_id, credits) VALUES (p_inquiry, p_specialist, p_price);
  INSERT INTO credit_ledger (specialist_id, delta, reason, ref_key)
    VALUES (p_specialist, -p_price, 'UNLOCK', 'unlock:' || p_inquiry || ':' || p_specialist);
  RETURN 'OK';
END $$;

-- Gutschrift, wenn der Betrieb geschrieben hat und 72 h lang keine Antwort kam. Max. 5 je Betrieb in 30 Tagen.
CREATE FUNCTION refund_unresponsive_leads() RETURNS int LANGUAGE plpgsql AS $$
DECLARE r record; n int := 0;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('refund_unresponsive_leads'));
  FOR r IN SELECT u.* FROM lead_unlocks u
    JOIN inquiries i ON i.id = u.inquiry_id
    JOIN specialist_profiles sp ON sp.id = u.specialist_id
    WHERE u.refunded_at IS NULL AND u.unlocked_at < NOW() - interval '72 hours'
      AND i.status NOT IN ('BOOKED','COMPLETED')
      AND EXISTS (SELECT 1 FROM inquiry_messages m WHERE m.inquiry_id = u.inquiry_id AND m.specialist_id = u.specialist_id
                  AND m.sender_user_id = sp.user_id AND m.created_at < NOW() - interval '72 hours')
      AND NOT EXISTS (SELECT 1 FROM inquiry_messages m WHERE m.inquiry_id = u.inquiry_id AND m.specialist_id = u.specialist_id
                  AND m.sender_user_id = i.customer_id)
  LOOP
    CONTINUE WHEN (SELECT count(*) FROM lead_unlocks WHERE specialist_id = r.specialist_id
                   AND refunded_at > NOW() - interval '30 days') >= 5;
    UPDATE lead_unlocks SET refunded_at = NOW() WHERE inquiry_id = r.inquiry_id AND specialist_id = r.specialist_id;
    INSERT INTO credit_ledger (specialist_id, delta, reason, ref_key)
      VALUES (r.specialist_id, r.credits, 'REFUND', 'refund:' || r.inquiry_id || ':' || r.specialist_id);
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

CREATE FUNCTION boost_project(p_project uuid, p_specialist uuid, p_price int) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_tag text; v_month date := date_trunc('month', NOW())::date;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext(p_specialist::text));
  SELECT tag INTO v_tag FROM showcase_projects WHERE id = p_project AND specialist_id = p_specialist AND consent_at IS NOT NULL;
  IF v_tag IS NULL THEN RETURN 'NOT_ALLOWED_NOW'; END IF;
  IF (SELECT COALESCE(sum(delta),0) FROM credit_ledger WHERE specialist_id = p_specialist) < p_price THEN RETURN 'NO_CREDITS'; END IF;
  INSERT INTO project_boosts VALUES (v_month, v_tag, p_project) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN 'BOOST_TAKEN'; END IF;
  INSERT INTO credit_ledger (specialist_id, delta, reason, ref_key)
    VALUES (p_specialist, -p_price, 'BOOST', 'boost:' || v_month || ':' || v_tag);
  RETURN 'OK';
END $$;
CREATE FUNCTION enforce_project_slots() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_max int;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext(NEW.specialist_id::text));
  SELECT COALESCE(max(CASE plan_code WHEN 'atelier_meister' THEN 50 WHEN 'pro_betrieb' THEN 15 ELSE 3 END), 3) INTO v_max
    FROM specialist_subscriptions WHERE specialist_id = NEW.specialist_id AND status IN ('ACTIVE','TRIALING');
  IF (SELECT count(*) FROM showcase_projects WHERE specialist_id = NEW.specialist_id) >= v_max THEN
    RAISE EXCEPTION 'SLOT_LIMIT';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER showcase_slots BEFORE INSERT ON showcase_projects FOR EACH ROW EXECUTE FUNCTION enforce_project_slots();
COMMIT;
