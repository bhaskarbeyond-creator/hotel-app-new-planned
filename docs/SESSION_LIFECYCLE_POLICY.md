# AtithiOps V4 — Session Lifecycle Policy, Revocation Flow & Cookie Checklist

Authoritative session governance spec implemented in `server/v4SessionPolicyEvaluator.ts`.

---

## 1. Per-Role Session TTL & MFA Matrix (4 Roles ONLY)

| Role | Idle Timeout | Absolute Max Lifetime | MFA Step-Up Allowed | MFA Step-Up Max Age | Default Concurrent Cap |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `ADMIN` | `30m` | `12h` | Yes | `10m` | `2` |
| `BUYER` | `30m` | `24h` | Yes | `10m` | `3` |
| `AGENCY` | `24h` | `7d` | **No (Forbidden)** | N/A | `5` |
| `WORKER` | `24h` | `7d` | **No (Forbidden)** | N/A | `3` |

- `SYSTEM`, `OPERATOR`, and unknown roles fail closed (`FORBIDDEN_ROLE`).
- Client IPs are masked irreversibly (`a.b.0.0/16` IPv4, `x:y:z::/48` IPv6) before emitting findings or receipts.

---

## 2. Instant Revocation & Concurrent Eviction Flow

1. **Global Epoch Bump (`userRevokedEpoch++`)**: On password reset, role downgrade, suspension (`v4TenantSuspensionCascade`), or suspected compromise, increment `users.revoked_epoch`. Any session with `session.epoch < userRevokedEpoch` fails closed immediately (`REVOCATION_EPOCH_KILLED`).
2. **Concurrent Cap Enforcement**: `planConcurrentSessionEvictions` sorts active user sessions oldest-first (`createdAtUtc`, tie-break `lastActivityAtUtc`, `sessionId`) and returns the exact `revokeSessionIds` to terminate.
3. **Audit Linkage**: Store `policyReceiptSha256` in `audit_events` for tamper-evident verification.

---

## 3. Production Cookie-Flag Checklist

- [ ] `HttpOnly`: enabled (prevents JS `document.cookie` session reads)
- [ ] `Secure`: enabled (`HTTPS`-only transport)
- [ ] `SameSite=Lax` (or `Strict` for `ADMIN` step-up cookies; `SameSite=None; Secure` only inside verified iframe contexts)
- [ ] `__Host-` cookie prefix (`Path=/`, no `Domain` attribute) for primary session identifiers
- [ ] Separate CSRF double-submit or `Origin`/`Referer` verification on state-mutating endpoints
- [ ] Zero raw secrets, JWT signing keys, or unmasked client IPs in client storage or logs
