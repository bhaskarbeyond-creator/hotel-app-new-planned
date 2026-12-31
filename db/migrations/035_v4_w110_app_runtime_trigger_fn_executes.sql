-- AtithiOps — PACK-W110: app_runtime EXECUTE grants for trigger-invoked functions (035)
--
-- W109 (live PG16 trigger-privilege proof) demonstrated that `app_runtime` writes are
-- intercepted by trigger functions on which the runtime role holds NO EXECUTE privilege.
-- PostgreSQL fires a row/statement trigger with the privileges of the role performing the
-- DML (`app_runtime`), so every affected INSERT/UPDATE fails with SQLSTATE 42501
-- ("permission denied for function ..."), which `server/productApi.ts` maps to
-- `403 FORBIDDEN` — i.e. live PG16 suites (waveD / waveJ / waveN) fail at login because
-- the session INSERT triggers cannot run, and every session activity/revocation UPDATE
-- fails the same way.
--
-- This migration is the consolidated, least-privilege catch-up grant set (EXECUTE ONLY —
-- zero table privileges, zero DELETE/TRUNCATE, zero blanket GRANT ALL):
--
--   W109-proven core 5 (login-path trigger-invoked functions):
--     1. atithi_product_v1.lookup_session_user_role(UUID, UUID)
--        SECURITY DEFINER role lookup invoked from the bearer/cookie session guards
--        (033c: trg_sessions_guard / trg_cookie_sessions_guard families). Granted by the
--        033c DO block, but that block silently skips whenever `app_runtime` does not
--        exist yet at apply time (role is provisioned later by the deploy migrate runner
--        / CI role step) — this file is the ordered catch-up re-grant.
--     2. atithi_product_v1.ext038_guard_decision_insert()
--     3. atithi_product_v1.ext038_guard_proposal_insert()
--        BEFORE INSERT guards on the EXT-038 append-only tables app_runtime writes
--        (granted by migration-slices/038, same role-exists skip hazard — re-granted here).
--     4. atithi_product_v1.guard_bearer_session_insert()
--        BEFORE INSERT trigger on atithi_product_v1.sessions — fires on every login
--        session insert; NO prior EXECUTE grant existed anywhere (login 403 root cause).
--     5. atithi_product_v1.guard_cookie_session_insert()
--        BEFORE INSERT trigger on atithi_product_v1.cookie_sessions — fires on every
--        cookie login; NO prior EXECUTE grant existed anywhere (login 403 root cause).
--
--   Remaining trigger functions referenced by tables app_runtime writes (same 42501
--   failure class on every authenticated request / MFA step-up / invoice serial bump):
--     6. atithi_product_v1.guard_bearer_session()
--        BEFORE UPDATE trigger on sessions (last_seen_at / idle / revoke updates —
--        productPgRepository.ts session activity & revocation paths).
--     7. atithi_product_v1.guard_cookie_session()
--        BEFORE UPDATE trigger on cookie_sessions (activity & revocation paths).
--     8. atithi_product_v1.guard_step_up_grant()
--        BEFORE UPDATE trigger on admin_step_up_grants (adminMfa.ts single-use consume).
--     9. atithi_product_v1.guard_gst_serial_counter()
--        BEFORE UPDATE trigger on gst_serial_counters (financeControlsApi GST serial +1).
--
--   `atithi_product_v1.deny_row_mutation()` is deliberately NOT granted: its triggers
--   only fire on DELETE/TRUNCATE, and `app_runtime` holds no DELETE/TRUNCATE privilege on
--   any atithi_product_v1 table (least-privilege invariant), so the function can never be
--   invoked by the runtime role.
--
-- Safety & ordering (mirrors the 033c/034/038 grant-block convention):
--   - Role-existence gated: CI applies prefix-035 files in pass 1 BEFORE the app_runtime
--     role is provisioned; the CI/deploy second pass re-applies 034..038 AFTER role
--     provisioning, so the grants land there. Guarding instead of failing keeps pass 1
--     green without weakening the pass-2 grant (verified by
--     server/v4MissingRouterMounts.test.ts has_function_privilege assertions).
--   - Function-existence gated via to_regprocedure(): keeps this file applicable before
--     migration-slices/038 creates the ext038 guards (CI applies 035 before 038 in pass 1).
--   - Double-apply idempotent: GRANT EXECUTE is inherently idempotent.

BEGIN;

DO $$
DECLARE
  v_fn_name TEXT;
  v_fn_sig  TEXT;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    RAISE NOTICE 'W110 grants skipped: role app_runtime does not exist yet (provisioned by deploy/CI role step; second migration pass re-applies this file)';
    RETURN;
  END IF;

  -- EXECUTE ONLY. Individual, explicit function signatures — no ALL FUNCTIONS, no
  -- blanket grants, no table privileges, no DELETE/TRUNCATE surface.
  FOR v_fn_name, v_fn_sig IN
    SELECT *
    FROM (VALUES
      ('lookup_session_user_role(UUID,UUID)',       'lookup_session_user_role(UUID, UUID)'),
      ('ext038_guard_decision_insert()',            'ext038_guard_decision_insert()'),
      ('ext038_guard_proposal_insert()',            'ext038_guard_proposal_insert()'),
      ('guard_bearer_session_insert()',             'guard_bearer_session_insert()'),
      ('guard_cookie_session_insert()',             'guard_cookie_session_insert()'),
      ('guard_bearer_session()',                    'guard_bearer_session()'),
      ('guard_cookie_session()',                    'guard_cookie_session()'),
      ('guard_step_up_grant()',                     'guard_step_up_grant()'),
      ('guard_gst_serial_counter()',                'guard_gst_serial_counter()')
    ) AS t(fn_key, fn_sig)
  LOOP
    IF to_regprocedure('atithi_product_v1.' || v_fn_sig) IS NOT NULL THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION atithi_product_v1.%s TO app_runtime', v_fn_sig);
    ELSE
      RAISE NOTICE 'W110 grant skipped: atithi_product_v1.% not defined yet at apply time', v_fn_name;
    END IF;
  END LOOP;
END;
$$;

COMMIT;
