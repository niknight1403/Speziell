CREATE TABLE pieces (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 maker uuid NOT NULL REFERENCES specialist_profiles(id) ON DELETE CASCADE,
 title text NOT NULL, details text NOT NULL, category text NOT NULL,
 cents integer NOT NULL CHECK(cents>0), photo bytea NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX pieces_feed ON pieces(created_at DESC);
CREATE TABLE piece_requests (
 piece uuid REFERENCES pieces(id) ON DELETE CASCADE,
 buyer uuid REFERENCES users(id) ON DELETE CASCADE,
 message text NOT NULL, email text NOT NULL,
 PRIMARY KEY(piece,buyer)
);
