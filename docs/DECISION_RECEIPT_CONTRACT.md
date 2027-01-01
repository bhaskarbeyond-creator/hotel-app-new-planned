# AtithiOps V4 — Honest-Unknown Decision Receipt Contract

UI badge & audit-drawer DTO contract implemented in `server/v4DecisionReceiptPresenter.ts` to close Wave C's receipt integrity finding (`waveCBindingsClient.ts:165-170`).

---

## 1. Honest-Unknown Presentation Rules

| Field | Verified Backend Present | Missing / Absent Backend Value | Malformed Input |
| :--- | :--- | :--- | :--- |
| `decisionSha256` | Normalized 64-char lowercase hex (`digestVerified: true`) | Literally `'UNKNOWN'` (`digestVerified: false`) — **never fabricated** | Reject (`INVALID_DIGEST_FORMAT`) |
| `decidedAtUtcIso` | Validated strict UTC ISO-8601 (`...Z`) | Reject (`INVALID_TIMESTAMP`) | Reject (`INVALID_TIMESTAMP`) |
| `mfaStepUpExpiresAtUtcIso` | Strict UTC ISO-8601 (`ADMIN`/`BUYER` only) | `null` (also forced `null` for `AGENCY`/`WORKER`) | Reject (`INVALID_TIMESTAMP`) |
| `makerCheckerDistinct` | `makerId.toLowerCase() !== checkerId.toLowerCase()` | Fails validation (`INVALID_INPUT`) | N/A |

---

## 2. PII Hygiene & Role Enforcement

- **Masked Badges**: Raw email addresses, phone numbers, and employee IDs are transformed via `maskActorIdentifierForBadge()` (`ROLE:lead***#hex6`) before any UI serialization.
- **Strict 4-Role Allowlist**: `makerRole` and `checkerRole` accept `ADMIN|BUYER|AGENCY|WORKER` only (`Object.hasOwn`); `SYSTEM`, `OPERATOR`, and prototype keys fail closed (`FORBIDDEN_ROLE`).
- **Audit Drawer Rendering Rule**: When `decisionSha256 === 'UNKNOWN'` or `digestVerified === false`, UI badges must render an explicit unverified/pending indicator rather than inventing client-side placeholder hashes.
