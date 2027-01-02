# BATCH 14 — EARNINGS LOADER WIRING CHECK (read-only)

Question: does the UI panel that actually renders `worker.earnings.statements` and `worker.earnings.zero-fee` call the
row-mapped pending routes `/api/v1/pending/worker/earnings/*`, or different endpoints? ChatGPT Researcher's catch, verified.

Base  : 917e5f88a4d38ed2e05fe5924b7d7eb25beb5c1f (origin/audit/v4-isolated-slices, fetched tip) Branch:
arena/3171e3d4-hotel-app-new-planned · Read-only: zero src/server/manifest/frozen-blob edits. Non-duplication (CPO #003):
this report covers ONLY loader wiring. The promotion verdict for worker.earnings.zero-fee is already in
docs/CPO_BATCH14_ZERO_FEE_LIVE_PROOF_AUDIT.md and the 12-row evidence pack is docs/CPO_202_TO_214_PROMOTION_EVIDENCE_PACK.md;
neither is restated here.

## 1. Verdict

CATCH CONFIRMED. Neither mounted panel calls its row-mapped pending route. Both call other, older endpoints, and grep -rn
"pending/worker/earnings" src/ returns ZERO hits - the pending `earnings/statements` and `earnings/zero-fee` routes have no
UI consumer at all. A third, unmounted panel fetches a fourth endpoint family while its header claims these rows.

## 2. Mounted panel -> loader -> actual fetch(...)

| Manifest row | Mounted panel | Loader file:line | Client function file:line | ACTUAL HTTP endpoint | Row-mapped pending route | Match |
|---|---|---|---|---|---|---|
| worker.earnings.statements | src/components/gm25/payments/WorkerEarningsStatementsPanel.tsx (registry src/navigation/gm25Registry.ts:23, index src/components/gm25/payments/index.ts:42) | :57 fetchWorkerPayoutTracker(tok, {limit:25, cursor, dir:'desc'}) | src/domain/waveSClient.ts:236 pilotOpsFetch('/api/wave-s/worker/payout-tracker'+qs) | GET /api/wave-s/worker/payout-tracker | GET /api/v1/pending/worker/earnings/statements (server/v4PendingWorkerApi.ts:9,:39) | NO |
| worker.earnings.statements | same panel (2nd loader) | :66 fetchWorkerShifts(tok, {limit:25, dir:'desc'}) | src/domain/waveKClient.ts:260 pilotOpsFetch('/api/v1/portals/worker/shifts'+qs) | GET /api/v1/portals/worker/shifts | (same pending statements route) | NO |
| worker.earnings.zero-fee | src/components/gm25/payments/WorkerEarningsZeroFeePanel.tsx (registry :24, index :43) | :54 fetchWorkerEarningsSummary(tok) | src/domain/waveKClient.ts:280 pilotOpsFetch('/api/v1/portals/worker/earnings-summary') | GET /api/v1/portals/worker/earnings-summary | GET /api/v1/pending/worker/earnings/zero-fee (server/v4PendingWorkerApi.ts:10,:40) | NO |
| worker.earnings.zero-fee | same panel (2nd loader) | :63 fetchWorkerPayoutTracker(tok, {limit:25, dir:'desc'}) | src/domain/waveSClient.ts:236 | GET /api/wave-s/worker/payout-tracker | (same pending zero-fee route) | NO |
| worker.earnings.statements + zero-fee + overtime + history (header claim) | src/components/WorkerPayStatementsPanel.tsx — NOT mounted in any view | :216 raw await fetch('/api/v1/finance-controls/worker-statements?limit=25') | none (browser fetch) | GET /api/v1/finance-controls/worker-statements | (no pending route is used) | NO |

The actual network call site for every pilotOps row: src/domain/pilotOpsClient.ts:288 (const fetchFn = options.fetchImpl ??
globalThis.fetch) and :313 (res = await fetchFn(path, { method, credentials: bearer ? 'omit' : 'include', ... })). Panels
mount through the registry at src/components/gm25/Gm25AuthenticatedRoute.tsx:2,:29 (GM25_PANELS[entry.id]); the product shell
contains no worker-earnings mount except the static banner src/views/ProductShellView.tsx:4467.

## 3. Why the endpoints are not interchangeable

- GET /api/wave-s/worker/payout-tracker (server/waveSApi.ts:456, W-06, WORKER own / ADMIN, masked
  last-4) reads worker_payout_trackers with tenant+worker scoping (:474-478). It is the same
  physical table the pending route reads (atithi_product_v1.worker_payout_trackers,
  server/v4PendingWorkerApi.ts:639), but it is a different contract: it carries liveSettlementEnabled
  (panel :92) and no BigInt paise breakdown contract of its own - the statements panel recomputes
  gross/bonus/net client-side (:82-88, sumBigIntPaise, netDbtPaise = gross + bonus).
- GET /api/v1/portals/worker/earnings-summary (server/waveKApi.ts:915, W-08; guard :321) returns
  COUNTS over worker_shift_assignments (total/active/confirmed/released/cancelled/
  completed_shifts_count) - no paise amounts at all. The pending zero-fee route returns paise totals
  plus the contract the row promises: worker_fee_paise '0', zeroFeeForever, directDbtOnly,
  walletModel NO_WORKER_WALLET, settlementRail DIRECT_BANK_DBT
  (server/v4PendingWorkerApi.ts:678-703). The zero-fee panel therefore renders counts, not the
  zero-fee paise breakdown its manifest description promises.
- GET /api/v1/finance-controls/worker-statements (raw fetch, WorkerPayStatementsPanel.tsx:216) is a
  third endpoint family for the same rows; it is bound only in the hub bindings map
  (src/navigation/v4Finance09aBindings.ts:27,:203,:215; src/navigation/v4HubUnifiedRegistry.ts:159)
  with no view mount.

## 4. Mismatch list for Arena C (file:line)

- M1 src/components/gm25/payments/WorkerEarningsStatementsPanel.tsx:57 (+ :66) - load from
  /api/v1/pending/worker/earnings/statements, or state that the wave-s tracker is the backing source.
- M2 src/components/gm25/payments/WorkerEarningsZeroFeePanel.tsx:54 (+ :63) - the ₹0 breakdown must
  come from /api/v1/pending/worker/earnings/zero-fee; the current earnings-summary loader returns
  shift counts only, so the panel cannot show the zero-fee paise contract it claims.
- M3 src/ (no caller) - zero references to /api/v1/pending/worker/earnings/*; both pending routes are
  orphaned from the UI.
- M4 src/components/WorkerPayStatementsPanel.tsx:3-4 vs :216 - header claims 4 earnings rows while
  the body fetches a different route; either retitle the header or delete this dead panel.
- M5 src/navigation/gm25Catalog.ts:20-21 - both rows carry no path and no legacyTabId, so the
  registry-mounted panel has no rail path/legacyTabId to resolve through even after M1-M3.
- M6 (server side, for the fix) server/v4PendingWorkerApi.ts is mounted (server/index.ts:1393,:1405)
  and PG16/E2E-proven; no server change is needed for M1-M3 - only the client endpoints change.

## 5. Reproduce and scope

  grep -rn "pending/worker/earnings" src/
  grep -n "loader:" src/components/gm25/payments/WorkerEarningsStatementsPanel.tsx src/components/gm25/payments/WorkerEarningsZeroFeePanel.tsx
  grep -rn "payout-tracker\|earnings-summary\|finance-controls/worker-statements" src/domain src/components | head -20

Scope: this commit changes exactly two paths - this document and scripts/audit-inherited-exact-blobs.json (one added pin
entry). Zero edits under src/, server/, db/, ui-kit/; src/navigation/manifest.ts is read-only here; no frozen blob is
touched.
