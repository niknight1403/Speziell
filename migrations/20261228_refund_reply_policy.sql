-- Das 72-Stunden-Fenster beginnt mit der letzten Nachricht des Betriebs.
-- Eine frühere Kunden-Nachricht blockiert die Gutschrift nicht; eine Antwort nach
-- dieser letzten Betriebsnachricht schon.
BEGIN;
CREATE OR REPLACE FUNCTION refund_unresponsive_leads() RETURNS int LANGUAGE plpgsql AS $$
DECLARE r record; n int := 0;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('refund_unresponsive_leads'));
  FOR r IN SELECT u.* FROM lead_unlocks u
    JOIN inquiries i ON i.id = u.inquiry_id
    JOIN specialist_profiles sp ON sp.id = u.specialist_id
    WHERE u.refunded_at IS NULL AND u.unlocked_at < NOW() - interval '72 hours'
      AND i.status NOT IN ('BOOKED','COMPLETED')
      AND EXISTS (
        SELECT 1 FROM inquiry_messages specialist_msg
        WHERE specialist_msg.inquiry_id = u.inquiry_id
          AND specialist_msg.specialist_id = u.specialist_id
          AND specialist_msg.sender_user_id = sp.user_id
          AND specialist_msg.created_at = (
            SELECT max(last_msg.created_at)
            FROM inquiry_messages last_msg
            WHERE last_msg.inquiry_id = u.inquiry_id
              AND last_msg.specialist_id = u.specialist_id
              AND last_msg.sender_user_id = sp.user_id
          )
          AND specialist_msg.created_at < NOW() - interval '72 hours'
          AND NOT EXISTS (
            SELECT 1 FROM inquiry_messages customer_msg
            WHERE customer_msg.inquiry_id = u.inquiry_id
              AND customer_msg.specialist_id = u.specialist_id
              AND customer_msg.sender_user_id = i.customer_id
              AND customer_msg.created_at > specialist_msg.created_at
          )
      )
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
COMMIT;
