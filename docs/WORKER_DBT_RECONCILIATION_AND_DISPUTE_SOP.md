# AtithiOps V4 — Worker Bank DBT Reconciliation & Pay-Dispute SOP (docs/WORKER_DBT_RECONCILIATION_AND_DISPUTE_SOP.md)

> **Audience:** Finance Ops, Payout Operations, & Worker/Agency Support Teams
> **Core Financial Invariants:**
> 
> 1. **₹0 Worker Fee Forever:** worker_fee_paise = 0 (worker_fee_deduction_paise = 0) is enforced in domain logic (src/domain/payoutOutbox.ts), API handlers (400 WORKER_FEE_FORBIDDEN), and PostgreSQL CHECK constraints (atithi_product_v1.worker_payout_trackers, dispute_cases).
> 2. **No Worker Wallet — Direct Bank DBT Only:** Only UPI, IMPS, NEFT, and BANK_TRANSFER channels (mode: 'DBT' | 'DIRECT_BANK') are permitted. Wallet modes fail closed with WORKER_WALLET_PROHIBITED.
> 3. **Exact Integer BigInt Paise Accounting:** All amounts are stored as exact integer paise (BIGINT), reconciled down to 1 paise (₹0.01) with zero IEEE-754 float math (server/v4CsvSafeExporter.ts).
> 4. **Buyer Credit / OVERDUE_GT_30 Isolation Rule:** Buyer invoice aging or credit holds (e.g., OVERDUE_GT_30 collections status) **never** dock, offset, or freeze earned wages for verified, FINANCE_APPROVED worker shifts. (Note: OVERDUE_GT_30 credit-control enforcement lives in collections/billing gates outside this origin/main code snapshot; operational finance gate contacts/thresholds are marked TBD_FINANCE_SIGN_OFF.)
> 5. **External Payout Gate Honesty:** RazorpayXSandboxAdapter.isDispatchEnabled() fails closed (false) until live RazorpayX credentials + CA_ESCROW_RECONCILIATION_SIGN_OFF (TBD_FINANCE_SIGN_OFF) are completed.

---

## 1. Daily T+1 UTR Reconciliation Checklist

Run every business day at **09:30 IST** (covering the prior IST day 00:00:00–23:59:59 IST) using least-privilege read-only DB access inside withTenantTx (never rolsuper / rolbypassrls).

### 1.1 Pre-Checks & Data Extraction

### 1.2 Automated 3-Way Match (reconcileSettlementBatch)

---

## 2. Failed / Bounced DBT Retry & Dead-Letter Handling (Zero Double Payout)

AtithiOps V4 enforces a strict outbox FSM (PENDING -> DISPATCHING -> RETRY_WAIT -> SUCCEEDED | DEAD_LETTER) inside server/payoutWorker.ts (runPayoutDispatchCycle). **Never manually re-send money via bank portal without clearing DEAD_LETTER / lookup verification first.**

### 2.1 Automatic Retry & Quarantine Rules (Engine Behavior)

| State / Condition | Engine Action (server/payoutWorker.ts) | Operator Action |
| --- | --- | --- |
| **RETRY_WAIT** (attempts < maxAttempts, default maxAttempts = 5, max 12) | Exponential backoff (30s * 2^(attempts - 1), capped at 1h). Before any attempts > 1 or reclaimed-lease re-dispatch, worker **must** call lookupPayoutStatus(job.idempotencyKey). | Monitor only unless 4h SLA (PAYOUT_SLA_BREACH_MS) approaches. Do **not** cancel or duplicate idempotency_key. |
| **AMBIGUOUS_OUTCOME / Timeout / Reclaimed Lease NOT_FOUND** | Immediately quarantines to **DEAD_LETTER** with marker [SUBMISSION_UNKNOWN_QUARANTINED] in last_error when supportsProviderIdempotency !== true, lookup times out/errors, or SUCCEEDED arrives with invalid UTR. | **MANDATORY HOLD — DO NOT RETRY BLINDLY.** Bank may have already settled or queued the transfer. |
| **PERMANENT_FAILURE / PAYOUT.FAILED** | Moves to **DEAD_LETTER** (or records PAYOUT.FAILED: diagnostic in last_error via webhook). Common bank causes: invalid IFSC, closed account, frozen beneficiary, UPI VPA mismatch. | Verify bank failure reason code, trigger worker KYC/bank re-verification if beneficiary issue, then issue a **new** payout obligation with a **new** idempotency_key only after confirming original did not settle. |
| **PAYOUT.REVERSED (payout_reversals)** | SUCCEEDED row stays **immutable** (guard_payout_outbox_update trigger blocks mutating amount_paise, provider_utr, settled_at, or reverting status). Full reversal appends to atithi_v14.payout_reversals. | Reconcile returned funds in bank statement, resolve root cause (beneficiary bounce), and initiate fresh payout outbox row with new idempotency_key (worker_fee_paise = 0). |

### 2.2 Step-by-Step DEAD_LETTER Investigation & Safe Recovery

1. **Inspect Quarantined Rows (Read-Only):**
   
    code SQL
   ```
   SELECT id, idempotency_key, channel, amount_paise::text AS amount_paise,
          attempts, max_attempts, last_dispatched_at, last_error, created_at
   FROM atithi_v14.payout_outbox
   WHERE status = 'DEAD_LETTER'
   ORDER BY created_at DESC
   LIMIT 50;
   ```
2. **Check Provider Portal by Exact idempotency_key (Before Any Re-Queue):**
   
   - Look up idempotency_key in RazorpayX / Sponsor Bank dashboard (TBD_FROM_PROD_ENV).
   - **Case A — Bank/Provider Shows PROCESSED with Valid UTR:**
     
     - **DO NOT** create a new payout job!
     - Because guard_payout_outbox_update() blocks direct mutation out of DEAD_LETTER (server/pg invariant), escalate to Engineering/DBA with the verified bank UTR + webhook/lookup proof to execute a controlled migration_owner audit-logged remediation (TBD_FROM_PROD_ENV) or verify if a webhook replay reconciles a pre-terminal row.
   - **Case B — Bank/Provider Shows FAILED / REVERSED / Confirmed NOT_SUBMITTED (for [SUBMISSION_UNKNOWN_QUARANTINED] after T+1 statement cut):**
     
     - Wait until next T+1 bank settlement confirmation if [SUBMISSION_UNKNOWN_QUARANTINED] occurred via network timeout on a non-idempotent rail (NEFT/IMPS), unless provider API definitively confirms FAILED / REJECTED.
     - Once non-settlement is proven, create a fresh replacement payout entry linked to the shift close/remediation ticket with a **distinct** idempotency_key (e.g., <orig_key>:retry:<ticket_id>) and worker_fee_paise = 0.
   - **Case C — Beneficiary Account Bounce (Invalid IFSC / Closed Bank Account / Frozen VPA):**
     
     - Notify Worker/Agency via masked in-app flow to re-submit valid bank details (bankIfsc + bankAccountLast4 validated via SERVER_KYC_PEPPER HMAC flow). Never accept raw bank account numbers or Aadhaar over support chat/tickets.

---

## 3. Worker Pay-Dispute Escalation & SLA Matrix (Zero-PII Tickets)

### 3.1 Zero-PII Ticket Hygiene Rules (Strict Enforcement)

- **NEVER** paste raw 12-digit Aadhaar, full PAN, full bank account number, full IFSC+account tuple, personal phone number, email address, or exact GPS coordinates into Jira/Zendesk/Slack/CSV notes.
- API validators (server/waveDApi.ts containsTrustPiiOrExactGps, server/waveBApi.ts containsObviousRawPii, server/safetySosApi.ts validateSafeSafetyText) reject raw PII with 400 NOTES_CONTAIN_PII.
- Reference **only**:
  
  - tenant_id (UUID), booking_id (UUID), shift_close_id (UUID), payout_id / tracker_id (UUID)
  - worker_id (UUID)
  - Masked bank (****1234), masked UTR (****5678), or normalized payout reference ID
  - Exact integer amount in paise / formatted INR (₹1,250.00, 125000p)

### 3.2 Worker Grievance, Dispute & Payout SLA Matrix

| Category | Platform Surface / Table | Initial Ack SLA | Resolution / Escalation Target | Rules & Guardrails |
| --- | --- | --- | --- | --- |
| **Payout Delayed > 4h (PENDING/RETRY_WAIT)** | atithi_v14.payout_outbox (PAYOUT_SLA_BREACH_MS = 4h) | **<= 30 min** (Ops alert) | **<= 4 hours** (same business day for IMPS/UPI; next NEFT cycle) | slaBreachedAtMs latches permanently once > 4h (src/domain/payoutOutbox.ts). Never bypass lookupPayoutStatus to speed up retries. |
| **DEAD_LETTER / [SUBMISSION_UNKNOWN_QUARANTINED]** | atithi_v14.payout_outbox | **<= 1 hour** | **T+1 12:00 IST** (after bank statement confirms non-debit) | Zero double-payout rule overrides speed: confirm bank non-settlement before issuing replacement idempotency_key. |
| **Worker Pay Grievance (OPEN/TRIAGED)** | /api/v1/trust/grievances (worker_grievances, grievance_events) | **<= 4 hours** (CRITICAL: **<= 1 hour**) | **<= 24–72 hours** (sla_due_at, TBD_FINANCE_SIGN_OFF by severity) | Only ADMIN may triage/resolve/close (PATCH with row_version CAS); resolved/closed grievances cannot be mutated back by workers (409 INVALID_TRANSITION). |
| **Shift Shortfall / Attendance / Invoice Dispute** | /api/v1/disputes/* (dispute_cases, dispute_events) | **<= 4 hours** | **72 hours** (SLA_WINDOW_HOURS = 72 in server/waveIApi.ts) | Buyer/Agency recovery split is 55% / 45% (computeRecoverySplit5545) with **workerPaise = 0 and workerFeeDeductionPaise = 0 ALWAYS** (400 WORKER_FEE_FORBIDDEN). |
| **Buyer Overdue / OVERDUE_GT_30 Credit Dispute** | Buyer AR / Collections (TBD_FROM_PROD_ENV) | **<= 1 business day** | Escalate to Finance Controller (TBD_FINANCE_SIGN_OFF) | **Zero Wage Docking:** Verified worker attendance (CHECK_IN + FINANCE_APPROVED shift_close) must be funded and settled regardless of buyer invoice aging. |
| **Bank Reversal / Wrong Account Claim** | atithi_v14.payout_reversals + /api/v1/safety/appeals | **<= 2 hours** | **<= 3 business days** (bank trace + re-dispatch) | Provide worker with **masked** bank confirmation + bank trace/UTR reference once verified; re-queue only after bank reversal confirmed. |

### 3.3 Escalation Chain

- **L1 (Support / Payout Ops):** Triage grievance/tracker status via GET /api/wave-s/worker/payout-tracker and GET /api/v1/trust/grievances (verify CHECK_IN, shift_close FINANCE_APPROVED, gross_amount_paise, bonus_paise, worker_fee_paise = 0).
- **L2 (Finance Ops / Reconciliation Lead):** Execute reconcileSettlementBatch(), inspect DEAD_LETTER / payout_reversals, verify sponsor bank portal status (TBD_FROM_PROD_ENV).
- **L3 (Engineering / DBA + Finance Controller — TBD_FROM_PROD_ENV):** Required for any 409/trigger-protected payout_outbox state anomaly, uq_payout_outbox_norm_utr collision, or suspected worker_fee_paise <> 0 defect (treat immediately as **P0**).

---

## 4. Audit Receipt Preservation & Financial Recordkeeping

1. **Formula-Safe, Checksummed CSV Exports (server/v4CsvSafeExporter.ts):**
   
   - Always generate finance/reconciliation CSV exports through the RFC-4180 formula-safe exporter (neutralizes leading =, +, -, @, \t, \r against spreadsheet injection, formats BigInt paise without float drift).
   - Archive the response headers **X-Content-SHA256 / Content-Digest** and row count alongside each daily T+1 sign-off packet in immutable WORM storage (TBD_FROM_PROD_ENV).
2. **Immutable Database Audit Trails (Never DELETE / TRUNCATE):**
   
   - app_runtime has DELETE and TRUNCATE revoked across atithi_v14 and atithi_product_v1.
   - Preserve append-only records in:
     
     - atithi_v14.payout_outbox (locked SUCCEEDED / DEAD_LETTER rows via guard_payout_outbox_update())
     - atithi_v14.payout_reversals (reversal principal amounts & provider event IDs)
     - atithi_v14.webhook_events & atithi_product_v1.connector_webhook_events (SHA-256 payload_fingerprint / payload_sha256, zero raw PII)
     - atithi_product_v1.worker_payout_trackers (worker_fee_paise = 0, masked utr_masked / bank_account_masked)
     - atithi_product_v1.dispute_events & atithi_product_v1.grievance_events (append-only dispute/grievance resolution logs)
3. **Statutory Retention Alignment (TBD_LEGAL_SIGN_OFF / TBD_FINANCE_SIGN_OFF):**
   
   - Do **not** purge financial payout, reversal, or tax/GST settlement audit rows when honoring DPDP user erasure requests; enforce statutory_retention_until / legal_hold = true on atithi_product_v1.dpdp_requests per Indian accounting/GST/labour retention schedules (TBD_LEGAL_SIGN_OFF — confirm 8-year GST/Income Tax & CLRA register retention mapping with CA & Legal Counsel).
4. **Pending External & Production Sign-Offs:**
   
   - RAZORPAYX_TEST & live RazorpayX account credentials (RAZORPAYX_KEY_ID, RAZORPAYX_KEY_SECRET, RAZORPAYX_ACCOUNT_NUMBER): **TBD_FROM_PROD_ENV**.
   - CA_ESCROW_RECONCILIATION_SIGN_OFF & nodal/escrow sweep schedule: **TBD_FINANCE_SIGN_OFF**.
   - Bank/Treasury SFTP path, WORM archive bucket URI, and L2/L3 Finance Ops pager contacts: **TBD_FROM_PROD_ENV**.
