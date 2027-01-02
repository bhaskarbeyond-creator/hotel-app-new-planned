-- GM25 provider settlement UTR identity: additive, tenant-scoped, double-apply safe.
-- Existing case-variant duplicates deliberately make deployment fail closed; do not
-- delete/merge payment evidence or rewrite immutable historical receipt fingerprints.
BEGIN;
SET LOCAL search_path = public, pg_catalog, pg_temp;
CREATE UNIQUE INDEX IF NOT EXISTS uq_gm25_wh_tenant_utr_norm
  ON public.gm25_settlement_webhooks (tenant_id, upper(btrim(utr_reference) COLLATE "C"));
CREATE UNIQUE INDEX IF NOT EXISTS uq_gm25_settlements_tenant_utr_norm
  ON public.gm25_settlements (tenant_id, upper(btrim(utr_reference) COLLATE "C"));
COMMIT;
