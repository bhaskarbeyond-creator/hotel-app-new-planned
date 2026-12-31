-- Stub-gap pack B: buyer.venues.map/zones, buyer.invoices.gst-downloads,
-- buyer.analytics.exports, agency.disputes.appeals, worker.safety.emergency.
-- Additive + idempotent (double-apply safe). Real PG16 FORCE RLS backend logic only:
-- no UI, no stored worker GPS, no external provider success states.
-- Reuses canonical venue_geofence_configs / gst_invoices / worker_appeals /
-- sos_events / safety_case_events; adds frozen export artifacts, agency appeal
-- response versions, emergency contact directory, and SOS incident versions.
BEGIN;

CREATE SCHEMA IF NOT EXISTS atithi_product_v1;

-- ---------------------------------------------------------------------------
-- 1. buyer.venues.map / buyer.venues.zones — canonical gate/zone configuration
--    Extends venue_geofence_configs (014/027) with capacity, bounded check-in
--    rules and coarse VENUE-level gate anchor coordinates. Gate anchors are
--    property configuration entered by the buyer; they are never worker GPS
--    traces and no per-worker coordinate column exists anywhere in this pack.
-- ---------------------------------------------------------------------------
ALTER TABLE atithi_product_v1.venue_geofence_configs
  ADD COLUMN IF NOT EXISTS capacity INTEGER NOT NULL DEFAULT 50;
ALTER TABLE atithi_product_v1.venue_geofence_configs
  ADD COLUMN IF NOT EXISTS check_in_rule TEXT NOT NULL DEFAULT 'QR_AND_MANUAL';
ALTER TABLE atithi_product_v1.venue_geofence_configs
  ADD COLUMN IF NOT EXISTS check_in_open_before_minutes INTEGER NOT NULL DEFAULT 60;
ALTER TABLE atithi_product_v1.venue_geofence_configs
  ADD COLUMN IF NOT EXISTS check_in_close_after_minutes INTEGER NOT NULL DEFAULT 60;
ALTER TABLE atithi_product_v1.venue_geofence_configs
  ADD COLUMN IF NOT EXISTS gate_label TEXT;
ALTER TABLE atithi_product_v1.venue_geofence_configs
  ADD COLUMN IF NOT EXISTS gate_latitude NUMERIC(9,6);
ALTER TABLE atithi_product_v1.venue_geofence_configs
  ADD COLUMN IF NOT EXISTS gate_longitude NUMERIC(10,6);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='chk_sgpb_venue_capacity'
    AND conrelid='atithi_product_v1.venue_geofence_configs'::regclass) THEN
    ALTER TABLE atithi_product_v1.venue_geofence_configs ADD CONSTRAINT chk_sgpb_venue_capacity
      CHECK (capacity BETWEEN 1 AND 10000);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='chk_sgpb_venue_checkin_rule'
    AND conrelid='atithi_product_v1.venue_geofence_configs'::regclass) THEN
    ALTER TABLE atithi_product_v1.venue_geofence_configs ADD CONSTRAINT chk_sgpb_venue_checkin_rule
      CHECK (check_in_rule IN ('QR_ONLY','QR_AND_MANUAL','MANUAL_ONLY','DISABLED'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='chk_sgpb_venue_checkin_window'
    AND conrelid='atithi_product_v1.venue_geofence_configs'::regclass) THEN
    ALTER TABLE atithi_product_v1.venue_geofence_configs ADD CONSTRAINT chk_sgpb_venue_checkin_window
      CHECK (check_in_open_before_minutes BETWEEN 0 AND 480
        AND check_in_close_after_minutes BETWEEN 0 AND 480
        AND check_in_open_before_minutes + check_in_close_after_minutes BETWEEN 1 AND 720);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='chk_sgpb_venue_gate_coords'
    AND conrelid='atithi_product_v1.venue_geofence_configs'::regclass) THEN
    ALTER TABLE atithi_product_v1.venue_geofence_configs ADD CONSTRAINT chk_sgpb_venue_gate_coords
      CHECK ((gate_latitude IS NULL) = (gate_longitude IS NULL)
        AND (gate_latitude IS NULL OR (gate_latitude BETWEEN -90 AND 90 AND gate_longitude BETWEEN -180 AND 180))
        AND NOT (gate_latitude = 0 AND gate_longitude = 0));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='chk_sgpb_venue_gate_label'
    AND conrelid='atithi_product_v1.venue_geofence_configs'::regclass) THEN
    ALTER TABLE atithi_product_v1.venue_geofence_configs ADD CONSTRAINT chk_sgpb_venue_gate_label
      CHECK (gate_label IS NULL OR (length(gate_label) BETWEEN 3 AND 80 AND atithi_product_v1.wave_c_safe_note(gate_label)));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_sgpb_venue_prop_active
  ON atithi_product_v1.venue_geofence_configs (tenant_id, property_id, active, zone_code);

-- ---------------------------------------------------------------------------
-- 2. buyer.invoices.gst-downloads / buyer.analytics.exports — frozen artifacts
--    Body is generated server-side from gst_invoices (BigInt paise rendered as
--    decimal strings in the artifact) or from M3-suppressed analytics buckets.
--    digest_sha256 is bound to the frozen body by CHECK, so a stored artifact
--    can never silently diverge from its checksum.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS atithi_product_v1.stub_gap_export_artifacts (
  tenant_id          UUID NOT NULL,
  id                 UUID NOT NULL DEFAULT gen_random_uuid(),
  owner_user_id      UUID NOT NULL,
  kind               TEXT NOT NULL CHECK (kind IN ('GST_INVOICE_CSV','ANALYTICS_CSV')),
  invoice_id         UUID,
  report_key         TEXT NOT NULL CHECK (report_key ~ '^[a-z0-9.-]{4,64}$'),
  from_date          DATE NOT NULL,
  to_date            DATE NOT NULL CHECK (to_date >= from_date AND to_date - from_date <= 92),
  row_count          INTEGER NOT NULL CHECK (row_count BETWEEN 0 AND 500),
  distinct_worker_count INTEGER NOT NULL DEFAULT 0 CHECK (distinct_worker_count >= 0),
  suppressed_bucket_count INTEGER NOT NULL DEFAULT 0 CHECK (suppressed_bucket_count >= 0),
  body_text          TEXT NOT NULL CHECK (octet_length(body_text) <= 131072),
  digest_sha256      TEXT NOT NULL CHECK (digest_sha256 ~ '^[0-9a-f]{64}$'
                     AND digest_sha256 = encode(sha256(convert_to(body_text,'UTF8')),'hex')),
  idempotency_key    TEXT NOT NULL CHECK (idempotency_key ~ '^gm25_([0-9a-f-]{36}|[0-9a-f]{32})$'),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, owner_user_id, idempotency_key),
  CHECK ((kind = 'GST_INVOICE_CSV') = (invoice_id IS NOT NULL)),
  CHECK (kind = 'ANALYTICS_CSV' OR (distinct_worker_count = 0 AND suppressed_bucket_count = 0)),
  FOREIGN KEY (tenant_id, owner_user_id) REFERENCES atithi_product_v1.users (tenant_id, id),
  FOREIGN KEY (tenant_id, invoice_id) REFERENCES atithi_product_v1.gst_invoices (tenant_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_sgpb_gst_artifact_invoice
  ON atithi_product_v1.stub_gap_export_artifacts (tenant_id, owner_user_id, invoice_id)
  WHERE kind = 'GST_INVOICE_CSV';
CREATE INDEX IF NOT EXISTS idx_sgpb_art_owner_created
  ON atithi_product_v1.stub_gap_export_artifacts (tenant_id, owner_user_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_sgpb_art_invoice_id
  ON atithi_product_v1.stub_gap_export_artifacts (tenant_id, invoice_id);
CREATE INDEX IF NOT EXISTS idx_sgpb_art_kind_created
  ON atithi_product_v1.stub_gap_export_artifacts (tenant_id, kind, created_at DESC, id DESC);

-- One append-only audit row per authorized artifact download.
CREATE TABLE IF NOT EXISTS atithi_product_v1.stub_gap_export_downloads (
  tenant_id     UUID NOT NULL,
  id            UUID NOT NULL DEFAULT gen_random_uuid(),
  artifact_id   UUID NOT NULL,
  actor_id      UUID NOT NULL,
  digest_sha256 TEXT NOT NULL CHECK (digest_sha256 ~ '^[0-9a-f]{64}$'),
  idempotency_key TEXT CHECK (idempotency_key IS NULL OR length(idempotency_key) BETWEEN 1 AND 128),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, artifact_id) REFERENCES atithi_product_v1.stub_gap_export_artifacts (tenant_id, id),
  FOREIGN KEY (tenant_id, actor_id) REFERENCES atithi_product_v1.users (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS idx_sgpb_dl_artifact
  ON atithi_product_v1.stub_gap_export_downloads (tenant_id, artifact_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_sgpb_dl_actor
  ON atithi_product_v1.stub_gap_export_downloads (tenant_id, actor_id);

CREATE OR REPLACE FUNCTION atithi_product_v1.sgpb_guard_export_download()
RETURNS trigger LANGUAGE plpgsql SET search_path = atithi_product_v1, pg_temp AS $$
DECLARE expected text;
BEGIN
  SELECT digest_sha256 INTO expected FROM atithi_product_v1.stub_gap_export_artifacts
   WHERE tenant_id = NEW.tenant_id AND id = NEW.artifact_id;
  IF NOT FOUND OR expected <> NEW.digest_sha256 THEN
    RAISE EXCEPTION 'SGPB_DOWNLOAD_DIGEST_MISMATCH' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS sgpb_guard_export_download ON atithi_product_v1.stub_gap_export_downloads;
CREATE TRIGGER sgpb_guard_export_download BEFORE INSERT ON atithi_product_v1.stub_gap_export_downloads
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.sgpb_guard_export_download();

-- ---------------------------------------------------------------------------
-- 3. agency.disputes.appeals — REAL worker fairness appeal responses.
--    Append-only versions bound to canonical worker_appeals (NOT dispute_cases):
--    v1 PROPOSED by an agency-scoped maker; v2 terminal by a different agency
--    checker holding a fresh consumed MFA step-up grant (maker != checker is
--    enforced by CHECK + trigger, grant validity by trigger). Every version
--    also writes the canonical safety_case_events audit chain.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS atithi_product_v1.stub_gap_appeal_responses (
  tenant_id          UUID NOT NULL,
  id                 UUID NOT NULL,
  version            INTEGER NOT NULL CHECK (version >= 1),
  appeal_id          UUID NOT NULL,
  agency_id          UUID NOT NULL,
  maker_id           UUID NOT NULL,
  checker_id         UUID,
  proposed_outcome   TEXT NOT NULL CHECK (proposed_outcome IN ('UPHOLD','DISMISS','REMAND')),
  state              TEXT NOT NULL CHECK (state IN ('PROPOSED','UPHELD','DISMISSED','REMANDED','REJECTED')),
  response_note      TEXT NOT NULL,
  appeal_row_version INTEGER NOT NULL CHECK (appeal_row_version >= 1),
  safety_proposal_event_id UUID,
  grant_hash         TEXT CHECK (grant_hash IS NULL OR grant_hash ~ '^[0-9a-f]{64}$'),
  intent_digest      TEXT CHECK (intent_digest IS NULL OR intent_digest ~ '^[0-9a-f]{64}$'),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, id, version),
  CHECK (checker_id IS NULL OR maker_id <> checker_id),
  CHECK ((version = 1 AND state = 'PROPOSED' AND checker_id IS NULL AND grant_hash IS NULL AND intent_digest IS NULL)
      OR (version = 2 AND state IN ('UPHELD','DISMISSED','REMANDED','REJECTED')
          AND checker_id IS NOT NULL AND grant_hash IS NOT NULL AND intent_digest IS NOT NULL)),
  CHECK (length(response_note) BETWEEN 3 AND 240 AND atithi_product_v1.wave_c_safe_note(response_note)),
  FOREIGN KEY (tenant_id, appeal_id) REFERENCES atithi_product_v1.worker_appeals (tenant_id, id),
  FOREIGN KEY (tenant_id, agency_id) REFERENCES atithi_product_v1.users (tenant_id, id),
  FOREIGN KEY (tenant_id, maker_id) REFERENCES atithi_product_v1.users (tenant_id, id),
  FOREIGN KEY (tenant_id, checker_id) REFERENCES atithi_product_v1.users (tenant_id, id),
  FOREIGN KEY (tenant_id, safety_proposal_event_id) REFERENCES atithi_product_v1.safety_case_events (tenant_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_sgpb_appeal_pending
  ON atithi_product_v1.stub_gap_appeal_responses (tenant_id, appeal_id) WHERE state = 'PROPOSED';
CREATE INDEX IF NOT EXISTS idx_sgpb_apresp_appeal
  ON atithi_product_v1.stub_gap_appeal_responses (tenant_id, appeal_id, created_at DESC, id DESC, version DESC);
CREATE INDEX IF NOT EXISTS idx_sgpb_apresp_agency
  ON atithi_product_v1.stub_gap_appeal_responses (tenant_id, agency_id, created_at DESC, id DESC, version DESC);
CREATE INDEX IF NOT EXISTS idx_sgpb_apresp_maker
  ON atithi_product_v1.stub_gap_appeal_responses (tenant_id, maker_id);
CREATE INDEX IF NOT EXISTS idx_sgpb_apresp_checker
  ON atithi_product_v1.stub_gap_appeal_responses (tenant_id, checker_id);
CREATE INDEX IF NOT EXISTS idx_sgpb_apresp_safety
  ON atithi_product_v1.stub_gap_appeal_responses (tenant_id, safety_proposal_event_id);

CREATE OR REPLACE FUNCTION atithi_product_v1.sgpb_agency_actor_scoped(p_tenant uuid, p_agency uuid, p_actor uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path = atithi_product_v1, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM atithi_product_v1.users u
     WHERE u.tenant_id = p_tenant AND u.id = p_actor AND u.role = 'AGENCY' AND u.active
       AND (p_actor = p_agency OR EXISTS (
         SELECT 1 FROM atithi_product_v1.wave_c_agency_team_versions m
          WHERE m.tenant_id = p_tenant AND m.agency_id = p_agency AND m.member_id = p_actor
            AND m.member_state = 'ACTIVE'
            AND NOT EXISTS (SELECT 1 FROM atithi_product_v1.wave_c_agency_team_versions n
                     WHERE n.tenant_id = m.tenant_id AND n.agency_id = m.agency_id
                       AND n.member_id = m.member_id AND n.version > m.version))))
$$;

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
    IF NOT EXISTS (
      SELECT 1 FROM atithi_product_v1.admin_step_up_grants g
      JOIN atithi_product_v1.users u ON (u.tenant_id, u.id) = (g.tenant_id, g.user_id)
       WHERE g.tenant_id = NEW.tenant_id AND g.token_digest = NEW.grant_hash
         AND g.user_id = NEW.checker_id AND g.intent_digest = NEW.intent_digest
         AND g.consumed_at IS NOT NULL
         AND g.consumed_at >= g.issued_at AND g.consumed_at <= g.expires_at
         AND g.consumed_at >= clock_timestamp() - interval '5 minutes'
         AND g.issued_at >= clock_timestamp() - interval '5 minutes'
         AND u.role = 'AGENCY' AND u.active
    ) OR NOT atithi_product_v1.sgpb_agency_actor_scoped(NEW.tenant_id, NEW.agency_id, NEW.checker_id) THEN
      RAISE EXCEPTION 'SGPB_APPEAL_GRANT_INVALID' USING ERRCODE = '23514';
    END IF;
  ELSE
    RAISE EXCEPTION 'SGPB_APPEAL_RESPONSE_VERSION_INVALID' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS sgpb_guard_appeal_response ON atithi_product_v1.stub_gap_appeal_responses;
CREATE TRIGGER sgpb_guard_appeal_response BEFORE INSERT ON atithi_product_v1.stub_gap_appeal_responses
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.sgpb_guard_appeal_response();

-- ---------------------------------------------------------------------------
-- 4. worker.safety.emergency — emergency contact directory (buyer mutable,
--    masked references only) + monitored SOS incident escalation versions.
--    SOS facts stay in canonical sos_events; ack/escalation audit stays in
--    safety_case_events; this table is the incident state machine ledger.
--    External SMS/call dispatch is NEVER recorded as successful here: the
--    dispatch route returns 503 PROVIDER_UNAVAILABLE when no provider adapter
--    is configured (provider_state DISPATCHED is reserved, never faked).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS atithi_product_v1.stub_gap_emergency_contacts (
  tenant_id   UUID NOT NULL,
  id          UUID NOT NULL DEFAULT gen_random_uuid(),
  buyer_id    UUID NOT NULL,
  property_id UUID NOT NULL,
  contact_kind TEXT NOT NULL CHECK (contact_kind IN ('VENUE_SECURITY','VENUE_MANAGER','AGENCY_DISPATCH','MEDICAL_DESK','NATIONAL_EMERGENCY')),
  label       TEXT NOT NULL CHECK (length(label) BETWEEN 3 AND 80 AND atithi_product_v1.wave_c_safe_note(label)),
  contact_ref_masked TEXT NOT NULL CHECK (contact_ref_masked ~ '^\+\d{2}-\d{2}\*{4}\d{2}$'),
  is_primary  BOOLEAN NOT NULL DEFAULT false,
  active      BOOLEAN NOT NULL DEFAULT true,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  created_by  UUID NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, buyer_id) REFERENCES atithi_product_v1.users (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES atithi_product_v1.users (tenant_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_sgpb_contact_primary
  ON atithi_product_v1.stub_gap_emergency_contacts (tenant_id, property_id, contact_kind)
  WHERE is_primary AND active;
CREATE INDEX IF NOT EXISTS idx_sgpb_contact_buyer_prop
  ON atithi_product_v1.stub_gap_emergency_contacts (tenant_id, buyer_id, property_id, active);
CREATE INDEX IF NOT EXISTS idx_sgpb_contact_created_by
  ON atithi_product_v1.stub_gap_emergency_contacts (tenant_id, created_by);
CREATE INDEX IF NOT EXISTS idx_sgpb_contact_property
  ON atithi_product_v1.stub_gap_emergency_contacts (tenant_id, property_id, active, contact_kind);

CREATE OR REPLACE FUNCTION atithi_product_v1.sgpb_guard_contact_update()
RETURNS trigger LANGUAGE plpgsql SET search_path = atithi_product_v1, pg_temp AS $$
BEGIN
  IF OLD.tenant_id IS DISTINCT FROM NEW.tenant_id OR OLD.id IS DISTINCT FROM NEW.id
     OR OLD.buyer_id IS DISTINCT FROM NEW.buyer_id OR OLD.property_id IS DISTINCT FROM NEW.property_id
     OR OLD.created_by IS DISTINCT FROM NEW.created_by OR NEW.row_version <> OLD.row_version + 1 THEN
    RAISE EXCEPTION 'SGPB_CONTACT_UPDATE_INVALID' USING ERRCODE = '23514';
  END IF;
  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS sgpb_guard_contact_update ON atithi_product_v1.stub_gap_emergency_contacts;
CREATE TRIGGER sgpb_guard_contact_update BEFORE UPDATE ON atithi_product_v1.stub_gap_emergency_contacts
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.sgpb_guard_contact_update();

CREATE TABLE IF NOT EXISTS atithi_product_v1.stub_gap_sos_incidents (
  tenant_id      UUID NOT NULL,
  sos_id         UUID NOT NULL,
  version        INTEGER NOT NULL CHECK (version >= 1),
  actor_id       UUID NOT NULL,
  state          TEXT NOT NULL CHECK (state IN ('TRIGGERED','ACKNOWLEDGED','ESCALATED','CONTAINED','CLOSED')),
  note           TEXT NOT NULL CHECK (length(note) BETWEEN 3 AND 240 AND atithi_product_v1.wave_c_safe_note(note)),
  provider_state TEXT NOT NULL DEFAULT 'LOCAL_RECORDED'
                   CHECK (provider_state IN ('LOCAL_RECORDED','PROVIDER_UNAVAILABLE','DISPATCHED')),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, sos_id, version),
  FOREIGN KEY (tenant_id, sos_id) REFERENCES atithi_product_v1.sos_events (tenant_id, id),
  FOREIGN KEY (tenant_id, actor_id) REFERENCES atithi_product_v1.users (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS idx_sgpb_sos_actor
  ON atithi_product_v1.stub_gap_sos_incidents (tenant_id, actor_id, created_at DESC);

CREATE OR REPLACE FUNCTION atithi_product_v1.sgpb_guard_sos_incident()
RETURNS trigger LANGUAGE plpgsql SET search_path = atithi_product_v1, pg_temp AS $$
DECLARE prev_state text; allowed boolean;
BEGIN
  IF NEW.version = 1 THEN
    IF NEW.state <> 'TRIGGERED' THEN
      RAISE EXCEPTION 'SGPB_SOS_TRANSITION_INVALID' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  SELECT state INTO prev_state FROM atithi_product_v1.stub_gap_sos_incidents
   WHERE tenant_id = NEW.tenant_id AND sos_id = NEW.sos_id AND version = NEW.version - 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'SGPB_SOS_TRANSITION_INVALID' USING ERRCODE = '23514';
  END IF;
  allowed := (prev_state, NEW.state) IN (
    ('TRIGGERED','ACKNOWLEDGED'), ('TRIGGERED','ESCALATED'),
    ('ACKNOWLEDGED','ESCALATED'), ('ACKNOWLEDGED','CONTAINED'),
    ('ESCALATED','CONTAINED'), ('ESCALATED','CLOSED'),
    ('CONTAINED','CLOSED'));
  IF NOT allowed THEN
    RAISE EXCEPTION 'SGPB_SOS_TRANSITION_INVALID' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS sgpb_guard_sos_incident ON atithi_product_v1.stub_gap_sos_incidents;
CREATE TRIGGER sgpb_guard_sos_incident BEFORE INSERT ON atithi_product_v1.stub_gap_sos_incidents
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.sgpb_guard_sos_incident();

-- ---------------------------------------------------------------------------
-- 5. FORCE ROW LEVEL SECURITY + append-only guards + least-privilege grants
-- ---------------------------------------------------------------------------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['stub_gap_export_artifacts','stub_gap_export_downloads','stub_gap_appeal_responses','stub_gap_emergency_contacts','stub_gap_sos_incidents'] LOOP
    EXECUTE format('ALTER TABLE atithi_product_v1.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE atithi_product_v1.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.%I', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON atithi_product_v1.%I USING (tenant_id = atithi_product_v1.require_tenant_id()) WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id())', t);
    EXECUTE format('DROP TRIGGER IF EXISTS immutable_truncate ON atithi_product_v1.%I', t);
    EXECUTE format('CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON atithi_product_v1.%I FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation()', t);
    EXECUTE format('REVOKE ALL ON atithi_product_v1.%I FROM PUBLIC', t);
  END LOOP;
  -- Append-only ledgers: no UPDATE/DELETE for anyone through app_runtime.
  FOREACH t IN ARRAY ARRAY['stub_gap_export_artifacts','stub_gap_export_downloads','stub_gap_appeal_responses','stub_gap_sos_incidents'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS immutable_row ON atithi_product_v1.%I', t);
    EXECUTE format('CREATE TRIGGER immutable_row BEFORE UPDATE OR DELETE ON atithi_product_v1.%I FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation()', t);
  END LOOP;
  -- Emergency contacts are buyer-mutable directory rows: UPDATE allowed, DELETE denied.
  EXECUTE 'DROP TRIGGER IF EXISTS immutable_row_contact ON atithi_product_v1.stub_gap_emergency_contacts';
  EXECUTE 'CREATE TRIGGER immutable_row_contact BEFORE DELETE ON atithi_product_v1.stub_gap_emergency_contacts FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation()';

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    EXECUTE 'GRANT USAGE ON SCHEMA atithi_product_v1 TO app_runtime';
    EXECUTE 'GRANT SELECT, INSERT ON atithi_product_v1.stub_gap_export_artifacts TO app_runtime';
    EXECUTE 'GRANT SELECT, INSERT ON atithi_product_v1.stub_gap_export_downloads TO app_runtime';
    EXECUTE 'GRANT SELECT, INSERT ON atithi_product_v1.stub_gap_appeal_responses TO app_runtime';
    EXECUTE 'GRANT SELECT, INSERT ON atithi_product_v1.stub_gap_sos_incidents TO app_runtime';
    EXECUTE 'GRANT SELECT, INSERT, UPDATE ON atithi_product_v1.stub_gap_emergency_contacts TO app_runtime';
    EXECUTE 'REVOKE UPDATE, DELETE, TRUNCATE ON atithi_product_v1.stub_gap_export_artifacts, atithi_product_v1.stub_gap_export_downloads, atithi_product_v1.stub_gap_appeal_responses, atithi_product_v1.stub_gap_sos_incidents FROM app_runtime';
    EXECUTE 'REVOKE DELETE, TRUNCATE ON atithi_product_v1.stub_gap_emergency_contacts FROM app_runtime';
    -- Canonical tables touched by this pack keep their existing least-privilege shape.
    EXECUTE 'GRANT SELECT, INSERT, UPDATE ON atithi_product_v1.venue_geofence_configs TO app_runtime';
    EXECUTE 'REVOKE DELETE, TRUNCATE ON atithi_product_v1.venue_geofence_configs FROM app_runtime';
    EXECUTE 'GRANT SELECT, INSERT, UPDATE ON atithi_product_v1.worker_appeals TO app_runtime';
    EXECUTE 'REVOKE DELETE, TRUNCATE ON atithi_product_v1.worker_appeals FROM app_runtime';
    EXECUTE 'GRANT EXECUTE ON FUNCTION atithi_product_v1.sgpb_guard_export_download() TO app_runtime';
    EXECUTE 'GRANT EXECUTE ON FUNCTION atithi_product_v1.sgpb_guard_appeal_response() TO app_runtime';
    EXECUTE 'GRANT EXECUTE ON FUNCTION atithi_product_v1.sgpb_guard_sos_incident() TO app_runtime';
    EXECUTE 'GRANT EXECUTE ON FUNCTION atithi_product_v1.sgpb_guard_contact_update() TO app_runtime';
    EXECUTE 'GRANT EXECUTE ON FUNCTION atithi_product_v1.sgpb_agency_actor_scoped(uuid, uuid, uuid) TO app_runtime';
  END IF;
END $$;

REVOKE ALL ON FUNCTION atithi_product_v1.sgpb_guard_export_download() FROM PUBLIC;
REVOKE ALL ON FUNCTION atithi_product_v1.sgpb_guard_appeal_response() FROM PUBLIC;
REVOKE ALL ON FUNCTION atithi_product_v1.sgpb_guard_sos_incident() FROM PUBLIC;
REVOKE ALL ON FUNCTION atithi_product_v1.sgpb_guard_contact_update() FROM PUBLIC;
REVOKE ALL ON FUNCTION atithi_product_v1.sgpb_agency_actor_scoped(uuid, uuid, uuid) FROM PUBLIC;

-- Re-assert FORCE RLS on the extended canonical venue table.
ALTER TABLE atithi_product_v1.venue_geofence_configs ENABLE ROW LEVEL SECURITY;
ALTER TABLE atithi_product_v1.venue_geofence_configs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.venue_geofence_configs;
CREATE POLICY tenant_isolation ON atithi_product_v1.venue_geofence_configs
  USING (tenant_id = atithi_product_v1.require_tenant_id())
  WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id());
REVOKE ALL ON atithi_product_v1.venue_geofence_configs FROM PUBLIC;

COMMIT;
