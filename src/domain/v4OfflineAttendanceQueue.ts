/**
 * AtithiOps V4 — Pack W108 Offline Basement Attendance Queue Contract
 *
 * Pure, deterministic contract for zero-signal hospitality basements (20+ min outages):
 *   - CSPRNG RFC 4122 UUIDv4 idempotency keys per CHECKED_IN / CHECKED_OUT event
 *   - Strict chronological FSM (CHECKED_IN -> CHECKED_OUT) with monotonic timestamps
 *   - Duplicate & replay suppression (idempotent same-key dedup + transition guards)
 *   - Bounded queue capacity (MAX_OFFLINE_ATTENDANCE_EVENTS = 500)
 *   - Coarse-zone-only privacy (strictly blocks exact GPS coords and raw Aadhaar/PAN/OTP/phone)
 *   - Honest "PENDING_SYNC" status (never fabricates a finalized sync state locally)
 *   - Zero worker fees (workerFeePaise === 0n) and strict 4-role enum (ADMIN, BUYER, AGENCY, WORKER)
 */

export const MAX_OFFLINE_ATTENDANCE_EVENTS = 500;
export const MIN_RECOMMENDED_OUTAGE_SUPPORT_MS = 20 * 60 * 1000;
export const MAX_BASEMENT_OUTAGE_WINDOW_MS = 12 * 60 * 60 * 1000;
// ECMAScript Date requires TimeClip bounds even for safe integers.
const MAX_VALID_EPOCH_MS = 8_640_000_000_000_000;

export const OFFLINE_ATTENDANCE_ROLES = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER'] as const;
export type OfflineAttendanceActorRole = (typeof OFFLINE_ATTENDANCE_ROLES)[number];

export const OFFLINE_ATTENDANCE_EVENT_TYPES = ['CHECKED_IN', 'CHECKED_OUT'] as const;
export type OfflineAttendanceEventType = (typeof OFFLINE_ATTENDANCE_EVENT_TYPES)[number];

export type OfflineAttendanceSyncStatus = 'PENDING_SYNC';

export interface AttendanceCsprngCrypto {
  randomUUID?: () => string;
  getRandomValues?: (array: Uint8Array<ArrayBuffer>) => ArrayBufferView;
}

const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MASKED_WORKER_ALIAS_RE = /^[A-Z]{2,6}-[A-Z0-9]{3,12}$/;
const COARSE_ZONE_RE = /^[A-Za-z0-9][A-Za-z0-9 _\-/#()]{1,79}$/;

// Exact GPS coordinate & PII detection patterns (coarse-zone-only enforcement)
const FORBIDDEN_GPS_KEYS = new Set([
  'lat',
  'lng',
  'lon',
  'latitude',
  'longitude',
  'gps',
  'coords',
  'coordinates',
  'exactlocation',
  'exactgps',
]);

const EMBEDDED_GPS_COORDS_RE =
  /(?:^|[\s(,;:=])-?\d{1,3}\.\d{3,}\s*[,;/]\s*-?\d{1,3}\.\d{3,}\b|\b(?:lat|lng|lon|latitude|longitude)\s*[:=]\s*-?\d{1,3}\.\d{2,}/i;
const RAW_AADHAAR_RE = /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/;
const RAW_PAN_RE = /\b[A-Z]{5}\d{4}[A-Z]\b/i;
const RAW_OTP_RE = /\b(?:otp|passcode|pin)\s*[:=-]?\s*\d{4,8}\b/i;
const RAW_PHONE_RE = /(?:\+91[\s-]?)?\b[6-9]\d{9}\b/;

const VALID_ROLE_SET: ReadonlySet<string> = new Set(OFFLINE_ATTENDANCE_ROLES);

function formatUuidV4FromBytes(bytes: Uint8Array): string {
  const copy = new Uint8Array(bytes);
  // RFC 4122 Section 4.4: version 4 (0100) and variant 1 (10xx)
  copy[6] = (copy[6] & 0x0f) | 0x40;
  copy[8] = (copy[8] & 0x3f) | 0x80;
  const hex = Array.from(copy, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/**
 * Generates a CSPRNG RFC 4122 UUIDv4 idempotency key.
 * Fails closed with CRYPTO_UNAVAILABLE when neither randomUUID nor getRandomValues exists.
 */
export function generateAttendanceIdempotencyKey(
  cryptoProvider: AttendanceCsprngCrypto | null =
    typeof globalThis !== 'undefined' && typeof globalThis.crypto !== 'undefined'
      ? (globalThis.crypto as AttendanceCsprngCrypto)
      : null
): string {
  if (cryptoProvider && typeof cryptoProvider.randomUUID === 'function') {
    const uuid = cryptoProvider.randomUUID().toLowerCase();
    if (UUID_V4_RE.test(uuid)) return uuid;
  }
  if (cryptoProvider && typeof cryptoProvider.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    cryptoProvider.getRandomValues(bytes);
    return formatUuidV4FromBytes(bytes);
  }
  throw new Error(
    'CRYPTO_UNAVAILABLE: Cryptographic randomness (crypto.randomUUID or crypto.getRandomValues) is required for offline attendance idempotency keys.'
  );
}

export interface OfflineAttendanceEventInput {
  shiftId: string;
  workerAlias: string;
  actorRole: OfflineAttendanceActorRole | string;
  eventType: OfflineAttendanceEventType | string;
  occurredAtMs: number;
  coarseZone: string;
  offlineElapsedMs?: number;
  idempotencyKey?: string;
  workerFeePaise?: bigint;
  // Explicitly typed as unknown/never at runtime guard so exact GPS objects fail closed
  [extraKey: string]: unknown;
}

export interface OfflineAttendanceEvent {
  readonly idempotencyKey: string;
  readonly shiftId: string;
  readonly workerAlias: string;
  readonly actorRole: OfflineAttendanceActorRole;
  readonly eventType: OfflineAttendanceEventType;
  readonly occurredAtMs: number;
  readonly occurredAtIso: string;
  readonly coarseZone: string;
  readonly offlineElapsedMs: number;
  readonly syncStatus: OfflineAttendanceSyncStatus;
  readonly workerFeePaise: 0n;
}

export interface OfflineAttendanceQueueState {
  readonly maxCapacity: number;
  readonly events: readonly OfflineAttendanceEvent[];
}

export type OfflineAttendanceErrorCode =
  | 'INVALID_INPUT'
  | 'FORBIDDEN_ROLE'
  | 'WORKER_FEE_FORBIDDEN'
  | 'EXACT_GPS_FORBIDDEN'
  | 'RAW_PII_FORBIDDEN'
  | 'INVALID_COARSE_ZONE'
  | 'INVALID_TIMESTAMP'
  | 'INVALID_IDEMPOTENCY_KEY'
  | 'OUT_OF_ORDER_CHECKOUT'
  | 'INVALID_CHRONOLOGICAL_ORDER'
  | 'NON_MONOTONIC_TIMESTAMP'
  | 'IDEMPOTENCY_CONFLICT'
  | 'QUEUE_CAPACITY_EXCEEDED';

export type EnqueueOfflineAttendanceResult =
  | {
      ok: true;
      deduplicated: boolean;
      event: OfflineAttendanceEvent;
      queue: OfflineAttendanceQueueState;
    }
  | {
      ok: false;
      code: OfflineAttendanceErrorCode;
      message: string;
      queue: OfflineAttendanceQueueState;
    };

export function createEmptyOfflineAttendanceQueue(
  maxCapacity: number = MAX_OFFLINE_ATTENDANCE_EVENTS
): OfflineAttendanceQueueState {
  if (!Number.isInteger(maxCapacity) || maxCapacity < 1 || maxCapacity > MAX_OFFLINE_ATTENDANCE_EVENTS) {
    throw new Error(`maxCapacity must be an integer between 1 and ${MAX_OFFLINE_ATTENDANCE_EVENTS}.`);
  }
  return {
    maxCapacity,
    events: [],
  };
}

function containsForbiddenGpsField(obj: Record<string, unknown>): string | null {
  for (const [k, v] of Object.entries(obj)) {
    const normalizedKey = k.trim().toLowerCase();
    if (FORBIDDEN_GPS_KEYS.has(normalizedKey) && v !== undefined && v !== null) {
      return `Exact GPS field '${k}' is forbidden; only coarse zones are permitted.`;
    }
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const nested = containsForbiddenGpsField(v as Record<string, unknown>);
      if (nested) return nested;
    }
  }
  return null;
}

function containsRawPii(text: string): string | null {
  if (RAW_AADHAAR_RE.test(text)) return 'Raw Aadhaar numbers are forbidden in offline attendance records.';
  if (RAW_PAN_RE.test(text)) return 'Raw PAN numbers are forbidden in offline attendance records.';
  if (RAW_OTP_RE.test(text)) return 'Raw OTP/passcode values are forbidden in offline attendance records.';
  if (RAW_PHONE_RE.test(text)) return 'Raw phone numbers are forbidden in offline attendance records.';
  return null;
}

function failEnqueue(
  queue: OfflineAttendanceQueueState,
  code: OfflineAttendanceErrorCode,
  message: string
): EnqueueOfflineAttendanceResult {
  return { ok: false, code, message, queue };
}

/**
 * Pure deterministic queue transition for offline basement attendance events.
 */
export function enqueueOfflineAttendanceEvent(
  queue: OfflineAttendanceQueueState,
  input: OfflineAttendanceEventInput,
  opts?: { cryptoProvider?: AttendanceCsprngCrypto | null }
): EnqueueOfflineAttendanceResult {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return failEnqueue(queue, 'INVALID_INPUT', 'Attendance event input must be a plain object.');
  }

  // 1. Strict 4-role check
  const role = typeof input.actorRole === 'string' ? input.actorRole.trim() : '';
  if (!VALID_ROLE_SET.has(role)) {
    return failEnqueue(
      queue,
      'FORBIDDEN_ROLE',
      'Actor role must be one of ADMIN, BUYER, AGENCY, or WORKER.'
    );
  }

  // 2. Zero worker fee invariant
  const fee = input.workerFeePaise === undefined ? 0n : input.workerFeePaise;
  if (typeof fee !== 'bigint' || fee !== 0n) {
    return failEnqueue(
      queue,
      'WORKER_FEE_FORBIDDEN',
      'Worker fees are strictly forbidden (workerFeePaise must equal 0n).'
    );
  }

  // 3. Coarse-zone-only privacy (zero exact GPS objects/strings, zero raw Aadhaar/PAN/OTP/phone)
  const gpsFieldErr = containsForbiddenGpsField(input as Record<string, unknown>);
  if (gpsFieldErr) {
    return failEnqueue(queue, 'EXACT_GPS_FORBIDDEN', gpsFieldErr);
  }

  const shiftId = typeof input.shiftId === 'string' ? input.shiftId.trim() : '';
  const workerAlias = typeof input.workerAlias === 'string' ? input.workerAlias.trim() : '';
  const coarseZone = typeof input.coarseZone === 'string' ? input.coarseZone.trim() : '';

  if (!shiftId || shiftId.length > 64) {
    return failEnqueue(queue, 'INVALID_INPUT', 'Valid shiftId (1-64 chars) is required.');
  }
  if (!MASKED_WORKER_ALIAS_RE.test(workerAlias)) {
    return failEnqueue(
      queue,
      'RAW_PII_FORBIDDEN',
      'workerAlias must be a masked alias (e.g. WKR-4F12); raw names/IDs are forbidden.'
    );
  }

  for (const fieldVal of [shiftId, workerAlias, coarseZone]) {
    if (EMBEDDED_GPS_COORDS_RE.test(fieldVal)) {
      return failEnqueue(
        queue,
        'EXACT_GPS_FORBIDDEN',
        'Embedded GPS coordinates are forbidden; supply coarse venue zone label only.'
      );
    }
    const piiErr = containsRawPii(fieldVal);
    if (piiErr) {
      return failEnqueue(queue, 'RAW_PII_FORBIDDEN', piiErr);
    }
  }

  if (!COARSE_ZONE_RE.test(coarseZone)) {
    return failEnqueue(
      queue,
      'INVALID_COARSE_ZONE',
      'coarseZone must be a clean venue zone label (2-80 chars, no special control characters).'
    );
  }

  // 4. Event type and timestamp bounds (supports 20+ min zero-signal outages up to 12h shift)
  const eventType = typeof input.eventType === 'string' ? input.eventType.trim() : '';
  if (eventType !== 'CHECKED_IN' && eventType !== 'CHECKED_OUT') {
    return failEnqueue(
      queue,
      'INVALID_CHRONOLOGICAL_ORDER',
      'eventType must be CHECKED_IN or CHECKED_OUT.'
    );
  }

  if (!Number.isSafeInteger(input.occurredAtMs) || input.occurredAtMs <= 0 || input.occurredAtMs > MAX_VALID_EPOCH_MS) {
    return failEnqueue(queue, 'INVALID_TIMESTAMP', 'occurredAtMs must be a positive epoch millisecond integer.');
  }

  const offlineElapsedMs = input.offlineElapsedMs === undefined ? 0 : input.offlineElapsedMs;
  if (
    !Number.isSafeInteger(offlineElapsedMs) ||
    offlineElapsedMs < 0 ||
    offlineElapsedMs > MAX_BASEMENT_OUTAGE_WINDOW_MS
  ) {
    return failEnqueue(
      queue,
      'INVALID_TIMESTAMP',
      `offlineElapsedMs must be between 0 and ${MAX_BASEMENT_OUTAGE_WINDOW_MS} ms (12h max outage window).`
    );
  }

  // 5. Idempotency key validation or CSPRNG UUIDv4 generation
  let idempotencyKey: string;
  if (input.idempotencyKey !== undefined) {
    const trimmed = typeof input.idempotencyKey === 'string' ? input.idempotencyKey.trim().toLowerCase() : '';
    if (!UUID_V4_RE.test(trimmed)) {
      return failEnqueue(
        queue,
        'INVALID_IDEMPOTENCY_KEY',
        'idempotencyKey must be a valid RFC 4122 UUIDv4 string.'
      );
    }
    idempotencyKey = trimmed;
  } else {
    idempotencyKey = generateAttendanceIdempotencyKey(
      opts && 'cryptoProvider' in opts ? opts.cryptoProvider : undefined
    );
  }

  // 6. Duplicate idempotency-key replay handling
  const existingByKey = queue.events.find((ev) => ev.idempotencyKey === idempotencyKey);
  if (existingByKey) {
    const matchesPayload =
      existingByKey.shiftId === shiftId &&
      existingByKey.workerAlias === workerAlias &&
      existingByKey.actorRole === role &&
      existingByKey.offlineElapsedMs === offlineElapsedMs &&
      existingByKey.eventType === eventType &&
      existingByKey.occurredAtMs === input.occurredAtMs &&
      existingByKey.coarseZone === coarseZone;
    if (!matchesPayload) {
      return failEnqueue(
        queue,
        'IDEMPOTENCY_CONFLICT',
        'Idempotency key already bound to a different attendance event payload.'
      );
    }
    return {
      ok: true,
      deduplicated: true,
      event: existingByKey,
      queue,
    };
  }

  // 7. Strict chronological FSM (CHECKED_IN -> CHECKED_OUT) per (shiftId, workerAlias)
  const shiftWorkerHistory = queue.events.filter(
    (ev) => ev.shiftId === shiftId && ev.workerAlias === workerAlias
  );
  const lastEvent = shiftWorkerHistory[shiftWorkerHistory.length - 1];

  if (eventType === 'CHECKED_IN') {
    if (lastEvent) {
      return failEnqueue(
        queue,
        'INVALID_CHRONOLOGICAL_ORDER',
        `Duplicate or backward CHECKED_IN rejected: worker already recorded ${lastEvent.eventType}.`
      );
    }
  } else {
    // CHECKED_OUT
    if (!lastEvent) {
      return failEnqueue(
        queue,
        'OUT_OF_ORDER_CHECKOUT',
        'Cannot record CHECKED_OUT before a prior CHECKED_IN for this shift and worker.'
      );
    }
    if (lastEvent.eventType !== 'CHECKED_IN') {
      return failEnqueue(
        queue,
        'INVALID_CHRONOLOGICAL_ORDER',
        `Duplicate CHECKED_OUT rejected: shift attendance is already ${lastEvent.eventType}.`
      );
    }
    if (input.occurredAtMs <= lastEvent.occurredAtMs) {
      return failEnqueue(
        queue,
        'NON_MONOTONIC_TIMESTAMP',
        'CHECKED_OUT timestamp must be strictly after CHECKED_IN timestamp.'
      );
    }
    if (input.occurredAtMs - lastEvent.occurredAtMs > MAX_BASEMENT_OUTAGE_WINDOW_MS) {
      return failEnqueue(
        queue,
        'INVALID_TIMESTAMP',
        'Elapsed duration between CHECKED_IN and CHECKED_OUT exceeds maximum 12-hour shift window.'
      );
    }
  }

  // 8. Bounded capacity guard (never drop queued events silently)
  if (queue.events.length >= queue.maxCapacity) {
    return failEnqueue(
      queue,
      'QUEUE_CAPACITY_EXCEEDED',
      `Offline attendance queue limit reached (${queue.maxCapacity} events); sync pending events first.`
    );
  }

  const event: OfflineAttendanceEvent = {
    idempotencyKey,
    shiftId,
    workerAlias,
    actorRole: role as OfflineAttendanceActorRole,
    eventType,
    occurredAtMs: input.occurredAtMs,
    occurredAtIso: new Date(input.occurredAtMs).toISOString(),
    coarseZone,
    offlineElapsedMs,
    syncStatus: 'PENDING_SYNC',
    workerFeePaise: 0n,
  };

  return {
    ok: true,
    deduplicated: false,
    event,
    queue: {
      maxCapacity: queue.maxCapacity,
      events: [...queue.events, event],
    },
  };
}

export interface OfflineReplayBatchResult {
  readonly syncStatus: 'PENDING_SYNC';
  readonly reconnectedAtMs: number;
  readonly maxObservedOutageMs: number;
  readonly events: readonly OfflineAttendanceEvent[];
  readonly remainingCount: number;
}

/**
 * Produces a deterministic, chronologically ordered replay batch on reconnect.
 * Keeps syncStatus strictly as "PENDING_SYNC" until the server confirms persistence.
 */
export function buildOfflineReplayBatch(
  queue: OfflineAttendanceQueueState,
  opts: { reconnectedAtMs: number; maxBatchSize?: number }
): OfflineReplayBatchResult {
  if (!Number.isSafeInteger(opts.reconnectedAtMs) || opts.reconnectedAtMs <= 0 || opts.reconnectedAtMs > MAX_VALID_EPOCH_MS) {
    throw new Error('reconnectedAtMs must be a positive epoch millisecond integer.');
  }
  const batchLimit = opts.maxBatchSize ?? queue.maxCapacity;
  if (!Number.isInteger(batchLimit) || batchLimit < 1 || batchLimit > queue.maxCapacity) {
    throw new Error(`maxBatchSize must be between 1 and ${queue.maxCapacity}.`);
  }

  const ordered = [...queue.events].sort((a, b) => {
    if (a.occurredAtMs !== b.occurredAtMs) return a.occurredAtMs - b.occurredAtMs;
    if (a.eventType === b.eventType) return 0;
    return a.eventType === 'CHECKED_IN' ? -1 : 1;
  });

  const batch = ordered.slice(0, batchLimit);
  let maxObservedOutageMs = 0;
  for (const ev of batch) {
    const wallOutage = Math.max(0, opts.reconnectedAtMs - ev.occurredAtMs);
    maxObservedOutageMs = Math.max(maxObservedOutageMs, ev.offlineElapsedMs, wallOutage);
  }

  return {
    syncStatus: 'PENDING_SYNC',
    reconnectedAtMs: opts.reconnectedAtMs,
    maxObservedOutageMs,
    events: batch,
    remainingCount: Math.max(0, ordered.length - batch.length),
  };
}

/**
 * Purges ONLY events whose idempotencyKey was explicitly confirmed by the server.
 * Unconfirmed events remain PENDING_SYNC.
 */
export function acknowledgeServerSyncedEvents(
  queue: OfflineAttendanceQueueState,
  confirmedKeys: readonly string[]
): OfflineAttendanceQueueState {
  const confirmed = new Set(confirmedKeys.map((k) => k.trim().toLowerCase()));
  return {
    maxCapacity: queue.maxCapacity,
    events: queue.events.filter((ev) => !confirmed.has(ev.idempotencyKey)),
  };
}
