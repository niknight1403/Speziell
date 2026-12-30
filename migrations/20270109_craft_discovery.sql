-- Bounded internal collection feed uses the identical timestamp/id keyset as
-- cards. Keep owner index and current visibility/moderation constraints.
CREATE INDEX craft_collections_feed ON craft_collections(status,submitted_at DESC,id);
