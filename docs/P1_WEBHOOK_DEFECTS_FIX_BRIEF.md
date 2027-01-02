# `docs/P1_WEBHOOK_DEFECTS_FIX_BRIEF.md` — Surgical Fix Brief: `P1-01` & `P1-02` Payment Webhook Defects (`770c8a0`)

> **Target Defect Revision:** `770c8a0` (`src/domain/gm25/gm25WebhookIntakeContract.ts`, `server/gm25/gm25WebhookRoutes.ts`)  
> **Severity:** **2 × `P1` Release-Blocking Financial Data Integrity Defects** (silent webhook event loss & duplicate UTR disbursement bypass).

---

## Defect 1: `P1-01` — False-Success Replay (`200 IDEMPOTENT_REPLAY`) After Persistence Failure

**Affected Locations (`770c8a0`):**
- `src/domain/gm25/gm25WebhookIntakeContract.ts:632-633`
- `server/gm25/gm25WebhookRoutes.ts:202-218, 244-267`

### Exact Failure Sequence
1. Provider sends valid HMAC-signed webhook (`idempotencyKey = K`).
2. Intake eagerly writes `K` into the in-memory replay map **before** durable DB write commits.
3. Durable DB write fails (`500 WEBHOOK_PERSISTENCE_FAILED`) — leaving `K` poisoned in memory.
4. Provider retries `K`; intake short-circuits and falsely returns **`200 IDEMPOTENT_REPLAY`** with **0 rows** persisted.

### Minimal Safe Fix Strategy (Commit-Only Replay Registration)
- Split contract evaluation into pure `validateAndPrepareWebhookIntake(...)` (zero replay-map mutation) and `recordCommittedWebhookReplay(...)` (called strictly **after** `withTenantTx` commit resolves).
- Use DB-authoritative `ON CONFLICT (tenant_id, provider, idempotency_key) DO NOTHING RETURNING ...` inside the transaction.
  - Matching digest → `200 IDEMPOTENT_REPLAY`.
  - Mismatched digest → `409 PAYLOAD_FINGERPRINT_MISMATCH`.
  - Pre-commit error → never populate replay cache; return `500 WEBHOOK_PERSISTENCE_FAILED`.

### Required Non-Vacuous Regression Tests
- `TEST-P1-01-A`: DB failure on attempt #1 → `500`, 0 rows; attempt #2 commits cleanly; attempt #3 returns `200 IDEMPOTENT_REPLAY`.
- `TEST-P1-01-B`: Concurrent in-flight failure recovery leaves no phantom replay entry.
- `TEST-P1-01-C`: Conflicting payload replay after commit returns `409 PAYLOAD_FINGERPRINT_MISMATCH`.

---

## Defect 2: `P1-02` — Case-Variant UTR Bypass

**Affected Locations (`770c8a0`):**
- `src/domain/gm25/gm25WebhookIntakeContract.ts:412, 450-473`

### Exact Failure Sequence
1. Webhook #1 commits `utr = "utr_hdfc_009911"` with `idempotencyKey = "evt_1"`.
2. Webhook #2 arrives with distinct `idempotencyKey = "evt_2"` and `utr = "UTR_HDFC_009911"` (or padded `"  Utr_Hdfc_009911  "`).
3. Case-sensitive check treats it as unseen and persists a duplicate bank UTR.

### Minimal Safe Fix Strategy
- Add canonical `normalizeCanonicalUtr(raw) => raw.trim().toUpperCase()` used **before** regex validation, in-memory uniqueness checks, and DB persistence.
- Reject case-variant duplicates on distinct idempotency keys with **`409 DUPLICATE_UTR`**.
- Defense-in-depth PG16 unique index:
  ```sql
  CREATE UNIQUE INDEX IF NOT EXISTS uq_gm25_webhook_tenant_utr_norm
    ON <schema>.<payout_or_webhook_table> (tenant_id, upper(btrim(provider_utr)))
    WHERE provider_utr IS NOT NULL;
  ```
- Map PG `SQLSTATE 23505` to HTTP `409 DUPLICATE_UTR`.

### Required Non-Vacuous Regression Tests
- `TEST-P1-02-A`: Case & whitespace variants across distinct keys return `409 DUPLICATE_UTR` (persistence count stays `1`).
- `TEST-P1-02-B`: Direct PG16 `app_runtime` unique-index race guard (`23505` → `409`).
- `TEST-P1-02-C`: Same canonical UTR across `tenant_A` vs `tenant_B` stays strictly tenant-scoped.

---

## Zero-Regression Invariants
- Raw-byte constant-time HMAC (`crypto.timingSafeEqual`) runs **before** parsing, normalization, replay reads, or DB queries (`401` invalid / `503` missing secret).
- `BigInt` integer paise only (`^[0-9]+$`).
- `worker_fee_paise = 0n`, `settlement_channel = 'DIRECT_BANK_DBT'`, no worker wallet.
- Zero PII/secrets in `500`/`409` responses or logs.
