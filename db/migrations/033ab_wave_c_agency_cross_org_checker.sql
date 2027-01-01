-- 033ab: cross-org checker for agency reviews (Wave C batch 3: agency.onboarding.agreements and
-- agency.disputes.appeals).
--
-- Policy (owner-approved Option 1, cross-org Maker != Checker): an AGENCY user FILES the review (maker).
-- The CHECKER that decides it must be an active ADMIN or BUYER of the same tenant, proven by a consumed,
-- intent-bound MFA step-up grant, and must not be the maker. MFA enrolment and step-up stay ADMIN/BUYER-only.
--
-- This replaces only the checker predicate of wave_c_agency_checker() (033o), which required the checker to
-- be an AGENCY user. The trigger binding is unchanged (CREATE OR REPLACE). Same-org separation is kept by the
-- maker check. Idempotent: safe to re-apply.

CREATE OR REPLACE FUNCTION atithi_product_v1.wave_c_agency_checker()
RETURNS trigger LANGUAGE plpgsql SET search_path = atithi_product_v1, pg_temp AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM atithi_product_v1.admin_step_up_grants g
      JOIN atithi_product_v1.users u ON (u.tenant_id, u.id) = (g.tenant_id, g.user_id)
      JOIN atithi_product_v1.wave_c_agency_reviews p ON p.tenant_id = g.tenant_id AND p.id = NEW.proposal_id
     WHERE g.tenant_id = NEW.tenant_id
       AND g.token_digest = NEW.grant_hash
       AND g.user_id = NEW.checker_id
       AND g.intent_digest = NEW.intent_digest
       AND g.consumed_at >= g.issued_at
       AND g.consumed_at <= g.expires_at
       AND g.consumed_at >= clock_timestamp() - interval '5 minutes'
       AND g.issued_at >= clock_timestamp() - interval '5 minutes'
       AND u.role IN ('ADMIN', 'BUYER')
       AND u.active
       AND p.maker_id <> NEW.checker_id
  ) THEN
    RAISE EXCEPTION 'WAVE_C_AGENCY_CHECKER_INVALID' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
