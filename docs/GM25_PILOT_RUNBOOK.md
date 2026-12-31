# AtithiOps V4 — GM25 5-Star Hotel Pilot Operations Runbook (Pan-India)

> **Operational Scope:** Pan-India multi-city hospitality deployments (`en` / `te` / `hi` / `ta` / `kn`).
> **Settlement & Provider Status:** **`PENDING PROVIDER CONFIRMATION`** — Domain state machines, BigInt paise calculators, parameterized SQL builders, and PostgreSQL 16 `FORCE RLS` contracts are verified in automated unit/contract tests; live bank payout rails, payment gateway webhooks, and statutory portal APIs remain **`PENDING PROVIDER CONFIRMATION`** until production credentials and sandbox/live receipts complete sign-off.

---

## 1. Pre-Event Statutory Compliance Gate (EPFO / ESIC TRRN & Masked Identity)

Before any banquet, convention, or room-operations shift is cleared for gate check-in:

1. **TRRN & Challan Verification:** Verify the agency's EPFO Electronic Challan-cum-Return (ECR) TRRN and ESIC challan reference for the active wage period.
2. **Fail-Closed Rejections:** Reject any submission with unpaid/pending challan status, mismatched wage contribution periods, missing worker roster coverage, or invalid negative/non-integer paise amounts.
3. **Masked Identifiers Only:** Store and display masked identifiers only (for example `UAN-XXXX-9012`, `ESIC-XXXX-4410`, masked phone `+91-XXXXXX3210`, masked email `ops***@example.test`). Never enter or persist raw 12-digit Aadhaar/UAN numbers, raw PAN numbers, or raw personal phone numbers inside notes, CSV rows, or incident logs.
4. **Tenant Isolation:** Confirm all gate and compliance API requests carry a valid `tenant_id` session context (`withTenantTx` / `app.tenant_id` enforced by PostgreSQL `FORCE ROW LEVEL SECURITY`).

---

## 2. 50-Worker / 5-No-Show Standby Replacement Drill (Optimistic CAS Hygiene)

During a 50-worker banquet call with 5 no-shows at gate cut-off:

1. **Standby Activation Without Overbooking:** Select standby workers strictly from pre-cleared tenant-scoped standby pools. Never assign one worker simultaneously across overlapping shifts.
2. **Optimistic Concurrency (CAS) Race Control:** When two supervisors or agency coordinators dispatch replacements for the same open/no-show seat (`gm25_seat_swap_cas`), the update executes `WHERE tenant_id = $6 AND id = $7 AND booking_id = $8 AND version = $9`. Only **1** transaction increments `version = version + 1` and commits; any concurrent contender fails closed with `VERSION_MISMATCH` (`409 Conflict`).
3. **Explicit Worker Consent Gate:** Every incoming standby replacement requires `workerConsentRecorded === true` before seat transfer commits.
4. **Original Worker Wage & Fee Preservation:** Preserve earned attendance records and any eligible show-up compensation for original workers per event policy, and enforce `worker_fee_paise = 0` (`₹0` worker fee) across all original and replacement assignments.

---

## 3. >15-Minute Basement Offline Outage Supervised Recovery SOP

Hotel ballrooms, service basements, and loading bays frequently drop cellular connectivity:

1. **Sacred 15-Minute QR Expiry:** Gate QR grant tokens expire strictly at 15 minutes (`900_000 ms`). **NEVER** bypass, extend, or weaken QR expiry for autonomous client-side replay—even during prolonged outages.
2. **Client Queue & Reconnect Backoff:** Scans captured while offline queue locally in durable client storage (`gm25SyncEngine`) using CSPRNG `idempotencyKey` values and exponential reconnect backoff.
3. **Supervised Recovery Escalation (>15m Outage or Future Clock Skew):**
   - Any queued scan exceeding the 15-minute autonomous QR grant window—or exhibiting client clock drift beyond server skew bounds—must escalate to **Supervised Offline Recovery** (`gm25_supervised_offline_recoveries`).
   - **Maker != Checker Enforcement:** The approving Gate Lead / Buyer Supervisor (`supervisor_user_id`) **must differ** from the worker (`worker_user_id`). Self-supervision is blocked at both application validation and PostgreSQL `CHECK` constraint layers.
   - **Server Timestamp Bounds:** Record `queued_at_client_ms`, `approved_at_server_ms`, and `committed_at_server_ms` as exact non-negative `BIGINT` epoch milliseconds within server-enforced skew bounds.
   - **Zero Duplicate Replay:** Replay with the same `(tenant_id, idempotency_key)` resolves idempotently without duplicate muster marks or duplicate payouts.

---

## 4. Digital Muster Dual-Control Close & Headcount Conservation

End-of-shift muster closure follows an auditable 5-state lifecycle:

```text
DRAFT -> SUBMITTED -> EXCEPTION_REVIEW -> APPROVED -> LOCKED
```

1. **Maker != Checker:** The agency/gate submitter who moves `DRAFT -> SUBMITTED` cannot act as the approving buyer/admin authority for `APPROVED` or `LOCKED`.
2. **Exception Resolution:** Unresolved biometric/QR anomalies, no-show swaps, or >15-minute supervised recoveries must clear `EXCEPTION_REVIEW` with a documented reason (zero raw PII) before approval.
3. **Headcount Conservation Invariant:** Closure fails closed unless total accounted seats match scheduled headcount:
   - `verified_worked + approved_no_show_unfilled + swapped_out_replaced === scheduled_headcount`
4. **Immutable Append-Only Ledger:** Final muster transitions append a SHA-256 hash-chained event (`prev_hash`, `payload_hash`, monotonic `seq >= 1`) to `gm25_event_ledger_chain`, guarded by `BEFORE UPDATE OR DELETE` and `BEFORE TRUNCATE` triggers.

---

## 5. BigInt Paise GST/TDS & `₹0` Worker Fee Direct-DBT Reconciliation

1. **Zero Floating-Point Money Math:** All rates, allowances, taxes, and payout totals compute strictly in exact `BigInt` paise (stored as PostgreSQL `BIGINT`).
2. **GST Intra-State vs. Inter-State Split:**
   - **Intra-state supply** (hotel state code equals agency state code): split GST evenly into **`CGST` + `SGST`** paise (`9% + 9%` for `18%` hospitality manpower SAC).
   - **Inter-state supply** (hotel state code differs from agency state code): apply single **`IGST`** paise (`18%`).
3. **TDS & `₹0` Worker Fee Invariant:** Deduct applicable statutory TDS (`194C` / `194J` as configured on buyer-to-agency invoice) strictly on agency billing—never on worker wages. Every worker payout ledger and settlement row enforces `worker_fee_paise = 0` (`₹0` deduction).
4. **Honest Reconciliation Status (`PENDING PROVIDER CONFIRMATION`):**
   - Until live bank UTR / RazorpayX / Cashfree callback webhooks are reconciled against live credentials, mark all pilot settlement batches explicitly as **`PENDING PROVIDER CONFIRMATION`**.
   - Never represent simulated or test-mode ledger previews as settled live bank transfers.

---

## 6. Webhook Replay & Failure Triage (`503`, `409`, HMAC Verification)

When payout or KYC provider callbacks arrive at webhook endpoints:

1. **HMAC Signature Verification:** Compute HMAC-SHA256 over the raw request body using the server-side environment secret configured via runtime secret management (never commit or log secret keys, webhook tokens, or credentials).
2. **`503 Service Unavailable` (Missing Signing Secret / Downstream Outage):**
   - If the server-side webhook signing secret environment variable is unset/empty, endpoints fail closed with HTTP `503` (never accept unsigned callbacks or fall back to permissive mode).
   - Escalate immediately to platform on-call to verify environment secret injection without exposing secret values in logs or UI.
3. **`409 Conflict` / Idempotency Replay (`utr_reference` + `idempotency_key`):**
   - Replays matching an existing `(tenant_id, utr_reference)` or `(tenant_id, idempotency_key)` in `gm25_webhook_idempotency` hit `ON CONFLICT DO NOTHING` and preserve single-payout integrity.
   - If a conflicting payload digest (`payload_sha256` mismatch) arrives for an already-processed `utr_reference`, hold settlement under **`PENDING PROVIDER CONFIRMATION`** and escalate to finance ops with the `webhook_id` and `tenant_id` (no raw bank PII).

---

## 7. Zero-Data-Loss Rollback & Incident Escalation Steps

1. **Freeze Payout Dispatch First:** Pause outbound batch settlement triggers and retain affected batches in **`PENDING PROVIDER CONFIRMATION`** state.
2. **Preserve Append-Only Evidence:** Never execute `DROP TABLE`, `TRUNCATE`, `DELETE`, or manual `UPDATE` against `gm25_event_ledger_chain`, `gm25_webhook_idempotency`, or `gm25_supervised_offline_recoveries`.
3. **Additive-Only Schema Rollbacks:** Apply corrective forward migrations or feature-flag rollbacks only; preserve every audit record (`seq`, `prev_hash`, `payload_hash`, `idempotency_key`) intact.
4. **Incident Escalation Chain:**
   - **Level 1 (Venue Gate / Shift Lead):** Capture `booking_id`, masked `assignment_id`, timestamp, and error code (`401`/`409`/`503`).
   - **Level 2 (Platform On-Call & Tenant Admin):** Inspect tenant-scoped logs, verify HMAC secret presence (`503` triage), and review `gm25_supervised_offline_recoveries` audit trail.
   - **Level 3 (Finance & Statutory Compliance Lead):** Cross-check `gm25_event_ledger_chain` hash continuity, TRRN period status, and GST/TDS BigInt totals prior to releasing any held payout.
