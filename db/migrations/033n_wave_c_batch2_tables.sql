BEGIN;
-- Versioned local review proposals; terminal decisions are immutable and cannot claim external dispatch.
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_review_proposals (
 tenant_id uuid NOT NULL,id uuid NOT NULL, destination_id text NOT NULL,
 surface text NOT NULL CHECK(surface IN ('ADMIN','BUYER')),
 target_id uuid NOT NULL,property_id uuid,maker_id uuid NOT NULL,
 source_version integer NOT NULL CHECK(source_version>=1),
 prior_value text CHECK(prior_value IS NULL OR length(prior_value)<=100),
 requested_value text, amount_paise bigint CHECK(amount_paise BETWEEN 1 AND 999999999999999999),
 reason text NOT NULL CHECK(atithi_product_v1.wave_c_safe_note(reason) AND length(reason)>=3),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,id),UNIQUE(tenant_id,id,maker_id),
 FOREIGN KEY(tenant_id,maker_id) REFERENCES atithi_product_v1.users(tenant_id,id),
 CHECK ((surface='ADMIN' AND property_id IS NULL AND destination_id LIKE 'admin.%') OR (surface='BUYER' AND property_id IS NOT NULL AND destination_id LIKE 'buyer.%')),
 CONSTRAINT wave_c_review_typed_values CHECK (
 (destination_id IN ('admin.approvals.rate-cards','admin.approvals.credit-limits','admin.approvals.payout-releases','admin.approvals.waivers') AND amount_paise IS NOT NULL AND requested_value IS NULL)
 OR (amount_paise IS NULL AND requested_value IS NOT NULL AND (
 (destination_id='admin.finance.month-close' AND requested_value='SIGN_OFF_RECONCILIATION')
 OR (destination_id='admin.compliance.certifications' AND requested_value IN ('ACCEPT_EVIDENCE','REQUIRE_REMEDIATION'))
 OR (destination_id='admin.disputes.arbitration' AND requested_value IN ('UPHOLD','DISMISS','REMAND'))
 OR (destination_id='admin.compliance.retention' AND CASE WHEN requested_value ~ '^[0-9]{1,4}$' THEN requested_value::int BETWEEN 30 AND 3650 ELSE false END)
 OR (destination_id='admin.tenants.provisioning' AND requested_value IN ('APPROVE_WORKSPACE','REJECT_WORKSPACE'))
 OR (destination_id='admin.tenants.rollouts' AND requested_value IN ('ON','OFF'))
 OR (destination_id='admin.access.mfa-policy' AND requested_value='REQUIRE_MFA')
 OR (destination_id='buyer.approvals.early-release' AND CASE WHEN requested_value ~ '^[0-9]{1,3}$' THEN requested_value::int BETWEEN 1 AND 480 ELSE false END)
 OR (destination_id='buyer.approvals.break-rules' AND CASE WHEN requested_value ~ '^[0-9]{1,3}$' THEN requested_value::int BETWEEN 0 AND 120 ELSE false END)
 OR (destination_id='buyer.approvals.headcount-edits' AND CASE WHEN requested_value ~ '^[0-9]{1,4}$' THEN requested_value::int BETWEEN 1 AND 500 ELSE false END)
 )))
);
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_review_decisions(
 tenant_id uuid NOT NULL,proposal_id uuid NOT NULL,maker_id uuid NOT NULL,checker_id uuid NOT NULL,
 version integer NOT NULL CHECK(version=2),decision text NOT NULL CHECK(decision IN ('APPROVED','REJECTED')),
 reason text NOT NULL CHECK(atithi_product_v1.wave_c_safe_note(reason) AND length(reason)>=3),
 grant_hash text NOT NULL CHECK(grant_hash ~ '^[0-9a-f]{64}$'),
 intent_digest text NOT NULL CHECK(intent_digest ~ '^[0-9a-f]{64}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,proposal_id), UNIQUE(tenant_id,grant_hash),CHECK(maker_id<>checker_id),
 FOREIGN KEY(tenant_id,proposal_id,maker_id) REFERENCES atithi_product_v1.wave_c_review_proposals(tenant_id,id,maker_id),
 FOREIGN KEY(tenant_id,checker_id) REFERENCES atithi_product_v1.users(tenant_id,id)
);
CREATE OR REPLACE FUNCTION atithi_product_v1.wave_c_review_maker() RETURNS trigger LANGUAGE plpgsql SET search_path=atithi_product_v1,pg_temp AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM atithi_product_v1.users u WHERE u.tenant_id=NEW.tenant_id AND u.id=NEW.maker_id AND u.active AND u.role=NEW.surface AND (NEW.surface='ADMIN' OR u.property_id=NEW.property_id)) THEN RAISE EXCEPTION 'WAVE_C_REVIEW_MAKER_FORBIDDEN' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION atithi_product_v1.wave_c_review_checker() RETURNS trigger LANGUAGE plpgsql SET search_path=atithi_product_v1,pg_temp AS $$
BEGIN
 IF NOT EXISTS(
 SELECT 1 FROM atithi_product_v1.admin_step_up_grants g
 JOIN atithi_product_v1.users u ON (u.tenant_id,u.id)=(g.tenant_id,g.user_id)
 JOIN atithi_product_v1.wave_c_review_proposals p ON p.tenant_id=g.tenant_id AND p.id=NEW.proposal_id
 WHERE g.tenant_id=NEW.tenant_id AND g.token_digest=NEW.grant_hash AND g.user_id=NEW.checker_id AND g.intent_digest=NEW.intent_digest
 AND g.consumed_at>=g.issued_at AND g.consumed_at<=g.expires_at AND g.consumed_at>=clock_timestamp()-interval '5 minutes'
 AND g.issued_at>=clock_timestamp()-interval '5 minutes'
 AND u.role=p.surface AND u.active AND (p.surface='ADMIN' OR u.property_id=p.property_id)
 ) THEN RAISE EXCEPTION 'WAVE_C_REVIEW_GRANT_INVALID' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS maker_scope ON atithi_product_v1.wave_c_review_proposals;
CREATE TRIGGER maker_scope BEFORE INSERT ON atithi_product_v1.wave_c_review_proposals FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.wave_c_review_maker();
DROP TRIGGER IF EXISTS checker_scope ON atithi_product_v1.wave_c_review_decisions;
CREATE TRIGGER checker_scope BEFORE INSERT ON atithi_product_v1.wave_c_review_decisions FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.wave_c_review_checker();
CREATE INDEX IF NOT EXISTS wave_c_review_dest ON atithi_product_v1.wave_c_review_proposals(tenant_id,destination_id,created_at,id);
-- Structured check/receipt facts (not generic free-form records).
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_booking_checks (
 tenant_id uuid NOT NULL,id uuid NOT NULL,booking_id uuid NOT NULL,actor_id uuid NOT NULL,
 check_kind text NOT NULL CHECK(check_kind IN ('UNIFORM','VENUE_SAFETY','AGENCY_BRIEFING')),
 outcome text NOT NULL CHECK(outcome IN ('PASS','FAIL','NOT_READY')),
 note text NOT NULL CHECK(atithi_product_v1.wave_c_safe_note(note)),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(tenant_id,id),
 FOREIGN KEY(tenant_id,booking_id) REFERENCES atithi_product_v1.bookings(tenant_id,id),
 FOREIGN KEY(tenant_id,actor_id) REFERENCES atithi_product_v1.users(tenant_id,id)
);
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_dispute_evidence (
 tenant_id uuid NOT NULL,id uuid NOT NULL,dispute_id uuid,appeal_id uuid,actor_id uuid NOT NULL,
 digest_sha256 text NOT NULL CHECK(digest_sha256 ~ '^[0-9a-f]{64}$'),
 note text NOT NULL CHECK(atithi_product_v1.wave_c_safe_note(note)),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(tenant_id,id),
 CHECK((dispute_id IS NULL)<>(appeal_id IS NULL)),
 FOREIGN KEY(tenant_id,dispute_id) REFERENCES atithi_product_v1.dispute_cases(tenant_id,id),
 FOREIGN KEY(tenant_id,actor_id) REFERENCES atithi_product_v1.users(tenant_id,id)
);
CREATE UNIQUE INDEX IF NOT EXISTS wave_c_case_digest ON atithi_product_v1.wave_c_dispute_evidence(tenant_id,dispute_id,actor_id,digest_sha256) WHERE dispute_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS wave_c_appeal_digest ON atithi_product_v1.wave_c_dispute_evidence(tenant_id,appeal_id,actor_id,digest_sha256) WHERE appeal_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_bank_change_requests (
 tenant_id uuid NOT NULL,id uuid NOT NULL,agency_id uuid NOT NULL,profile_id uuid NOT NULL,
 bank_ref_masked text NOT NULL CHECK(bank_ref_masked ~ '^\*{4}[A-Z0-9]{4}$'),
 provider_state text NOT NULL DEFAULT 'PENDING_PROVIDER' CHECK(provider_state='PENDING_PROVIDER'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(tenant_id,id),
 FOREIGN KEY(tenant_id,agency_id) REFERENCES atithi_product_v1.users(tenant_id,id),
 FOREIGN KEY(tenant_id,profile_id) REFERENCES atithi_product_v1.onboarding_profiles(tenant_id,id)
);
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_service_city_versions (
 tenant_id uuid NOT NULL,agency_id uuid NOT NULL,version integer NOT NULL CHECK(version>0),
 city_code text NOT NULL CHECK(city_code ~ '^[A-Z]{2,16}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(tenant_id,agency_id,version),
 FOREIGN KEY(tenant_id,agency_id) REFERENCES atithi_product_v1.users(tenant_id,id)
);
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_venue_protocol_versions (
 tenant_id uuid NOT NULL,property_id uuid NOT NULL,buyer_id uuid NOT NULL,
 protocol text NOT NULL CHECK(protocol IN ('CHECK_IN','WALKTHROUGH','ENTRY_PASS')),
 version integer NOT NULL CHECK(version>0),instruction text NOT NULL CHECK(atithi_product_v1.wave_c_safe_note(instruction)),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(tenant_id,property_id,protocol,version),
 FOREIGN KEY(tenant_id,buyer_id) REFERENCES atithi_product_v1.users(tenant_id,id)
);
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_broadcasts(
 tenant_id uuid NOT NULL,id uuid NOT NULL,author_id uuid NOT NULL,
 recipient_role text NOT NULL CHECK(recipient_role IN ('BUYER','AGENCY')),
 body text NOT NULL CHECK(atithi_product_v1.wave_c_safe_note(body)),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(tenant_id,id),
 FOREIGN KEY(tenant_id,author_id) REFERENCES atithi_product_v1.users(tenant_id,id)
);
-- Finance export artifact is a frozen, bounded read of the authenticated agency's invoice ledger.
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_settlement_exports (
 tenant_id uuid NOT NULL,id uuid NOT NULL,agency_id uuid NOT NULL,
 from_date date NOT NULL,to_date date NOT NULL CHECK(to_date>=from_date AND to_date-from_date<=92),
 row_count integer NOT NULL CHECK(row_count BETWEEN 0 AND 500),
 csv_body text NOT NULL CHECK(octet_length(csv_body)<=65536),
 digest_sha256 text NOT NULL CHECK(digest_sha256=encode(sha256(convert_to(csv_body,'UTF8')),'hex')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(tenant_id,id),
 FOREIGN KEY(tenant_id,agency_id) REFERENCES atithi_product_v1.users(tenant_id,id)
);
-- Real reusable staffing mixes, draft booking revisions, and submission links.
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_booking_templates(
 tenant_id uuid NOT NULL,id uuid NOT NULL,buyer_id uuid NOT NULL,property_id uuid NOT NULL,
 label text NOT NULL CHECK(atithi_product_v1.wave_c_safe_note(label) AND length(label)<=80),
 role_code text NOT NULL CHECK(role_code IN ('BANQUET_SERVER','STEWARD','KITCHEN_HELPER','HOUSEKEEPING','CAPTAIN')),
 headcount integer NOT NULL CHECK(headcount BETWEEN 1 AND 500),
 duration_minutes integer NOT NULL CHECK(duration_minutes BETWEEN 60 AND 720),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(tenant_id,id),
 FOREIGN KEY(tenant_id,buyer_id) REFERENCES atithi_product_v1.users(tenant_id,id)
);
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_booking_draft_versions(
 tenant_id uuid NOT NULL,id uuid NOT NULL,version integer NOT NULL CHECK(version>=1),
 buyer_id uuid NOT NULL,property_id uuid NOT NULL,template_id uuid NOT NULL,
 shift_date date NOT NULL,start_hour integer NOT NULL CHECK(start_hour BETWEEN 0 AND 23),
 headcount integer NOT NULL CHECK(headcount BETWEEN 1 AND 500),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(tenant_id,id,version),
 FOREIGN KEY(tenant_id,buyer_id) REFERENCES atithi_product_v1.users(tenant_id,id),
 FOREIGN KEY(tenant_id,template_id) REFERENCES atithi_product_v1.wave_c_booking_templates(tenant_id,id)
);
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_booking_draft_submissions(
 tenant_id uuid NOT NULL,draft_id uuid NOT NULL,version integer NOT NULL,
 booking_id uuid NOT NULL,buyer_id uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,draft_id),UNIQUE(tenant_id,booking_id),
 FOREIGN KEY(tenant_id,draft_id,version) REFERENCES atithi_product_v1.wave_c_booking_draft_versions(tenant_id,id,version),
 FOREIGN KEY(tenant_id,booking_id) REFERENCES atithi_product_v1.bookings(tenant_id,id),
 FOREIGN KEY(tenant_id,buyer_id) REFERENCES atithi_product_v1.users(tenant_id,id)
);
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_purchase_orders(
 tenant_id uuid NOT NULL,id uuid NOT NULL,buyer_id uuid NOT NULL,booking_id uuid NOT NULL,
 po_ref text NOT NULL CHECK(po_ref ~ '^PO-[A-Z0-9]{4,8}$'),
 cost_centre text NOT NULL CHECK(cost_centre ~ '^[A-Z]{2,8}-[A-Z0-9]{2,6}$'),
 amount_paise bigint NOT NULL CHECK(amount_paise BETWEEN 0 AND 999999999999999999),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(tenant_id,id),
 UNIQUE(tenant_id,buyer_id,po_ref),
 FOREIGN KEY(tenant_id,buyer_id) REFERENCES atithi_product_v1.users(tenant_id,id),
 FOREIGN KEY(tenant_id,booking_id) REFERENCES atithi_product_v1.bookings(tenant_id,id)
);
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_partner_rank_versions(
 tenant_id uuid NOT NULL,buyer_id uuid NOT NULL,version integer NOT NULL CHECK(version>=1),
 agency_id uuid NOT NULL,role_code text NOT NULL CHECK(role_code IN ('BANQUET_SERVER','STEWARD','KITCHEN_HELPER','HOUSEKEEPING','CAPTAIN')),
 priority integer NOT NULL CHECK(priority BETWEEN 1 AND 100),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(tenant_id,buyer_id,version),
 FOREIGN KEY(tenant_id,buyer_id) REFERENCES atithi_product_v1.users(tenant_id,id),
 FOREIGN KEY(tenant_id,agency_id) REFERENCES atithi_product_v1.users(tenant_id,id)
);
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_crew_mix_versions(
 tenant_id uuid NOT NULL,agency_id uuid NOT NULL,version integer NOT NULL CHECK(version>=1),
 role_code text NOT NULL CHECK(role_code IN ('BANQUET_SERVER','STEWARD','KITCHEN_HELPER','HOUSEKEEPING','CAPTAIN')),
 headcount integer NOT NULL CHECK(headcount BETWEEN 1 AND 500),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(tenant_id,agency_id,version),
 FOREIGN KEY(tenant_id,agency_id) REFERENCES atithi_product_v1.users(tenant_id,id)
);
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_reliability_target_versions(
 tenant_id uuid NOT NULL,agency_id uuid NOT NULL,version integer NOT NULL CHECK(version>=1),
 metric text NOT NULL CHECK(metric IN ('FILL_RATE','ATTENDANCE_SLA')),
 target_pct integer NOT NULL CHECK(target_pct BETWEEN 5 AND 100),due_date date NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(tenant_id,agency_id,version),
 FOREIGN KEY(tenant_id,agency_id) REFERENCES atithi_product_v1.users(tenant_id,id)
);
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_booking_link_versions(
 tenant_id uuid NOT NULL,buyer_id uuid NOT NULL,version integer NOT NULL CHECK(version>=1),
 booking_id uuid NOT NULL,system_code text NOT NULL CHECK(system_code IN ('PMS','ERP','BANQUET')),
 external_ref text NOT NULL CHECK(external_ref ~ '^EXT-[A-Z0-9]{4,8}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(tenant_id,buyer_id,version),
 FOREIGN KEY(tenant_id,buyer_id) REFERENCES atithi_product_v1.users(tenant_id,id),
 FOREIGN KEY(tenant_id,booking_id) REFERENCES atithi_product_v1.bookings(tenant_id,id)
);
-- Public anonymous onboarding intake has no synthetic SYSTEM actor and no raw contact identifiers.
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_public_agency_applications(
 tenant_id uuid NOT NULL,id uuid NOT NULL,visitor_hash text NOT NULL CHECK(visitor_hash ~ '^[0-9a-f]{64}$'),
 idempotency_key text NOT NULL CHECK(idempotency_key ~ '^gm25_([0-9a-f-]{36}|[0-9a-f]{32})$'),
 request_sha256 text NOT NULL CHECK(request_sha256 ~ '^[0-9a-f]{64}$'),
 org_label text NOT NULL CHECK(atithi_product_v1.wave_c_safe_note(org_label) AND length(org_label)<=80),
 city_code text NOT NULL CHECK(city_code ~ '^[A-Z]{2,16}$'),
 tax_ref_masked text NOT NULL CHECK(tax_ref_masked ~ '^GST-[A-Z0-9]{4}$'),
 state text NOT NULL DEFAULT 'PENDING_REVIEW' CHECK(state='PENDING_REVIEW'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(tenant_id,id),UNIQUE(tenant_id,idempotency_key)
);
CREATE INDEX IF NOT EXISTS wave_c_public_application_rate ON atithi_product_v1.wave_c_public_agency_applications(tenant_id,created_at,visitor_hash);
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='atithi_product_v1.wave_c_dispute_evidence'::regclass AND conname='wave_c_appeal_evidence_fk') THEN
  ALTER TABLE atithi_product_v1.wave_c_dispute_evidence ADD CONSTRAINT wave_c_appeal_evidence_fk FOREIGN KEY(tenant_id,appeal_id) REFERENCES atithi_product_v1.worker_appeals(tenant_id,id);
 END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='atithi_product_v1.wave_c_review_proposals'::regclass AND conname='wave_c_review_prior_projection') THEN
  ALTER TABLE atithi_product_v1.wave_c_review_proposals ADD CONSTRAINT wave_c_review_prior_projection CHECK(prior_value IS NULL OR prior_value ~ '^([A-Z_][A-Z0-9_-]{0,48}|[0-9]{1,18}|[0-9a-f]{64}|[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z)$');
 END IF;
END $$;
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['wave_c_review_proposals','wave_c_review_decisions','wave_c_booking_checks','wave_c_dispute_evidence','wave_c_bank_change_requests','wave_c_service_city_versions','wave_c_venue_protocol_versions','wave_c_broadcasts','wave_c_settlement_exports','wave_c_booking_templates','wave_c_booking_draft_versions','wave_c_booking_draft_submissions','wave_c_purchase_orders','wave_c_partner_rank_versions','wave_c_crew_mix_versions','wave_c_reliability_target_versions','wave_c_booking_link_versions','wave_c_public_agency_applications'] LOOP
 EXECUTE format('ALTER TABLE atithi_product_v1.%I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('ALTER TABLE atithi_product_v1.%I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.%I',t);
 EXECUTE format('CREATE POLICY tenant_isolation ON atithi_product_v1.%I USING(tenant_id=atithi_product_v1.require_tenant_id()) WITH CHECK(tenant_id=atithi_product_v1.require_tenant_id())',t);
 EXECUTE format('DROP TRIGGER IF EXISTS immutable_row ON atithi_product_v1.%I',t);
 EXECUTE format('CREATE TRIGGER immutable_row BEFORE UPDATE OR DELETE ON atithi_product_v1.%I FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation()',t);
 EXECUTE format('DROP TRIGGER IF EXISTS immutable_truncate ON atithi_product_v1.%I',t);
 EXECUTE format('CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON atithi_product_v1.%I FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation()',t);
 EXECUTE format('REVOKE ALL ON atithi_product_v1.%I FROM PUBLIC',t);
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='app_runtime') THEN
 EXECUTE format('REVOKE ALL ON atithi_product_v1.%I FROM app_runtime',t);
 EXECUTE format('GRANT SELECT,INSERT ON atithi_product_v1.%I TO app_runtime',t);
 END IF;
 END LOOP;
END $$;
COMMIT;
