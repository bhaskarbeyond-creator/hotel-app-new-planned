# Turn 7 contract review: cursor, receipt, venue geometry

Read-only review, with one backend change (venue geometry). Nothing in the frontend was edited.

## 1. Venue geometry (ChatGPT #1 backend P1, `server/stubGapPackBApi.ts`)

Status: **validation wired, polygon storage NOT available (by design).**

- `venue_geofence_configs` (migration 014) has no geometry column. Radius and gate point only.
- Without a migration, a valid polygon cannot be stored. A migration is out of scope, so storage is refused rather than faked.
- Legacy writes with no `geometry` key: behaviour unchanged (create and update), R1.
- A `geometry` key is validated through `validateVenueGeometry` with the zone's own `capacity` and `radiusMeters`:
  - invalid ring, bowtie, out-of-bounds, duplicate zone, inverted capacity → **422** `GEOMETRY_INVALID` with a `violations` array (`code`, `field`, `zoneId`, `message`). No raw input is echoed.
  - malformed shape → **422** `INVALID_GEOMETRY`.
  - valid geometry → **501** `GEOMETRY_STORAGE_UNAVAILABLE`. It is never silently dropped.
- No polygon is fabricated from radius, gate, or capacity fields.
- Gap still open: ChatGPT #1's P1 asks for validated polygons to be *persisted*. That needs a migration adding a geometry column to `venue_geofence_configs`. Owner decision.

## 2. Approval queue cursor vs `waveCBatch2Api.ts`

| Item | `waveCBatch2Api.ts` (live, used) | `v4ApprovalQueueCursorCodec.ts` (not wired) |
|---|---|---|
| Keyset | `(created_at DESC, id DESC)` | own sort direction + filter digest |
| Encoding | `encodeQueueCursor(ts, id)` | HMAC-signed |
| HMAC secret | none | required, min 16 chars, **no production source wired** |
| Timestamp regex | queue cursor validation with `Date.UTC` round-trip (2027-02-31 rejected) | `^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$` |

Mismatches:
- The two cursor formats are incompatible. A cursor issued by one is rejected by the other.
- The codec's timestamp regex is looser than the queue's round-trip check (accepts `2027-02-31`). The codec is not on the live path, so this is latent.
- Limit handling differs: the codec throws `INVALID_PAGE_LIMIT`; the queue clamps.

Decision: **no upgrade.** Switching the queue to HMAC would need a secret that does not exist in production, and it would break `waveCBatch2Api.queuePaging.test.ts` (7/7). The codec stays review-only until a secret source is agreed.

## 3. Decision receipt vs `src/domain/waveCBindingsClient.ts`

| Field | `v4DecisionReceiptPresenter.ts` | `waveCBindingsClient.ts` (`receipt` schema) |
|---|---|---|
| Schema strictness | emits typed envelope | `z.strictObject` |
| `decisionSha256` | 64-char hex, or absent/`UNKNOWN` | **absent from schema** |
| `presenterEnvelopeSha256` | emitted | **absent from schema** |
| `decidedAtUtcIso` | strict UTC ISO (`.sss` optional) | `dateSchema` (not checked against the same regex) |
| `mfaStepUpExpiresAtUtcIso` | null for AGENCY/WORKER | not in `receipt`; present in `plan` as evidence only |

Mismatch: if the presenter's envelope were returned to this client, the strict schema would reject it (unknown keys). It is not currently routed to that client, so there is no live break. Fix belongs in the frontend schema, which is owned by ChatGPT #1 (`src/components/waveC/*` and the bindings client). **Not changed here.**

Evidence fields from turn 6 (`intentDigest`, `proposedAt`, `decidedAt`, `mfaIssuedAt`, `mfaExpiresAt`, `mfaConsumedAt`) are accepted by the `plan` schema and are not consumed by the UI yet.
