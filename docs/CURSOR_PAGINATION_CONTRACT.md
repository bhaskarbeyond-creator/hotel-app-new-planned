# AtithiOps V4 — Approval Queue Keyset & Cursor Pagination Contract

## 1. Scope
Governs keyset pagination across **`ADMIN`**, **`BUYER`**, and **`AGENCY`** unified approval queues (Wave C / `waveCBatch2Api.ts`), guaranteeing stable ordering without offset drift and preventing cross-filter or tampered cursor replay.

## 2. Wire Format & Cryptographic Binding
Each opaque `nextCursor` string uses the two-segment format:
`<payloadBase64url>.<macTagBase64url>`

- **Payload (Zero PII):** `{ "v": 1, "t": createdAtUtcIso, "id": rowId, "d": sortDir, "f": filterDigest }`. Never embed worker phone numbers, Aadhaar, PAN, emails, or tenant secrets inside cursor tokens.
- **Integrity Tag (`128-bit`):** First `16` bytes of `HMAC-SHA256(runtimeSecret, payloadBase64url)` verified with constant-time `crypto.timingSafeEqual`. Secret MUST be injected via runtime configuration (`>= 16` chars, never committed in source).
- **Sort Tie-Breaker:** Deterministic `(created_at, id)` comparison in PostgreSQL matching `sortDir` (`asc` | `desc`).

## 3. Fail-Closed Validation Rules
| Check | Failure Mode | HTTP Response (API Layer) |
|---|---|---|
| MAC signature mismatch or truncated tag | `INVALID_CURSOR_MAC` | `400 Bad Request` (`INVALID_CURSOR`) |
| Non-canonical / malformed base64url | `MALFORMED_CURSOR` | `400 Bad Request` (`INVALID_CURSOR`) |
| Cross-query `filterDigest` mismatch | `CURSOR_FILTER_MISMATCH` | `400 Bad Request` (`INVALID_CURSOR`) |
| `sortDir` mismatch vs active query | `CURSOR_SORT_MISMATCH` | `400 Bad Request` (`INVALID_CURSOR`) |
| Impossible Gregorian ISO timestamp | `INVALID_TIMESTAMP` | `400 Bad Request` (`INVALID_CURSOR`) |
| `limit` clamping | `clampApprovalQueueLimit(raw)` clamps integers strictly to `1..100` (default `25`); non-integers fail closed (`INVALID_PAGE_LIMIT`) | `400 Bad Request` on invalid syntax |

## 4. Operational Notes
- Always bind `filterDigest` to the authenticated tenant/role scope (`role`, `tenantId`, `status`, `queueType`) via `computeQueueFilterDigest(...)` so a cursor issued to one role or filter view cannot probe rows in another filter view.
- Rotate the cursor HMAC key via dual-key verification window or clear stale client cursors gracefully during planned key rotation (`400 INVALID_CURSOR` resets client to page 1).
