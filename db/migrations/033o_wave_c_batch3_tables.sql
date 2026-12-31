BEGIN;
-- Local operational records. Append-only revisions; no payment or identity-provider success states.
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_payout_batches (
 tenant_id uuid NOT NULL,id uuid NOT NULL,actor_id uuid NOT NULL,
 amount_paise bigint NOT NULL CHECK(amount_paise BETWEEN 1 AND 999999999999999999),
 version int NOT NULL DEFAULT 1 CHECK(version=1),state text NOT NULL DEFAULT 'PENDING_PROVIDER' CHECK(state='PENDING_PROVIDER'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(tenant_id,id),
 FOREIGN KEY(tenant_id,actor_id) REFERENCES atithi_product_v1.users(tenant_id,id)
);
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_payout_batch_items (
 tenant_id uuid NOT NULL,batch_id uuid NOT NULL,tracker_id uuid NOT NULL,
 amount_paise bigint NOT NULL CHECK(amount_paise BETWEEN 1 AND 999999999999999999),
 PRIMARY KEY(tenant_id,batch_id,tracker_id),UNIQUE(tenant_id,tracker_id),
 FOREIGN KEY(tenant_id,batch_id) REFERENCES atithi_product_v1.wave_c_payout_batches(tenant_id,id),
 FOREIGN KEY(tenant_id,tracker_id) REFERENCES atithi_product_v1.worker_payout_trackers(tenant_id,id)
);
CREATE OR REPLACE FUNCTION atithi_product_v1.wave_c_payout_item_source() RETURNS trigger LANGUAGE plpgsql SET search_path=atithi_product_v1,pg_temp AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM atithi_product_v1.worker_payout_trackers t WHERE t.tenant_id=NEW.tenant_id AND t.id=NEW.tracker_id AND t.status IN ('FAILED','SCHEDULED_SANDBOX') AND t.worker_fee_paise=0 AND t.gross_amount_paise=NEW.amount_paise) THEN RAISE EXCEPTION 'WAVE_C_PAYOUT_SOURCE_INVALID' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION atithi_product_v1.wave_c_payout_batch_total() RETURNS trigger LANGUAGE plpgsql SET search_path=atithi_product_v1,pg_temp AS $$
DECLARE batch uuid; expected bigint; total numeric; items bigint;
BEGIN
 IF TG_TABLE_NAME='wave_c_payout_batches' THEN batch:=NEW.id; ELSE batch:=NEW.batch_id; END IF;
 SELECT amount_paise INTO expected FROM atithi_product_v1.wave_c_payout_batches WHERE tenant_id=NEW.tenant_id AND id=batch;
 SELECT count(*),coalesce(sum(amount_paise),0) INTO items,total FROM atithi_product_v1.wave_c_payout_batch_items WHERE tenant_id=NEW.tenant_id AND batch_id=batch;
 IF items<1 OR items>6 OR total<>expected THEN RAISE EXCEPTION 'WAVE_C_PAYOUT_TOTAL_INVALID' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS payout_item_source ON atithi_product_v1.wave_c_payout_batch_items;
CREATE TRIGGER payout_item_source BEFORE INSERT ON atithi_product_v1.wave_c_payout_batch_items FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.wave_c_payout_item_source();
DROP TRIGGER IF EXISTS payout_batch_total ON atithi_product_v1.wave_c_payout_batches;
CREATE CONSTRAINT TRIGGER payout_batch_total AFTER INSERT ON atithi_product_v1.wave_c_payout_batches DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.wave_c_payout_batch_total();
DROP TRIGGER IF EXISTS payout_item_total ON atithi_product_v1.wave_c_payout_batch_items;
CREATE CONSTRAINT TRIGGER payout_item_total AFTER INSERT ON atithi_product_v1.wave_c_payout_batch_items DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.wave_c_payout_batch_total();
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_message_templates (
 tenant_id uuid NOT NULL,id uuid NOT NULL,version int NOT NULL CHECK(version>=1),actor_id uuid NOT NULL,
 channel text NOT NULL CHECK(channel IN ('SMS','WHATSAPP')),template_code text NOT NULL CHECK(template_code ~ '^[A-Z][A-Z_0-9]{2,39}$'),
 template_text text NOT NULL CHECK(atithi_product_v1.wave_c_safe_note(template_text) AND length(template_text) BETWEEN 3 AND 160),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(tenant_id,version),UNIQUE(tenant_id,id),
 FOREIGN KEY(tenant_id,actor_id) REFERENCES atithi_product_v1.users(tenant_id,id)
);
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_api_clients (
 tenant_id uuid NOT NULL,id uuid NOT NULL,version int NOT NULL CHECK(version>=1),actor_id uuid NOT NULL,
 client_label text NOT NULL CHECK(atithi_product_v1.wave_c_safe_note(client_label) AND length(client_label) BETWEEN 3 AND 60),
 client_scope text NOT NULL CHECK(client_scope IN ('REPORTS_READ','STATUS_READ')),
 client_state text NOT NULL CHECK(client_state IN ('ACTIVE','REVOKED')),
 secret_hash text NOT NULL CHECK(secret_hash ~ '^[0-9a-f]{64}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(tenant_id,version),UNIQUE(tenant_id,id),UNIQUE(tenant_id,secret_hash),
 FOREIGN KEY(tenant_id,actor_id) REFERENCES atithi_product_v1.users(tenant_id,id)
);
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_quota_versions (
 tenant_id uuid NOT NULL,id uuid NOT NULL,version int NOT NULL CHECK(version>=1),actor_id uuid NOT NULL,
 active_booking_cap int NOT NULL CHECK(active_booking_cap BETWEEN 1 AND 10000),
 headcount_cap int NOT NULL CHECK(headcount_cap BETWEEN 1 AND 500),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(tenant_id,version),UNIQUE(tenant_id,id),
 FOREIGN KEY(tenant_id,actor_id) REFERENCES atithi_product_v1.users(tenant_id,id)
);
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_maintenance_versions (
 tenant_id uuid NOT NULL,id uuid NOT NULL,version int NOT NULL CHECK(version>=1),actor_id uuid NOT NULL,
 maintenance_state text NOT NULL CHECK(maintenance_state IN ('NORMAL','MAINTENANCE')),ends_at date NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(tenant_id,version),UNIQUE(tenant_id,id),
 FOREIGN KEY(tenant_id,actor_id) REFERENCES atithi_product_v1.users(tenant_id,id)
);
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_ip_versions (
 tenant_id uuid NOT NULL,id uuid NOT NULL,version int NOT NULL CHECK(version>=1),actor_id uuid NOT NULL,
 rule_state text NOT NULL CHECK(rule_state IN ('ENABLED','DISABLED')),network cidr NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(tenant_id,version),UNIQUE(tenant_id,id),
 FOREIGN KEY(tenant_id,actor_id) REFERENCES atithi_product_v1.users(tenant_id,id)
);
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_invitation_versions (
 tenant_id uuid NOT NULL,id uuid NOT NULL,version int NOT NULL CHECK(version>=1),actor_id uuid NOT NULL,
 target_user_id uuid NOT NULL,scope_id uuid NOT NULL,target_role text NOT NULL CHECK(target_role IN ('BUYER','AGENCY')),
 invite_state text NOT NULL CHECK(invite_state IN ('ISSUE','REVOKE')),code_hash text NOT NULL CHECK(code_hash ~ '^[0-9a-f]{64}$'),
 expires_at timestamptz NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,version),UNIQUE(tenant_id,id),UNIQUE(tenant_id,code_hash),
 FOREIGN KEY(tenant_id,actor_id) REFERENCES atithi_product_v1.users(tenant_id,id),
 FOREIGN KEY(tenant_id,target_user_id) REFERENCES atithi_product_v1.users(tenant_id,id),
 CHECK(expires_at>created_at AND expires_at<=created_at+interval '24 hours 1 minute')
);
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_invite_acceptances (
 tenant_id uuid NOT NULL,id uuid NOT NULL,invitation_id uuid NOT NULL,visitor_hash text NOT NULL CHECK(visitor_hash ~ '^[0-9a-f]{64}$'),
 idempotency_key text NOT NULL CHECK(idempotency_key ~ '^gm25_([0-9a-f-]{36}|[0-9a-f]{32})$'),
 request_sha256 text NOT NULL CHECK(request_sha256 ~ '^[0-9a-f]{64}$'),version int NOT NULL DEFAULT 1 CHECK(version=1),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(tenant_id,id),UNIQUE(tenant_id,invitation_id),UNIQUE(tenant_id,idempotency_key),
 FOREIGN KEY(tenant_id,invitation_id) REFERENCES atithi_product_v1.wave_c_invitation_versions(tenant_id,id)
);
CREATE OR REPLACE FUNCTION atithi_product_v1.wave_c_invite_valid() RETURNS trigger LANGUAGE plpgsql SET search_path=atithi_product_v1,pg_temp AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM atithi_product_v1.wave_c_invitation_versions i JOIN atithi_product_v1.users u ON (u.tenant_id,u.id)=(i.tenant_id,i.target_user_id)
 WHERE i.tenant_id=NEW.tenant_id AND i.id=NEW.invitation_id AND i.code_hash=NEW.request_sha256 AND i.invite_state='ISSUE' AND i.expires_at>clock_timestamp() AND u.active AND u.role=i.target_role
 AND NOT EXISTS(SELECT 1 FROM atithi_product_v1.wave_c_invitation_versions n WHERE n.tenant_id=i.tenant_id AND n.target_user_id=i.target_user_id AND n.scope_id=i.scope_id AND n.version>i.version)) THEN RAISE EXCEPTION 'WAVE_C_INVITE_INVALID' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS invite_valid ON atithi_product_v1.wave_c_invite_acceptances;
CREATE TRIGGER invite_valid BEFORE INSERT ON atithi_product_v1.wave_c_invite_acceptances FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.wave_c_invite_valid();
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_public_invite_audit (
 tenant_id uuid NOT NULL,seq bigint NOT NULL,visitor_hash text NOT NULL CHECK(visitor_hash ~ '^[0-9a-f]{64}$'),
 acceptance_id uuid NOT NULL,previous_sha256 text NOT NULL CHECK(previous_sha256 ~ '^[0-9a-f]{64}$'),entry_sha256 text NOT NULL CHECK(entry_sha256 ~ '^[0-9a-f]{64}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(tenant_id,seq),UNIQUE(tenant_id,acceptance_id),
 FOREIGN KEY(tenant_id,acceptance_id) REFERENCES atithi_product_v1.wave_c_invite_acceptances(tenant_id,id)
);
CREATE OR REPLACE FUNCTION atithi_product_v1.wave_c_invite_chain() RETURNS trigger LANGUAGE plpgsql SET search_path=atithi_product_v1,pg_temp AS $$
DECLARE last_seq bigint; last_hash text;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('wave-c-invite-audit:'||NEW.tenant_id::text,0));
 SELECT seq,entry_sha256 INTO last_seq,last_hash FROM atithi_product_v1.wave_c_public_invite_audit WHERE tenant_id=NEW.tenant_id ORDER BY seq DESC LIMIT 1;
 NEW.seq:=coalesce(last_seq,0)+1; NEW.previous_sha256:=coalesce(last_hash,repeat('0',64));
 NEW.entry_sha256:=encode(sha256(convert_to(concat_ws('|',NEW.tenant_id,NEW.seq,NEW.visitor_hash,NEW.acceptance_id,NEW.previous_sha256),'UTF8')),'hex');
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS invite_chain ON atithi_product_v1.wave_c_public_invite_audit;
CREATE TRIGGER invite_chain BEFORE INSERT ON atithi_product_v1.wave_c_public_invite_audit FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.wave_c_invite_chain();
-- Buyer property selection is constrained to primary property or an accepted admin-issued scoped invitation.
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_buyer_property_versions (
 tenant_id uuid NOT NULL,id uuid NOT NULL,buyer_id uuid NOT NULL,property_id uuid NOT NULL,version int NOT NULL CHECK(version>=1),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(tenant_id,buyer_id,version),UNIQUE(tenant_id,id),
 FOREIGN KEY(tenant_id,buyer_id) REFERENCES atithi_product_v1.users(tenant_id,id)
);
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_buyer_team_versions (
 tenant_id uuid NOT NULL,id uuid NOT NULL,property_id uuid NOT NULL,actor_id uuid NOT NULL,member_id uuid NOT NULL,version int NOT NULL CHECK(version>=1),
 member_state text NOT NULL CHECK(member_state IN ('ACTIVE','REVOKED')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(tenant_id,property_id,version),UNIQUE(tenant_id,id),
 FOREIGN KEY(tenant_id,actor_id) REFERENCES atithi_product_v1.users(tenant_id,id),
 FOREIGN KEY(tenant_id,member_id) REFERENCES atithi_product_v1.users(tenant_id,id),CHECK(actor_id<>member_id)
);
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_buyer_approval_versions (
 tenant_id uuid NOT NULL,id uuid NOT NULL,property_id uuid NOT NULL,actor_id uuid NOT NULL,version int NOT NULL CHECK(version>=1),
 approval_cap_paise bigint NOT NULL CHECK(approval_cap_paise BETWEEN 0 AND 999999999999999999),
 approval_headcount int NOT NULL CHECK(approval_headcount BETWEEN 1 AND 500),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(tenant_id,property_id,version),UNIQUE(tenant_id,id),
 FOREIGN KEY(tenant_id,actor_id) REFERENCES atithi_product_v1.users(tenant_id,id)
);
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_agency_team_versions (
 tenant_id uuid NOT NULL,id uuid NOT NULL,agency_id uuid NOT NULL,member_id uuid NOT NULL,version int NOT NULL CHECK(version>=1),
 member_state text NOT NULL CHECK(member_state IN ('ACTIVE','REVOKED')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(tenant_id,agency_id,version),UNIQUE(tenant_id,id),
 FOREIGN KEY(tenant_id,agency_id) REFERENCES atithi_product_v1.users(tenant_id,id),
 FOREIGN KEY(tenant_id,member_id) REFERENCES atithi_product_v1.users(tenant_id,id),CHECK(agency_id<>member_id)
);
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_agency_privacy_versions (
 tenant_id uuid NOT NULL,id uuid NOT NULL,agency_id uuid NOT NULL,version int NOT NULL CHECK(version>=1),
 export_allowed boolean NOT NULL,retention_days int NOT NULL CHECK(retention_days BETWEEN 30 AND 3650),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(tenant_id,agency_id,version),UNIQUE(tenant_id,id),
 FOREIGN KEY(tenant_id,agency_id) REFERENCES atithi_product_v1.users(tenant_id,id)
);
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_agency_reviews (
 tenant_id uuid NOT NULL,id uuid NOT NULL,agency_id uuid NOT NULL,maker_id uuid NOT NULL,target_id uuid NOT NULL,
 review_kind text NOT NULL CHECK(review_kind IN ('AGREEMENT','APPEAL')),source_version int NOT NULL CHECK(source_version>=1),
 requested_value text NOT NULL,reason text NOT NULL CHECK(atithi_product_v1.wave_c_safe_note(reason) AND length(reason)>=3),
 version int NOT NULL DEFAULT 1 CHECK(version=1),created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,id),UNIQUE(tenant_id,id,maker_id),
 FOREIGN KEY(tenant_id,agency_id) REFERENCES atithi_product_v1.users(tenant_id,id),
 FOREIGN KEY(tenant_id,maker_id) REFERENCES atithi_product_v1.users(tenant_id,id),
 CHECK((review_kind='AGREEMENT' AND requested_value ~ '^[0-9a-f]{64}$') OR (review_kind='APPEAL' AND requested_value IN ('UPHOLD','DISMISS','REMAND')))
);
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_agency_review_decisions (
 tenant_id uuid NOT NULL,proposal_id uuid NOT NULL,maker_id uuid NOT NULL,checker_id uuid NOT NULL,
 version int NOT NULL CHECK(version=2),decision text NOT NULL CHECK(decision IN ('APPROVED','REJECTED')),
 reason text NOT NULL CHECK(atithi_product_v1.wave_c_safe_note(reason) AND length(reason)>=3),
 grant_hash text NOT NULL CHECK(grant_hash ~ '^[0-9a-f]{64}$'),intent_digest text NOT NULL CHECK(intent_digest ~ '^[0-9a-f]{64}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(tenant_id,proposal_id),UNIQUE(tenant_id,grant_hash),CHECK(maker_id<>checker_id),
 FOREIGN KEY(tenant_id,proposal_id,maker_id) REFERENCES atithi_product_v1.wave_c_agency_reviews(tenant_id,id,maker_id),
 FOREIGN KEY(tenant_id,checker_id) REFERENCES atithi_product_v1.users(tenant_id,id)
);
CREATE OR REPLACE FUNCTION atithi_product_v1.wave_c_agency_checker() RETURNS trigger LANGUAGE plpgsql SET search_path=atithi_product_v1,pg_temp AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM atithi_product_v1.admin_step_up_grants g
 JOIN atithi_product_v1.users u ON (u.tenant_id,u.id)=(g.tenant_id,g.user_id)
 JOIN atithi_product_v1.wave_c_agency_reviews p ON p.tenant_id=g.tenant_id AND p.id=NEW.proposal_id
 WHERE g.tenant_id=NEW.tenant_id AND g.token_digest=NEW.grant_hash AND g.user_id=NEW.checker_id AND g.intent_digest=NEW.intent_digest
 AND g.consumed_at>=g.issued_at AND g.consumed_at<=g.expires_at AND g.consumed_at>=clock_timestamp()-interval '5 minutes'
 AND g.issued_at>=clock_timestamp()-interval '5 minutes' AND u.role='AGENCY' AND u.active
 AND (p.agency_id=u.id OR (SELECT member_state FROM atithi_product_v1.wave_c_agency_team_versions m WHERE m.tenant_id=p.tenant_id AND m.agency_id=p.agency_id AND m.member_id=u.id ORDER BY version DESC LIMIT 1)='ACTIVE' AND EXISTS(SELECT 1 FROM atithi_product_v1.wave_c_invitation_versions i JOIN atithi_product_v1.wave_c_invite_acceptances a ON (a.tenant_id,a.invitation_id)=(i.tenant_id,i.id) WHERE i.tenant_id=p.tenant_id AND i.target_user_id=u.id AND i.scope_id=p.agency_id AND i.target_role='AGENCY' AND i.invite_state='ISSUE' AND NOT EXISTS(SELECT 1 FROM atithi_product_v1.wave_c_invitation_versions n WHERE n.tenant_id=i.tenant_id AND n.target_user_id=i.target_user_id AND n.scope_id=i.scope_id AND n.version>i.version)))
 ) THEN RAISE EXCEPTION 'WAVE_C_AGENCY_CHECKER_INVALID' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS agency_checker ON atithi_product_v1.wave_c_agency_review_decisions;
CREATE TRIGGER agency_checker BEFORE INSERT ON atithi_product_v1.wave_c_agency_review_decisions FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.wave_c_agency_checker();
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_agency_hold_versions (
 tenant_id uuid NOT NULL,id uuid NOT NULL,agency_id uuid NOT NULL,invoice_id uuid NOT NULL,version int NOT NULL CHECK(version IN (1,2)),
 amount_paise bigint NOT NULL CHECK(amount_paise BETWEEN 1 AND 999999999999999999),
 state text NOT NULL CHECK((version=1 AND state='HOLD_REQUESTED') OR (version=2 AND state='RELEASE_REQUESTED')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(tenant_id,id,version),UNIQUE(tenant_id,invoice_id,version),
 FOREIGN KEY(tenant_id,agency_id) REFERENCES atithi_product_v1.users(tenant_id,id),
 FOREIGN KEY(tenant_id,invoice_id) REFERENCES atithi_product_v1.gst_invoices(tenant_id,id)
);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['wave_c_payout_batches','wave_c_payout_batch_items','wave_c_message_templates','wave_c_api_clients','wave_c_quota_versions','wave_c_maintenance_versions','wave_c_ip_versions','wave_c_invitation_versions','wave_c_invite_acceptances','wave_c_public_invite_audit','wave_c_buyer_property_versions','wave_c_buyer_team_versions','wave_c_buyer_approval_versions','wave_c_agency_team_versions','wave_c_agency_privacy_versions','wave_c_agency_reviews','wave_c_agency_review_decisions','wave_c_agency_hold_versions'] LOOP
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
-- Preserve the closed prior receipt projection and narrowly extend operation-specific states.
ALTER TABLE atithi_product_v1.wave_c_idempotency DROP CONSTRAINT IF EXISTS wave_c_receipt_projection;
ALTER TABLE atithi_product_v1.wave_c_idempotency ADD CONSTRAINT wave_c_receipt_projection CHECK(
 receipt ? 'id' AND receipt ? 'status' AND (receipt-'id'-'status'-'version')='{}'::jsonb
 AND receipt->>'id' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-7][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
 AND (receipt->>'status' IN ('SAVED','LOGGED','OPENED','OPEN','PENDING','PENDING_PROVIDER','APPROVED','REJECTED')
 OR (operation='admin.adapters.api-clients' AND receipt->>'status' IN ('ACTIVE','LOCAL_ONLY','REVOKED'))
 OR (operation='admin.access.invitations' AND receipt->>'status'='REVOKED')
 OR (operation='buyer.venues.multi-property' AND receipt->>'status'='SELECTED')
 OR (operation='agency.settlements.holds' AND receipt->>'status' IN ('HOLD_REQUESTED','RELEASE_REQUESTED')))
 AND (NOT receipt?'version' OR (jsonb_typeof(receipt->'version')='number' AND receipt->>'version' ~ '^[1-9][0-9]{0,8}$'))
);
COMMIT;
