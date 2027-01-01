-- AtithiOps V15.08 — Wave C Webhook Egress Guard (P0-4, hardening for 033u)
-- Additive, double-apply idempotent. `webhook_endpoints` (033u) previously accepted ANY
-- `target_url` matching `^https://`, so a tenant admin could store
-- `https://127.0.0.1:8200/...`, `https://[::1]/`, `https://10.0.0.5/`,
-- `https://169.254.169.254/latest/meta-data/`, `https://user:pass@internal/`, `https://localhost/`
-- and have the delivery worker issue authenticated server-side requests to internal services
-- (SSRF). This migration makes a dangerous target unstorable for EVERY writer, not just the API:
--
--   [1] `wave_c_webhook_host(url)` — deterministic host extractor/validator (immutable, safe in CHECK).
--   [2] CHECK constraints on `webhook_endpoints` rejecting: non-https, credentials (`user:pass@`),
--       IPv4/IPv6 literals, single-label hosts, and internal-only suffixes.
--   [3] `wave_c_webhook_host_allowlist` — explicit per-tenant allowlist (FORCE RLS, append-only).
--       When a tenant has >= 1 allowlist row, only matching hosts (exact or `*.suffix`) are storable.
--   [4] `wave_c_guard_webhook_endpoint()` — BEFORE INSERT/UPDATE trigger applying [2]/[3] with a
--       precise SQLSTATE so the API can answer 422.
--
-- Post-DNS resolution checks, `user:pass@` rejection at delivery time and the redirect cap live in
-- `server/waveCWebhookEgressGuard.ts` (SQL cannot resolve DNS). Keeps 033u/033v untouched.

BEGIN;

CREATE SCHEMA IF NOT EXISTS atithi_product_v1;

-- ============================================================================
-- [1] Host extractor/validator
-- ============================================================================
CREATE OR REPLACE FUNCTION atithi_product_v1.wave_c_webhook_host(p_url text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE
    WHEN p_url IS NULL THEN NULL
    WHEN p_url !~ '^https://' THEN 'INVALID_SCHEME'
    WHEN position('@' IN split_part(split_part(p_url, '://', 2), '/', 1)) > 0 THEN 'INVALID_CREDENTIALS'
    WHEN split_part(split_part(p_url, '://', 2), '/', 1) LIKE '[%' THEN 'INVALID_IP_LITERAL'
    WHEN split_part(split_part(split_part(p_url, '://', 2), '/', 1), ':', 1)
         ~ '^[0-9]{1,3}(\.[0-9]{1,3}){3}$' THEN 'INVALID_IP_LITERAL'
    WHEN split_part(split_part(split_part(p_url, '://', 2), '/', 1), ':', 1) !~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'
      THEN 'INVALID_HOST'
    WHEN split_part(split_part(split_part(p_url, '://', 2), '/', 1), ':', 1)
         ~ '(^|\.)(localhost|local|localdomain|internal|intranet|invalid|test|example|onion|home\.arpa|in-addr\.arpa|ip6\.arpa)$'
      THEN 'INVALID_INTERNAL_HOST'
    WHEN split_part(split_part(split_part(p_url, '://', 2), '/', 1), ':', 1)
         ~ '^(metadata\.google\.internal|metadata\.goog|instance-data)$'
      THEN 'INVALID_INTERNAL_HOST'
    ELSE lower(split_part(split_part(split_part(p_url, '://', 2), '/', 1), ':', 1))
  END;
$$;
REVOKE ALL ON FUNCTION atithi_product_v1.wave_c_webhook_host(text) FROM PUBLIC;

-- ============================================================================
-- [2] Storage-level rejection (all writers, including direct SQL)
-- ============================================================================
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'atithi_product_v1' AND t.relname = 'webhook_endpoints'
       AND c.conname = 'chk_wave_c_webhook_target_not_ssrf'
  ) THEN
    ALTER TABLE atithi_product_v1.webhook_endpoints
      ADD CONSTRAINT chk_wave_c_webhook_target_not_ssrf
      CHECK (
        target_url ~ '^https://'
        AND position('@' IN split_part(split_part(target_url, '://', 2), '/', 1)) = 0
        AND split_part(split_part(target_url, '://', 2), '/', 1) NOT LIKE '[%'
        AND split_part(split_part(split_part(target_url, '://', 2), '/', 1), ':', 1)
            !~ '^[0-9]{1,3}(\.[0-9]{1,3}){3}$'
        AND split_part(split_part(split_part(target_url, '://', 2), '/', 1), ':', 1)
            ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'
        AND split_part(split_part(split_part(target_url, '://', 2), '/', 1), ':', 1)
            !~ '(^|\.)(localhost|local|localdomain|internal|intranet|invalid|test|example|onion|home\.arpa|in-addr\.arpa|ip6\.arpa)$'
        AND split_part(split_part(split_part(target_url, '://', 2), '/', 1), ':', 1)
            !~ '^(metadata\.google\.internal|metadata\.goog|instance-data)$'
      ) NOT VALID;
  END IF;
END $$;

-- Validate in-place when possible (legacy rows may predate the rule; never fail the migration).
DO $$
BEGIN
  BEGIN
    ALTER TABLE atithi_product_v1.webhook_endpoints
      VALIDATE CONSTRAINT chk_wave_c_webhook_target_not_ssrf;
  EXCEPTION WHEN check_violation THEN
    RAISE NOTICE 'chk_wave_c_webhook_target_not_ssrf left NOT VALID: legacy non-conforming rows present';
  END;
END $$;

-- ============================================================================
-- [3] Explicit per-tenant host allowlist (append-only, FORCE RLS)
-- ============================================================================
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_webhook_host_allowlist (
  tenant_id  UUID NOT NULL,
  host       TEXT NOT NULL CHECK (
               host COLLATE "C" ~ '^(\*\.)?[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'
               AND host !~ '(\*)\.\*'
             ),
  created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, host),
  CONSTRAINT fk_wave_c_webhook_host_allowlist_creator
    FOREIGN KEY (tenant_id, created_by)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_wave_c_webhook_host_allowlist_creator
  ON atithi_product_v1.wave_c_webhook_host_allowlist (tenant_id, created_by);

ALTER TABLE atithi_product_v1.wave_c_webhook_host_allowlist ENABLE ROW LEVEL SECURITY;
ALTER TABLE atithi_product_v1.wave_c_webhook_host_allowlist FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.wave_c_webhook_host_allowlist;
CREATE POLICY tenant_isolation ON atithi_product_v1.wave_c_webhook_host_allowlist
  USING (tenant_id = atithi_product_v1.require_tenant_id())
  WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id());
REVOKE ALL ON TABLE atithi_product_v1.wave_c_webhook_host_allowlist FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_wave_c_webhook_host_allowlist_immutable
  ON atithi_product_v1.wave_c_webhook_host_allowlist;
CREATE TRIGGER trg_wave_c_webhook_host_allowlist_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.wave_c_webhook_host_allowlist
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_wave_c_webhook_host_allowlist_no_truncate
  ON atithi_product_v1.wave_c_webhook_host_allowlist;
CREATE TRIGGER trg_wave_c_webhook_host_allowlist_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.wave_c_webhook_host_allowlist
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

-- ============================================================================
-- [4] Endpoint trigger: static rules + allowlist when the tenant opted in
-- ============================================================================
CREATE OR REPLACE FUNCTION atithi_product_v1.wave_c_guard_webhook_endpoint()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, atithi_product_v1 AS $$
DECLARE
  v_host     TEXT;
  v_has_list BOOLEAN;
BEGIN
  v_host := atithi_product_v1.wave_c_webhook_host(NEW.target_url);
  IF v_host = 'INVALID_SCHEME' THEN
    RAISE EXCEPTION 'WEBHOOK_TARGET_SCHEME_FORBIDDEN'
      USING ERRCODE = '23514', CONSTRAINT = 'chk_wave_c_webhook_target_not_ssrf';
  END IF;
  IF v_host = 'INVALID_CREDENTIALS' THEN
    RAISE EXCEPTION 'WEBHOOK_TARGET_CREDENTIALS_FORBIDDEN'
      USING ERRCODE = '23514', CONSTRAINT = 'chk_wave_c_webhook_target_not_ssrf';
  END IF;
  IF v_host = 'INVALID_IP_LITERAL' THEN
    RAISE EXCEPTION 'WEBHOOK_TARGET_IP_LITERAL_FORBIDDEN'
      USING ERRCODE = '23514', CONSTRAINT = 'chk_wave_c_webhook_target_not_ssrf';
  END IF;
  IF v_host = 'INVALID_INTERNAL_HOST' THEN
    RAISE EXCEPTION 'WEBHOOK_TARGET_INTERNAL_HOST_FORBIDDEN'
      USING ERRCODE = '23514', CONSTRAINT = 'chk_wave_c_webhook_target_not_ssrf';
  END IF;
  IF v_host = 'INVALID_HOST' OR v_host IS NULL THEN
    RAISE EXCEPTION 'WEBHOOK_TARGET_HOST_FORBIDDEN'
      USING ERRCODE = '23514', CONSTRAINT = 'chk_wave_c_webhook_target_not_ssrf';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM atithi_product_v1.wave_c_webhook_host_allowlist a
     WHERE a.tenant_id = NEW.tenant_id
  ) INTO v_has_list;

  IF v_has_list AND NOT EXISTS (
    SELECT 1 FROM atithi_product_v1.wave_c_webhook_host_allowlist a
     WHERE a.tenant_id = NEW.tenant_id
       AND (a.host = v_host
            OR (a.host LIKE '*.%' AND v_host LIKE '%' || substr(a.host, 2)))
  ) THEN
    RAISE EXCEPTION 'WEBHOOK_TARGET_NOT_ALLOWLISTED'
      USING ERRCODE = '42501', CONSTRAINT = 'chk_wave_c_webhook_target_allowlisted';
  END IF;

  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION atithi_product_v1.wave_c_guard_webhook_endpoint() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_wave_c_webhook_endpoint_guard ON atithi_product_v1.webhook_endpoints;
CREATE TRIGGER trg_wave_c_webhook_endpoint_guard
  BEFORE INSERT OR UPDATE OF target_url ON atithi_product_v1.webhook_endpoints
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.wave_c_guard_webhook_endpoint();

-- ============================================================================
-- [5] Least-privilege grants
-- ============================================================================
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT USAGE ON SCHEMA atithi_product_v1 TO app_runtime;
    GRANT EXECUTE ON FUNCTION atithi_product_v1.wave_c_webhook_host(text) TO app_runtime;
    GRANT EXECUTE ON FUNCTION atithi_product_v1.wave_c_guard_webhook_endpoint() TO app_runtime;

    REVOKE ALL ON TABLE atithi_product_v1.wave_c_webhook_host_allowlist FROM app_runtime;
    GRANT SELECT, INSERT ON TABLE atithi_product_v1.wave_c_webhook_host_allowlist TO app_runtime;
    REVOKE UPDATE, DELETE, TRUNCATE ON TABLE atithi_product_v1.wave_c_webhook_host_allowlist
      FROM app_runtime;

    REVOKE DELETE, TRUNCATE ON TABLE atithi_product_v1.webhook_endpoints FROM app_runtime;
  END IF;
END $$;

COMMIT;
