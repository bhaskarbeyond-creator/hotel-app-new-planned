# AtithiOps V4 — Webhook Outbox Retry, DLQ & Key Rotation Runbook

Operational runbook for AtithiOps outbound webhook delivery (`server/v4WebhookDeliveryLedger.ts`), SSRF defense, retry scheduling, dead-letter triage, and HMAC secret rotation.

---

## 1. Outbox Delivery Lifecycle

```
PENDING ──► IN_FLIGHT ──► DELIVERED
                │  ▲
                ▼  │ (backoff elapsed)
          RETRY_SCHEDULED ──► DEAD_LETTER (when attemptCount >= maxAttempts)
```

- **Strict SSRF Guard**: Only `https:` URLs without embedded credentials or control characters are permitted. `localhost`, `.local`/`.internal`, RFC1918 (`10/8`, `172.16/12`, `192.168/16`), link-local / cloud metadata (`169.254.0.0/16`), IPv6 loopback `[::1]`, ULA `fc00::/7`, `fe80::/10`, and IPv4-mapped IPv6 addresses fail closed (`SSRF_BLOCKED_DESTINATION`).
- **Deterministic Exponential Backoff**: `min(60_000ms, 1000ms * 2^(attempt - 1)) + jitterMs` (default `maxAttempts = 5`, zero non-deterministic `Math.random()` inside the core planner).

---

## 2. HMAC-SHA256 Key Rotation Guide (Zero-Downtime Dual Verification)

1. Generate a new `>= 32`-byte cryptographically random signing secret in secret manager (never store in git or logs).
2. Publish new key alongside previous active key for `24h` grace window so subscribers verify `t=<unix>,v1=<hex>` within `toleranceSec = 300` using `crypto.timingSafeEqual`.
3. Retire old key cleanly (`v4KeyRingManager` grace expiry) once zero in-flight webhooks carry the legacy key ID.

---

## 3. DLQ Operations & External Monitoring Hooks

- **Dead-Letter Triage**: Any `DEAD_LETTER` count spike exceeding threshold feeds `v4SloAndAlertThresholds` (`P1_WARN` / `P0_PAGE`).
- **PII & Secret Hygiene**: Signing secrets, `Bearer` tokens, `v1=` hashes, and URL credentials are scrubbed (`[REDACTED]`) before writing `lastErrorRedacted` or structured logs.
- **External Monitoring Hooks**: Wire metrics emitters (`outbox_pending_depth`, `outbox_dead_letter_total`, `webhook_delivery_latency_ms`) to Prometheus/PagerDuty endpoints during production infra cutover.
