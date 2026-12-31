-- AtithiOps V15.06 — Pack W62: Standby Callout Canonical Advisory Lock & 0 <= P <= H Capacity Invariant
-- Additive, double-apply idempotent migration in schema `atithi_product_v1`:
--   1. CREATE OR REPLACE FUNCTION atithi_product_v1.guard_standby_callout_event_transition() so that:
--      (a) The per-batch advisory lock uses the ONE canonical tenant/batch key shared byte-for-byte
--          with server/standbyCalloutsApi.ts (calloutBatchAdvisoryKey):
--              pg_advisory_xact_lock(hashtextextended('standby_callout_batch:' || tenant_id::text || ':' || batch_id::text, 0))
--          The 033d trigger already used this single int8 form, but the API used the DIFFERENT
--          2x-hashtext int4 form (hashtext(tenant), hashtext('callout_batch:' || batch)), which derives
--          different 64-bit locktag values — API and DB trigger could fail to serialize on the same
--          batch (P1: check-then-insert across two non-mutually-exclusive lock spaces).
--      (b) The 033d batch-wide OFFER_ACCEPTED-after-CLAIM_PROMOTED rejection (VETO: breaks multi-headcount
--          H >= 2 standby fulfillment — after the 1st promotion EVERY further accept in the batch was
--          rejected) is replaced by the canonical remaining-capacity invariant 0 <= P <= H, where
--          P = COUNT(DISTINCT offer_id) of CLAIM_PROMOTED events in the batch and
--          H = standby_callout_batches.requested_headcount:
--            - OFFER_ACCEPTED: 23514 STANDBY_OFFER_ACCEPTED_AFTER_CLAIM_PROMOTED iff THIS offer was promoted;
--                              23514 STANDBY_BATCH_CAPACITY_EXHAUSTED iff P >= H.
--            - CLAIM_PROMOTED: 23514 STANDBY_OFFER_ALREADY_PROMOTED iff THIS offer was already promoted;
--                              23514 STANDBY_BATCH_CAPACITY_EXHAUSTED iff P >= H (DB-level cap — previously
--                              enforced only in the API via BATCH_FILLED terminal check).
--   2. H = 1 semantics preserved: 1st promotion succeeds, 2nd promotion (any offer) fails with SQLSTATE
--      23514 STANDBY_BATCH_CAPACITY_EXHAUSTED (previously only the same-offer 2nd promotion was blocked,
--      via the 033b uq_h2_offer_terminal unique index with SQLSTATE 23505; that index remains untouched
--      as defense in depth).
--   3. 032/033b partial UNIQUE indexes, RLS, deny_row_mutation() and app_runtime grants are preserved
--      unchanged; no DDL other than the trigger function replacement is issued.
--
-- Rationale for a NEW 033g_ slice instead of editing 033d_: 033d_ is already applied on provisioned
-- databases — editing a historical migration cannot re-apply there (fresh chains and live DBs would
-- diverge). Repo precedent is strictly additive hardening slices (033b/033c/033d/033e/033f); a
-- CREATE OR REPLACE FUNCTION re-override is the established idempotent mechanism.
-- Safe to apply repeatedly on empty or populated databases.

BEGIN;

CREATE SCHEMA IF NOT EXISTS atithi_product_v1;

-- PACK-W62 canonical tenant/batch advisory lock — MUST stay byte-identical to
-- calloutBatchAdvisoryKey() in server/standbyCalloutsApi.ts:
--   'standby_callout_batch:' || <tenant uuid text lowercase> || ':' || <batch uuid text lowercase>
CREATE OR REPLACE FUNCTION atithi_product_v1.guard_standby_callout_event_transition()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = atithi_product_v1, pg_temp
AS $$
DECLARE
  v_promoted_count     INTEGER;
  v_requested_headcount INTEGER;
BEGIN
  IF NEW.event_code IN ('OFFER_ACCEPTED', 'CLAIM_PROMOTED') THEN
    PERFORM pg_advisory_xact_lock(
      hashtextextended('standby_callout_batch:' || NEW.tenant_id::text || ':' || NEW.batch_id::text, 0)
    );
    IF NEW.offer_id IS NOT NULL THEN
      PERFORM pg_advisory_xact_lock(
        hashtextextended(
          'standby_callout_offer:' || NEW.tenant_id::text || ':' || NEW.batch_id::text || ':' || NEW.offer_id::text,
          0
        )
      );
    END IF;

    SELECT count(DISTINCT e.offer_id)::INT
      INTO v_promoted_count
      FROM atithi_product_v1.standby_callout_events e
     WHERE e.tenant_id = NEW.tenant_id
       AND e.batch_id = NEW.batch_id
       AND e.event_code = 'CLAIM_PROMOTED';

    SELECT scb.requested_headcount
      INTO v_requested_headcount
      FROM atithi_product_v1.standby_callout_batches scb
     WHERE scb.tenant_id = NEW.tenant_id
       AND scb.id = NEW.batch_id;
    v_requested_headcount := COALESCE(v_requested_headcount, 0);
  END IF;

  IF NEW.event_code = 'CLAIM_PROMOTED' THEN
    IF EXISTS (
      SELECT 1
        FROM atithi_product_v1.standby_callout_events e
       WHERE e.tenant_id = NEW.tenant_id
         AND e.offer_id = NEW.offer_id
         AND e.event_code = 'CLAIM_PROMOTED'
    ) THEN
      RAISE EXCEPTION 'STANDBY_OFFER_ALREADY_PROMOTED'
        USING ERRCODE = 'check_violation',
              DETAIL = 'CLAIM_PROMOTED already recorded for this offer (invariant 0 <= P <= H).';
    END IF;
    IF v_promoted_count >= v_requested_headcount THEN
      RAISE EXCEPTION 'STANDBY_BATCH_CAPACITY_EXHAUSTED'
        USING ERRCODE = 'check_violation',
              DETAIL = format(
                'CLAIM_PROMOTED would exceed requested_headcount (promoted=%s, requested_headcount=%s; invariant 0 <= P <= H).',
                v_promoted_count, v_requested_headcount
              );
    END IF;
  END IF;

  IF NEW.event_code = 'OFFER_ACCEPTED' THEN
    IF EXISTS (
      SELECT 1
        FROM atithi_product_v1.standby_callout_events e
       WHERE e.tenant_id = NEW.tenant_id
         AND e.offer_id = NEW.offer_id
         AND e.event_code = 'CLAIM_PROMOTED'
    ) THEN
      RAISE EXCEPTION 'STANDBY_OFFER_ACCEPTED_AFTER_CLAIM_PROMOTED'
        USING ERRCODE = 'check_violation',
              DETAIL = 'OFFER_ACCEPTED cannot be recorded after CLAIM_PROMOTED for the same offer.';
    END IF;
    -- PACK-W62: capacity-aware replacement for the 033d batch-wide rejection (H >= 2 now fulfills).
    IF v_promoted_count >= v_requested_headcount THEN
      RAISE EXCEPTION 'STANDBY_BATCH_CAPACITY_EXHAUSTED'
        USING ERRCODE = 'check_violation',
              DETAIL = format(
                'OFFER_ACCEPTED rejected: all %s seats already promoted (invariant 0 <= P <= H).',
                v_requested_headcount
              );
    END IF;
  END IF;

  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION atithi_product_v1.guard_standby_callout_event_transition() FROM PUBLIC;

COMMIT;