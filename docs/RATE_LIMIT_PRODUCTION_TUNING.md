# V4 Rate-Limit & Abuse Policy — Production Tuning Guide

This guide maps the route-tier policy matrix in `server/v4RateLimitAndAbusePolicy.ts` to `v4SlidingWindowRateLimiter` and reverse-proxy edge configuration for AtithiOps hospitality deployments.

## 1. Policy Matrix Summary

| Tier | Window (`s`) | Max Requests | Burst | Key Scope | Fail-Closed | Primary Routes |
| --- | ---: | ---: | ---: | --- | --- | --- |
| `AUTH_OTP_MFA` | 60 | 5 | 2 | `IP` | Yes | `/api/v1/auth/login`, `/api/v1/auth/otp*`, `/api/v1/admin/mfa*` |
| `WEBHOOK_INGRESS` | 60 | 120 | 30 | `IP` | Yes | `/api/v1/webhooks/*`, Razorpay & WhatsApp callbacks |
| `EXPENSIVE_EXPORT` | 300 | 10 | 2 | `TENANT` | Yes | `*/export*`, `.pdf`/`.csv` invoices, DPDP bundle requests |
| `MUTATION_STANDARD` | 60 | 45 | 10 | `USER` | Yes | Bookings, approvals, standby swaps, clock-in/out, payouts |
| `READ_STANDARD` | 60 | 180 | 40 | `USER` | Yes | Queues, rosters, availability, dashboards |
| `PUBLIC_CATALOG` | 60 | 120 | 25 | `IP` | Yes | `/healthz`, `/readyz`, `/api/v1/public/*`, `/api/v1/catalog*` |
| `SAFETY_SOS` | 60 | 60 | 20 | `DEVICE` | Floor-protected | `/api/v1/safety/sos*`, `/api/v1/safety/sos/:id/ack`, `POST /api/v1/safety/incidents` |

### `SAFETY_SOS` Emergency Floor Guarantee
- `SAFETY_SOS` reserves an unbreakable minimum of `SAFETY_SOS_EMERGENCY_FLOOR_REQUESTS = 15` requests and `SAFETY_SOS_EMERGENCY_FLOOR_BURST = 5` per 60s window per `DEVICE`.
- `resolveEffectiveTierPolicy` clamps any lower override upward to this floor, and `evaluateRateLimitDecision` never emits `429` while `currentCount < 15`.
- If the backing store of `v4SlidingWindowRateLimiter` experiences transient unavailability on `SAFETY_SOS`, allow requests up to the emergency floor rather than dropping worker distress signals or supervisor ACKs. For all other tiers (`AUTH_OTP_MFA`, `EXPENSIVE_EXPORT`, `MUTATION_STANDARD`, etc.), fail closed on abuse or store-capacity exhaustion.

## 2. Mapping Policy Tiers to `v4SlidingWindowRateLimiter`

1. **Classify before dispatch**: Call `classifyHospitalityRouteTier(req.method, req.url)` before parsing large payloads or running DB queries.
2. **Resolve effective limits**: Call `resolveEffectiveTierPolicy(tier, envOverride)` at startup or per-tenant config load so invalid values throw immediately and `SAFETY_SOS` cannot be misconfigured below floor.
3. **Construct collision-free keys**: Call `buildScopedRateLimitKey({ tier, policy, ip, userId, tenantId, deviceId, routeGroup })`.
   - Format: `v4rl:<TIER>:<SCOPE>:<ROUTE_GROUP>:<IDENTITY>`.
   - Missing `tenantId`, `userId`, or `deviceId` falls back to sanitized `ip` instead of an empty shared bucket.
4. **Configure `v4SlidingWindowRateLimiter` parameters per tier**:
   - `windowMs`: `policy.windowSec * 1000`
   - `limit`: `policy.maxRequests + policy.burst`
   - `maxEntries`: size bounded by tier cardinality (`AUTH_OTP_MFA`: high IP churn with bounded LRU/oldest-expiry pruning; `EXPENSIVE_EXPORT`: tenant-bounded).
5. **Emit uniform headers on every response**: Call `buildRateLimitHeaders(decision)` on both allowed (`200`) and denied (`429`) responses, and `buildRateLimitDeniedResponse(decision)` for uniform `429` JSON payloads with `Retry-After` and `Cache-Control: no-store`.

## 3. Reverse-Proxy & Edge Header Configuration

Accurate `IP` scoping (`AUTH_OTP_MFA`, `WEBHOOK_INGRESS`, `PUBLIC_CATALOG`, fallback keys) depends on preventing client header spoofing:

- **Trusted hop stripping**: Set `TRUST_PROXY_HOPS` (typically `1` behind Cloud Run / Cloud Load Balancing or `2` behind Cloudflare + ALB). Read the rightmost untrusted IP from `X-Forwarded-For` rather than trusting index `0` (which any client can forge).
- **Platform headers**:
  - Behind Google Cloud Run / GCLB: overwrite/strip client-supplied `X-Real-IP` and extract the GFE-appended address from `X-Forwarded-For`.
  - Behind Cloudflare + Nginx: validate origin mTLS / Authenticated Origin Pulls, trust `CF-Connecting-IP` only when the peer socket belongs to verified proxy CIDRs, and forward `X-RateLimit-*` + `Retry-After` verbatim without proxy response buffering.
- **Webhook ingress (`WEBHOOK_INGRESS`)**: Always verify provider HMAC signatures (`Razorpay`, `WhatsApp`) *after* coarse IP rate checks, and maintain an allowlist bypass only for verified provider webhook IP ranges if traffic spikes during batch settlement.

## 4. Production Tuning & Alert Thresholds

- **`AUTH_OTP_MFA`**: Alert when `429` ratio exceeds `2%` of login traffic (indicates credential stuffing or shared hotel NAT contention; verify proxy IP extraction before raising limits).
- **`EXPENSIVE_EXPORT`**: Monitor `429`s per `TENANT`; peak month-end GST reconciliation may warrant raising `maxRequests` from `10` to `20` per `300s` for multi-property enterprise tenants via `resolveEffectiveTierPolicy`.
- **`SAFETY_SOS`**: Page on-call immediately if any `429` occurs on `SAFETY_SOS` — that signals a runaway client loop or coordinated spam flood above `80 req/min` on a single device.
