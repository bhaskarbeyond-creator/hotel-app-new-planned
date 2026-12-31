-- Real local work records; no settlement rail, stored funds or generic event workflow.
BEGIN;
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_handover_notes (
 tenant_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(), booking_id uuid NOT NULL,
 author_id uuid NOT NULL, kind text NOT NULL CHECK(kind IN ('ADMIN_HANDOVER','AGENCY_HANDOVER','BUYER_BRIEFING')),
 note text NOT NULL CHECK(length(note) BETWEEN 1 AND 240 AND note !~ '[0-9]{10,}' AND note !~* '[A-Z]{5}[0-9]{4}[A-Z]' AND note !~ '@' AND note !~ '[[:cntrl:]]'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(tenant_id,id),
 FOREIGN KEY(tenant_id,booking_id) REFERENCES atithi_product_v1.bookings(tenant_id,id),
 FOREIGN KEY(tenant_id,author_id) REFERENCES atithi_product_v1.users(tenant_id,id)
);
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_preference_versions (
 tenant_id uuid NOT NULL, user_id uuid NOT NULL, key text NOT NULL, version int NOT NULL CHECK(version>=1),
 value text NOT NULL,
 CHECK ((key='worker.account.language' AND value IN ('en','te','hi','ta','kn'))
 OR (key IN ('worker.schedule.reminders','buyer.settings.notifications','agency.settings.notifications') AND value IN ('ON','OFF'))),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(tenant_id,user_id,key,version),
 FOREIGN KEY(tenant_id,user_id) REFERENCES atithi_product_v1.users(tenant_id,id)
);
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_prevention_plans (
 tenant_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(), dispute_id uuid NOT NULL, maker_id uuid NOT NULL,
 description text NOT NULL CHECK(length(description) BETWEEN 3 AND 240 AND description !~ '[0-9]{10,}' AND description !~* '[A-Z]{5}[0-9]{4}[A-Z]' AND description !~ '@' AND description !~ '[[:cntrl:]]'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(tenant_id,id),
 FOREIGN KEY(tenant_id,dispute_id) REFERENCES atithi_product_v1.dispute_cases(tenant_id,id),
 FOREIGN KEY(tenant_id,maker_id) REFERENCES atithi_product_v1.users(tenant_id,id),
 UNIQUE(tenant_id,id,maker_id)
);
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_prevention_decisions (
 tenant_id uuid NOT NULL, plan_id uuid NOT NULL, maker_id uuid NOT NULL, checker_id uuid NOT NULL,
 version int NOT NULL CHECK(version=2), decision text NOT NULL CHECK(decision IN ('APPROVED','REJECTED')),
 reason text NOT NULL CHECK(length(reason) BETWEEN 3 AND 240 AND reason !~ '[0-9]{10,}' AND reason !~* '[A-Z]{5}[0-9]{4}[A-Z]' AND reason !~ '@' AND reason !~ '[[:cntrl:]]'),
 grant_hash text NOT NULL CHECK(grant_hash ~ '^[0-9a-f]{64}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(tenant_id,plan_id),
 CHECK(maker_id<>checker_id), FOREIGN KEY(tenant_id,plan_id,maker_id) REFERENCES atithi_product_v1.wave_c_prevention_plans(tenant_id,id,maker_id),
 FOREIGN KEY(tenant_id,checker_id) REFERENCES atithi_product_v1.users(tenant_id,id)
);
-- KYB submission references a previously saved masked agency compliance document.
CREATE UNIQUE INDEX IF NOT EXISTS wave_c_agency_doc_scope ON atithi_product_v1.agency_compliance_docs(tenant_id,id);
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_kyb_requests (
 tenant_id uuid NOT NULL,id uuid NOT NULL DEFAULT gen_random_uuid(),agency_id uuid NOT NULL,document_id uuid NOT NULL,
 provider_state text NOT NULL DEFAULT 'PENDING_PROVIDER' CHECK(provider_state='PENDING_PROVIDER'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(tenant_id,id),
 FOREIGN KEY(tenant_id,agency_id) REFERENCES atithi_product_v1.users(tenant_id,id),
 FOREIGN KEY(tenant_id,document_id) REFERENCES atithi_product_v1.agency_compliance_docs(tenant_id,id)
);
CREATE OR REPLACE FUNCTION atithi_product_v1.wave_c_check_kyb_document() RETURNS trigger LANGUAGE plpgsql SET search_path=atithi_product_v1,pg_temp AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM atithi_product_v1.agency_compliance_docs d WHERE d.tenant_id=NEW.tenant_id AND d.id=NEW.document_id AND d.agency_user_id=NEW.agency_id AND d.doc_type='GST_REG') THEN RAISE EXCEPTION 'WAVE_C_KYB_DOCUMENT_FORBIDDEN' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS wave_c_kyb_document_scope ON atithi_product_v1.wave_c_kyb_requests;
CREATE TRIGGER wave_c_kyb_document_scope BEFORE INSERT ON atithi_product_v1.wave_c_kyb_requests FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.wave_c_check_kyb_document();
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_idempotency (
 tenant_id uuid NOT NULL, actor_id uuid NOT NULL, operation text NOT NULL, idempotency_key text NOT NULL CHECK(idempotency_key ~ '^gm25_([0-9a-f-]{36}|[0-9a-f]{32})$'),
 request_sha256 text NOT NULL CHECK(request_sha256~'^[0-9a-f]{64}$'),
 receipt jsonb NOT NULL CHECK(jsonb_typeof(receipt)='object' AND octet_length(receipt::text)<=8192),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(tenant_id,actor_id,idempotency_key),
 FOREIGN KEY(tenant_id,actor_id) REFERENCES atithi_product_v1.users(tenant_id,id)
);
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_audit_log (
 tenant_id uuid NOT NULL, seq bigint NOT NULL CHECK(seq>=1), actor_id uuid NOT NULL, operation text NOT NULL, subject_id uuid NOT NULL,
 payload_sha256 text NOT NULL CHECK(payload_sha256~'^[0-9a-f]{64}$'),
 previous_sha256 text NOT NULL CHECK(previous_sha256~'^[0-9a-f]{64}$'), entry_sha256 text NOT NULL CHECK(entry_sha256~'^[0-9a-f]{64}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(tenant_id,seq),
 FOREIGN KEY(tenant_id,actor_id) REFERENCES atithi_product_v1.users(tenant_id,id)
);
CREATE OR REPLACE FUNCTION atithi_product_v1.wave_c_chain_insert() RETURNS trigger LANGUAGE plpgsql
SET search_path=atithi_product_v1,pg_temp AS $$
DECLARE prior_seq bigint; prior_hash text;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('wave-c-audit:'||NEW.tenant_id::text,0));
 SELECT seq,entry_sha256 INTO prior_seq,prior_hash FROM atithi_product_v1.wave_c_audit_log WHERE tenant_id=NEW.tenant_id ORDER BY seq DESC LIMIT 1;
 NEW.seq:=coalesce(prior_seq,0)+1; NEW.previous_sha256:=coalesce(prior_hash,repeat('0',64));
 NEW.entry_sha256:=encode(sha256(convert_to(concat_ws('|',NEW.tenant_id,NEW.seq,NEW.actor_id,NEW.operation,NEW.subject_id,NEW.payload_sha256,NEW.previous_sha256),'UTF8')),'hex');
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS wave_c_chain_insert ON atithi_product_v1.wave_c_audit_log;
CREATE TRIGGER wave_c_chain_insert BEFORE INSERT ON atithi_product_v1.wave_c_audit_log FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.wave_c_chain_insert();
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['wave_c_handover_notes','wave_c_preference_versions','wave_c_prevention_plans','wave_c_prevention_decisions','wave_c_kyb_requests','wave_c_idempotency','wave_c_audit_log'] LOOP
  EXECUTE format('ALTER TABLE atithi_product_v1.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE atithi_product_v1.%I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.%I',t);
  EXECUTE format('CREATE POLICY tenant_isolation ON atithi_product_v1.%I USING (tenant_id=atithi_product_v1.require_tenant_id()) WITH CHECK (tenant_id=atithi_product_v1.require_tenant_id())',t);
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
-- Prevent forged and reused checker grants at the database boundary.
ALTER TABLE atithi_product_v1.wave_c_prevention_decisions ADD COLUMN IF NOT EXISTS intent_digest text CHECK(intent_digest ~ '^[0-9a-f]{64}$');
CREATE UNIQUE INDEX IF NOT EXISTS wave_c_prevention_grant_once ON atithi_product_v1.wave_c_prevention_decisions(tenant_id,grant_hash);
CREATE OR REPLACE FUNCTION atithi_product_v1.wave_c_check_decision_grant() RETURNS trigger LANGUAGE plpgsql SET search_path=atithi_product_v1,pg_temp AS $$
BEGIN
 IF NEW.intent_digest IS NULL OR NOT EXISTS (
   SELECT 1 FROM atithi_product_v1.admin_step_up_grants g
   JOIN atithi_product_v1.users u ON (u.tenant_id,u.id)=(g.tenant_id,g.user_id)
   WHERE g.tenant_id=NEW.tenant_id AND g.token_digest=NEW.grant_hash AND g.user_id=NEW.checker_id
     AND g.intent_digest=NEW.intent_digest AND g.consumed_at IS NOT NULL
     AND g.consumed_at>=g.issued_at AND g.consumed_at<=g.expires_at
     AND g.consumed_at>=clock_timestamp()-interval '5 minutes' AND u.role='ADMIN' AND u.active
 ) THEN RAISE EXCEPTION 'WAVE_C_MFA_GRANT_INVALID' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS wave_c_check_decision_grant ON atithi_product_v1.wave_c_prevention_decisions;
CREATE TRIGGER wave_c_check_decision_grant BEFORE INSERT ON atithi_product_v1.wave_c_prevention_decisions FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.wave_c_check_decision_grant();
-- Independently block common identifier/token patterns even for direct SQL writes.
CREATE OR REPLACE FUNCTION atithi_product_v1.wave_c_safe_note(v text) RETURNS boolean LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog AS $$
 SELECT length(v) BETWEEN 1 AND 240
   AND translate(normalize(v,NFKC),'०१२३४५६७८९౦౧౨౩౪౫౬౭౮౯௦௧௨௩௪௫௬௭௮௯೦೧೨೩೪೫೬೭೮೯','0123456789012345678901234567890123456789') !~* '[0-9][ .-]*[0-9][ .-]*[0-9][ .-]*[0-9][ .-]*[0-9][ .-]*[0-9][ .-]*[0-9][ .-]*[0-9][ .-]*[0-9][ .-]*[0-9]'
   AND normalize(v,NFKC) !~* '[A-Z]{5}[0-9]{4}[A-Z]|@|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.|(^|[^a-z])(otp|bearer|token|password|secret)([^a-z]|$)|[+-]?[0-9]{1,3}\.[0-9]{2,}[[:space:],;/]+[+-]?[0-9]{1,3}\.[0-9]{2,}|(^|[^a-z])(lat|lng|lon|latitude|longitude|gps)[[:space:]]*[:=]'
   AND v !~ '[[:cntrl:]]'
$$;
DO $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='atithi_product_v1.wave_c_handover_notes'::regclass AND conname='wave_c_note_safe') THEN
  ALTER TABLE atithi_product_v1.wave_c_handover_notes ADD CONSTRAINT wave_c_note_safe CHECK(atithi_product_v1.wave_c_safe_note(note));
 END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='atithi_product_v1.wave_c_prevention_plans'::regclass AND conname='wave_c_plan_safe') THEN
  ALTER TABLE atithi_product_v1.wave_c_prevention_plans ADD CONSTRAINT wave_c_plan_safe CHECK(atithi_product_v1.wave_c_safe_note(description));
 END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='atithi_product_v1.wave_c_prevention_decisions'::regclass AND conname='wave_c_reason_safe') THEN
  ALTER TABLE atithi_product_v1.wave_c_prevention_decisions ADD CONSTRAINT wave_c_reason_safe CHECK(atithi_product_v1.wave_c_safe_note(reason));
 END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='atithi_product_v1.wave_c_idempotency'::regclass AND conname='wave_c_receipt_projection') THEN
  ALTER TABLE atithi_product_v1.wave_c_idempotency ADD CONSTRAINT wave_c_receipt_projection CHECK(
    receipt ? 'id' AND receipt ? 'status' AND (receipt-'id'-'status'-'version')='{}'::jsonb
    AND receipt->>'id' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-7][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    AND receipt->>'status' IN ('SAVED','LOGGED','OPENED','OPEN','PENDING','PENDING_PROVIDER','APPROVED','REJECTED')
    AND (NOT receipt?'version' OR (jsonb_typeof(receipt->'version')='number' AND receipt->>'version' ~ '^[1-9][0-9]{0,8}$'))
  );
 END IF;
END $$;
CREATE INDEX IF NOT EXISTS wave_c_notes_booking_idx ON atithi_product_v1.wave_c_handover_notes(tenant_id,booking_id,kind,created_at,id);
COMMIT;
