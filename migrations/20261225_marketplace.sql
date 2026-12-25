-- Sprints 14 und 15. Annahme: id-Spalten sind vom Typ uuid. Zuerst auf einer Testdatenbank ausführen.
BEGIN;

CREATE TABLE inquiry_messages (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  inquiry_id        uuid NOT NULL REFERENCES inquiries(id) ON DELETE CASCADE,
  specialist_id     uuid NOT NULL REFERENCES specialist_profiles(id) ON DELETE CASCADE,
  sender_user_id    uuid NOT NULL,
  body              text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
  client_message_id uuid NOT NULL,
  created_at        timestamptz NOT NULL DEFAULT NOW(),
  UNIQUE (sender_user_id, client_message_id)
);
CREATE INDEX inquiry_messages_thread_idx ON inquiry_messages (inquiry_id, specialist_id, created_at, id);

CREATE TABLE inquiry_status_history (
  id          bigserial PRIMARY KEY,
  inquiry_id  uuid NOT NULL REFERENCES inquiries(id) ON DELETE CASCADE,
  from_status text,
  to_status   text NOT NULL,
  changed_at  timestamptz NOT NULL DEFAULT NOW()
);
CREATE INDEX inquiry_status_history_inquiry_idx ON inquiry_status_history (inquiry_id, id);
CREATE INDEX inquiry_status_history_report_idx ON inquiry_status_history (to_status, changed_at);

CREATE FUNCTION log_inquiry_status() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO inquiry_status_history (inquiry_id, to_status) VALUES (NEW.id, NEW.status::text);
  ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
    INSERT INTO inquiry_status_history (inquiry_id, from_status, to_status)
    VALUES (NEW.id, OLD.status::text, NEW.status::text);
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER inquiries_status_history
AFTER INSERT OR UPDATE OF status ON inquiries
FOR EACH ROW EXECUTE FUNCTION log_inquiry_status();

-- Eine Absage darf nicht durch eine gleichzeitig laufende Buchung überschrieben werden.
CREATE FUNCTION keep_declined() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status::text = 'DECLINED' AND NEW.status::text = 'ACCEPTED' THEN
    RAISE EXCEPTION 'Abgelehntes Match kann nicht angenommen werden';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER inquiry_matches_keep_declined
BEFORE UPDATE OF status ON inquiry_matches
FOR EACH ROW EXECUTE FUNCTION keep_declined();

-- Bestand: updated_at als Näherung für das Abschlussdatum.
INSERT INTO inquiry_status_history (inquiry_id, to_status, changed_at)
SELECT id, status::text, updated_at FROM inquiries WHERE status::text = 'COMPLETED';

COMMIT;
