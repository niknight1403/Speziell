-- Bind existing valid, open displayed offers to a new server revision.
-- Historical accepted/declined rows and all financial records remain unchanged.
ALTER TABLE inquiry_matches ADD COLUMN quote_revision uuid;
UPDATE inquiry_matches m SET quote_revision=gen_random_uuid()
FROM inquiries i WHERE i.id=m.inquiry_id AND i.status IN ('MATCHED','QUOTED')
  AND m.status='QUOTED' AND m.quoted_amount_eur>0 AND m.quoted_amount_eur<=1000000;
CREATE UNIQUE INDEX inquiry_matches_quote_revision_unique ON inquiry_matches(quote_revision) WHERE quote_revision IS NOT NULL;
