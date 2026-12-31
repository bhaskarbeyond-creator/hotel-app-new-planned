-- Runtime detail stores; 033i holds narrower legacy SQL-builder contracts.
-- Never treat two differently shaped tables as interchangeable aliases.
BEGIN;
SET LOCAL search_path = public, pg_catalog, pg_temp;

CREATE TABLE IF NOT EXISTS public.gm25_public_demo_requests (
  reference_id TEXT NOT NULL, tenant_id UUID,
  destination TEXT NOT NULL CHECK (destination = 'public.hotels.demo'),
  venue_name TEXT NOT NULL, city TEXT NOT NULL, corridor TEXT NOT NULL,
  contact_email_masked TEXT CHECK (contact_email_masked IS NULL OR position('***' IN contact_email_masked)>0),
  shift_focus TEXT NOT NULL, estimated_headcount INTEGER CHECK (estimated_headcount >= 0),
  rate_limit_bucket_key TEXT NOT NULL, created_at_ms BIGINT NOT NULL CHECK (created_at_ms>=0),
  UNIQUE NULLS NOT DISTINCT (tenant_id,reference_id)
);
CREATE TABLE IF NOT EXISTS public.gm25_public_support_tickets (
  reference_id TEXT NOT NULL, tenant_id UUID,
  destination TEXT NOT NULL CHECK (destination='public.contact.support'),
  channel TEXT NOT NULL, city TEXT NOT NULL, corridor TEXT NOT NULL,
  subject TEXT NOT NULL, message TEXT NOT NULL,
  reporter_email_masked TEXT CHECK (reporter_email_masked IS NULL OR position('***' IN reporter_email_masked)>0),
  rate_limit_bucket_key TEXT NOT NULL, created_at_ms BIGINT NOT NULL CHECK(created_at_ms>=0),
  UNIQUE NULLS NOT DISTINCT (tenant_id,reference_id)
);
CREATE INDEX IF NOT EXISTS idx_gm25_demo_tenant_created ON public.gm25_public_demo_requests(tenant_id,created_at_ms DESC);
CREATE INDEX IF NOT EXISTS idx_gm25_support_tenant_ref ON public.gm25_public_support_tickets(tenant_id,reference_id);

CREATE TABLE IF NOT EXISTS public.gm25_settlements (
  tenant_id UUID NOT NULL, settlement_id TEXT NOT NULL, payee_id TEXT NOT NULL,
  disbursement_rail TEXT NOT NULL CHECK(disbursement_rail IN ('BANK_DBT_IMPS','BANK_DBT_NEFT','BANK_DBT_RTGS','BANK_DBT_UPI_BANK')),
  amount_paise BIGINT NOT NULL CHECK(amount_paise>0),
  worker_fee_paise BIGINT NOT NULL CHECK(worker_fee_paise=0),
  utr_reference TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('PENDING PROVIDER CONFIRMATION','CONFIRMED_SETTLED','FAILED_REVERSED')),
  version INTEGER NOT NULL CHECK(version>=1), updated_at_ms BIGINT NOT NULL CHECK(updated_at_ms>=0),
  PRIMARY KEY(tenant_id,settlement_id), UNIQUE(tenant_id,utr_reference)
);

CREATE TABLE IF NOT EXISTS public.gm25_settlement_webhooks (
  ledger_event_id TEXT NOT NULL, tenant_id UUID NOT NULL,
  provider TEXT NOT NULL, event_id TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK(event_type IN ('PROVIDER_ACK_QUEUED','PROVIDER_SETTLED','PROVIDER_FAILED')),
  settlement_id TEXT NOT NULL, payee_id TEXT NOT NULL, utr_reference TEXT NOT NULL, idempotency_key TEXT NOT NULL,
  disbursement_rail TEXT NOT NULL CHECK(disbursement_rail IN ('BANK_DBT_IMPS','BANK_DBT_NEFT','BANK_DBT_RTGS','BANK_DBT_UPI_BANK')),
  amount_paise BIGINT NOT NULL CHECK(amount_paise>0), worker_fee_paise BIGINT NOT NULL CHECK(worker_fee_paise=0),
  payload_hash TEXT NOT NULL CHECK(payload_hash ~ '^[0-9a-f]{64}$'),
  state TEXT NOT NULL CHECK(state IN ('PENDING PROVIDER CONFIRMATION','CONFIRMED_SETTLED','FAILED_REVERSED')),
  last_event_id TEXT NOT NULL, provider_reason TEXT,
  event_timestamp_ms BIGINT NOT NULL CHECK(event_timestamp_ms>=0),
  updated_at_ms BIGINT NOT NULL CHECK(updated_at_ms>=0),
  PRIMARY KEY(tenant_id,ledger_event_id), UNIQUE(tenant_id,event_id),
  UNIQUE(tenant_id,idempotency_key), UNIQUE(tenant_id,utr_reference),
  FOREIGN KEY(tenant_id,settlement_id) REFERENCES public.gm25_settlements(tenant_id,settlement_id)
);
CREATE INDEX IF NOT EXISTS idx_gm25_wh_tenant_settlement ON public.gm25_settlement_webhooks(tenant_id,settlement_id);

CREATE TABLE IF NOT EXISTS public.gm25_event_ledger (
  tenant_id UUID NOT NULL, seq INTEGER NOT NULL CHECK(seq>=1), event_id TEXT NOT NULL,
  booking_id TEXT NOT NULL, stage TEXT NOT NULL CHECK(stage IN ('dispatch','attendance','standby','muster','invoice','settlement')),
  occurred_at_iso TEXT NOT NULL, actor_id TEXT NOT NULL, metadata_json JSONB NOT NULL CHECK(jsonb_typeof(metadata_json)='object'),
  worker_wage_paise BIGINT NOT NULL CHECK(worker_wage_paise>=0),
  agency_commission_paise BIGINT NOT NULL CHECK(agency_commission_paise>=0),
  platform_fee_paise BIGINT NOT NULL CHECK(platform_fee_paise>=0),
  worker_fee_paise BIGINT NOT NULL CHECK(worker_fee_paise=0),
  gross_taxable_paise BIGINT NOT NULL CHECK(gross_taxable_paise>=0),
  gst_paise BIGINT NOT NULL CHECK(gst_paise>=0),
  gross_with_gst_paise BIGINT NOT NULL CHECK(gross_with_gst_paise>=0),
  tds_paise BIGINT NOT NULL CHECK(tds_paise>=0 AND tds_paise<=gross_taxable_paise),
  net_payable_paise BIGINT NOT NULL CHECK(net_payable_paise>=0),
  payload_hash TEXT NOT NULL CHECK(payload_hash ~ '^[0-9a-f]{64}$'),
  prev_hash TEXT NOT NULL CHECK(prev_hash ~ '^[0-9a-f]{64}$'),
  entry_hash TEXT NOT NULL CHECK(entry_hash ~ '^[0-9a-f]{64}$'),
  PRIMARY KEY(tenant_id,event_id), UNIQUE(tenant_id,booking_id,seq),
  CHECK(gross_taxable_paise=worker_wage_paise+agency_commission_paise+platform_fee_paise),
  CHECK(gross_with_gst_paise=gross_taxable_paise+gst_paise),
  CHECK(net_payable_paise=gross_with_gst_paise-tds_paise)
);

-- Tax reconciliation is not the provider-state relation above.
CREATE TABLE IF NOT EXISTS public.gm25_tax_reconciliation_webhooks (
  tenant_id UUID NOT NULL, webhook_id TEXT NOT NULL, settlement_id TEXT NOT NULL,
  provider TEXT NOT NULL, event_type TEXT NOT NULL, utr_reference TEXT NOT NULL,
  idempotency_key TEXT NOT NULL, amount_paise BIGINT NOT NULL CHECK(amount_paise>=0),
  worker_fee_paise BIGINT NOT NULL CHECK(worker_fee_paise=0),
  payload_sha256 TEXT NOT NULL CHECK(payload_sha256 ~ '^[0-9a-f]{64}$'),
  status TEXT NOT NULL CHECK(status='PROCESSED'), received_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY(tenant_id,webhook_id), UNIQUE(tenant_id,idempotency_key), UNIQUE(tenant_id,utr_reference)
);
CREATE TABLE IF NOT EXISTS public.gm25_tax_reconciliations (
  tenant_id UUID NOT NULL, settlement_id TEXT NOT NULL, booking_id TEXT NOT NULL,
  webhook_id TEXT NOT NULL, utr_reference TEXT NOT NULL, idempotency_key TEXT NOT NULL,
  tax_supply_type TEXT NOT NULL CHECK (tax_supply_type IN ('INTRA_STATE','INTER_STATE')),
  base_amount_paise BIGINT NOT NULL CHECK(base_amount_paise>=0),
  cgst_paise BIGINT NOT NULL CHECK(cgst_paise>=0), sgst_paise BIGINT NOT NULL CHECK(sgst_paise>=0),
  igst_paise BIGINT NOT NULL CHECK(igst_paise>=0), tds_paise BIGINT NOT NULL CHECK(tds_paise>=0),
  net_payable_paise BIGINT NOT NULL CHECK(net_payable_paise>=0),
  worker_fee_paise BIGINT NOT NULL CHECK(worker_fee_paise=0),
  reconciliation_status TEXT NOT NULL CHECK(reconciliation_status IN ('PENDING_PROVIDER_CONFIRMATION','SETTLED','DISPUTED')), epfo_verification_digest TEXT,
  settled_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY(tenant_id,settlement_id), UNIQUE(tenant_id,utr_reference), UNIQUE(tenant_id,idempotency_key),
  FOREIGN KEY(tenant_id,webhook_id) REFERENCES public.gm25_tax_reconciliation_webhooks(tenant_id,webhook_id),
  CHECK(net_payable_paise=base_amount_paise+cgst_paise+sgst_paise+igst_paise-tds_paise),
  CHECK(igst_paise=0 OR (cgst_paise=0 AND sgst_paise=0)),
  CHECK(epfo_verification_digest IS NULL OR epfo_verification_digest ~ '^[0-9a-f]{64}$')
);
CREATE INDEX IF NOT EXISTS idx_gm25_tax_tenant_webhook ON public.gm25_tax_reconciliations(tenant_id,webhook_id);

-- Enforce tenant scoping on every detailed store. Pre-tenant intake supports
-- write-only anonymous submissions; SELECT is restricted to matched tenants.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['gm25_settlements','gm25_settlement_webhooks','gm25_event_ledger',
      'gm25_tax_reconciliation_webhooks','gm25_tax_reconciliations','gm25_public_demo_requests','gm25_public_support_tickets']
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON public.%I',t);
    EXECUTE format('CREATE POLICY tenant_isolation ON public.%I USING (tenant_id = NULLIF(btrim(current_setting(''app.tenant_id'', true)), '''')::uuid) WITH CHECK (tenant_id = NULLIF(btrim(current_setting(''app.tenant_id'', true)), '''')::uuid)',t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC',t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='app_runtime') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM app_runtime',t);
      EXECUTE format('GRANT SELECT, INSERT ON public.%I TO app_runtime',t);
    END IF;
  END LOOP;
  FOREACH t IN ARRAY ARRAY['gm25_public_demo_requests','gm25_public_support_tickets']
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS pretenant_intake ON public.%I',t);
    EXECUTE format('CREATE POLICY pretenant_intake ON public.%I FOR INSERT WITH CHECK (tenant_id IS NULL AND NULLIF(btrim(current_setting(''app.tenant_id'', true)), '''') IS NULL)',t);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='app_runtime') THEN
    GRANT USAGE ON SCHEMA public TO app_runtime;
    GRANT UPDATE ON public.gm25_settlements TO app_runtime;
  END IF;
END $$;

-- Detail-ledger and provider/tax receipts are immutable even to maintenance
-- roles that accidentally receive UPDATE, DELETE or TRUNCATE.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['gm25_event_ledger','gm25_settlement_webhooks','gm25_tax_reconciliation_webhooks','gm25_tax_reconciliations']
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS gm25_immutable ON public.%I',t);
    EXECUTE format('CREATE TRIGGER gm25_immutable BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.gm25_deny_ledger_mutation()',t);
    EXECUTE format('DROP TRIGGER IF EXISTS gm25_no_truncate ON public.%I',t);
    EXECUTE format('CREATE TRIGGER gm25_no_truncate BEFORE TRUNCATE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.gm25_deny_ledger_mutation()',t);
  END LOOP;
END $$;
COMMIT;
