# AtithiOps V4 — PG16 + PgBouncer Transaction-Pooling & Timeout Budget Guide

Production database pooling, RLS tenant-context isolation, and timeout policy enforced by `server/v4DbConnectionPoolPolicy.ts`.

---

## 1. Timeout & Pool Bounds Budget

| Parameter | Allowed Range | Recommended Production Value | Purpose |
| :--- | :--- | :--- | :--- |
| `max` | `1 .. 100` | `20 .. 50` per app pod | Prevent PG16 backend connection exhaustion |
| `min` | `0 .. max` | `2 .. 5` | Keep warm pool without holding idle workers |
| `statementTimeoutMs` | `1,000 .. 30,000` | `10,000` (`10s`) | Abort runaway queries before queue cascade |
| `lockTimeoutMs` | `500 .. 10,000` | `2,500` (`2.5s`) | Fail fast on contested DDL / row locks |
| `idleInTransactionTimeoutMs` | `1,000 .. 60,000` | `15,000` (`15s`) | Reclaim leaked `BEGIN` blocks holding locks |
| `sslMode` | `verify-full` / `verify-ca` (prod) | `verify-full` | Reject MITM or unverified server certificates |

---

## 2. PgBouncer Transaction-Mode RLS Checklist

- [ ] **Always use `SET LOCAL` or `set_config(..., true)`**: Every tenant transaction setting `app.tenant_id`, `app.role`, or `app.user_id` MUST be transaction-scoped (`SET LOCAL app.tenant_id = $1` or `set_config('app.tenant_id', $1, true)`). Never issue bare `SET app.*` or `set_config(..., false)`, which bleeds tenant context onto the next pooled client.
- [ ] **Disable Named Prepared Statements**: Keep `pgBouncerTransactionMode: true` paired with `allowPreparedStatements: false` (or protocol-unnamed statements only).
- [ ] **Use Transaction Advisory Locks Only**: Replace any `pg_advisory_lock*` call with `pg_advisory_xact_lock*` so PgBouncer never releases a connection back to the pool while holding a session lock.
- [ ] **Avoid `LISTEN`/`NOTIFY`**: Use the transactional outbox (`v4WebhookDeliveryLedger`) or dedicated direct connection outside the transaction pool for pub/sub listeners.
- [ ] **FORCE RLS Active**: Pair transaction-scoped GUCs with `ALTER TABLE ... ENABLE ROW LEVEL SECURITY` and `ALTER TABLE ... FORCE ROW LEVEL SECURITY` across all multi-tenant tables (`v4PgRetentionArchivalGuard`).
