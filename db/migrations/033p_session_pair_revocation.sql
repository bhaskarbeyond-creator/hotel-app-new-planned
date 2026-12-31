-- Session-family binding for dual-mode login. Apply before deploying paired-login code.
BEGIN;
-- Pre-pair bearer credentials cannot be reliably linked retrospectively. Invalidate once
-- when the column is introduced (requires the privileged migration role, not app_runtime).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
    WHERE table_schema='atithi_product_v1' AND table_name='cookie_sessions' AND column_name='bearer_jti') THEN
    ALTER TABLE atithi_product_v1.cookie_sessions ADD COLUMN bearer_jti uuid;
    UPDATE atithi_product_v1.sessions
    SET revoked_at=now(), last_seen_at=NULL, idle_expires_at=NULL
    WHERE revoked_at IS NULL;
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS uq_session_pair_identity
  ON atithi_product_v1.sessions (tenant_id, user_id, jti);
CREATE UNIQUE INDEX IF NOT EXISTS uq_cookie_bearer_pair
  ON atithi_product_v1.cookie_sessions (tenant_id, bearer_jti) WHERE bearer_jti IS NOT NULL;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fk_cookie_bearer_pair'
    AND conrelid='atithi_product_v1.cookie_sessions'::regclass) THEN
    ALTER TABLE atithi_product_v1.cookie_sessions ADD CONSTRAINT fk_cookie_bearer_pair
      FOREIGN KEY (tenant_id, user_id, bearer_jti)
      REFERENCES atithi_product_v1.sessions (tenant_id, user_id, jti);
  END IF;
END $$;
-- All cookie revocation paths (logout, rotation, selected device, revoke others,
-- role change, expiry) revoke the paired bearer in the same transaction.
CREATE OR REPLACE FUNCTION atithi_product_v1.revoke_paired_bearer()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, atithi_product_v1 AS $$
BEGIN
  IF OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL AND NEW.bearer_jti IS NOT NULL THEN
    UPDATE atithi_product_v1.sessions
      SET revoked_at = NEW.revoked_at, last_seen_at = NULL, idle_expires_at = NULL
      WHERE tenant_id = NEW.tenant_id AND user_id = NEW.user_id
        AND jti = NEW.bearer_jti AND revoked_at IS NULL;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION atithi_product_v1.revoke_paired_bearer() FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT EXECUTE ON FUNCTION atithi_product_v1.revoke_paired_bearer() TO app_runtime;
  END IF;
END $$;
DROP TRIGGER IF EXISTS trg_cookie_revoke_paired_bearer ON atithi_product_v1.cookie_sessions;
CREATE TRIGGER trg_cookie_revoke_paired_bearer AFTER UPDATE OF revoked_at ON atithi_product_v1.cookie_sessions
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.revoke_paired_bearer();
COMMIT;
