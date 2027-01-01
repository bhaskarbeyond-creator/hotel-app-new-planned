# v4LocaleDraftPreserver: turn-7 brutal audit

Scope: `server/v4LocaleDraftPreserver.ts`. Tests: `server/v4LocaleDraftPreserverAudit.test.ts` (R1–R12, red-checked against the pre-fix module; R10–R12 are guards that were green before and stay green).

## Score

Scheme: 10 minus 3 per P0, 2 per P1, 1 per P2.

| | Findings | Score |
|---|---|---|
| Before | 5 × P1, 3 × P2 | 10 − 10 − 3 = −3, reported as 0 (clamped) |
| After | all in-scope defects fixed | **10 / 10** |

## Defects fixed

| ID | Sev | Defect | Fix | Test |
|---|---|---|---|---|
| R1 | P1 | PII value check skipped numbers, so a 12-digit Aadhaar sent as a JS number was persisted | Numeric values are checked as text | R1 |
| R2 | P1 | PAN regex was case-sensitive; lowercase PAN was persisted | Case-insensitive PAN pattern | R2 |
| R3 | P1 | IFSC regex was case-sensitive; lowercase IFSC was persisted | Case-insensitive IFSC pattern | R3 |
| R4/R5 | P1 | No bound on value size or field count; one save could grow memory without limit | 4096 chars per string value, 200 fields per draft | R4, R5 |
| R6 | P1 | One principal flooding the global LRU evicted another principal's drafts | Fair-share eviction: when full, evict the oldest draft of the principal holding the most drafts | R6 |
| R7 | P2 | Version restarted at 1 after clear/expiry/eviction, so a stale writer holding version 1 could overwrite a new draft | Bounded version tombstones keep versions monotonic | R7 |
| R8 | P2 | `ttlMs: null` silently fell back to the 30-minute default | Only `undefined` takes the default; `null` is `INVALID_TTL` | R8 |
| R9 | P2 | Substring blocklist dropped legitimate fields: `companyName` (contains "pan"), `panelHeight`, `timeSpan` | Fragments of 5 characters or fewer match whole tokens, or a prefix followed by a known suffix (`pannumber`, `panno`) | R9 |

Checked, no defect found: prototype pollution (null-prototype output, forbidden keys rejected, own-property checks), cross-tenant bleed (storage key is length-prefixed JSON, tenant and user are both in the key), digest collisions (typeof-aware canonical form, length-prefixed keys). Guards R11 and R12 pin this.

## Residual risks, not fixed (design decisions for the owner)

1. **Caller-supplied clock.** `nowUtc` drives TTL and expiry. The module trusts the caller. A caller with a wrong or far-future clock can keep drafts alive. The server must supply time.
2. **Sliding TTL.** Each successful save resets expiry to now + TTL, so an active user can keep a draft indefinitely. Maximum age is 30 minutes from the last save.
3. **Unkeyed digest.** SHA-256 detects accidental corruption. It does not detect tampering by anyone with process memory.
4. **Per-process memory.** Drafts are not shared across instances and are not persisted.
5. **Bounded tombstones.** Version tombstones are capped at max(1000, 4 × maxDrafts). After a tombstone is evicted, a very old key can restart its version.
6. **Pattern-based PII.** Value detection is regex-based. A 12-digit number is blocked even when it is not an Aadhaar, which is fail-closed. Aadhaar with unusual separators is not caught.
