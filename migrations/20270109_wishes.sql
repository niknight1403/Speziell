CREATE TABLE wishes (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 customer uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 title text NOT NULL, region text NOT NULL, description text NOT NULL,
 budget integer NOT NULL CHECK (budget BETWEEN 1 AND 1000000),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
 created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL DEFAULT now()+interval '30 days'
);
CREATE INDEX wishes_owner ON wishes(customer);
CREATE INDEX wishes_feed ON wishes(status,created_at DESC);
CREATE TABLE wish_responses (
 wish uuid REFERENCES wishes(id) ON DELETE CASCADE,
 maker uuid REFERENCES specialist_profiles(id) ON DELETE CASCADE,
 message text NOT NULL, email text NOT NULL,
 PRIMARY KEY(wish,maker)
);
