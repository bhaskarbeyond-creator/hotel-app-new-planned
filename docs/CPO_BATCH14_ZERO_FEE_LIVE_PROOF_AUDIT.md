# CPO BATCH 14 — worker.earnings.zero-fee LIVE-PROOF AUDIT (read-only)

Question (ChatGPT CPO, Batch 14): does worker.earnings.zero-fee prove genuine live data/API/PG16 functionality, i.e. eligible for WIRED (205/288), or is it policy copy alone and must stay
STATIC_LOCAL (204/288)?

Base  : 917e5f88a4d38ed2e05fe5924b7d7eb25beb5c1f (origin/audit/v4-isolated-slices, fetched tip) Branch: arena/3171e3d4-hotel-app-new-planned · Scope: read-only, zero src/server/manifest
edits.

## 1. Verdict

LIVE-PROVEN, so the WIRED branch (205/288) is supported; the STATIC_LOCAL branch (204/288) is NOT supported by the evidence. The row is a mounted, tenant+worker-scoped PostgreSQL read model
with PG16, offline and Chromium E2E proof, a fail-closed ₹0-fee invariant and a DB CHECK constraint. "Policy copy alone" would be false: a query against
atithi_product_v1.worker_payout_trackers is what proves it, not a line of UI text. But it is not promotable by a one-line flip, for three mechanical reasons that are not about the API's
reality (S5).

## 2. Live-proof evidence (route -> query -> invariant -> PG16 -> E2E)

- Route: GET /api/v1/pending/worker/earnings/zero-fee, mounted (server/index.ts:1393 prefix, :1405
  dispatch), handler server/v4PendingWorkerApi.ts (route table :40 'earnings/zero-fee').
- Query (server/v4PendingWorkerApi.ts:637-658): SELECT id, shift_close_id, bank_account_masked,
  upi_handle_masked, worker_fee_paise::text AS worker_fee_paise, ... FROM
  atithi_product_v1.worker_payout_trackers WHERE tenant_id = $1::uuid AND worker_user_id = $2::uuid
  ... ORDER BY created_at DESC, id DESC LIMIT $5::int (keyset, worker-scoped).
- Fail-closed invariant: assertZeroWorkerFeePaise(r.worker_fee_paise) (:655) throws
  WorkerFeeInvariantError (:103-177) -> 500 WORKER_FEE_INVARIANT_VIOLATION (:731-734); a non-zero or
  malformed persisted fee never renders as a valid zero-fee breakdown.
- DB-level enforcement: CHECK (worker_fee_paise = 0) on worker_payout_trackers
  (db/migrations/001_atithi_v14.sql:128; db/migrations/018_v4_70_wave_s_final_six.sql:94).
- PG16 (server/v4PendingBuyerWorker.pg16.test.ts:258 case row, asserts :322-338): worker_fee_paise
  === '0', walletModel === 'NO_WORKER_WALLET', settlementRail === 'DIRECT_BANK_DBT', per-item fee
  '0', gross '9007199254740993' (> 2^53, so no Number() rounding), net '9007199254741004',
  bankAccountMasked '****ABCD', status 'SCHEDULED_SANDBOX'; for /zero-fee also totalsScope 'PAGE'
  with totals {gross '18014398509481986', bonus '22', fee '0', net '18014398509482008'} (2 rows,
  2^54 BigInt exactness).
- Offline fail-closed proof (server/v4PendingWorkerApi.test.ts:657): enforces ₹0 fee, BigInt
  high-precision totals, no worker wallet, and fails closed on a non-zero fee row.
- Chromium E2E: e2e/v4JourneyWorkerScanAndZeroFee.spec.ts:87, :106, :159-174 (cookie-gated flow to
  earnings/zero-fee: 200, worker_fee_paise === "0", direct DBT only); also
  e2e/v4AgencyWorkerSurfaceContract.spec.ts:46 and e2e/v4InjectionAndPathTraversal.spec.ts:43.
- Contract surfaces: server/v4OpenApiContractVerifier.ts:74; probe row
  server/v4IntegrationPendingMatrix.test.ts:567-569.

## 3. What IS policy copy (and is not this row's proof)

- The pledge scalars are hardcoded literals (server/v4PendingWorkerApi.ts:678-703): worker_fee_paise
  '0', zeroFeeForever true, directDbtOnly true, walletModel 'NO_WORKER_WALLET', settlementRail
  'DIRECT_BANK_DBT'. "Forever" is a constant, not a lifetime aggregate, and totalsScope is 'PAGE',
  so the API proves the DATA obeys the ₹0 invariant; it does not compute a lifetime fee ledger.
- The ₹0 pledge banner in the shell is static copy: src/views/ProductShellView.tsx:4467
  data-testid="worker-earnings-zero-fee-banner" (asserted by src/domain/domain.test.ts:8790). A
  WIRED flip does not make that copy live.
## 4. Component file/line: what the UI actually calls

- Panel src/components/gm25/payments/WorkerEarningsZeroFeePanel.tsx, mounted via
  src/navigation/gm25Registry.ts:24; data-testids gm25-worker-earnings-zero-fee (:168) and
  worker-zero-fee-live-state (:186); the live net figure renders only when the payout source is
  live (:253 payoutRes.status === 'live' ? formatBigIntInrPaise(totals.netDbtPaise) : '-').
- Its loaders are NOT the pending route: :54 fetchWorkerEarningsSummary -> src/domain/waveKClient.ts:276
  (GET /api/v1/portals/worker/earnings-summary, :280); :63 fetchWorkerPayoutTracker ->
  src/domain/waveSClient.ts:236 (GET /api/wave-s/worker/payout-tracker).
- Decisive: grep -rn "earnings/zero-fee" src/ returns ZERO hits - the pending zero-fee route has no
  UI consumer today; only the E2E specs and the server-side matrix/contract tests call it.

## 5. Why it is not promotable by a flip (three mechanical gates)

1. No legacyTabId/path: src/navigation/gm25Catalog.ts:21 is { id: 'worker.earnings.zero-fee', surface:
   'WORKER', group: 'payments' } - no path, no tab id, while createWiredDestination takes
   legacyTabId as a required positional (src/navigation/manifest.ts:118-125, :146). The repo's own
   Batch 14 design calls this B1 and forbids legacyTabId = id as invention, not evidence.
2. No VerificationEvidence ref: the row is still planned('WORKER','worker-earnings',4,
   'worker.earnings.zero-fee','₹0 Fee Guarantee','Clear breakdown showing zero platform fee
   deductions.') at src/navigation/manifest.ts:777; promotion is not verification (manifest.ts
   :136-138, :149-150).
3. G3 legacy set: server/v4IntegrationPendingMatrix.test.ts:1819 promotedLegacy (13 ids), :1820
   size === 13, :1828 per-id label assert - only the 13 legacy ids may be WIRED, so this row needs
   an evidenced extension of that set in the same commit, not a weakened assert.

## 6. Census arithmetic, and one discrepancy to reconcile

Measured census today: WIRED 202 | NOT_AVAILABLE 43 | INTEGRATION_PENDING 19 | STATIC_LOCAL 24, total 288; VERIFIED stays 0/288 (docs/BATCH14_API_AND_SCHEMA_READINESS_CHECKLIST.md S3).

- Promote this row to WIRED: +1 WIRED, -1 INTEGRATION_PENDING - the CPO's 205/288 branch. - Re-classify STATIC_LOCAL: 204/288 with STATIC_LOCAL 25. The evidence does not support this: it
  would label a PG16-proven, E2E-covered, fail-closed read model as static copy, while the actual
  static copy (the shell banner, S3) is untouched by it.
- Discrepancy for the CPO: the repo's own Batch 14 design (docs/BATCH14_12_IP_PROMOTION_GATE_DIFF.md
  S5-S7) promotes exactly 12 rows and refreshes the census to {WIRED:214, INTEGRATION_PENDING:7,
  STATIC_LOCAL:24, NOT_AVAILABLE:43}, with this row as row 2 of the 4 rows that have a proven API.
  No Batch 14 document in the tree mentions 204 or 205, so 205/288 implies a narrower Batch 14
  tranche than the in-repo spec and that tranche list must be pinned before the number is committed.
## 7. Recommendation to the CPO (what earns 205/288)

- Keep the row on the WIRED branch (205/288); do not re-classify it STATIC_LOCAL. - Land the three mechanical prerequisites in the same commit as the flip, never separately: a real
  legacyTabId sourced from an existing WORKER rail tab (not the id itself), a genuine
  VerificationEvidence ref (sha256 + commitSha + verifiedAt) pointing at the PG16/E2E evidence
  above, and the evidenced G3 promotedLegacy extension.
- Decide the UI truth in the same change: either point the panel at
  /api/v1/pending/worker/earnings/zero-fee so the live route has a consumer, or state in the
  manifest description that the ₹0 breakdown is served by the WIRED portals/wave-s routes and the
  pending route is the PG16-proven read model behind them.
## 8. Scope and reproduce

  grep -rn "earnings/zero-fee" src/ server/ e2e/
  grep -n "assertZeroWorkerFeePaise\|totalsScope" server/v4PendingWorkerApi.ts
  node_modules/.bin/tsx server/v4PendingWorkerApi.test.ts

Scope: this commit changes exactly two paths - this document and scripts/audit-inherited-exact-blobs.json (one added pin entry). Zero edits under src/, server/, db/, ui-kit/;
src/navigation/manifest.ts is read-only here; no frozen blob is touched.
