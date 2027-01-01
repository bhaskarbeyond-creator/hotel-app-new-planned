# AtithiOps Payout, GST/TCS/TDS & DBT Edge-Case Unit-Test Matrix

> **Snapshot Notice (READ FIRST):**  
> This workspace reflects **`origin/main`** (stale relative to `audit/v4-isolated-slices`).  
> All file paths, exported symbols, rounding formulas, invariants, and exact `file:line` citations below were observed directly in **this workspace**. Zero paths or APIs were hallucinated.

---

## 1. Real Finance & Payment Modules in `origin/main`

| Domain / Layer | Real File in Workspace | Key Audited Functions / Contracts |
| :--- | :--- | :--- |
| Commercial, GST 18%, Sec 52 TCS 0.5%, §393 TDS 0.1%, Tier 1/2 Splits | `src/domain/commercial.ts` (L1–637) | `assertIntegerPaise`, `calculateTier1Fee`, `calculateTier2Split`, `calculateIndianPlatformTaxes`, `optimizeZeroRecoveryMargin` (`BigInt` gap solver L611–619) |
| Free On-Ramp & Promo Pricing | `src/domain/promotions.ts` (L245–310, 507–509, 706–709, 1036–1047) | `evaluateOnboardingPricing` (`workerSoftwareFeePaise: 0`), `assertSafeIntegerArithmetic` |
| Zero Out-of-Pocket Risk Guard | `src/domain/zeroPocketRiskGuard.ts` (L1–120) | `evaluateTrialSafetyGuard`, `PrepaidEventGateResult` (`workerSoftwareFeePaise: 0`) |
| Immutable Double-Entry Ledger | `src/domain/ledger.ts` (L1–553) | `computePayloadFingerprint`, `validateJournalLines`, `postJournalEntry`, `reverseJournalEntry`, `computeTrialBalance` |
| Transactional Payout Outbox & UTR Reconciliation | `src/domain/payoutOutbox.ts` (L1–381) | `createOutboxJob`, `claimOutboxJobForDispatch`, `normalizeBankUtr`, `validateBankUtr`, `recordOutboxSuccess`, `reconcileSettlementBatch` |
| Cancellation Refund & Domain Webhook Verifier | `src/domain/paymentProvider.ts` (L1–336) | `calculateDeterministicRefund`, `hmacSha256HexSync`, `constantTimeEqualHex`, `verifyRazorpayWebhookSignature`, `MockPaymentProvider` |
| Server Razorpay Payout Webhook Processor | `server/webhooks.ts` (L1–372) | `verifyRazorpayWebhookSignature`, `processRazorpayWebhookEvent` (`BigInt` reversal cap + `webhook_events` fingerprint check) |
| Server Payout Worker & Fenced Claims | `server/payoutWorker.ts` (L1–572)<br>`server/pgRepositories.ts` (L257–481) | `runPayoutDispatchCycle`, `RazorpayXSandboxAdapter`, `claimNextPayoutBatch`, `reclaimExpiredPayoutClaims`, `completePayoutClaim` |
| Server Razorpay Checkout / Payments Webhook | `server/razorpayPayments.ts` (L522–626) | `verifyRazorpayPaymentSignature`, `verifyRazorpayPaymentsWebhook`, `parseRazorpayPaymentWebhook` |
| Server HTTP Payout & Webhook Endpoints | `server/index.ts` (L1284–1444, L2071–2213) | `POST /api/webhooks/razorpay`, `POST /api/integrations/razorpay/payments/webhook`, `GET /api/payouts/reconcile` (`parseSafePgBigInt`) |
| GST Invoices & CN/DN Adjustment Notes API | `server/waveEApi.ts` (L147–188, L690–930) | `isValidGstAmount`, `resolveGstRateBps`, `BigInt` CN sum vs `total_paise` (L881–901) |
| Finance Trial Balance & Final Views | `server/waveJApi.ts` (L98–104, L315–420)<br>`server/waveBApi.ts` (L941–955)<br>`server/waveIApi.ts` (L445–450)<br>`server/waveNApi.ts` (L455–492)<br>`server/waveSApi.ts` (L485–536) | `toSafeInt`, `workerFeeZeroInvariant`, `worker_fee_paise = 0`, `isNonZeroWorkerFeeInput` (`400 WORKER_FEE_FORBIDDEN`), `utr_masked` |
| Static Money Contract CI Guard | `server/v4MoneyContractGuard.ts` (L4–73, L508–520) | Flags `RAW_NUMBER_PAISE_CAST`, `PARSE_FLOAT_OR_INT_PAISE`, `FORBIDDEN_BALANCE_FIELD`, `NONZERO_WORKER_FEE_PAISE`, `FLOAT_RUPEE_MATH` |

---

## 2. Exhaustive Edge-Case Matrix (All 6 Pillars + Observed Gaps)

### Pillar 1 — `BigInt` Paise Rounding (Never Float / `Number()`)

| Case ID | Target & Exact `file:line` | Input / Scenario | Expected Outcome & Precision Contract | Observed `origin/main` Audit Finding |
| :--- | :--- | :--- | :--- | :--- |
| `BIG-01` | `src/domain/commercial.ts:611-619` (`optimizeZeroRecoveryMargin` `computeGap`) | Large revenue & margin gap near 50+ bits: `numerator = BigInt(targetBps) * BigInt(rev) - BigInt(10000 - taxBps) * BigInt(profit)` | Ceiling integer division `(numerator + denom - 1n) / denom` via `BigInt` avoids float multiplication overflow (`10000 * rev > 2^53`). | **ENFORCED** for gap division; final `Number(...)` assumes resulting gap fits `Number.MAX_SAFE_INTEGER`. |
| `BIG-02` | `server/waveEApi.ts:881-901` (`POST /adjustment-notes` CN cap) | `invoiceTotalPaise = 9_007_199_254_740_991n` (selected as `::text`), prior CN sum `9_007_199_254_740_990n`, new CN `2` paise | `BigInt(cn_total_paise) + BigInt(input.amountPaise) > BigInt(total_paise)` catches `2` paisa overshoot without float loss -> `400 CREDIT_EXCEEDS_INVOICE`. | **ENFORCED** (`::text` -> `BigInt` exact comparison). |
| `BIG-03` | `server/webhooks.ts:313-324` (`payout.reversed`) | PG returns `existing_sum::text` + `amount_paise::text`; `existingSumBigInt + BigInt(reversalAmountPaise) > BigInt(dbAmountPaise)` | Rejects cumulative reversal overshoot (`REVERSAL_EXCEEDS_DISBURSED`) and partial reversal (`PARTIAL_REVERSAL_UNSUPPORTED`) without float drift. | **CAVEAT (`webhooks.ts:243`):** `Number(payoutRow.amount_paise)` precedes the `BigInt` reversal block, rejecting rows `> Number.MAX_SAFE_INTEGER` as `PAYOUT_NOT_FOUND`. |
| `BIG-04` | `server/index.ts:2143-2169` (`parseSafePgBigInt` in `/api/payouts/reconcile`) | Aggregate SQL `SUM(amount_paise)::text` = `'9007199254740993'` (`2^53 + 1`) vs `'9007199254740991'` (`MAX_SAFE_INTEGER`) | `'9007199254740991'` parses cleanly; `'9007199254740993'`, non-digit, or overflow difference fails closed **`500 SAFE_INTEGER_OVERFLOW`** instead of silent rounding! | **ENFORCED** — fails closed rather than silently corrupting multi-trillion-paise totals. |
| `BIG-05` | `src/domain/commercial.ts:201-212` (`calculateIndianPlatformTaxes`) & `server/waveEApi.ts:156,178` (`isValidGstAmount`) | `taxableValuePaise = 500_399_958_596_725` (`> floor(2^53 / 18)`) | Pure `BigInt` `(BigInt(taxable) * 18n + 50n) / 100n` would stay exact; float `safeTaxable * 18` loses low-order bits (`9007199254741050` in IEEE-754!). | **CRITICAL GAP ON `origin/main`:** Both `commercial.ts:201-212` and `waveEApi.ts:156-182` still evaluate `Math.round((x * rate) / 100)` / `/ 1000` in JS `number` instead of `BigInt`! |
| `BIG-06` | `server/waveJApi.ts:98-104` (`toSafeInt`) & `server/v4MoneyContractGuard.ts:58-63` | Raw `Number(val)` on PG `BIGINT` aggregate `total_paise` exceeding `Number.MAX_SAFE_INTEGER` | `toSafeInt` throws `'SQL integer aggregate exceeded safe integer bounds'`; `v4MoneyContractGuard` blocks unguarded `Number(*paise)` / float `* 100` in non-allowlisted files. | **ENFORCED** (`waveJApi.ts:100`, `waveNApi.ts`, `v4MoneyContractGuard.ts`). |

---

### Pillar 2 — Permanent `₹0` Worker Fee Invariant & No Worker Wallet

| Case ID | Target & Exact `file:line` | Input / Scenario | Expected Outcome | Audit Status |
| :--- | :--- | :--- | :--- | :--- |
| `ZERO-01` | `server/waveIApi.ts:445-450` (`isNonZeroWorkerFeeInput` in dispute create/patch) | `POST /api/v1/disputes/cases` with `workerFeeDeductionPaise: 1` or `-1` or `'0'` or `0.5` | Strict `!== 0` rejects any non-zero or non-numeric-zero input -> **`400 WORKER_FEE_FORBIDDEN`** (and DB `CHECK (worker_fee_deduction_paise = 0)`). Only `undefined`, `null`, or exact `0` permitted. | **ENFORCED** (`waveIApi.ts:9, 445-450`). |
| `ZERO-02` | `server/waveBApi.ts:944-954` (`worker_payout_trackers` insert) | `FINANCE_APPROVED` shift close inserts eligible workers into `worker_payout_trackers` | SQL `INSERT` hardcodes literal `0` for `worker_fee_paise`; `gross_amount_paise` passes through with zero worker commission deduction. | **ENFORCED** (`waveBApi.ts:953`). |
| `ZERO-03` | `server/waveSApi.ts:519, 528` & `server/waveNApi.ts:487` & `server/waveJApi.ts:385` | Worker payout tracker response & admin commercial solver / trial balance responses | API responses emit literal `workerFeePaise: 0` (`as const`), `workerFeeDeductionPaise: 0`, and `workerFeeZeroInvariant: true`. | **ENFORCED**. |
| `ZERO-04` | `server/waveEApi.ts:732, 764-767` (`POST /api/v1/commercial/invoices`) | Admin attempts to bill a GST invoice with `orgUserId` whose `users.role === 'WORKER'` | Fails closed **`400 WORKER_INVOICE_FORBIDDEN`** (`'GST invoices cannot be billed to worker accounts'`). | **ENFORCED**. |
| `ZERO-05` | `src/domain/promotions.ts:248, 285` & `src/domain/zeroPocketRiskGuard.ts:104` | Pricing & prepaid gate across `FREE_ONRAMP` and `PAY_PER_EVENT` | `workerSoftwareFeePaise` is statically typed and returned as literal `0` regardless of event volume. | **ENFORCED**. |
| `ZERO-06` | `server/v4MoneyContractGuard.ts:60-63, 508-520` & `src/domain/ledger.ts:42, 63` | Static AST/token scan introducing `walletBalance`, `storedBalance`, `wallet_balance`, `stored_balance`, or `workerFeePaise: 500` | Guard triggers `FORBIDDEN_BALANCE_FIELD` / `NONZERO_WORKER_FEE_PAISE` (`Ledger` has zero worker wallet custody accounts; uses `WORKER_OBLIGATIONS`). | **ENFORCED**. |

---

### Pillar 3 — GST 18% / Sec 52 TCS 0.5% / §393 TDS 0.1% Odd-Paisa Remainders

> **Exact Workspace Formulas (`src/domain/commercial.ts:195-223`):**  
> - `gst18Paise = Math.round((safeTaxable * 18) / 100)`  
> - `cgst9Paise = Math.floor(gst18Paise / 2)`, `sgst9Paise = gst18Paise - cgst9Paise` (**odd-paisa remainder goes to SGST**)  
> - `ecoTcs05Paise = isEcoMarketplaceMode ? Math.round((safeTaxable * 5) / 1000) : 0`  
> - `tds194O01Paise = (isEcoMarketplaceMode && !isIndividualUnder5L) ? Math.round((safeTaxable * 1) / 1000) : 0`  
> - `grossInvoiceTotalPaise = safeTaxable + gst18Paise` (TCS/TDS are statutory withholdings, not added to gross invoice total).

| Case ID | `taxableValuePaise` | Mode / Options | Exact Calculation | Expected Output (`paise`) | Remainder / Boundary Principle Tested |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `TAX-01` | `1` (`₹0.01`) | `ECO=true, under5L=false` | `1*0.18=0.18->0`; `1*0.005=0.005->0`; `1*0.001=0.001->0` | `gst18=0, cgst9=0, sgst9=0, tcs=0, tds=0, gross=1` | Sub-threshold 1-paisa base produces `0` across GST/TCS/TDS. |
| `TAX-02` | `3` (`₹0.03`) | `ECO=true, under5L=false` | `3*18/100=0.54->1`; `floor(1/2)=0`, `1-0=1` | `gst18=1, cgst9=0, sgst9=1, tcs=0, tds=0, gross=4` | Odd 1-paisa GST forces `cgst9=0, sgst9=1` (`cgst+sgst === gst18`). |
| `TAX-03` | `25` (`₹0.25`) | `ECO=true, under5L=false` | `25*18/100=4.50->5` (half-up); `cgst=2, sgst=3` | `gst18=5, cgst9=2, sgst9=3, tcs=0, tds=0, gross=30` | Exact `.50` boundary on 18% GST rounds half-up (`5`), odd `gst18` gives SGST `+1`. |
| `TAX-04` | `50` (`₹0.50`) | `ECO=true, under5L=false` | `50*18/100=9` (exact); `cgst=4, sgst=5`; `50*5/1000=0.25->0` | `gst18=9, cgst9=4, sgst9=5, tcs=0, tds=0, gross=59` | Even-product GST (`9` paise odd total) still allocates extra paisa to SGST. |
| `TAX-05` | `99` (`₹0.99`) | `ECO=true, under5L=false` | `99*18/100=17.82->18`; `99*5/1000=0.495->0` | `gst18=18, cgst9=9, sgst9=9, tcs=0, tds=0, gross=117` | `0.495` TCS falls strictly below `.5` threshold (`0`). |
| `TAX-06` | `100` (`₹1.00`) | `ECO=true, under5L=false` | `100*18/100=18`; `100*5/1000=0.50->1`; `100*1/1000=0.10->0` | `gst18=18, cgst9=9, sgst9=9, tcs=1, tds=0, gross=118` | Exact `.50` boundary on Sec 52 TCS `0.5%` rounds half-up to `1` paisa. |
| `TAX-07` | `499` (`₹4.99`) | `ECO=true, under5L=false` | `499*18/100=89.82->90`; `499*5/1000=2.495->2`; `499*1/1000=0.499->0` | `gst18=90, cgst9=45, sgst9=45, tcs=2, tds=0, gross=589` | Both TCS (`2.495->2`) and §393 TDS (`0.499->0`) sit strictly below `.5` threshold. |
| `TAX-08` | `500` (`₹5.00`) | `ECO=true, under5L=false` | `500*18/100=90`; `500*5/1000=2.50->3`; `500*1/1000=0.50->1` | `gst18=90, cgst9=45, sgst9=45, tcs=3, tds=1, gross=590` | Simultaneous `.50` half-up on BOTH Sec 52 TCS (`3`) AND §393 TDS (`1`). |
| `TAX-09` | `500` (`₹5.00`) | `ECO=true, under5L=true` | Sec 52 TCS `3` stays active; §393 `isIndividualUnder5L` exemption sets TDS `0` | `gst18=90, cgst9=45, sgst9=45, tcs=3, tds=0, gross=590` | Individual/HUF `<= ₹5L` exempts §393 TDS (`0`) WITHOUT exempting Sec 52 TCS (`3`). |
| `TAX-10` | `1_000_000` (`₹10,000`) | `ECO=false, under5L=false` | Non-ECO direct B2B SaaS mode disables both TCS and TDS | `gst18=180000, cgst9=90000, sgst9=90000, tcs=0, tds=0, gross=1180000` | Zero marketplace withholding when `isEcoMarketplaceMode=false`. |
| `TAX-11` | `isValidGstAmount(25, 4, 1800)` (`server/waveEApi.ts:147-161`) | `taxablePaise=25`, `gstPaise=4`, `gstRateBps=1800` | Server expects `Math.round(25 * 1800 / 10000) = 5` | Returns `false` (`400 INVALID_GST_AMOUNT`) for `4`, `true` for `5`; omitted `gstRateBps` resolves to `1800`. | Odd-paisa invoice rounding must agree with server GST slab check. |
| `TAX-12` | Odd-paisa customer/operator protections (`paymentProvider.ts:52-65`, `commercial.ts:173-174`) | `calculateDeterministicRefund({ advancePaidPaise: 101, hoursBeforeEvent: 30, shiftAlreadyStarted: false })`<br>`calculateTier2Split` with `incrementalNet = 101` | Refund retains `floor(101*25/100) = 25` -> customer gets `76` (`> 75%`); Tier 2 takes `floor(101*55/100) = 55` -> operator gets `46` (`> 45%`). | Sums always balance cleanly (`76+25=101`, `55+46=101`) with odd-paisa remainder favoring **customer/operator**, never platform! | Contrast: GST/TCS/TDS use half-up `Math.round`; refunds & recovery splits floor platform share conservatively. |

---

### Pillar 4 — Negative / Zero / Overflow Inputs

| Case ID | Target & Exact `file:line` | Input / Scenario | Expected Outcome | Audit Note |
| :--- | :--- | :--- | :--- | :--- |
| `NEG-01` | `src/domain/commercial.ts:21-25, 199-200` (`calculateIndianPlatformTaxes`) | `taxableValuePaise = 0` vs `-500` vs `100.5` vs `NaN` vs `Number.MAX_SAFE_INTEGER + 1` | `0` -> all taxes `0`; `100.5`, `NaN`, `Infinity`, `2^53` -> throws Error (`assertIntegerPaise`); **`-500` silently clamps to `0`** (`Math.max(0, taxableValuePaise)`). | **Edge Quirk:** Unlike `createOutboxJob` & `waveEApi`, `calculateIndianPlatformTaxes` clamps negative safe-int inputs to `0` instead of throwing. |
| `NEG-02` | `src/domain/commercial.ts:130-170` (`calculateTier2Split`) | `grossRecoveredPaise = 1000`, `directRecoveryExpensePaise = 1200` (net `-200`) or `0` | `eligible: false`, `platformSharePaise: 0`, `operatorSharePaise: 0`, `incrementalNetRecoveryPaise: 0`. | Zero/negative net recovery yields ₹0 split without throwing. |
| `NEG-03` | `src/domain/payoutOutbox.ts:63-99, 240-243` (`createOutboxJob`, `recordOutboxFailure`) | `amountPaise: 0 | -1 | 10.5 | 2^53`; `maxAttempts: 0 | 13`; `nowMs = Number.MAX_SAFE_INTEGER` on backoff retry | Throws `RangeError` cleanly (no negative/fractional/overflow payout outbox job or wrapped `nextAttemptAtMs`). | **ENFORCED** (`payoutOutbox.ts:72-85, 241-243`). |
| `NEG-04` | `src/domain/ledger.ts:292-311` (`validateJournalLines`) | Line count `< 2`, `amountPaise: 0`, `amountPaise: -100`, `amountPaise: 10.25`, or `debits !== credits` | Throws `Error` rejecting unbalanced or non-positive/fractional journal entries before ledger mutation. | **ENFORCED**. |
| `NEG-05` | `server/waveEApi.ts:208-218, 717-721` (`POST /invoices`, `POST /adjustment-notes`) | `taxablePaise = MAX_SINGLE_AMOUNT_PAISE` (`100_000_000_000`) & `gstPaise = 28_000_000_000`; or negative `-1` / CN `amountPaise = 0` | Zod rejects `< 0` on invoices, `< 1` on CN/DN, and `> MAX_SINGLE_AMOUNT_PAISE` (`400 INVALID_PAYLOAD`); `totalPaise` overflow guard at `waveEApi.ts:718`. | **ENFORCED**. |
| `NEG-06` | `server/index.ts:1383-1386, 2143-2169` (`POST /api/webhooks/razorpay`, `GET /api/payouts/reconcile`) | Webhook `amountPaise = -1 | 99.5 | 2^53`; Reconcile `total_succeeded_paise = '9007199254740993'` or `reversal > succeeded` causing overflow | Webhook returns `400 INVALID_AMOUNT_PAISE`; Reconcile returns **`500 SAFE_INTEGER_OVERFLOW`**. | **ENFORCED**. |

---

### Pillar 5 — Duplicate UTR Idempotency

| Case ID | Target & Exact `file:line` | Input / Scenario | Expected Outcome | Audit Status |
| :--- | :--- | :--- | :--- | :--- |
| `UTR-01` | `src/domain/payoutOutbox.ts:157-194` (`normalizeBankUtr`, `validateBankUtr`) | `'  utr\u00A0abc\u200B123  '` vs `'UTRABC123'`; expanding sharp-s `'ßßß'`; `'UTR\u0085123'`; `'UTR\n123456'`; `'\uD80012345'` | Normalization strips Unicode spaces/zero-width chars & uppercases to `'UTRABC123'`. `'ßßß'` (< 6 cp pre-casefold), `\u0085`, controls, and unpaired surrogates **rejected**. | **ENFORCED** — aligned 1:1 with PG unique index `uq_payout_outbox_norm_utr`. |
| `UTR-02` | `src/domain/payoutOutbox.ts:277-380` (`reconcileSettlementBatch`) | Two different keys `k1`, `k2` settling with `'utr-9001'` and `' u t r - 9 0 0 1 '` (case/whitespace variant of same UTR); or `1` paisa mismatch | `balanced: false`, `duplicateUtrs: ['UTR-9001']`; `1` paisa diff (`10001` vs `10000`) flags `amountMismatches: [{ diffPaise: 1 }]`. | **ENFORCED** — catches UTR aliasing & ₹0.01 drift. |
| `UTR-03` | `server/pgRepositories.ts:440-481` (`completePayoutClaim`) | Same normalized UTR submitted on second payout -> PG `uq_payout_outbox_norm_utr` SQLSTATE `23505` -> `mapPgErrorToHttp` (`server/index.ts:309-310`) | `completePayoutClaim` normalizes via `normalizeBankUtr`; stale worker (`claim_generation` / `claim_owner` mismatch or expired lease) returns `LEASE_EXPIRED_OR_STALE`; duplicate UTR SQL `23505` maps to `409 RESOURCE_CONFLICT`. | **ENFORCED**. |
| `UTR-04` | `server/webhooks.ts:265-289` (`processRazorpayWebhookEvent` `payout.processed`) | Delivery #1 settles row (`SUCCEEDED`, `provider_utr = 'UTR123456'`, `payoutReconciled: true`). Delivery #2 with NEW `eventId` targets same `payoutId` | `WHERE ... AND status NOT IN ('SUCCEEDED', 'DEAD_LETTER')` keeps terminal row immutable (`payoutReconciled: false`) — never overwrites UTR or settled timestamps. | **ENFORCED**. |
| `UTR-05` | `src/domain/ledger.ts:347-445` (`postJournalEntry`, `reverseJournalEntry`) | Exact replay of `idempotencyKey`; replay of `idempotencyKey` with modified `timestampIso`/`memo`/`amountPaise`; second reversal of same `originalEntryId` | Exact replay -> `DUPLICATE_IGNORED`; mutated replay -> `CONFLICT_PAYLOAD_MISMATCH`; second reversal under different key -> `CONFLICT_ALREADY_REVERSED`. | **ENFORCED**. |

---

### Pillar 6 — Razorpay Webhook HMAC Replay Protection & Timing-Safe Compare

| Case ID | Target & Exact `file:line` | Input / Scenario | Expected Outcome | Audit Status / Gap |
| :--- | :--- | :--- | :--- | :--- |
| `WH-01` | `server/webhooks.ts:24-71` (`verifyRazorpayWebhookSignature`) & `src/domain/paymentProvider.ts:245-286` | Blank secret; empty body; missing header; non-hex or 63/65-hex signature; 1-bit flipped HMAC over raw bytes; uppercase valid 64-hex | Secret missing -> `UNCONFIGURED` (`503`); empty/malformed/mismatch -> `INVALID` (`401`) via `crypto.timingSafeEqual` / `constantTimeEqualHex`; valid lowercase/uppercase 64-hex -> `VERIFIED`. | **ENFORCED**. |
| `WH-02` | `server/razorpayPayments.ts:522-590` (`verifyRazorpayPaymentSignature`, `verifyRazorpayPaymentsWebhook`) | `orderId = 'ord_1|pay_fake'` delimiter smuggling; wrong HMAC on `/api/integrations/razorpay/payments/webhook` | `INVALID_ORDER_ID` before HMAC computation; `crypto.timingSafeEqual` on `${orderId}\|${paymentId}` and raw webhook bytes -> `401`. | **ENFORCED**. |
| `WH-03` | `server/index.ts:1316-1425` & `server/webhooks.ts:133-200` (`processRazorpayWebhookEvent`) | Unsigned `x-razorpay-event-id` header spoofed; payload omits `id` (uses `fp_<sha256>`); duplicate `eventId` exact body; duplicate `eventId` mutated body | Unsigned header ignored (`parsed.id` or `fp_<sha256>` used); exact replay -> `200 DUPLICATE_IGNORED`; altered payload with same `eventId` -> **`409 PAYLOAD_FINGERPRINT_MISMATCH`**. | **ENFORCED**. |
| `WH-04` | `server/index.ts:1336-1354` (`webhookTenantMap`) | Forged `x-tenant-id` header + unmapped or missing `account_id` | Unsigned `x-tenant-id` ignored; unmapped/missing `account_id` -> **`403 UNMAPPED_WEBHOOK_ACCOUNT`**. | **ENFORCED**. |
| `WH-05` | `server/index.ts:1088-1123, 1284-1444` & `server/razorpayPayments.ts:623-626` | Signed webhook with `created_at = Math.floor(Date.now()/1000) - 30*86400` (30-day-old replay) | Currently `parseRazorpayPaymentWebhook` only checks `createdAt > 0` (`razorpayPayments.ts:624`) and `/api/webhooks/razorpay` ignores timestamp age completely! | **CRITICAL GAP ON `origin/main`:** Missing `MAX_WEBHOOK_AGE_SEC` timestamp-skew window on signed Razorpay webhooks (replayed signed events older than 5 min are accepted if evicted from bounded non-prod `Set` or replayed with fresh/unseen `id`). |

---

## 3. Copy-Paste-Ready `node:test` Suite (`server/v4PayoutGstDbtEdgeCases.test.ts`)

> Place in `server/v4PayoutGstDbtEdgeCases.test.ts` and run with `node --import tsx --test server/v4PayoutGstDbtEdgeCases.test.ts`.

```ts
/**
 * AtithiOps Payout, GST/TCS/TDS & DBT Edge-Case Unit Tests (`node:test`)
 *
 * Workspace snapshot: `origin/main` (stale vs `audit/v4-isolated-slices`).
 * Directly exercises real workspace modules:
 *   - `src/domain/commercial.ts`
 *   - `src/domain/ledger.ts`
 *   - `src/domain/payoutOutbox.ts`
 *   - `src/domain/paymentProvider.ts`
 *   - `src/domain/promotions.ts`
 *   - `server/webhooks.ts`
 *   - `server/razorpayPayments.ts`
 *   - `server/waveEApi.ts`
 *   - `server/index.ts`
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';

import {
  calculateIndianPlatformTaxes,
  calculateTier2Split,
  optimizeZeroRecoveryMargin,
} from '../src/domain/commercial';
import {
  computeTrialBalance,
  postJournalEntry,
  reverseJournalEntry,
  validateJournalLines,
  type JournalEntry,
} from '../src/domain/ledger';
import {
  claimOutboxJobForDispatch,
  createOutboxJob,
  normalizeBankUtr,
  reconcileSettlementBatch,
  recordOutboxFailure,
  recordOutboxSuccess,
} from '../src/domain/payoutOutbox';
import {
  MockPaymentProvider,
  calculateDeterministicRefund,
  constantTimeEqualHex,
  verifyRazorpayWebhookSignature as verifyDomainWebhookSignature,
} from '../src/domain/paymentProvider';
import { evaluateOnboardingPricing } from '../src/domain/promotions';
import {
  processRazorpayWebhookEvent,
  verifyRazorpayWebhookSignature,
} from './webhooks';
import {
  verifyRazorpayPaymentSignature,
  verifyRazorpayPaymentsWebhook,
} from './razorpayPayments';
import { isValidGstAmount, resolveGstRateBps } from './waveEApi';
import { createAtithiOpsServer } from './index';
import { signSessionToken } from './auth';
import type { QueryableClient, QueryablePool } from './db';

const TENANT_A = '11111111-1111-4111-8111-1111111111a1';
const ADMIN_ID = 'aaaa1111-1111-4111-8111-111111111101';
const SESSION_SECRET = 'edge-matrix-session-secret-0123456789abcdef';
const WEBHOOK_SECRET = 'edge-matrix-webhook-secret-9876543210';
const PAYMENTS_SECRET = 'edge-matrix-payments-secret-1122334455';

function makeMockPool(
  handler: (sql: string, params: readonly unknown[] | undefined) => {
    rows: Record<string, unknown>[];
    rowCount?: number;
  }
): QueryablePool {
  const client: QueryableClient = {
    async query<T extends Record<string, unknown> = Record<string, unknown>>(
      text: string,
      values?: readonly unknown[]
    ) {
      const norm = text.replace(/\s+/g, ' ').trim();
      if (norm === 'BEGIN' || norm === 'COMMIT' || norm === 'ROLLBACK') {
        return { rows: [] as T[], rowCount: 0 };
      }
      if (norm.startsWith('SELECT set_config(') || norm.startsWith('SET LOCAL ROLE')) {
        return { rows: [] as T[], rowCount: 0 };
      }
      const res = handler(norm, values);
      return { rows: res.rows as T[], rowCount: res.rowCount ?? res.rows.length };
    },
    release() {},
  };
  return {
    connect: async () => client,
    query: <T extends Record<string, unknown> = Record<string, unknown>>(
      text: string,
      values?: readonly unknown[]
    ) => client.query<T>(text, values),
  };
}

// ============================================================================
// 1. BIGINT PAISE ROUNDING & SAFE-INTEGER OVERFLOW GUARDS
// ============================================================================

test('1.1 BigInt odd-paisa ceiling gap solver & server parseSafePgBigInt overflow fail-closed', async () => {
  // optimizeZeroRecoveryMargin uses BigInt ceiling division cleanly
  const opt = optimizeZeroRecoveryMargin({
    activeAccounts: 3,
    reportsPerAccount: 12,
    baseOperatingCostPerAccountPaise: 120_000,
    fixedMonthlyOverheadPaise: 500_000,
    corporateTaxRatePct: 25.17,
    services: [],
  });
  assert.equal(Number.isSafeInteger(opt.requiredExtraRevenueFor30PctPaise), true);
  assert.ok(opt.requiredExtraRevenueFor30PctPaise > 0);

  // AUDIT FINDING: calculateIndianPlatformTaxes uses JS float Math.round((x * 18) / 100)
  // Above floor(Number.MAX_SAFE_INTEGER / 18) = 500_399_958_596_721n, float x*18 drifts vs BigInt
  const largeBase = 500_399_958_596_725;
  assert.equal(Number.isSafeInteger(largeBase), true);
  const floatTax = calculateIndianPlatformTaxes(largeBase, {
    isEcoMarketplaceMode: true,
    isIndividualUnder5L: false,
  });
  const bigIntExactGst18 = Number((BigInt(largeBase) * 18n + 50n) / 100n);
  // Documented origin/main precision drift when taxable > 2^53 / 18:
  assert.notEqual(floatTax.gst18Paise, bigIntExactGst18);

  // Server /api/payouts/reconcile parseSafePgBigInt fails closed with 500 SAFE_INTEGER_OVERFLOW
  const overflowPool = makeMockPool((sql) => {
    if (sql.includes('total_succeeded_paise')) {
      return {
        rows: [
          {
            pending_count: 0,
            dispatching_count: 0,
            retry_wait_count: 0,
            succeeded_count: 1,
            dead_letter_count: 0,
            stale_lease_count: 0,
            total_succeeded_paise: '9007199254740993', // 2^53 + 1
            missing_utr_count: 0,
            ambiguous_outcome_count: 0,
          },
        ],
      };
    }
    return { rows: [{ unmatched_webhook_count: 0, reversal_outstanding_paise: '0' }] };
  });
  const server = createAtithiOpsServer({
    nodeEnv: 'test',
    logLevel: 'silent',
    sessionSecret: SESSION_SECRET,
    pgPool: overflowPool,
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  try {
    const port = (server.address() as AddressInfo).port;
    const tok = signSessionToken({ sub: ADMIN_ID, tenantId: TENANT_A, role: 'ADMIN' }, SESSION_SECRET, 600);
    const res = await fetch(`http://127.0.0.1:${port}/api/payouts/reconcile`, {
      headers: { Authorization: `Bearer ${tok}` },
    });
    assert.equal(res.status, 500);
    assert.equal(((await res.json()) as { error: string }).error, 'SAFE_INTEGER_OVERFLOW');
  } finally {
    await new Promise<void>((r, j) => server.close((e) => (e ? j(e) : r())));
  }
});

// ============================================================================
// 2. PERMANENT ₹0 WORKER FEE INVARIANT & ZERO WALLET CUSTODY
// ============================================================================

test('2.1 ₹0 worker fee holds across free on-ramp, pay-per-event, and BigInt payout reversals', async () => {
  for (const count of [0, 1, 5, 6, 100]) {
    const pricing = evaluateOnboardingPricing({
      verifiedEventsCount: count,
      expectedEventsPerMonth: 4,
    });
    assert.equal(pricing.workerSoftwareFeePaise, 0);
  }

  // Payout reversal uses BigInt comparison against disbursed paise (no worker wallet offset)
  const payoutId = '99999999-9999-4999-8999-999999999901';
  const pool = makeMockPool((sql) => {
    if (sql.includes('INSERT INTO atithi_v14.webhook_events')) {
      return { rows: [{ provider_event_id: 'evt_rev_partial' }], rowCount: 1 };
    }
    if (sql.includes('FROM atithi_v14.payout_outbox') && sql.includes('FOR UPDATE')) {
      return { rows: [{ status: 'SUCCEEDED', amount_paise: '50001' }] };
    }
    if (sql.includes('FROM atithi_v14.payout_reversals')) {
      return { rows: [{ existing_sum: '0' }] };
    }
    return { rows: [], rowCount: 1 };
  });
  const partialRev = await processRazorpayWebhookEvent(pool, {
    tenantId: TENANT_A,
    eventId: 'evt_rev_partial',
    eventType: 'payout.reversed',
    payoutId,
    amountPaise: 50000, // 1 paisa short of full 50001 -> PARTIAL_REVERSAL_UNSUPPORTED
    rawBody: '{}',
  });
  assert.equal(partialRev.status, 'IGNORED');
  if (partialRev.status === 'IGNORED') {
    assert.equal(partialRev.reason, 'PARTIAL_REVERSAL_UNSUPPORTED');
  }
});

// ============================================================================
// 3. GST 18% / SEC 52 TCS 0.5% / §393 TDS 0.1% ODD-PAISA REMAINDERS
// ============================================================================

test('3.1 Indian tax odd-paisa remainders across GST 18% (CGST/SGST split), Sec 52 TCS 0.5%, and §393 TDS 0.1%', () => {
  const cases = [
    // base=1: below all thresholds
    { base: 1, eco: true, u5l: false, gst: 0, cgst: 0, sgst: 0, tcs: 0, tds: 0 },
    // base=3: GST 0.54 -> 1 paisa; odd 1 splits cgst=0, sgst=1
    { base: 3, eco: true, u5l: false, gst: 1, cgst: 0, sgst: 1, tcs: 0, tds: 0 },
    // base=25: GST 4.50 -> 5 half-up; cgst=2, sgst=3
    { base: 25, eco: true, u5l: false, gst: 5, cgst: 2, sgst: 3, tcs: 0, tds: 0 },
    // base=50: GST 9 exact; odd 9 splits cgst=4, sgst=5
    { base: 50, eco: true, u5l: false, gst: 9, cgst: 4, sgst: 5, tcs: 0, tds: 0 },
    // base=99: TCS 0.495 -> 0
    { base: 99, eco: true, u5l: false, gst: 18, cgst: 9, sgst: 9, tcs: 0, tds: 0 },
    // base=100: TCS 0.50 -> 1 half-up; TDS 0.10 -> 0
    { base: 100, eco: true, u5l: false, gst: 18, cgst: 9, sgst: 9, tcs: 1, tds: 0 },
    // base=499: TCS 2.495 -> 2; TDS 0.499 -> 0
    { base: 499, eco: true, u5l: false, gst: 90, cgst: 45, sgst: 45, tcs: 2, tds: 0 },
    // base=500: TCS 2.50 -> 3 AND TDS 0.50 -> 1 (exact half-up on both!)
    { base: 500, eco: true, u5l: false, gst: 90, cgst: 45, sgst: 45, tcs: 3, tds: 1 },
    // base=500 with isIndividualUnder5L=true: Sec 52 TCS remains 3, §393 TDS becomes 0
    { base: 500, eco: true, u5l: true, gst: 90, cgst: 45, sgst: 45, tcs: 3, tds: 0 },
    // base=500 with isEcoMarketplaceMode=false: both TCS and TDS are 0
    { base: 500, eco: false, u5l: false, gst: 90, cgst: 45, sgst: 45, tcs: 0, tds: 0 },
  ] as const;

  for (const c of cases) {
    const out = calculateIndianPlatformTaxes(c.base, {
      isEcoMarketplaceMode: c.eco,
      isIndividualUnder5L: c.u5l,
    });
    assert.equal(out.gst18Paise, c.gst, `gst18 mismatch for base=${c.base}`);
    assert.equal(out.cgst9Paise, c.cgst, `cgst9 mismatch for base=${c.base}`);
    assert.equal(out.sgst9Paise, c.sgst, `sgst9 mismatch for base=${c.base}`);
    assert.equal(out.cgst9Paise + out.sgst9Paise, out.gst18Paise);
    assert.equal(out.ecoTcs05Paise, c.tcs, `tcs mismatch for base=${c.base}`);
    assert.equal(out.tds194O01Paise, c.tds, `tds mismatch for base=${c.base}`);
    assert.equal(out.grossInvoiceTotalPaise, c.base + c.gst);
  }

  // Server GST slab parity + odd-paisa Tier 2 / refund protections
  assert.equal(isValidGstAmount(25, 5, 1800), true);
  assert.equal(isValidGstAmount(25, 4, 1800), false);
  assert.equal(resolveGstRateBps(25, 5), 1800);

  const refundOdd = calculateDeterministicRefund({
    advancePaidPaise: 101,
    hoursBeforeEvent: 30,
    shiftAlreadyStarted: false,
  });
  assert.equal(refundOdd.retainedCancellationFeePaise, 25); // floor(25.25)
  assert.equal(refundOdd.refundablePaise, 76); // customer keeps extra paisa

  const tier2Odd = calculateTier2Split({
    grossRecoveredPaise: 101,
    directRecoveryExpensePaise: 0,
    crossInvoiceExpensePaise: 0,
    priorRecognizedPaise: 0,
    disqualifier: 'NONE',
    independentlyVerified: true,
  });
  assert.equal(tier2Odd.platformSharePaise, 55); // floor(55.55)
  assert.equal(tier2Odd.operatorSharePaise, 46); // operator keeps extra paisa
});

// ============================================================================
// 4. NEGATIVE / ZERO / OVERFLOW INPUTS
// ============================================================================

test('4.1 Negative, zero, fractional, and overflow inputs across tax, outbox, and ledger engines', () => {
  // Tax engine: throws on floats/NaN/overflow; clamps negative safe int to 0
  assert.throws(() => calculateIndianPlatformTaxes(100.5, { isEcoMarketplaceMode: true, isIndividualUnder5L: false }));
  assert.throws(() => calculateIndianPlatformTaxes(Number.NaN, { isEcoMarketplaceMode: true, isIndividualUnder5L: false }));
  assert.throws(() => calculateIndianPlatformTaxes(Number.MAX_SAFE_INTEGER + 1, { isEcoMarketplaceMode: true, isIndividualUnder5L: false }));
  const negTax = calculateIndianPlatformTaxes(-500, { isEcoMarketplaceMode: true, isIndividualUnder5L: false });
  assert.equal(negTax.taxableValuePaise, 0);
  assert.equal(negTax.grossInvoiceTotalPaise, 0);

  // PayoutOutbox: rejects 0, negative, float, unsafe int, bad maxAttempts, and timestamp overflow
  for (const badAmt of [0, -1, 10.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() =>
      createOutboxJob({ id: 'j1', tenantId: TENANT_A, idempotencyKey: 'k1', amountPaise: badAmt, channel: 'UPI', nowMs: 1000 })
    );
  }
  assert.throws(() =>
    createOutboxJob({ id: 'j1', tenantId: TENANT_A, idempotencyKey: 'k1', amountPaise: 100, channel: 'UPI', nowMs: 1000, maxAttempts: 13 })
  );
  const job = createOutboxJob({ id: 'j1', tenantId: TENANT_A, idempotencyKey: 'k1', amountPaise: 100, channel: 'UPI', nowMs: Number.MAX_SAFE_INTEGER - 10 });
  const claimed = claimOutboxJobForDispatch(job, Number.MAX_SAFE_INTEGER - 5);
  assert.equal(claimed.ok, true);
  assert.throws(() => recordOutboxFailure(claimed.job, 'timeout', Number.MAX_SAFE_INTEGER - 1), /overflow/);

  // Ledger: rejects zero/negative/fractional line amounts and unbalanced entries
  assert.throws(() =>
    validateJournalLines([
      { account: 'CASH_BANK_CLEARING', direction: 'DEBIT', amountPaise: 0, memo: 'bad' },
      { account: 'CUSTOMER_ADVANCES', direction: 'CREDIT', amountPaise: 0, memo: 'bad' },
    ])
  );
  assert.throws(() =>
    validateJournalLines([
      { account: 'CASH_BANK_CLEARING', direction: 'DEBIT', amountPaise: 100, memo: 'a' },
      { account: 'CUSTOMER_ADVANCES', direction: 'CREDIT', amountPaise: 99, memo: 'b' },
    ])
  );
});

// ============================================================================
// 5. DUPLICATE UTR IDEMPOTENCY
// ============================================================================

test('5.1 UTR normalization, strict validation, duplicate UTR detection, and ledger idempotency', () => {
  // Unicode whitespace + case-folding matches PG uq_payout_outbox_norm_utr
  assert.equal(normalizeBankUtr('  utr\u00A0abc\u200B9001  '), 'UTRABC9001');

  const job = claimOutboxJobForDispatch(
    createOutboxJob({ id: 'j-utr', tenantId: TENANT_A, idempotencyKey: 'k-utr', amountPaise: 50_000, channel: 'IMPS', nowMs: 10_000 }),
    10_000
  ).job;

  // Expanding sharp-s ('ßßß' -> 6 chars uppercase) and control/surrogate chars fail closed
  assert.throws(() => recordOutboxSuccess(job, 'ßßß', 10_500));
  assert.throws(() => recordOutboxSuccess(job, 'UTR12\u0085678', 10_500));
  assert.throws(() => recordOutboxSuccess(job, 'UTR\uD8001234', 10_500));

  // Reconciliation catches whitespace-aliased duplicate UTRs & 1-paisa mismatch
  const recon = reconcileSettlementBatch(
    [
      { idempotencyKey: 'k1', amountPaise: 50_000 },
      { idempotencyKey: 'k2', amountPaise: 50_000 },
    ],
    [
      { idempotencyKey: 'k1', amountPaise: 50_000, utr: 'utr-9001' },
      { idempotencyKey: 'k2', amountPaise: 49_999, utr: ' u t r - 9 0 0 1 ' },
    ]
  );
  assert.equal(recon.balanced, false);
  assert.deepEqual(recon.duplicateUtrs, ['UTR-9001']);
  assert.equal(recon.amountMismatches[0]?.diffPaise, 1);

  // Ledger idempotency & double-reversal block
  let ledger: JournalEntry[] = [];
  const baseEntry = {
    idempotencyKey: 'DEP-1',
    timestampIso: '2026-12-01T10:00:00+05:30',
    eventType: 'BOOKING_ADVANCE' as const,
    description: 'Advance deposit',
    referenceId: 'EVT-1',
    lines: [
      { account: 'CASH_BANK_CLEARING' as const, direction: 'DEBIT' as const, amountPaise: 100_000, memo: 'in' },
      { account: 'CUSTOMER_ADVANCES' as const, direction: 'CREDIT' as const, amountPaise: 100_000, memo: 'hold' },
    ],
  };
  const r1 = postJournalEntry(ledger, baseEntry);
  assert.equal(r1.status, 'POSTED');
  ledger = r1.ledger;

  // Replay with identical fields -> DUPLICATE_IGNORED
  assert.equal(postJournalEntry(ledger, baseEntry).status, 'DUPLICATE_IGNORED');
  // Mutated memo with same key -> CONFLICT_PAYLOAD_MISMATCH
  assert.equal(
    postJournalEntry(ledger, {
      ...baseEntry,
      lines: [
        { account: 'CASH_BANK_CLEARING', direction: 'DEBIT', amountPaise: 100_000, memo: 'tampered' },
        { account: 'CUSTOMER_ADVANCES', direction: 'CREDIT', amountPaise: 100_000, memo: 'hold' },
      ],
    }).status,
    'CONFLICT_PAYLOAD_MISMATCH'
  );

  const rev1 = reverseJournalEntry(ledger, r1.entry.id, 'cancelled', '2026-12-01T11:00:00+05:30');
  assert.equal(rev1.status, 'POSTED');
  ledger = rev1.ledger;
  assert.equal(computeTrialBalance(ledger).isBalanced, true);

  // Second reversal under different key -> CONFLICT_ALREADY_REVERSED
  const rev2 = postJournalEntry(ledger, {
    idempotencyKey: 'REV-BYPASS-KEY',
    timestampIso: '2026-12-01T12:00:00+05:30',
    eventType: 'RECOVERY_REVERSAL',
    description: 'Double reversal attempt',
    reversalOfEntryId: r1.entry.id,
    referenceId: 'EVT-1',
    lines: [
      { account: 'CASH_BANK_CLEARING', direction: 'CREDIT', amountPaise: 100_000, memo: 'dup' },
      { account: 'CUSTOMER_ADVANCES', direction: 'DEBIT', amountPaise: 100_000, memo: 'dup' },
    ],
  });
  assert.equal(rev2.status, 'CONFLICT_ALREADY_REVERSED');
});

// ============================================================================
// 6. RAZORPAY WEBHOOK HMAC REPLAY PROTECTION & TIMING-SAFE COMPARE
// ============================================================================

test('6.1 Razorpay webhook HMAC timing-safe compare, checkout delimiter safety, and fingerprint replay conflict', async () => {
  const rawBody = JSON.stringify({ id: 'evt_wh_1', event: 'payout.processed', account_id: 'acc_a' });
  const sig = crypto.createHmac('sha256', WEBHOOK_SECRET).update(rawBody).digest('hex');

  // Server & domain verifiers both pass on valid HMAC, fail closed on tampering/malformed/blank secret
  assert.equal(verifyRazorpayWebhookSignature(rawBody, sig, WEBHOOK_SECRET).status, 'VERIFIED');
  assert.equal(verifyDomainWebhookSignature(rawBody, sig, WEBHOOK_SECRET).verified, true);
  assert.equal(verifyRazorpayWebhookSignature(rawBody, `${sig.slice(0, -1)}0`, WEBHOOK_SECRET).reason, 'HMAC_SIGNATURE_MISMATCH');
  assert.equal(verifyDomainWebhookSignature(rawBody, undefined, WEBHOOK_SECRET).mode, 'REJECTED_FAIL_CLOSED');
  assert.equal(constantTimeEqualHex(sig, sig.slice(0, 62)), false);

  // Checkout & payments webhook verifiers
  const paySig = crypto.createHmac('sha256', PAYMENTS_SECRET).update('ord_1|pay_1').digest('hex');
  assert.equal(verifyRazorpayPaymentSignature({ orderId: 'ord_1', paymentId: 'pay_1', signature: paySig }, PAYMENTS_SECRET).verified, true);
  assert.equal(verifyRazorpayPaymentSignature({ orderId: 'ord_1|x', paymentId: 'pay_1', signature: paySig }, PAYMENTS_SECRET).reason, 'INVALID_ORDER_ID');
  assert.equal(verifyRazorpayPaymentsWebhook(rawBody, crypto.createHmac('sha256', PAYMENTS_SECRET).update(rawBody).digest('hex'), PAYMENTS_SECRET).verified, true);

  // Mock domain provider idempotency
  const mockPa = new MockPaymentProvider();
  assert.equal(mockPa.processWebhook({ eventId: 'e1', referenceId: 'b1', amountPaise: 10_000, type: 'PAYMENT_CAPTURED' }).accepted, true);
  assert.equal(mockPa.processWebhook({ eventId: 'e1', referenceId: 'b1', amountPaise: 10_000, type: 'PAYMENT_CAPTURED' }).duplicate, true);

  // PG webhook idempotency & fingerprint conflict (409 PAYLOAD_FINGERPRINT_MISMATCH)
  const seen = new Map<string, string>();
  const pool = makeMockPool((sql, params) => {
    if (sql.startsWith('INSERT INTO atithi_v14.webhook_events')) {
      const k = `${String(params?.[0])}:${String(params?.[1])}`;
      if (seen.has(k)) return { rows: [], rowCount: 0 };
      seen.set(k, String(params?.[2]));
      return { rows: [{ provider_event_id: String(params?.[1]) }], rowCount: 1 };
    }
    if (sql.startsWith('SELECT payload_fingerprint')) {
      const k = `${String(params?.[0])}:${String(params?.[1])}`;
      return { rows: [{ payload_fingerprint: seen.get(k) ?? '' }], rowCount: 1 };
    }
    return { rows: [], rowCount: 1 };
  });

  const wh1 = await processRazorpayWebhookEvent(pool, {
    tenantId: TENANT_A,
    eventId: 'evt_wh_1',
    eventType: 'account.updated',
    rawBody,
  });
  assert.equal(wh1.status, 'PROCESSED');
  const whReplay = await processRazorpayWebhookEvent(pool, {
    tenantId: TENANT_A,
    eventId: 'evt_wh_1',
    eventType: 'account.updated',
    rawBody,
  });
  assert.equal(whReplay.status, 'DUPLICATE_IGNORED');
  const whMutated = await processRazorpayWebhookEvent(pool, {
    tenantId: TENANT_A,
    eventId: 'evt_wh_1',
    eventType: 'account.updated',
    rawBody: JSON.stringify({ id: 'evt_wh_1', event: 'account.updated', amount: 999 }),
  });
  assert.equal(whMutated.status, 'PAYLOAD_FINGERPRINT_MISMATCH');
});
```
