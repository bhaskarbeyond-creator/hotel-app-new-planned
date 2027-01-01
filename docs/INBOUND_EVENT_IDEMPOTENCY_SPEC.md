# AtithiOps V4 — Inbound Webhook & Callback Idempotency Specification

## 1. Contract & Decision Matrix
Every signed webhook/callback from external providers (`RAZORPAYX_PAYOUT`, `EPFO_ESIC_FILING`, `WHATSAPP_SMS_OTP`, `EKYC_VERIFICATION`, `GST_TALLY_SYNC`) is gated by `(provider, eventId)` and canonical `payloadSha256` before business handlers execute:

| Outcome | Condition | HTTP Status | Process Handler? | Security Alert? |
|---|---|---|---|---|
| `FIRST_SEEN` | New `(provider, eventId)` inside replay window & future-skew limit | `200` | Yes | No |
| `IDEMPOTENT_DUPLICATE` | Active record exists with identical `payloadSha256` | `200` | No (no-op) | No |
| `PAYLOAD_CONFLICT` | Active record exists with **different** `payloadSha256` | `409` | No | **Yes (HIGH)** |
| `EXPIRED_REPLAY` | `now - eventTimestamp > replayWindowSeconds` or future skew exceeded | `409` | No | **Yes (MEDIUM/HIGH)** |
| `CAPACITY_EXCEEDED` | Store full after pruning expired entries (throws fail-closed) | `503` (caller) | No | **Yes (CAPACITY)** |

## 2. Fail-Closed Capacity & Security Invariants
- **Never Evict Active Records:** Expired entries (`expiresAtMs <= nowMs`) are pruned first. If `size >= maxEntries` afterward, the engine fails closed (`CAPACITY_EXCEEDED`) instead of silently dropping active dedupe state (which would open a replay hole).
- **Prototype-Safe Keying:** Uses `Map`, `Set`, and `Object.hasOwn` exclusively with composite tuple keys (`JSON.stringify([provider, eventId])`), neutralizing `constructor`, `__proto__`, and `toString` keys.
- **Strict UTC ISO-8601:** Only canonical UTC `Z` timestamps with valid Gregorian dates are accepted.

## 3. PG16 & Redis Production Adapter Migration Notes
`InboundDeduperStoreContract` is designed so `InMemoryInboundEventDeduper` (single-node / CI tests) swaps cleanly to shared storage:
- **PostgreSQL 16 Adapter:** Primary key `(provider, event_id)`, `payload_sha256 TEXT NOT NULL`, `first_seen_at TIMESTAMPTZ`, `expires_at TIMESTAMPTZ`, `status TEXT`. Use `INSERT ... ON CONFLICT (provider, event_id) DO NOTHING RETURNING *` followed by `SELECT payload_sha256` when conflict occurs, plus scheduled `DELETE FROM inbound_webhook_events WHERE expires_at <= NOW()`.
- **Redis Cluster Adapter:** Atomic Lua script on `SET key payloadSha256 NX PX ttlMs` returning whether the key existed with matching vs mismatching hash.

## 4. Replay Alert Severity Thresholds
- **Immediate Pager / Security Triage:** `>= 1` `PAYLOAD_CONFLICT` (`409`) on payout/ledger callbacks (indicates forged webhook or provider payload mutation), or `CAPACITY_EXCEEDED` burst.
- **Elevated Monitoring Alert:** `>= 5` `EXPIRED_REPLAY` events per provider within 5 minutes (clock drift vs active replay probe).
