# AtithiOps V4 — Offline Basement Check-In Sync & DPDP Privacy Spec

Replay-queue, conflict-resolution, and DPDP privacy rules implemented in `server/v4OfflineCheckinSyncQueue.ts` for zero-connectivity banquet halls and hotel basements.

---

## 1. Sync Queue Limits & Clock Integrity

- **Bounded Batch Size**: `1 .. 200` events per replay request (`QUEUE_CAPACITY_EXCEEDED` outside range).
- **24-Hour Offline Window**: Events older than `24h` relative to `serverNowUtc` fail closed (`OFFLINE_DRIFT_EXCEEDED`).
- **5-Minute Future Clock-Tamper Guard**: Client timestamps `> 5m` ahead of `serverNowUtc` reject as `FUTURE_CLOCK_TAMPER`; malformed dates (Feb 31, `T24:00:00Z`) reject as `INVALID_TIMESTAMP`.
- **Monotonic Per-Worker Sequence**: `sequenceNo` per `(tenantId, workerRef, shiftId)` must advance strictly (`> prevMaxSeq`).

---

## 2. Idempotency & Conflict Resolution

- **Same `clientEventId` + Same Semantic Digest** -> `DEDUPED_NOOP` (safe retry after flaky basement connectivity).
- **Same `clientEventId` + Different Semantic Digest** -> `CONFLICT_FLAGGED` (`CONFLICT_PAYLOAD_MISMATCH`; escalated for `BUYER`/`ADMIN` manual review without mutating the ledger).

---

## 3. DPDP Coordinate-Free Privacy Rules

- **Zero Stored GPS Coordinates**: Persisted sync summaries record discrete `geofenceZoneTag` (e.g. `BASEMENT_BANQUET_B1`) and `geofenceVerifiedLocally: boolean` ONLY. Raw lat/lng values are rejected in strict mode (`RAW_GPS_FORBIDDEN`) or scrubbed before persistence (`gpsStripped: true`).
- **4-Role Enforcement**: Only `ADMIN|BUYER|AGENCY|WORKER` actors permitted (`SYSTEM` / `OPERATOR` rejected fail-closed).
