-- Existing media and portfolio rows are preserved; unverified historical references
-- are intentionally not considered matching evidence until a new verified upload.
ALTER TABLE media_files ADD COLUMN jpeg_sha256 text CHECK (
  jpeg_sha256 IS NULL OR (mime='image/jpeg' AND jpeg_sha256 ~ '^[0-9a-f]{64}$'));
CREATE VIEW validated_specialist_references AS
  SELECT pi.id,pi.specialist_niche_id,pi.title,pi.image_key,f.jpeg_sha256,sp.user_id AS owner_user_id
  FROM portfolio_items pi JOIN specialist_niches sn ON sn.id=pi.specialist_niche_id
  JOIN specialist_profiles sp ON sp.id=sn.specialist_id
  JOIN media_files f ON f.key=pi.image_key AND f.owner_user_id=sp.user_id
    AND f.mime='image/jpeg' AND f.jpeg_sha256 IS NOT NULL;
CREATE VIEW specialist_niche_readiness AS
  WITH counts AS (
    SELECT specialist_niche_id,count(DISTINCT jpeg_sha256)::int AS reference_count
    FROM validated_specialist_references GROUP BY specialist_niche_id
  ), facts AS (
    SELECT sn.id AS specialist_niche_id,sn.specialist_id,n.id AS niche_id,n.slug,n.name_de,
      sn.method_summary_de, sn.is_enabled AND n.is_active AS enabled,
      sp.latitude BETWEEN -90 AND 90 AND sp.longitude BETWEEN -180 AND 180
        AND sp.service_radius_km BETWEEN 1 AND 500 AND length(trim(sp.company_name))>=2
        AND length(trim(sp.city))>=2 AND sp.postal_code ~ '^[0-9]{4,5}$' AS profile_valid,
      EXISTS(SELECT 1 FROM specialist_tags st WHERE st.specialist_id=sp.id) AS has_tags,
      COALESCE(c.reference_count,0) AS reference_count,GREATEST(n.min_portfolio_items,1) AS required_references
    FROM specialist_niches sn JOIN niches n ON n.id=sn.niche_id
    JOIN specialist_profiles sp ON sp.id=sn.specialist_id
    LEFT JOIN counts c ON c.specialist_niche_id=sn.id
  )
  SELECT *, enabled AND profile_valid AND has_tags AND reference_count>=required_references AS ready FROM facts;
