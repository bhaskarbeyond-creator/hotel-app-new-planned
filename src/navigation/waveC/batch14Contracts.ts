/**
 * CPO Ruling #015 — bulk +6 WIRED expansion (cohort E1–E6).
 *
 * These six destinations are promoted `planned()` → `wired()` by *mount*, not by a per-batch
 * PG16 proof artifact. Each one already resolves to a real, role-scoped backend that this repo
 * ships today:
 *
 *   E1 buyer.invoices.payment-status  GET /api/v1/pending/buyer/invoices/payment-status
 *   E2 agency.settlements.summary     GET /api/v1/pending/agency/settlements/summary
 *   E3 worker.earnings.overtime       Wave C table shell  (waveCE2eApi.ts → finance_worker_pay_terms)
 *   E4 worker.earnings.history        Wave C metric shell (readBatch2Metric → waveCBatch2Api.ts)
 *   E5 agency.settlements.holds       Wave C table shell  (wave-c-bindings batch3ReadTable →
 *                                     wave_c_agency_hold_versions)
 *   E6 buyer.disputes.sla-status      Wave C table shell  (waveCE2eApi.ts → dispute_cases.sla_due_at)
 *
 * The UI layer is strict (`zod/mini`, `BigInt` paise, zero mock fallbacks) in
 * `src/domain/v4bulk/bulkWiredClients.ts`; the panels live in `src/components/v4bulk/` and mount
 * through `BATCH14_MOUNTS` in `src/views/ProductShellView.tsx`.
 *
 * Verification status stays `UNVERIFIED` for every row: no browser PG16 acceptance run has been
 * executed for this cohort yet, so nothing here may be reported as VERIFIED.
 */
export const BATCH14_MOUNTED_IDS: readonly string[] = [
  'buyer.invoices.payment-status',
  'agency.settlements.summary',
  'worker.earnings.overtime',
  'worker.earnings.history',
  'agency.settlements.holds',
  'buyer.disputes.sla-status',
];
