# AtithiOps Freeze Notes — `v14.48.4` & Wave A (`v14.51`)

This document records the intentional security posture and deferred durable-store boundaries carried forward from the `v14.48.4` backend freeze and `v14.50.2` screen freeze into `v14.51`.

## 1. Pre-Session Login Lookup & Narrowed `app_runtime` Grant on `users`

- **Function:** `atithi_product_v1.lookup_user_for_login(p_email TEXT)` (defined in `db/migrations/004_v14_29_product_v1.sql`).
- **Why `SECURITY DEFINER` is required:** All tables in `atithi_product_v1` enforce `ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY` scoped to `atithi_product_v1.require_tenant_id()` (`app.tenant_id`). Before authentication succeeds, no tenant ID is bound to the transaction, so `lookup_user_for_login(TEXT)` runs as a privileged `SECURITY DEFINER` owner with a pinned `search_path = atithi_product_v1, pg_temp`, returns only active login columns (`tenant_id`, `id`, `email`, `role`, `display_name`, `property_id`, `password_hash`, `active`), and revokes `PUBLIC EXECUTE` so only `app_runtime` may call it.
- **Why `app_runtime` is narrowed to `SELECT, INSERT` on `atithi_product_v1.users`:** Zero runtime application queries update, delete, or truncate user records. Narrowing `app_runtime` to `SELECT, INSERT` (explicitly revoking `UPDATE`, `DELETE`, `TRUNCATE`) limits blast radius if a runtime query path is ever misused and ensures credential/role changes require a separate administrative migration path.

## 2. Production Fail-Closed `503` Guards Pending Durable DB Tables

Until dedicated post-freeze PostgreSQL tables are approved and migrated for external integration inboxes and outbound idempotency ledgers, the following routes in `server/index.ts` intentionally fail closed in production (`NODE_ENV=production` or `REQUIRE_DURABLE_WEBHOOK_STORE=true`) with HTTP `503`:

1. **`POST /api/integrations/whatsapp/webhook`:** Rejects delivery with `503 DURABLE_STORE_REQUIRED` after signature/JSON verification when no durable webhook inbox is enabled, preventing silent in-memory deduplication loss across restarts.
2. **`POST /api/integrations/razorpay/payments/webhook`:** Rejects delivery with `503 DURABLE_STORE_REQUIRED` after HMAC verification until a durable payment webhook inbox is persisted.
3. **`POST /api/integrations/whatsapp/send`:** Blocks live outbound Meta sends in production until durable consent verification and persistent outbound idempotency storage are wired; in-flight duplicate keys are guarded in-process via `inFlightWhatsAppIdempotencyKeys`.
4. **`POST /api/integrations/razorpay/orders`:** Requires explicit Razorpay credentials and validated sanitized `notes` objects (rejecting prototype-pollution keys), and stays gated behind live credentials/persistence checks before production checkout cutover.

## 3. Pilot `#001` Additive Tables Added in `V14.51`

Wave A (`db/migrations/005_v14_51_pilot_ops.sql`) adds four forced-RLS operational tables inside `atithi_product_v1` without modifying any frozen migration (`001..004`):

- `dpdp_consents` — strictly append-only (`SELECT, INSERT` only to `app_runtime`, mutation triggers active).
- `worker_kyc_docs` — masked last-4 metadata only (`AADHAAR`: `/^[0-9]{4}$/`, `PAN`: `/^[0-9]{3}[A-Za-z]$/`); zero raw ID columns.
- `shift_alerts` — worker running-late, cannot-make-it, and SOS standby alerts (`OPEN -> ACKNOWLEDGED -> RESOLVED`).
- `agency_standby_pool` — masked standby roster labels for rapid replacement workflows.
