-- Only a SHA-256 of the entire high-entropy signed bearer; never store the raw token.
-- No user identity is needed to prevent replay of a revoked token.
CREATE TABLE revoked_sessions (
 token_hash text PRIMARY KEY CHECK(token_hash ~ '^[0-9a-f]{64}$'),
 expires_at timestamptz NOT NULL,
 revoked_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX revoked_sessions_expiry_idx ON revoked_sessions(expires_at,token_hash);
