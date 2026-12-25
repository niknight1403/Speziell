-- Indizes für die Listen und Prüfungen, die bei jedem Seitenaufruf laufen.
CREATE INDEX IF NOT EXISTS inquiries_customer_updated_idx ON inquiries (customer_id, updated_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS inquiries_updated_idx ON inquiries (updated_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS specialist_niches_niche_idx ON specialist_niches (niche_id);
CREATE INDEX IF NOT EXISTS portfolio_items_niche_idx ON portfolio_items (specialist_niche_id);
CREATE INDEX IF NOT EXISTS specialist_proofs_specialist_idx ON specialist_proofs (specialist_id);
CREATE INDEX IF NOT EXISTS niche_reviews_specialist_idx ON niche_reviews (specialist_id, niche_id);
