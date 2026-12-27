-- AtithiOps V14.55 — Wave E Additive Commercial, GST Ledger, Non-Cash Credits, Approved Ad Slots & Referrals (`atithi_product_v1`)
-- Keeps all prior migrations (001..008) and `atithi_v14` 100% untouched.
-- Reuses canonical `atithi_product_v1.require_tenant_id()` and `atithi_product_v1.deny_row_mutation()`.
-- Safe to run repeatedly (fully idempotent).
-- Enforces ENABLE + FORCE ROW LEVEL SECURITY scoped to `app.tenant_id`.
-- ZERO worker wallet columns, ZERO pooled marketer/investor funds, ZERO raw Aadhaar/PAN/phone/email.

BEGIN;

CREATE SCHEMA IF NOT EXISTS atithi_product_v1;

-- 1. gst_serial_counters — atomic gap-resistant FY Rule 46 serial generator (<= 16 chars)
CREATE TABLE IF NOT EXISTS atithi_product_v1.gst_serial_counters (
  tenant_id  UUID NOT NULL,
  fy_code    TEXT NOT NULL CHECK (fy_code::text COLLATE "C" ~ '^[0-9]{2}-[0-9]{2}$'),
  doc_kind   TEXT NOT NULL CHECK (doc_kind IN ('INV', 'CN', 'DN')),
  last_seq   INT NOT NULL DEFAULT 0 CHECK (last_seq >= 0),
  PRIMARY KEY (tenant_id, fy_code, doc_kind)
);

-- 2. gst_invoices — strictly immutable / append-only GST invoice ledger (Rule 46 serial <= 16 chars)
CREATE TABLE IF NOT EXISTS atithi_product_v1.gst_invoices (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       UUID NOT NULL,
  booking_id      UUID,
  org_user_id     UUID NOT NULL,
  fy_code         TEXT NOT NULL CHECK (fy_code::text COLLATE "C" ~ '^[0-9]{2}-[0-9]{2}$'),
  invoice_number  TEXT NOT NULL CHECK (char_length(invoice_number) BETWEEN 1 AND 16),
  taxable_paise   BIGINT NOT NULL CHECK (taxable_paise >= 0),
  gst_paise       BIGINT NOT NULL CHECK (gst_paise >= 0),
  total_paise     BIGINT NOT NULL CHECK (total_paise = taxable_paise + gst_paise),
  sac_code        TEXT NOT NULL CHECK (sac_code::text COLLATE "C" ~ '^[0-9]{6}$'),
  issue_date      DATE NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_gst_invoices_tenant_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_gst_invoices_tenant_number UNIQUE (tenant_id, invoice_number),
  CONSTRAINT fk_gst_invoices_booking
    FOREIGN KEY (tenant_id, booking_id)
    REFERENCES atithi_product_v1.bookings (tenant_id, id),
  CONSTRAINT fk_gst_invoices_org_user
    FOREIGN KEY (tenant_id, org_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_gst_invoices_tenant_created_id
  ON atithi_product_v1.gst_invoices (tenant_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_gst_invoices_tenant_org_created
  ON atithi_product_v1.gst_invoices (tenant_id, org_user_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_gst_invoices_tenant_issue_date
  ON atithi_product_v1.gst_invoices (tenant_id, issue_date DESC, id DESC);

DROP TRIGGER IF EXISTS trg_gst_invoices_immutable ON atithi_product_v1.gst_invoices;
CREATE TRIGGER trg_gst_invoices_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.gst_invoices
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_gst_invoices_no_truncate ON atithi_product_v1.gst_invoices;
CREATE TRIGGER trg_gst_invoices_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.gst_invoices
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

-- 3. gst_adjustment_notes — strictly immutable Credit/Debit notes referencing an original invoice
CREATE TABLE IF NOT EXISTS atithi_product_v1.gst_adjustment_notes (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     UUID NOT NULL,
  invoice_id    UUID NOT NULL,
  note_kind     TEXT NOT NULL CHECK (note_kind IN ('CN', 'DN')),
  fy_code       TEXT NOT NULL CHECK (fy_code::text COLLATE "C" ~ '^[0-9]{2}-[0-9]{2}$'),
  note_number   TEXT NOT NULL CHECK (char_length(note_number) BETWEEN 1 AND 16),
  amount_paise  BIGINT NOT NULL CHECK (amount_paise > 0),
  reason        TEXT NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 1 AND 200),
  issue_date    DATE NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_gst_adjustment_notes_tenant_number UNIQUE (tenant_id, note_number),
  CONSTRAINT fk_gst_adjustment_notes_invoice
    FOREIGN KEY (tenant_id, invoice_id)
    REFERENCES atithi_product_v1.gst_invoices (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_gst_adjustment_notes_tenant_created_id
  ON atithi_product_v1.gst_adjustment_notes (tenant_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_gst_adjustment_notes_tenant_invoice
  ON atithi_product_v1.gst_adjustment_notes (tenant_id, invoice_id, created_at DESC, id DESC);

DROP TRIGGER IF EXISTS trg_gst_adjustment_notes_immutable ON atithi_product_v1.gst_adjustment_notes;
CREATE TRIGGER trg_gst_adjustment_notes_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.gst_adjustment_notes
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_gst_adjustment_notes_no_truncate ON atithi_product_v1.gst_adjustment_notes;
CREATE TRIGGER trg_gst_adjustment_notes_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.gst_adjustment_notes
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

-- 4. service_credit_ledger — closed-system non-cash business service credits (immutable, append-only)
-- Non-transferable, non-withdrawable, non-cash-redeemable, issuer-only; ZERO worker user entries.
CREATE TABLE IF NOT EXISTS atithi_product_v1.service_credit_ledger (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        UUID NOT NULL,
  org_user_id      UUID NOT NULL,
  entry_kind       TEXT NOT NULL CHECK (entry_kind IN ('GRANT', 'CONSUME', 'EXPIRE')),
  delta_paise      BIGINT NOT NULL CHECK (delta_paise <> 0),
  reference_note   TEXT NOT NULL CHECK (char_length(btrim(reference_note)) BETWEEN 1 AND 200),
  idempotency_key  TEXT NOT NULL CHECK (char_length(btrim(idempotency_key)) BETWEEN 1 AND 128),
  payload_sha256   TEXT NOT NULL CHECK (payload_sha256::text COLLATE "C" ~ '^[0-9a-f]{64}$'),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_service_credit_ledger_sign CHECK (
    (entry_kind = 'GRANT' AND delta_paise > 0)
    OR (entry_kind IN ('CONSUME', 'EXPIRE') AND delta_paise < 0)
  ),
  CONSTRAINT uq_service_credit_ledger_idem UNIQUE (tenant_id, org_user_id, idempotency_key),
  CONSTRAINT fk_service_credit_ledger_org_user
    FOREIGN KEY (tenant_id, org_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_service_credit_ledger_tenant_org_created
  ON atithi_product_v1.service_credit_ledger (tenant_id, org_user_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_service_credit_ledger_tenant_created_id
  ON atithi_product_v1.service_credit_ledger (tenant_id, created_at DESC, id DESC);

DROP TRIGGER IF EXISTS trg_service_credit_ledger_immutable ON atithi_product_v1.service_credit_ledger;
CREATE TRIGGER trg_service_credit_ledger_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.service_credit_ledger
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_service_credit_ledger_no_truncate ON atithi_product_v1.service_credit_ledger;
CREATE TRIGGER trg_service_credit_ledger_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.service_credit_ledger
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

-- 5. approved_ad_slots — strictly approved B2B ad slots ONLY (no banners, pop-ups, or worker-DB unlocks)
CREATE TABLE IF NOT EXISTS atithi_product_v1.approved_ad_slots (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        UUID NOT NULL,
  slot_type        TEXT NOT NULL CHECK (
    slot_type IN ('SPONSORED_URGENT_SHIFT', 'PREFERRED_AGENCY', 'B2B_PARTNER_CARD')
  ),
  sponsor_user_id  UUID NOT NULL,
  title            TEXT NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 120),
  active           BOOLEAN NOT NULL DEFAULT true,
  starts_at        TIMESTAMPTZ NOT NULL,
  ends_at          TIMESTAMPTZ NOT NULL CHECK (ends_at > starts_at),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT fk_approved_ad_slots_sponsor
    FOREIGN KEY (tenant_id, sponsor_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_approved_ad_slots_tenant_created_id
  ON atithi_product_v1.approved_ad_slots (tenant_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_approved_ad_slots_tenant_active_window
  ON atithi_product_v1.approved_ad_slots (tenant_id, active, starts_at, ends_at);

-- 6. referral_attributions — strictly append-only, first-intro-wins, no self-referrals
CREATE TABLE IF NOT EXISTS atithi_product_v1.referral_attributions (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         UUID NOT NULL,
  referrer_user_id  UUID NOT NULL,
  referred_user_id  UUID NOT NULL,
  attribution_code  TEXT NOT NULL CHECK (attribution_code::text COLLATE "C" ~ '^[A-Z0-9-]{4,32}$'),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_referral_no_self CHECK (referrer_user_id <> referred_user_id),
  CONSTRAINT uq_referral_attributions_referred UNIQUE (tenant_id, referred_user_id),
  CONSTRAINT fk_referral_referrer
    FOREIGN KEY (tenant_id, referrer_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id),
  CONSTRAINT fk_referral_referred
    FOREIGN KEY (tenant_id, referred_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_referral_attributions_tenant_created_id
  ON atithi_product_v1.referral_attributions (tenant_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_referral_attributions_tenant_referrer
  ON atithi_product_v1.referral_attributions (tenant_id, referrer_user_id, created_at DESC, id DESC);

DROP TRIGGER IF EXISTS trg_referral_attributions_immutable ON atithi_product_v1.referral_attributions;
CREATE TRIGGER trg_referral_attributions_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.referral_attributions
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_referral_attributions_no_truncate ON atithi_product_v1.referral_attributions;
CREATE TRIGGER trg_referral_attributions_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.referral_attributions
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

-- Enforce ENABLE + FORCE ROW LEVEL SECURITY on ALL 6 Wave E tables
DO $$
DECLARE
  v_table TEXT;
  v_tables TEXT[] := ARRAY[
    'gst_serial_counters',
    'gst_invoices',
    'gst_adjustment_notes',
    'service_credit_ledger',
    'approved_ad_slots',
    'referral_attributions'
  ];
BEGIN
  FOREACH v_table IN ARRAY v_tables LOOP
    EXECUTE format('ALTER TABLE atithi_product_v1.%I ENABLE ROW LEVEL SECURITY', v_table);
    EXECUTE format('ALTER TABLE atithi_product_v1.%I FORCE ROW LEVEL SECURITY', v_table);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.%I', v_table);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON atithi_product_v1.%I USING (tenant_id = atithi_product_v1.require_tenant_id()) WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id())',
      v_table
    );
  END LOOP;
END $$;

-- Minimal least-privilege grants for `app_runtime` (guarded if role does not exist yet)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT USAGE ON SCHEMA atithi_product_v1 TO app_runtime;
    GRANT EXECUTE ON FUNCTION atithi_product_v1.require_tenant_id() TO app_runtime;
    GRANT SELECT, INSERT, UPDATE ON
      atithi_product_v1.gst_serial_counters,
      atithi_product_v1.approved_ad_slots
    TO app_runtime;
    REVOKE DELETE, TRUNCATE ON
      atithi_product_v1.gst_serial_counters,
      atithi_product_v1.approved_ad_slots
    FROM app_runtime;
    GRANT SELECT, INSERT ON
      atithi_product_v1.gst_invoices,
      atithi_product_v1.gst_adjustment_notes,
      atithi_product_v1.service_credit_ledger,
      atithi_product_v1.referral_attributions
    TO app_runtime;
    REVOKE UPDATE, DELETE, TRUNCATE ON
      atithi_product_v1.gst_invoices,
      atithi_product_v1.gst_adjustment_notes,
      atithi_product_v1.service_credit_ledger,
      atithi_product_v1.referral_attributions
    FROM app_runtime;
  END IF;
END $$;

COMMIT;
