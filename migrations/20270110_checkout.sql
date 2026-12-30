ALTER TABLE billing_events ADD COLUMN checkout_session text UNIQUE;
CREATE TABLE test_checkouts (
 id uuid PRIMARY KEY,
 specialist_id uuid NOT NULL REFERENCES specialist_profiles(id) ON DELETE CASCADE,
 credits integer NOT NULL CHECK(credits>0),
 cents integer NOT NULL CHECK(cents>0),
 session_id text UNIQUE,
 created_at timestamptz NOT NULL DEFAULT now(),
 paid_at timestamptz
);
CREATE INDEX test_checkouts_owner ON test_checkouts(specialist_id,created_at DESC);
