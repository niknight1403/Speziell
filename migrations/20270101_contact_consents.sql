-- Deliberately empty: neither old unlocks nor accepted quotes are consent.
CREATE TABLE inquiry_contact_consents (
  inquiry_id uuid NOT NULL, specialist_id uuid NOT NULL,
  granted_at timestamptz NOT NULL DEFAULT NOW(), revoked_at timestamptz,
  PRIMARY KEY (inquiry_id,specialist_id),
  FOREIGN KEY (inquiry_id,specialist_id) REFERENCES inquiry_matches(inquiry_id,specialist_id) ON DELETE CASCADE
);
CREATE OR REPLACE FUNCTION unlock_lead(p_inquiry uuid, p_specialist uuid, p_price int) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext(p_inquiry::text));
  PERFORM pg_advisory_xact_lock(hashtext(p_specialist::text));
  IF NOT EXISTS (SELECT 1 FROM inquiry_contact_consents c
    JOIN inquiry_matches m USING (inquiry_id,specialist_id) JOIN inquiries i ON i.id=c.inquiry_id
    WHERE c.inquiry_id=p_inquiry AND c.specialist_id=p_specialist AND c.revoked_at IS NULL
      AND m.status <> 'DECLINED' AND i.status <> 'CANCELED') THEN RETURN 'CONTACT_CONSENT_REQUIRED'; END IF;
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

