-- 033aa: cross-org appeal checker (stub-gap pack B).
--
-- Policy: an AGENCY user FILES an appeal response (maker). The CHECKER that decides it must be an
-- active ADMIN or BUYER of the same tenant, proven by a consumed, intent-bound MFA step-up grant.
-- MFA enrolment and step-up stay ADMIN/BUYER-only, so an AGENCY user can never be the checker.
--
-- This replaces only the version-2 checker predicate of sgpb_guard_appeal_response() (033v), which
-- required the checker to be an AGENCY team member. The trigger binding is unchanged (CREATE OR REPLACE),
-- and the version-1 maker checks are copied verbatim. Idempotent: safe to re-apply.

CREATE OR REPLACE FUNCTION atithi_product_v1.sgpb_guard_appeal_response()
RETURNS trigger LANGUAGE plpgsql SET search_path = atithi_product_v1, pg_temp AS $$
DECLARE prev record; appeal_status text;
BEGIN
  IF NEW.version = 1 THEN
    IF NEW.state <> 'PROPOSED' THEN
      RAISE EXCEPTION 'SGPB_APPEAL_RESPONSE_VERSION_INVALID' USING ERRCODE = '23514';
    END IF;
    SELECT status INTO appeal_status FROM atithi_product_v1.worker_appeals
     WHERE tenant_id = NEW.tenant_id AND id = NEW.appeal_id;
    IF NOT FOUND OR appeal_status IN ('UPHELD','DISMISSED') THEN
      RAISE EXCEPTION 'SGPB_APPEAL_CLOSED' USING ERRCODE = '23514';
    END IF;
    IF NOT atithi_product_v1.sgpb_agency_actor_scoped(NEW.tenant_id, NEW.agency_id, NEW.maker_id) THEN
      RAISE EXCEPTION 'SGPB_APPEAL_MAKER_FORBIDDEN' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.version = 2 THEN
    SELECT * INTO prev FROM atithi_product_v1.stub_gap_appeal_responses
     WHERE tenant_id = NEW.tenant_id AND id = NEW.id AND version = 1;
    IF NOT FOUND OR prev.state <> 'PROPOSED'
       OR prev.maker_id <> NEW.maker_id OR prev.agency_id <> NEW.agency_id
       OR prev.appeal_id <> NEW.appeal_id OR prev.proposed_outcome <> NEW.proposed_outcome THEN
      RAISE EXCEPTION 'SGPB_APPEAL_RESPONSE_MISMATCH' USING ERRCODE = '23514';
    END IF;
    -- Checker: ADMIN or BUYER of this tenant, with a consumed, intent-bound step-up grant, and NOT an
    -- agency team member of the responding agency (cross-org separation).
    IF NOT EXISTS (
      SELECT 1 FROM atithi_product_v1.admin_step_up_grants g
      JOIN atithi_product_v1.users u ON (u.tenant_id, u.id) = (g.tenant_id, g.user_id)
       WHERE g.tenant_id = NEW.tenant_id AND g.token_digest = NEW.grant_hash
         AND g.user_id = NEW.checker_id AND g.intent_digest = NEW.intent_digest
         AND g.consumed_at IS NOT NULL
         AND g.consumed_at >= g.issued_at AND g.consumed_at <= g.expires_at
         AND g.consumed_at >= clock_timestamp() - interval '5 minutes'
         AND g.issued_at >= clock_timestamp() - interval '5 minutes'
         AND u.role IN ('ADMIN', 'BUYER') AND u.active
    ) OR NOT EXISTS (
      SELECT 1 FROM atithi_product_v1.users c
       WHERE c.tenant_id = NEW.tenant_id AND c.id = NEW.checker_id
         AND c.role IN ('ADMIN', 'BUYER') AND c.active
    ) OR atithi_product_v1.sgpb_agency_actor_scoped(NEW.tenant_id, NEW.agency_id, NEW.checker_id) THEN
      RAISE EXCEPTION 'SGPB_APPEAL_GRANT_INVALID' USING ERRCODE = '23514';
    END IF;
  ELSE
    RAISE EXCEPTION 'SGPB_APPEAL_RESPONSE_VERSION_INVALID' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
