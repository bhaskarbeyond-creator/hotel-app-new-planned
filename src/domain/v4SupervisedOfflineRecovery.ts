/**
 * AtithiOps V4 — Supervised >15m Basement Outage Offline Recovery Contract
 * (Pure TypeScript · Zero Float Money Math · Zero CSS · Fail-Closed Result Union)
 *
 * Security & Recovery Invariants:
 *   1. NEVER weaken autonomous QR expiry (`AUTONOMOUS_QR_TTL_MS = 15 * 60 * 1000`).
 *      Any expired QR scan MUST fail closed for autonomous check-in/out and route
 *      exclusively to explicit supervisor approval.
 *   2. Supervisor approval requires non-empty `supervisorId` (`!== workerId`),
 *      PII/GPS-free `approvalReason`, and valid `approvedAtIso`.
 *   3. Strict server timestamp bounds: `capturedAtMs <= serverReceivedAtMs` (zero future skew),
 *      `approvedAtMs <= serverReceivedAtMs`, and outage delay `<= maxRecoveryDelayMs`.
 *   4. Shift bounds: check-in within `[shiftStart - checkInPreGrace, shiftEnd]`;
 *      check-out within `[shiftStart, shiftEnd + checkOutPostGrace]`.
 *   5. Idempotent duplicate rejection on `(shiftId, workerId, eventType)` and `idempotencyKey`.
 */

export const AUTONOMOUS_QR_TTL_MINUTES = 15 as const;
export const AUTONOMOUS_QR_TTL_MS = AUTONOMOUS_QR_TTL_MINUTES * 60 * 1000;
export const DEFAULT_MAX_RECOVERY_DELAY_MS = 24 * 60 * 60 * 1000; // 24 hours
export const DEFAULT_CHECK_IN_PRE_GRACE_MS = 30 * 60 * 1000; // 30 minutes
export const DEFAULT_CHECK_OUT_POST_GRACE_MS = 120 * 60 * 1000; // 2 hours
export const MAX_GRACE_MS = 6 * 60 * 60 * 1000; // 6 hours hard safety ceiling

const SAFE_ID_RE = /^[A-Za-z0-9_-]{3,64}$/;
const COARSE_ZONE_CODE_RE = /^[A-Z0-9_-]{2,24}$/;

const PHONE_RE = /(?:\+91[\s-]*)?[6-9]\d{9}\b/;
const AADHAAR_RE = /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/;
const PAN_RE = /\b[A-Z]{5}\d{4}[A-Z]\b/i;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const OTP_RE = /\b(?:otp|passcode|pin)\s*[:=-]?\s*\d{4,8}\b/i;
const EXACT_GPS_PAIR_RE = /-?\d{1,3}\.\d{3,}\s*[,\s/]\s*-?\d{1,3}\.\d{3,}/;
const LAT_LNG_KEYWORD_RE = /\b(?:lat|latitude|lng|lon|longitude)\s*[:=]?\s*-?\d{1,3}\.\d{2,}/i;
const CONTROL_CHAR_RE = /[\u0000-\u001F\u007F]/;

export type OfflineRecoveryEventType = 'CHECK_IN' | 'CHECK_OUT';

export type OfflineRecoveryRejectionCode =
  | 'INVALID_INPUT'
  | 'PII_OR_GPS_FORBIDDEN'
  | 'QR_TOKEN_EXPIRED_USE_SUPERVISOR_FALLBACK'
  | 'SUPERVISOR_APPROVAL_REQUIRED'
  | 'SELF_APPROVAL_FORBIDDEN'
  | 'FUTURE_CLOCK_SKEW_REJECTED'
  | 'RECOVERY_WINDOW_EXPIRED'
  | 'OUTSIDE_SHIFT_BOUNDS'
  | 'DUPLICATE_ATTENDANCE_RECORD'
  | 'DUPLICATE_IDEMPOTENCY_KEY';

export interface AutonomousQrValidationInput {
  qrIssuedAtIso: string;
  qrExpiresAtIso: string;
  scannedAtIso: string;
}

export type AutonomousQrValidationResult =
  | { ok: true; qrIssuedAtMs: number; qrExpiresAtMs: number; scannedAtMs: number }
  | { ok: false; code: 'INVALID_INPUT' | 'FUTURE_CLOCK_SKEW_REJECTED' | 'QR_TOKEN_EXPIRED_USE_SUPERVISOR_FALLBACK'; message: string };

export interface SupervisedOfflineRecoveryInput {
  recoveryId: string;
  idempotencyKey: string;
  shiftId: string;
  workerId: string;
  eventType: OfflineRecoveryEventType;
  zoneCode: string;
  shiftStartIso: string;
  shiftEndIso: string;
  capturedAtIso: string;
  serverReceivedAtIso: string;
  supervisorId: string;
  approvalReason: string;
  approvedAtIso: string;
  checkInPreGraceMs?: number;
  checkOutPostGraceMs?: number;
  maxRecoveryDelayMs?: number;
}

export interface RecordedSupervisedAttendance {
  recoveryId: string;
  idempotencyKey: string;
  shiftId: string;
  workerId: string;
  eventType: OfflineRecoveryEventType;
  zoneCode: string;
  capturedAtMs: number;
  serverReceivedAtMs: number;
  supervisorId: string;
  approvalReason: string;
  approvedAtMs: number;
  outageDelayMs: number;
  verificationSource: 'SUPERVISED_OFFLINE_RECOVERY';
}

export type SupervisedRecoveryResult =
  | { ok: true; status: 'RECORDED_VIA_SUPERVISOR'; record: RecordedSupervisedAttendance }
  | {
      ok: false;
      code: OfflineRecoveryRejectionCode;
      message: string;
      existingRecordId?: string;
      idempotent?: boolean;
    };

function containsForbiddenPiiOrGps(raw: string): boolean {
  if (!raw) return false;
  return (
    CONTROL_CHAR_RE.test(raw) ||
    PHONE_RE.test(raw) ||
    AADHAAR_RE.test(raw) ||
    PAN_RE.test(raw) ||
    EMAIL_RE.test(raw) ||
    OTP_RE.test(raw) ||
    EXACT_GPS_PAIR_RE.test(raw) ||
    LAT_LNG_KEYWORD_RE.test(raw)
  );
}

function parseIsoMs(raw: unknown): number | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const ms = Date.parse(raw);
  return Number.isSafeInteger(ms) ? ms : null;
}

function isSafeNonNegativeGrace(val: number | undefined, fallback: number): number | null {
  if (val === undefined) return fallback;
  if (typeof val !== 'number' || !Number.isSafeInteger(val) || val < 0 || val > MAX_GRACE_MS) {
    return null;
  }
  return val;
}

/**
 * Validates an autonomous QR scan against the strict non-extensible 15-minute ceiling.
 * Any scan older than 15 minutes or past `qrExpiresAtIso` MUST fail closed.
 */
export function validateAutonomousQrScan(
  input: AutonomousQrValidationInput
): AutonomousQrValidationResult {
  const qrIssuedAtMs = parseIsoMs(input.qrIssuedAtIso);
  const qrExpiresAtMs = parseIsoMs(input.qrExpiresAtIso);
  const scannedAtMs = parseIsoMs(input.scannedAtIso);

  if (qrIssuedAtMs === null || qrExpiresAtMs === null || scannedAtMs === null) {
    return {
      ok: false,
      code: 'INVALID_INPUT',
      message: 'Valid ISO timestamps required for qrIssuedAtIso, qrExpiresAtIso, and scannedAtIso.',
    };
  }
  if (qrExpiresAtMs <= qrIssuedAtMs) {
    return {
      ok: false,
      code: 'INVALID_INPUT',
      message: 'qrExpiresAtIso must be strictly after qrIssuedAtIso.',
    };
  }
  if (scannedAtMs < qrIssuedAtMs) {
    return {
      ok: false,
      code: 'FUTURE_CLOCK_SKEW_REJECTED',
      message: 'QR scan timestamp precedes QR token issuance.',
    };
  }

  // Never weaken 15-minute ceiling even if an oversized `qrExpiresAtIso` was supplied
  const hardCeilingMs =
    qrIssuedAtMs + AUTONOMOUS_QR_TTL_MS < qrExpiresAtMs
      ? qrIssuedAtMs + AUTONOMOUS_QR_TTL_MS
      : qrExpiresAtMs;

  if (scannedAtMs > hardCeilingMs) {
    return {
      ok: false,
      code: 'QR_TOKEN_EXPIRED_USE_SUPERVISOR_FALLBACK',
      message: `QR token expired past the ${AUTONOMOUS_QR_TTL_MINUTES}-minute ceiling; submit supervised offline recovery instead.`,
    };
  }

  return { ok: true, qrIssuedAtMs, qrExpiresAtMs, scannedAtMs };
}

/**
 * Pure validation of a supervised offline recovery submission (time bounds, supervisor gate, shift bounds).
 */
export function evaluateSupervisedOfflineRecovery(
  input: SupervisedOfflineRecoveryInput
): SupervisedRecoveryResult {
  if (!input || typeof input !== 'object') {
    return { ok: false, code: 'INVALID_INPUT', message: 'Recovery input object is required.' };
  }

  const recoveryId = typeof input.recoveryId === 'string' ? input.recoveryId.trim() : '';
  const idempotencyKey = typeof input.idempotencyKey === 'string' ? input.idempotencyKey.trim() : '';
  const shiftId = typeof input.shiftId === 'string' ? input.shiftId.trim() : '';
  const workerId = typeof input.workerId === 'string' ? input.workerId.trim() : '';
  const supervisorId = typeof input.supervisorId === 'string' ? input.supervisorId.trim() : '';
  const approvalReason = typeof input.approvalReason === 'string' ? input.approvalReason.trim() : '';
  const zoneCode = typeof input.zoneCode === 'string' ? input.zoneCode.trim().toUpperCase() : '';

  if (
    !SAFE_ID_RE.test(recoveryId) ||
    !SAFE_ID_RE.test(idempotencyKey) ||
    !SAFE_ID_RE.test(shiftId) ||
    !SAFE_ID_RE.test(workerId)
  ) {
    return {
      ok: false,
      code: 'INVALID_INPUT',
      message: 'recoveryId, idempotencyKey, shiftId, and workerId must be valid safe identifiers.',
    };
  }

  if (input.eventType !== 'CHECK_IN' && input.eventType !== 'CHECK_OUT') {
    return {
      ok: false,
      code: 'INVALID_INPUT',
      message: 'eventType must be CHECK_IN or CHECK_OUT.',
    };
  }

  if (!COARSE_ZONE_CODE_RE.test(zoneCode) || containsForbiddenPiiOrGps(zoneCode)) {
    return {
      ok: false,
      code: 'PII_OR_GPS_FORBIDDEN',
      message: 'zoneCode must be a coarse 2..24 zone code without raw GPS or PII.',
    };
  }

  // Explicit supervisor approval gate
  if (!SAFE_ID_RE.test(supervisorId) || approvalReason.length < 4 || approvalReason.length > 240) {
    return {
      ok: false,
      code: 'SUPERVISOR_APPROVAL_REQUIRED',
      message: 'Explicit supervisorId and approvalReason (4..240 chars) are required.',
    };
  }
  if (containsForbiddenPiiOrGps(approvalReason)) {
    return {
      ok: false,
      code: 'PII_OR_GPS_FORBIDDEN',
      message: 'approvalReason must not contain phone numbers, Aadhaar/PAN, email, OTP, or GPS coordinates.',
    };
  }
  if (supervisorId.toLowerCase() === workerId.toLowerCase()) {
    return {
      ok: false,
      code: 'SELF_APPROVAL_FORBIDDEN',
      message: 'Workers cannot self-approve their own supervised offline attendance recovery.',
    };
  }

  const shiftStartMs = parseIsoMs(input.shiftStartIso);
  const shiftEndMs = parseIsoMs(input.shiftEndIso);
  const capturedAtMs = parseIsoMs(input.capturedAtIso);
  const serverReceivedAtMs = parseIsoMs(input.serverReceivedAtIso);
  const approvedAtMs = parseIsoMs(input.approvedAtIso);

  if (
    shiftStartMs === null ||
    shiftEndMs === null ||
    capturedAtMs === null ||
    serverReceivedAtMs === null ||
    approvedAtMs === null
  ) {
    return {
      ok: false,
      code: 'SUPERVISOR_APPROVAL_REQUIRED',
      message: 'Valid ISO timestamps required for shift window, capture, server receipt, and supervisor approval.',
    };
  }

  if (shiftEndMs <= shiftStartMs) {
    return {
      ok: false,
      code: 'INVALID_INPUT',
      message: 'shiftEndIso must be strictly after shiftStartIso.',
    };
  }

  // Strict server clock bounds (zero future skew)
  if (capturedAtMs > serverReceivedAtMs) {
    return {
      ok: false,
      code: 'FUTURE_CLOCK_SKEW_REJECTED',
      message: 'capturedAtIso cannot be in the future relative to authoritative serverReceivedAtIso.',
    };
  }
  if (approvedAtMs > serverReceivedAtMs) {
    return {
      ok: false,
      code: 'FUTURE_CLOCK_SKEW_REJECTED',
      message: 'approvedAtIso cannot be in the future relative to authoritative serverReceivedAtIso.',
    };
  }
  if (approvedAtMs < capturedAtMs) {
    return {
      ok: false,
      code: 'SUPERVISOR_APPROVAL_REQUIRED',
      message: 'Supervisor approval timestamp cannot precede capturedAtIso.',
    };
  }

  const maxRecoveryDelayMs =
    input.maxRecoveryDelayMs === undefined ? DEFAULT_MAX_RECOVERY_DELAY_MS : input.maxRecoveryDelayMs;
  if (
    typeof maxRecoveryDelayMs !== 'number' ||
    !Number.isSafeInteger(maxRecoveryDelayMs) ||
    maxRecoveryDelayMs <= 0
  ) {
    return {
      ok: false,
      code: 'INVALID_INPUT',
      message: 'maxRecoveryDelayMs must be a positive integer.',
    };
  }

  const outageDelayMs = serverReceivedAtMs - capturedAtMs;
  if (outageDelayMs > maxRecoveryDelayMs) {
    return {
      ok: false,
      code: 'RECOVERY_WINDOW_EXPIRED',
      message: 'Offline recovery delay exceeded maximum allowed settlement recovery window.',
    };
  }

  const checkInGraceMs = isSafeNonNegativeGrace(
    input.checkInPreGraceMs,
    DEFAULT_CHECK_IN_PRE_GRACE_MS
  );
  const checkOutGraceMs = isSafeNonNegativeGrace(
    input.checkOutPostGraceMs,
    DEFAULT_CHECK_OUT_POST_GRACE_MS
  );
  if (checkInGraceMs === null || checkOutGraceMs === null) {
    return {
      ok: false,
      code: 'INVALID_INPUT',
      message: 'Shift grace windows must be integers in 0..21600000 ms.',
    };
  }

  // Strict shift boundary checks
  if (input.eventType === 'CHECK_IN') {
    const earliestCheckInMs = shiftStartMs - checkInGraceMs;
    if (capturedAtMs < earliestCheckInMs || capturedAtMs > shiftEndMs) {
      return {
        ok: false,
        code: 'OUTSIDE_SHIFT_BOUNDS',
        message: 'CHECK_IN capture timestamp falls outside permitted shift window.',
      };
    }
  } else {
    const latestCheckOutMs = shiftEndMs + checkOutGraceMs;
    if (capturedAtMs < shiftStartMs || capturedAtMs > latestCheckOutMs) {
      return {
        ok: false,
        code: 'OUTSIDE_SHIFT_BOUNDS',
        message: 'CHECK_OUT capture timestamp falls outside permitted shift window.',
      };
    }
  }

  return {
    ok: true,
    status: 'RECORDED_VIA_SUPERVISOR',
    record: {
      recoveryId,
      idempotencyKey,
      shiftId,
      workerId,
      eventType: input.eventType,
      zoneCode,
      capturedAtMs,
      serverReceivedAtMs,
      supervisorId,
      approvalReason,
      approvedAtMs,
      outageDelayMs,
      verificationSource: 'SUPERVISED_OFFLINE_RECOVERY',
    },
  };
}

/**
 * Stateful idempotent registry guaranteeing at most 1 recorded attendance event per
 * `(shiftId, workerId, eventType)` and per `idempotencyKey`.
 */
export class SupervisedOfflineRecoveryRegistry {
  private readonly byAttendanceTuple = new Map<string, RecordedSupervisedAttendance>();
  private readonly byIdempotencyKey = new Map<string, RecordedSupervisedAttendance>();

  submit(input: SupervisedOfflineRecoveryInput): SupervisedRecoveryResult {
    const evalResult = evaluateSupervisedOfflineRecovery(input);
    if (!evalResult.ok) {
      return evalResult;
    }

    const { record } = evalResult;
    const tupleKey = `${record.shiftId}|${record.workerId}|${record.eventType}`;

    const existingForTuple = this.byAttendanceTuple.get(tupleKey);
    if (existingForTuple) {
      return {
        ok: false,
        code: 'DUPLICATE_ATTENDANCE_RECORD',
        message: `Attendance ${record.eventType} already recorded for worker '${record.workerId}' on shift '${record.shiftId}'.`,
        existingRecordId: existingForTuple.recoveryId,
        idempotent: true,
      };
    }

    const existingForKey = this.byIdempotencyKey.get(record.idempotencyKey);
    if (existingForKey) {
      return {
        ok: false,
        code: 'DUPLICATE_IDEMPOTENCY_KEY',
        message: `Idempotency key '${record.idempotencyKey}' was already consumed.`,
        existingRecordId: existingForKey.recoveryId,
        idempotent: true,
      };
    }

    this.byAttendanceTuple.set(tupleKey, record);
    this.byIdempotencyKey.set(record.idempotencyKey, record);
    return evalResult;
  }

  count(): number {
    return this.byAttendanceTuple.size;
  }
}
