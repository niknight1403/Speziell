-- Private, operator-only pilot. No public exposure, communications or billing hooks.
CREATE TABLE speziell_pilot (
  id smallint PRIMARY KEY CHECK (id = 1),
  state text NOT NULL DEFAULT 'ready' CHECK (state IN ('ready','running','paused','finished')),
  started_at timestamptz,
  ends_at timestamptz,
  legal_verified_at timestamptz,
  legal_evidence text,
  legal_verified_by uuid REFERENCES users(id) ON DELETE SET NULL,
  snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  last_tick_at timestamptz,
  decision text CHECK (decision IN ('continue','revise','stop')),
  decision_evidence text,
  CHECK ((started_at IS NULL AND ends_at IS NULL) OR ends_at = started_at + interval '336 hours')
);
INSERT INTO speziell_pilot (id) VALUES (1);

CREATE TABLE pilot_candidates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 2 AND 160),
  city text NOT NULL CHECK (char_length(city) BETWEEN 2 AND 120),
  niche text NOT NULL CHECK (niche IN ('mikrozement','sonderanfertigung')),
  source_url text NOT NULL CHECK (char_length(source_url) BETWEEN 8 AND 500),
  evidence text NOT NULL CHECK (char_length(evidence) BETWEEN 12 AND 1000),
  name_key text NOT NULL UNIQUE,
  url_key text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'candidate' CHECK (status IN ('candidate','opted_in','approved','feedback','active','withdrawn')),
  consent_at timestamptz,
  approved_at timestamptz,
  feedback_at timestamptz,
  activated_at timestamptz,
  profile_id uuid UNIQUE REFERENCES specialist_profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status NOT IN ('opted_in','approved','feedback','active') OR consent_at IS NOT NULL),
  CHECK (status NOT IN ('approved','feedback','active') OR approved_at IS NOT NULL),
  CHECK (status NOT IN ('feedback','active') OR feedback_at IS NOT NULL),
  CHECK (status <> 'active' OR activated_at IS NOT NULL)
);
CREATE TABLE pilot_inquiries (
  inquiry_id uuid PRIMARY KEY REFERENCES inquiries(id) ON DELETE CASCADE,
  operator_id uuid REFERENCES users(id) ON DELETE SET NULL,
  evidence text NOT NULL CHECK (char_length(evidence) BETWEEN 12 AND 1000),
  linked_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE pilot_audit (
  id bigserial PRIMARY KEY,
  actor_id uuid REFERENCES users(id) ON DELETE SET NULL,
  event text NOT NULL,
  candidate_id uuid REFERENCES pilot_candidates(id) ON DELETE SET NULL,
  evidence text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX pilot_audit_recent_idx ON pilot_audit (created_at DESC, id DESC);
