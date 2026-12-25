BEGIN;
CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE CHECK (email = lower(email)),
  password_hash text NOT NULL,
  role text NOT NULL CHECK (role IN ('CUSTOMER','SPECIALIST','ADMIN')),
  created_at timestamptz NOT NULL DEFAULT NOW());
CREATE TABLE niches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE, name_de text NOT NULL,
  reference_price_eur numeric(10,2) NOT NULL, price_unit text NOT NULL,
  min_portfolio_items int NOT NULL DEFAULT 1,
  is_active boolean NOT NULL DEFAULT TRUE);
CREATE TABLE specialist_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  company_name text NOT NULL, postal_code text NOT NULL, city text NOT NULL,
  latitude double precision NOT NULL, longitude double precision NOT NULL,
  service_radius_km int NOT NULL CHECK (service_radius_km BETWEEN 1 AND 500),
  verified_master boolean NOT NULL DEFAULT FALSE,
  response_hours_avg numeric(6,1) NOT NULL DEFAULT 48);
CREATE TABLE specialist_niches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  specialist_id uuid NOT NULL REFERENCES specialist_profiles(id) ON DELETE CASCADE,
  niche_id uuid NOT NULL REFERENCES niches(id),
  is_enabled boolean NOT NULL DEFAULT TRUE,
  method_summary_de text NOT NULL DEFAULT '',
  custom_price_eur numeric(10,2),
  UNIQUE (specialist_id, niche_id));
CREATE TABLE portfolio_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  specialist_niche_id uuid NOT NULL REFERENCES specialist_niches(id) ON DELETE CASCADE,
  title text NOT NULL, image_key text NOT NULL);
CREATE TABLE niche_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  specialist_id uuid NOT NULL REFERENCES specialist_profiles(id) ON DELETE CASCADE,
  niche_id uuid NOT NULL REFERENCES niches(id),
  rating int NOT NULL CHECK (rating BETWEEN 1 AND 5));
CREATE TABLE subscription_plans (code text PRIMARY KEY, fee_percent_default numeric(5,2) NOT NULL);
CREATE TABLE specialist_subscriptions (
  specialist_id uuid PRIMARY KEY REFERENCES specialist_profiles(id) ON DELETE CASCADE,
  plan_code text NOT NULL REFERENCES subscription_plans(code),
  status text NOT NULL CHECK (status IN ('ACTIVE','TRIALING','PAST_DUE','CANCELED')));
CREATE TABLE inquiries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES users(id),
  niche_id uuid NOT NULL REFERENCES niches(id),
  status text NOT NULL DEFAULT 'SUBMITTED' CHECK (status IN ('SUBMITTED','MATCHED','QUOTED','BOOKED','COMPLETED','CANCELED')),
  billing_mode_used text NOT NULL DEFAULT 'subscription_slots' CHECK (billing_mode_used IN ('subscription_slots','hybrid_fee')),
  created_at timestamptz NOT NULL DEFAULT NOW(),
  updated_at timestamptz NOT NULL DEFAULT NOW());
CREATE TABLE inquiry_matches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  inquiry_id uuid NOT NULL REFERENCES inquiries(id) ON DELETE CASCADE,
  specialist_id uuid NOT NULL REFERENCES specialist_profiles(id),
  status text NOT NULL CHECK (status IN ('PENDING','QUOTED','ACCEPTED','DECLINED')),
  quoted_amount_eur numeric(12,2),
  platform_fee_eur numeric(12,2) NOT NULL DEFAULT 0,
  UNIQUE (inquiry_id, specialist_id));
INSERT INTO subscription_plans VALUES ('free', 8), ('pro_betrieb', 5), ('atelier_meister', 3);
INSERT INTO niches (id, slug, name_de, reference_price_eur, price_unit) VALUES
 ('33333333-3333-4333-8333-333333333301','mikrozement','Mikrozement',120,'m²'),
 ('33333333-3333-4333-8333-333333333302','denkmalschutz','Denkmalschutz-Details',85,'Std.'),
 ('33333333-3333-4333-8333-333333333303','akustikbau','Akustikbau',95,'m²'),
 ('33333333-3333-4333-8333-333333333304','historische-fliesen','Historische Fliesen',140,'m²'),
 ('33333333-3333-4333-8333-333333333305','sonderanfertigung','Sonderanfertigung',90,'Std.');
COMMIT;
