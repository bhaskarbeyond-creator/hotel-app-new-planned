/**
 * AtithiOps V4 — Offline Basement/Banquet-Hall Check-In Replay Queue & Conflict Resolver
 *
 * Security, Privacy & Reliability Guarantees:
 *   - Bounded sync batch (`1 .. 200` events max)
 *   - Max offline drift window (`<= 24h`) and future clock-tamper rejection (`> 5m`)
 *   - Deterministic `clientEventId` idempotency:
 *       * Identical payload digest -> `DEDUPED_NOOP`
 *       * Conflicting payload digest -> `CONFLICT_FLAGGED`
 *   - Strict monotonic `sequenceNo` enforcement per `(tenantId, workerRef, shiftId)`
 *   - DPDP coordinate-free sync summaries: rejects or strips raw GPS coordinates so
 *     latitude/longitude literals never reach persisted attendance ledgers
 *   - Strict UTC ISO-8601 date validation rejecting Feb 31, rollover dates, and `T24:00`
 *   - Forbids `|` delimiter & control chars in all hash-input identifiers
 *   - Strict boolean checks (`typeof x === 'boolean'`) and `Map`/`Set`/`Object.hasOwn` ONLY
 *   - Strict 4-role model (`ADMIN|BUYER|AGENCY|WORKER` only — rejects `SYSTEM`/`OPERATOR`)
 *
 * Uses Node built-ins only (`node:crypto`). Zero third-party dependencies.
 */

import crypto from 'node:crypto';

export const ALLOWED_FOUR_ROLES: Readonly<Record<string, 'ADMIN' | 'BUYER' | 'AGENCY' | 'WORKER'>> = Object.freeze(
  Object.assign(Object.create(null) as Record<string, 'ADMIN' | 'BUYER' | 'AGENCY' | 'WORKER'>, {
    ADMIN: 'ADMIN',
    BUYER: 'BUYER',
    AGENCY: 'AGENCY',
    WORKER: 'WORKER',
  })
);
export type AllowedFourRole = 'ADMIN' | 'BUYER' | 'AGENCY' | 'WORKER';

export const ALLOWED_EVENT_KINDS: Readonly<Record<string, 'CHECK_IN' | 'CHECK_OUT' | 'BREAK_START' | 'BREAK_END'>> =
  Object.freeze(
    Object.assign(Object.create(null) as Record<string, 'CHECK_IN' | 'CHECK_OUT' | 'BREAK_START' | 'BREAK_END'>, {
      CHECK_IN: 'CHECK_IN',
      CHECK_OUT: 'CHECK_OUT',
      BREAK_START: 'BREAK_START',
      BREAK_END: 'BREAK_END',
    })
  );
export type OfflineCheckinEventKind = 'CHECK_IN' | 'CHECK_OUT' | 'BREAK_START' | 'BREAK_END';

export const MAX_SYNC_BATCH_EVENTS = 200;
export const MAX_OFFLINE_DRIFT_MS = 24 * 60 * 60 * 1000;
export const MAX_FUTURE_CLOCK_SKEW_MS = 5 * 60 * 1000;

export type OfflineSyncOutcomeStatus =
  | 'APPLIED'
  | 'DEDUPED_NOOP'
  | 'CONFLICT_FLAGGED'
  | 'REJECTED';

export type OfflineSyncFailureCode =
  | 'NONE'
  | 'QUEUE_CAPACITY_EXCEEDED'
  | 'INVALID_CONFIG'
  | 'INVALID_IDENTIFIER'
  | 'INVALID_TIMESTAMP'
  | 'FORBIDDEN_ROLE'
  | 'INVALID_EVENT_KIND'
  | 'OFFLINE_DRIFT_EXCEEDED'
  | 'FUTURE_CLOCK_TAMPER'
  | 'RAW_GPS_FORBIDDEN'
  | 'CONFLICT_PAYLOAD_MISMATCH'
  | 'SEQUENCE_REGRESSION';

export interface OfflineCheckinRawEvent {
  clientEventId: string;
  tenantId: string;
  venueId: string;
  shiftId: string;
  workerRef: string;
  actorRole: string;
  eventKind: string;
  sequenceNo: number;
  capturedAtUtc: string;
  geofenceZoneTag: string;
  geofenceVerifiedLocally: boolean;
  rawLatitude?: number | null;
  rawLongitude?: number | null;
  rawGpsString?: string | null;
}

export interface PersistedOfflineSyncSummary {
  readonly clientEventId: string;
  readonly tenantId: string;
  readonly venueId: string;
  readonly shiftId: string;
  readonly workerRef: string;
  readonly actorRole: AllowedFourRole;
  readonly eventKind: OfflineCheckinEventKind;
  readonly sequenceNo: number;
  readonly capturedAtUtc: string;
  readonly geofenceZoneTag: string;
  readonly geofenceVerifiedLocally: boolean;
  readonly gpsStripped: boolean;
  readonly payloadHashSha256: string;
}

export interface OfflineSyncEventOutcome {
  readonly clientEventId: string;
  readonly status: OfflineSyncOutcomeStatus;
  readonly reasonCode: OfflineSyncFailureCode;
  readonly message: string;
  readonly persistedSummary: PersistedOfflineSyncSummary | null;
}

export interface ExistingLedgerSnapshot {
  readonly clientEventId: string;
  readonly tenantId: string;
  readonly shiftId: string;
  readonly workerRef: string;
  readonly sequenceNo: number;
  readonly payloadHashSha256: string;
}

export interface ProcessOfflineSyncBatchInput {
  tenantId: string;
  serverNowUtc: string;
  strictRejectRawGps: boolean;
  events: readonly OfflineCheckinRawEvent[];
  existingRecords?: readonly ExistingLedgerSnapshot[];
}

export interface ProcessOfflineSyncBatchResult {
  readonly batchAccepted: boolean;
  readonly batchErrorCode: OfflineSyncFailureCode;
  readonly tenantId: string;
  readonly serverNowUtc: string;
  readonly appliedCount: number;
  readonly dedupedCount: number;
  readonly conflictCount: number;
  readonly rejectedCount: number;
  readonly outcomes: readonly OfflineSyncEventOutcome[];
  readonly batchReceiptSha256: string;
}

const CONTROL_OR_PIPE_RE = /[\u0000-\u001F\u007F|]/;
const SAFE_IDENT_RE = /^[A-Za-z0-9._:-]{3,96}$/;
const SAFE_ZONE_TAG_RE = /^[A-Za-z0-9_:-]{2,64}$/;
const COORD_PAIR_RE = /(?:^|[^\d.-])-?\d{1,3}\.\d{3,}\s*,\s*-?\d{1,3}\.\d{3,}(?:[^\d.]|$)/;
const STRICT_UTC_ISO_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{3}))?Z$/;

export function parseStrictUtcIsoMs(raw: string): number | null {
  if (typeof raw !== 'string') return null;
  const match = STRICT_UTC_ISO_RE.exec(raw.trim());
  if (!match) return null;

  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  const day = Number.parseInt(match[3], 10);
  const hour = Number.parseInt(match[4], 10);
  const minute = Number.parseInt(match[5], 10);
  const second = Number.parseInt(match[6], 10);
  const ms = match[7] ? Number.parseInt(match[7], 10) : 0;

  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
    return null;
  }

  const epochMs = Date.UTC(year, month - 1, day, hour, minute, second, ms);
  const check = new Date(epochMs);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() + 1 !== month ||
    check.getUTCDate() !== day ||
    check.getUTCHours() !== hour ||
    check.getUTCMinutes() !== minute ||
    check.getUTCSeconds() !== second
  ) {
    return null;
  }
  return epochMs;
}

function isCleanIdentifier(val: unknown): val is string {
  return (
    typeof val === 'string' &&
    !CONTROL_OR_PIPE_RE.test(val) &&
    SAFE_IDENT_RE.test(val.trim())
  );
}

function hasRawGpsPayload(ev: OfflineCheckinRawEvent): boolean {
  if (ev.rawLatitude !== undefined && ev.rawLatitude !== null) return true;
  if (ev.rawLongitude !== undefined && ev.rawLongitude !== null) return true;
  if (typeof ev.rawGpsString === 'string' && ev.rawGpsString.trim().length > 0) return true;
  if (typeof ev.geofenceZoneTag === 'string' && COORD_PAIR_RE.test(ev.geofenceZoneTag)) return true;
  return false;
}

function sanitizeZoneTag(rawTag: string, hadRawCoords: boolean): string {
  const trimmed = typeof rawTag === 'string' ? rawTag.trim() : '';
  if (trimmed.length === 0 || COORD_PAIR_RE.test(trimmed) || CONTROL_OR_PIPE_RE.test(trimmed) || !SAFE_ZONE_TAG_RE.test(trimmed)) {
    return hadRawCoords ? 'GPS_STRIPPED_ZONE' : 'UNSPECIFIED_ZONE';
  }
  return trimmed;
}

function computeSemanticPayloadSha256(params: {
  tenantId: string;
  venueId: string;
  shiftId: string;
  workerRef: string;
  actorRole: AllowedFourRole;
  eventKind: OfflineCheckinEventKind;
  sequenceNo: number;
  capturedAtUtc: string;
  geofenceZoneTag: string;
  geofenceVerifiedLocally: boolean;
}): string {
  const canonical = [
    params.tenantId,
    params.venueId,
    params.shiftId,
    params.workerRef,
    params.actorRole,
    params.eventKind,
    String(params.sequenceNo),
    params.capturedAtUtc,
    params.geofenceZoneTag,
    String(params.geofenceVerifiedLocally),
  ].join('|');

  return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
}

function computeBatchReceiptSha256(params: {
  batchAccepted: boolean;
  batchErrorCode: OfflineSyncFailureCode;
  tenantId: string;
  serverNowUtc: string;
  strictRejectRawGps: boolean;
  outcomes: readonly OfflineSyncEventOutcome[];
}): string {
  const canonical = [
    params.batchAccepted ? 'BATCH_OK' : 'BATCH_FAIL',
    params.batchErrorCode,
    params.tenantId,
    params.serverNowUtc,
    String(params.strictRejectRawGps),
    params.outcomes
      .map((o) => `${o.clientEventId}:${o.status}:${o.reasonCode}:${o.persistedSummary?.payloadHashSha256 ?? '-'}`)
      .join(','),
  ].join('|');

  return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
}

/**
 * Validates and replays a bounded offline basement check-in batch fail-closed.
 */
export function processOfflineCheckinSyncBatch(
  input: ProcessOfflineSyncBatchInput
): ProcessOfflineSyncBatchResult {
  const serverNowUtc = typeof input.serverNowUtc === 'string' ? input.serverNowUtc.trim() : 'INVALID';
  const tenantId = isCleanIdentifier(input.tenantId) ? input.tenantId.trim() : 'INVALID';

  const makeBatchFail = (code: OfflineSyncFailureCode): ProcessOfflineSyncBatchResult =>
    Object.freeze({
      batchAccepted: false,
      batchErrorCode: code,
      tenantId,
      serverNowUtc,
      appliedCount: 0,
      dedupedCount: 0,
      conflictCount: 0,
      rejectedCount: Array.isArray(input.events) ? input.events.length : 0,
      outcomes: Object.freeze([]),
      batchReceiptSha256: computeBatchReceiptSha256({
        batchAccepted: false,
        batchErrorCode: code,
        tenantId,
        serverNowUtc,
        strictRejectRawGps: input.strictRejectRawGps === true,
        outcomes: [],
      }),
    });

  if (typeof input.strictRejectRawGps !== 'boolean') {
    return makeBatchFail('INVALID_CONFIG');
  }
  if (tenantId === 'INVALID') {
    return makeBatchFail('INVALID_IDENTIFIER');
  }
  const serverNowMs = parseStrictUtcIsoMs(serverNowUtc);
  if (serverNowMs === null) {
    return makeBatchFail('INVALID_TIMESTAMP');
  }
  if (!Array.isArray(input.events) || input.events.length === 0 || input.events.length > MAX_SYNC_BATCH_EVENTS) {
    return makeBatchFail('QUEUE_CAPACITY_EXCEEDED');
  }

  const seenEventsById = new Map<string, string>();
  const lastSeqByWorkerShift = new Map<string, number>();

  for (const prev of input.existingRecords ?? []) {
    if (!isCleanIdentifier(prev.clientEventId) || !isCleanIdentifier(prev.tenantId) || !isCleanIdentifier(prev.workerRef) || !isCleanIdentifier(prev.shiftId)) {
      return makeBatchFail('INVALID_IDENTIFIER');
    }
    // Records from another tenant must never influence this batch's dedupe, conflict, or sequence state.
    if (prev.tenantId.trim() !== tenantId) {
      continue;
    }
    seenEventsById.set(prev.clientEventId.trim(), prev.payloadHashSha256);
    const seqKey = `${prev.tenantId.trim()}|${prev.workerRef.trim()}|${prev.shiftId.trim()}`;
    const currentMax = lastSeqByWorkerShift.get(seqKey) ?? 0;
    if (prev.sequenceNo > currentMax) {
      lastSeqByWorkerShift.set(seqKey, prev.sequenceNo);
    }
  }

  const outcomes: OfflineSyncEventOutcome[] = [];
  let appliedCount = 0;
  let dedupedCount = 0;
  let conflictCount = 0;
  let rejectedCount = 0;

  for (const ev of input.events) {
    const rawId = typeof ev?.clientEventId === 'string' && !CONTROL_OR_PIPE_RE.test(ev.clientEventId)
      ? ev.clientEventId.trim()
      : 'INVALID_EVENT_ID';

    const rejectOne = (code: OfflineSyncFailureCode, message: string): void => {
      rejectedCount += 1;
      outcomes.push(
        Object.freeze({
          clientEventId: rawId,
          status: 'REJECTED',
          reasonCode: code,
          message,
          persistedSummary: null,
        })
      );
    };

    if (
      !ev ||
      !isCleanIdentifier(ev.clientEventId) ||
      !isCleanIdentifier(ev.tenantId) ||
      !isCleanIdentifier(ev.venueId) ||
      !isCleanIdentifier(ev.shiftId) ||
      !isCleanIdentifier(ev.workerRef)
    ) {
      rejectOne('INVALID_IDENTIFIER', 'Event contains invalid or delimiter-unsafe identifiers');
      continue;
    }

    const evTenant = ev.tenantId.trim();
    if (evTenant !== tenantId) {
      rejectOne('INVALID_IDENTIFIER', 'Event tenantId does not match batch tenantId');
      continue;
    }

    const evRoleRaw = typeof ev.actorRole === 'string' ? ev.actorRole.trim() : '';
    if (!Object.hasOwn(ALLOWED_FOUR_ROLES, evRoleRaw)) {
      rejectOne('FORBIDDEN_ROLE', 'actorRole forbidden; only ADMIN|BUYER|AGENCY|WORKER permitted');
      continue;
    }
    const actorRole = ALLOWED_FOUR_ROLES[evRoleRaw];

    const evKindRaw = typeof ev.eventKind === 'string' ? ev.eventKind.trim() : '';
    if (!Object.hasOwn(ALLOWED_EVENT_KINDS, evKindRaw)) {
      rejectOne('INVALID_EVENT_KIND', 'Unsupported offline check-in eventKind');
      continue;
    }
    const eventKind = ALLOWED_EVENT_KINDS[evKindRaw];

    if (typeof ev.geofenceVerifiedLocally !== 'boolean') {
      rejectOne('INVALID_CONFIG', 'geofenceVerifiedLocally must be a strict boolean');
      continue;
    }
    if (!Number.isInteger(ev.sequenceNo) || ev.sequenceNo < 1) {
      rejectOne('SEQUENCE_REGRESSION', 'sequenceNo must be a positive integer >= 1');
      continue;
    }

    const capturedMs = parseStrictUtcIsoMs(ev.capturedAtUtc);
    if (capturedMs === null) {
      rejectOne('INVALID_TIMESTAMP', 'capturedAtUtc failed strict UTC ISO-8601 check');
      continue;
    }

    if (capturedMs - serverNowMs > MAX_FUTURE_CLOCK_SKEW_MS) {
      rejectOne('FUTURE_CLOCK_TAMPER', 'Event timestamp exceeds 5m future clock skew tolerance');
      continue;
    }
    if (serverNowMs - capturedMs > MAX_OFFLINE_DRIFT_MS) {
      rejectOne('OFFLINE_DRIFT_EXCEEDED', 'Offline event exceeds 24h maximum replay window');
      continue;
    }

    const hadRawGps = hasRawGpsPayload(ev);
    if (hadRawGps && input.strictRejectRawGps) {
      rejectOne('RAW_GPS_FORBIDDEN', 'Raw GPS coordinates are forbidden under DPDP coordinate-free ledger rules');
      continue;
    }

    const clientEventId = ev.clientEventId.trim();
    const venueId = ev.venueId.trim();
    const shiftId = ev.shiftId.trim();
    const workerRef = ev.workerRef.trim();
    const capturedAtUtc = ev.capturedAtUtc.trim();
    const safeZoneTag = sanitizeZoneTag(ev.geofenceZoneTag, hadRawGps);

    const payloadHashSha256 = computeSemanticPayloadSha256({
      tenantId: evTenant,
      venueId,
      shiftId,
      workerRef,
      actorRole,
      eventKind,
      sequenceNo: ev.sequenceNo,
      capturedAtUtc,
      geofenceZoneTag: safeZoneTag,
      geofenceVerifiedLocally: ev.geofenceVerifiedLocally,
    });

    const existingDigest = seenEventsById.get(clientEventId);
    if (existingDigest !== undefined) {
      if (existingDigest === payloadHashSha256) {
        dedupedCount += 1;
        outcomes.push(
          Object.freeze({
            clientEventId,
            status: 'DEDUPED_NOOP',
            reasonCode: 'NONE',
            message: 'Duplicate clientEventId with identical payload skipped idempotently',
            persistedSummary: null,
          })
        );
      } else {
        conflictCount += 1;
        outcomes.push(
          Object.freeze({
            clientEventId,
            status: 'CONFLICT_FLAGGED',
            reasonCode: 'CONFLICT_PAYLOAD_MISMATCH',
            message: 'Duplicate clientEventId presented conflicting payload digest',
            persistedSummary: null,
          })
        );
      }
      continue;
    }

    const seqKey = `${evTenant}|${workerRef}|${shiftId}`;
    const prevMaxSeq = lastSeqByWorkerShift.get(seqKey) ?? 0;
    if (ev.sequenceNo <= prevMaxSeq) {
      rejectOne(
        'SEQUENCE_REGRESSION',
        `Out-of-order or replayed sequenceNo ${ev.sequenceNo} (expected > ${prevMaxSeq})`
      );
      continue;
    }

    seenEventsById.set(clientEventId, payloadHashSha256);
    lastSeqByWorkerShift.set(seqKey, ev.sequenceNo);
    appliedCount += 1;

    const summary: PersistedOfflineSyncSummary = Object.freeze({
      clientEventId,
      tenantId: evTenant,
      venueId,
      shiftId,
      workerRef,
      actorRole,
      eventKind,
      sequenceNo: ev.sequenceNo,
      capturedAtUtc,
      geofenceZoneTag: safeZoneTag,
      geofenceVerifiedLocally: ev.geofenceVerifiedLocally,
      gpsStripped: hadRawGps,
      payloadHashSha256,
    });

    outcomes.push(
      Object.freeze({
        clientEventId,
        status: 'APPLIED',
        reasonCode: 'NONE',
        message: 'Offline check-in event persisted cleanly',
        persistedSummary: summary,
      })
    );
  }

  return Object.freeze({
    batchAccepted: true,
    batchErrorCode: 'NONE',
    tenantId,
    serverNowUtc,
    appliedCount,
    dedupedCount,
    conflictCount,
    rejectedCount,
    outcomes: Object.freeze(outcomes),
    batchReceiptSha256: computeBatchReceiptSha256({
      batchAccepted: true,
      batchErrorCode: 'NONE',
      tenantId,
      serverNowUtc,
      strictRejectRawGps: input.strictRejectRawGps,
      outcomes,
    }),
  });
}
