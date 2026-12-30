CREATE TABLE piece_favorites (
  account uuid REFERENCES users(id) ON DELETE CASCADE,
  piece uuid REFERENCES pieces(id) ON DELETE CASCADE,
  PRIMARY KEY(account,piece)
);
CREATE INDEX piece_favorites_piece ON piece_favorites(piece);
ALTER TABLE niche_reviews ADD COLUMN inquiry_id uuid UNIQUE REFERENCES inquiries(id) ON DELETE CASCADE;
