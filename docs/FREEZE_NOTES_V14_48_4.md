# AtithiOps Freeze Notes — `v14.48.4` & Wave A (`v14.51.1`)

This document records the intentional security posture, runtime role boundaries, and deferred durable-store gates carried forward from `v14.48.4` through `v14.51.1`.

## 1. Pre-Session Login Lookup & Narrowed `app_runtime` Grant on `users`

- **Function:** `atithi_product_v1.lookup_user_for_login(p_email TEXT)` (defined in `db/migrations/004_v14_29_product_v1.sql`).
- **Why `SECURITY DEFINER` is required:** All tables in `atithi_product_v1` enforce `ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY` scoped to `atithi_product_v1.require_tenant_id()` (`app.tenant_id`). Before authentication succeeds, no tenant ID is bound to the transaction, so `lookup_user_for_login(TEXT)` runs as a privileged `SECURITY DEFINER` owner with pinned `search_path = atithi_product_v1, pg_temp`, returns only active login columns, and revokes `PUBLIC EXECUTE` so only `app_runtime` may call it.
- **Why `app_runtime` is narrowed to `SELECT, INSERT` on `atithi_product_v1.users`:** Zero runtime application queries update, delete, or truncate user records. Explicitly revoking `UPDATE`, `DELETE`, and `TRUNCATE` limits blast radius if a runtime query path is ever misused.

## 2. Fail-Closed `503` Integration Guards Pending Durable DB Tables (`A51-15`)

1. **Webhook inboxes (`POST /api/integrations/whatsapp/webhook` and `POST /api/integrations/razorpay/payments/webhook`):** Fail closed with `503 DURABLE_STORE_REQUIRED` after signature/JSON verification when `NODE_ENV=production` or `REQUIRE_DURABLE_WEBHOOK_STORE=true`, pending durable PostgreSQL webhook inbox tables.
2. **WhatsApp outbound sending (`POST /api/integrations/whatsapp/send`):** Gated by sandbox configuration (`WHATSAPP_SANDBOX_MODE`), **not solely `NODE_ENV=production`**. Whenever `WHATSAPP_SANDBOX_MODE` is explicitly disabled (`false` / `0` / `no`), the route unconditionally returns `503 PERSISTENT_CONSENT_AND_IDEMPOTENCY_REQUIRED` until persistent consent and idempotency storage are wired; in-flight duplicate keys are guarded via `inFlightWhatsAppIdempotencyKeys`.
3. **Razorpay order creation (`POST /api/integrations/razorpay/orders`):** After auth, idempotency-key, `notes`, phone, and payload validation, returns `503 NOT_CONFIGURED` if Razorpay keys are absent, and **unconditionally fails closed with `503 PAYABLE_VERIFICATION_REQUIRED` whenever Razorpay keys are configured**, pending an authoritative server-side payable-lookup table (without burning the caller's `Idempotency-Key`).

## 3. Pilot `#001` Additive Tables & Exact State Transitions (`V14.51.1`)

Wave A (`db/migrations/005_v14_51_pilot_ops.sql`) adds four forced-RLS operational tables inside `atithi_product_v1` without modifying any frozen migration (`001..004`):

- `dpdp_consents` — strictly append-only (`SELECT, INSERT` only for `app_runtime`, mutation triggers active); `POST` supports atomic batch transactions via `{ items: [...] }`.
- `worker_kyc_docs` — masked last-4 metadata only (`AADHAAR`: `/^[0-9]{4}$/`, `PAN`: `/^[0-9]{3}[A-Za-z]$/`); zero raw ID columns; **strictly `SELECT, INSERT` only for `app_runtime`** (`UPDATE`, `DELETE`, and `TRUNCATE` revoked). Effective `EXPIRED` / `EXPIRING_SOON` status is recomputed dynamically against `Asia/Kolkata` date on `GET`.
- `shift_alerts` — worker running-late, cannot-make-it, and SOS standby alerts (`SELECT, INSERT, UPDATE` only for `app_runtime`). Exact allowed `PATCH` transitions:
  - `OPEN -> ACKNOWLEDGED`
  - `OPEN -> RESOLVED`
  - `ACKNOWLEDGED -> RESOLVED`
  - Any other transition (including `RESOLVED -> OPEN`, `RESOLVED -> ACKNOWLEDGED`, or same-state updates) returns `409 INVALID_TRANSITION`.
- `agency_standby_pool` — agency-owned (`owner_agency_id`) masked standby roster (`worker_label_masked`: max 48 chars, no 10+ consecutive digits, no PAN pattern, no `@`).

## 4. Client Storage Invariant

- Auth tokens are strictly in-memory only (`React` state; never written to `localStorage` or `sessionStorage`).
- The offline action queue uses IndexedDB (`ProductShellView.tsx`) strictly for structurally validated 8-segment `v3` gate tokens while offline, and clears owner records on logout.

