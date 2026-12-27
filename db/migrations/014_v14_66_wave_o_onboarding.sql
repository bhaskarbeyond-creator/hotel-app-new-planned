-- AtithiOps V14.66 — Wave O Onboarding, Venue Config, Specialist Licences & Worker Locale Preferences
-- (`B-00`, `B-01`, `B-04`, `A-00`, `A-03`, `W-00`) in schema `atithi_product_v1`.
-- Keeps all prior migrations (001..013) and `atithi_v14` 100% untouched.
-- Reuses canonical `atithi_product_v1.require_tenant_id()`.
-- Fully idempotent (safe to apply repeatedly).
-- Enforces ENABLE + FORCE ROW LEVEL SECURITY scoped to `app.tenant_id`.
-- ₹0 worker fee forever. ZERO worker wallet/balance columns.
-- ZERO raw Aadhaar/PAN/GSTIN/phone/email/exact GPS columns (masked refs & coarse zone codes only).

BEGIN;

CREATE SCHEMA IF NOT EXISTS atithi_product_v1;

-- 1. onboarding_profiles (`B-00`, `B-04`, `A-00`)
CREATE TABLE IF NOT EXISTS atithi_product_v1.onboarding_profiles (
  id             UUID NOT NULL DEFAULT gen_random_uuid(),
  tenant_id      UUID NOT NULL,
  user_id        UUID NOT NULL,
  profile_kind   TEXT NOT NULL CHECK (profile_kind IN ('BUYER', 'AGENCY')),
  plan_tier      TEXT NOT NULL DEFAULT 'PAY_PER_EVENT' CHECK (plan_tier IN ('PAY_PER_EVENT', 'STARTER_15')),
  org_label      TEXT NOT NULL CHECK (char_length(org_label) BETWEEN 1 AND 120),
  tax_ref_masked TEXT NULL CHECK (tax_ref_masked IS NULL OR tax_ref_masked::text COLLATE "C" ~ '^[A-Z0-9-]{4,20}$'),
  status         TEXT NOT NULL CHECK (status IN ('DRAFT', 'SUBMITTED', 'VERIFIED', 'REJECTED')),
  row_version    INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, user_id, profile_kind),
  CONSTRAINT fk_onboarding_profiles_user
    FOREIGN KEY (tenant_id, user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_onboarding_profiles_tenant_updated
  ON atithi_product_v1.onboarding_profiles (tenant_id, updated_at DESC, id DESC);

-- 2. venue_geofence_configs (`B-01`) — coarse zone code + radius only (NO raw lat/lng)
CREATE TABLE IF NOT EXISTS atithi_product_v1.venue_geofence_configs (
  id             UUID NOT NULL DEFAULT gen_random_uuid(),
  tenant_id      UUID NOT NULL,
  buyer_user_id  UUID NOT NULL,
  venue_label    TEXT NOT NULL CHECK (char_length(venue_label) BETWEEN 1 AND 120),
  zone_code      TEXT NOT NULL CHECK (zone_code::text COLLATE "C" ~ '^[A-Z0-9_-]{2,24}$'),
  radius_meters  INTEGER NOT NULL CHECK (radius_meters BETWEEN 50 AND 1000),
  active         BOOLEAN NOT NULL DEFAULT true,
  row_version    INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT fk_venue_geofence_configs_buyer
    FOREIGN KEY (tenant_id, buyer_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_venue_geofence_configs_tenant_created
  ON atithi_product_v1.venue_geofence_configs (tenant_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_venue_geofence_configs_tenant_buyer_created
  ON atithi_product_v1.venue_geofence_configs (tenant_id, buyer_user_id, created_at DESC, id DESC);

-- 3. specialist_licences (`A-03`) — masked ref + expiry date only (no raw binaries/PII)
CREATE TABLE IF NOT EXISTS atithi_product_v1.specialist_licences (
  id                UUID NOT NULL DEFAULT gen_random_uuid(),
  tenant_id         UUID NOT NULL,
  agency_user_id    UUID NOT NULL,
  licence_category  TEXT NOT NULL CHECK (licence_category IN ('BARTENDER', 'FSSAI_FOOD', 'FIRE_SAFETY', 'FIRST_AID')),
  ref_masked        TEXT NOT NULL CHECK (ref_masked::text COLLATE "C" ~ '^[A-Z]{2,4}-[0-9A-F]{4,8}$'),
  expiry_date       DATE NOT NULL,
  status            TEXT NOT NULL CHECK (status IN ('PENDING', 'VERIFIED', 'REJECTED')),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT fk_specialist_licences_agency
    FOREIGN KEY (tenant_id, agency_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_specialist_licences_tenant_created
  ON atithi_product_v1.specialist_licences (tenant_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_specialist_licences_tenant_agency_created
  ON atithi_product_v1.specialist_licences (tenant_id, agency_user_id, created_at DESC, id DESC);

-- 4. user_locale_preferences (`W-00`) — strictly scoped to (tenant_id, user_id)
CREATE TABLE IF NOT EXISTS atithi_product_v1.user_locale_preferences (
  tenant_id   UUID NOT NULL,
  user_id     UUID NOT NULL,
  locale      TEXT NOT NULL CHECK (locale IN ('en', 'te', 'hi')),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id),
  CONSTRAINT fk_user_locale_preferences_user
    FOREIGN KEY (tenant_id, user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

-- Enforce ENABLE + FORCE ROW LEVEL SECURITY on all four Wave O tables
DO $$
DECLARE
  v_table TEXT;
  v_tables TEXT[] := ARRAY[
    'onboarding_profiles',
    'venue_geofence_configs',
    'specialist_licences',
    'user_locale_preferences'
  ];
BEGIN
  FOREACH v_table IN ARRAY v_tables LOOP
    EXECUTE format('ALTER TABLE atithi_product_v1.%I ENABLE ROW LEVEL SECURITY', v_table);
    EXECUTE format('ALTER TABLE atithi_product_v1.%I FORCE ROW LEVEL SECURITY', v_table);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.%I', v_table);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON atithi_product_v1.%I USING (tenant_id = atithi_product_v1.require_tenant_id()) WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id())',
      v_table
    );
  END LOOP;
END $$;

-- Minimal least-privilege grants for `app_runtime` (NO DELETE / TRUNCATE)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT USAGE ON SCHEMA atithi_product_v1 TO app_runtime;
    GRANT EXECUTE ON FUNCTION atithi_product_v1.require_tenant_id() TO app_runtime;
    GRANT SELECT, INSERT, UPDATE ON
      atithi_product_v1.onboarding_profiles,
      atithi_product_v1.venue_geofence_configs,
      atithi_product_v1.specialist_licences,
      atithi_product_v1.user_locale_preferences
    TO app_runtime;
    REVOKE DELETE, TRUNCATE ON
      atithi_product_v1.onboarding_profiles,
      atithi_product_v1.venue_geofence_configs,
      atithi_product_v1.specialist_licences,
      atithi_product_v1.user_locale_preferences
    FROM app_runtime;
  END IF;
END $$;

COMMIT;
