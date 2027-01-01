/**
 * AtithiOps V4 — Offline Tamper-Evident Audit Trail Forensic Integrity Checker
 *
 * Verifies exported `audit_events` logs offline using deterministic SHA-256
 * hash-chain verification:
 *   - Canonical payload hashing (`prevHash|seq|eventId|tenantId|occurredAtIso|actorId|actorRole|action|canonicalPayload`)
 *   - Strict monotonic sequence numbers (`seq` without gaps or duplicates)
 *   - Genesis anchor hash verification & chained `prevHash -> entryHash` links
 *   - Monotonic UTC ISO-8601 timestamps with bounded optional clock-skew tolerance
 *   - Unique `eventId`s & strict 4-role allowlist (`ADMIN|BUYER|AGENCY|WORKER` — zero `SYSTEM`/`OPERATOR`)
 *   - Reports `firstDivergentIndex`, full anomaly list, and deterministic `reportDigestSha256`
 *
 * Uses Node built-ins only (`node:crypto`). Zero third-party dependencies.
 */

import crypto from 'node:crypto';

export const ALLOWED_FOUR_ROLES = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER'] as const;
export type AllowedAuditActorRole = (typeof ALLOWED_FOUR_ROLES)[number];

export const DEFAULT_GENESIS_ANCHOR_HASH = '0'.repeat(64);

export type AuditAnomalyCode =
  | 'HASH_MISMATCH'
  | 'CHAIN_BREAK'
  | 'SEQUENCE_GAP'
  | 'DUPLICATE_EVENT_ID'
  | 'TIMESTAMP_REGRESSION'
  | 'FORBIDDEN_ACTOR_ROLE'
  | 'MALFORMED_RECORD';

export type ForensicIntegrityStatus = 'INTACT' | 'TAMPERED' | 'GAP_DETECTED';

export interface AuditEventRecord {
  eventId: string;
  tenantId: string;
  seq: number;
  occurredAtIso: string;
  actorId: string;
  actorRole: string;
  action: string;
  payload: Record<string, unknown>;
  prevHash: string;
  entryHash: string;
}

export interface AuditTrailAnomaly {
  index: number;
  seq: number | null;
  eventId: string | null;
  code: AuditAnomalyCode;
  message: string;
}

export interface VerifyAuditTrailOptions {
  genesisAnchorHash?: string;
  expectedStartSeq?: number;
  clockSkewToleranceMs?: number;
  requireNonEmpty?: boolean;
}

export interface AuditTrailForensicReport {
  integrityStatus: ForensicIntegrityStatus;
  checkedCount: number;
  isEmpty: boolean;
  genesisAnchorHash: string;
  headHash: string;
  firstDivergentIndex: number | null;
  anomalies: readonly AuditTrailAnomaly[];
  reportDigestSha256: string;
}

const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;
const IDENT_RE = /^[A-Za-z0-9._:-]{2,128}$/;
const ISO_TS_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|([+-])(\d{2}):(\d{2}))$/;

const ALLOWED_ROLE_SET = new Set<string>(ALLOWED_FOUR_ROLES);
const MAX_CANONICAL_DEPTH = 16;

function canonicalizeValue(value: unknown, depth = 0): unknown {
  if (depth > MAX_CANONICAL_DEPTH) {
    throw new RangeError('Payload exceeds maximum canonical nesting depth');
  }
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    return value;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new RangeError('Non-finite numbers are forbidden in audit payloads');
    }
    return value;
  }
  if (typeof value === 'bigint') {
    return value.toString();
  }
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item, depth + 1));
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    // Null-prototype target: a plain {} silently dropped a payload key named "__proto__"
    // (assignment hit the prototype setter), so a forged field was excluded from the hash.
    const sorted: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    for (const key of Object.keys(record).sort()) {
      if (record[key] !== undefined) {
        sorted[key] = canonicalizeValue(record[key], depth + 1);
      }
    }
    return sorted;
  }
  throw new TypeError(`Unsupported payload type "${typeof value}"`);
}

export function serializeCanonicalPayload(payload: Record<string, unknown>): string {
  return JSON.stringify(canonicalizeValue(payload));
}

/**
 * Computes the deterministic SHA-256 hash of a single audit event record using
 * canonical field concatenation (`prevHash|seq|eventId|tenantId|occurredAtIso|actorId|actorRole|action|canonicalPayload`).
 */
export function computeAuditEntryHash(
  fields: Omit<AuditEventRecord, 'entryHash'>
): string {
  const canonicalPayload = serializeCanonicalPayload(fields.payload);
  const preimage = [
    fields.prevHash.toLowerCase(),
    String(fields.seq),
    fields.eventId,
    fields.tenantId,
    fields.occurredAtIso,
    fields.actorId,
    fields.actorRole,
    fields.action,
    canonicalPayload,
  ].join('|');
  return crypto.createHash('sha256').update(preimage, 'utf8').digest('hex');
}

/** Bounded, printable echo of attacker-controlled text inside anomaly messages. */
function safeEcho(raw: unknown): string {
  return String(raw).replace(/[\x00-\x1f\x7f]/g, '').slice(0, 64);
}

function parseStrictIsoMs(raw: unknown): number | null {
  if (typeof raw !== 'string') return null;
  const m = ISO_TS_RE.exec(raw);
  if (!m) return null;
  const year = Number.parseInt(m[1], 10);
  const month = Number.parseInt(m[2], 10);
  const day = Number.parseInt(m[3], 10);
  const hour = Number.parseInt(m[4], 10);
  const min = Number.parseInt(m[5], 10);
  const sec = Number.parseInt(m[6], 10);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || min > 59 || sec > 59) {
    return null;
  }
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) {
    return null;
  }
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

function buildAuditRecordHelper(
  record: AuditEventRecord,
  anomalies: AuditTrailAnomaly[],
  index: number
): boolean {
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    anomalies.push({
      index,
      seq: null,
      eventId: null,
      code: 'MALFORMED_RECORD',
      message: 'Audit entry must be a plain object',
    });
    return false;
  }
  const validShape =
    typeof record.eventId === 'string' &&
    IDENT_RE.test(record.eventId) &&
    typeof record.tenantId === 'string' &&
    IDENT_RE.test(record.tenantId) &&
    Number.isInteger(record.seq) &&
    record.seq >= 0 &&
    typeof record.actorId === 'string' &&
    IDENT_RE.test(record.actorId) &&
    typeof record.action === 'string' &&
    record.action.trim().length > 0 &&
    // '|' is the hash-preimage delimiter; allowing it in action/actorRole let two distinct
    // (actorRole, action) tuples produce the same entryHash preimage.
    !record.action.includes('|') &&
    typeof record.actorRole === 'string' &&
    !record.actorRole.includes('|') &&
    record.payload !== null &&
    typeof record.payload === 'object' &&
    !Array.isArray(record.payload) &&
    typeof record.prevHash === 'string' &&
    SHA256_HEX_RE.test(record.prevHash) &&
    typeof record.entryHash === 'string' &&
    SHA256_HEX_RE.test(record.entryHash);

  if (!validShape) {
    anomalies.push({
      index,
      seq: Number.isInteger(record.seq) ? record.seq : null,
      eventId: typeof record.eventId === 'string' ? record.eventId : null,
      code: 'MALFORMED_RECORD',
      message: 'Audit entry failed required schema or digest format validation',
    });
    return false;
  }
  return true;
}

function buildReport(
  integrityStatus: ForensicIntegrityStatus,
  checkedCount: number,
  genesisAnchorHash: string,
  headHash: string,
  anomalies: readonly AuditTrailAnomaly[]
): AuditTrailForensicReport {
  const firstDivergentIndex = anomalies.length > 0 ? anomalies[0].index : null;
  const canonicalReport = JSON.stringify({
    anomalies: anomalies.map((a) => ({
      code: a.code,
      eventId: a.eventId,
      index: a.index,
      seq: a.seq,
    })),
    checkedCount,
    firstDivergentIndex,
    genesisAnchorHash,
    headHash,
    integrityStatus,
  });
  const reportDigestSha256 = crypto
    .createHash('sha256')
    .update(canonicalReport, 'utf8')
    .digest('hex');

  return {
    integrityStatus,
    checkedCount,
    isEmpty: checkedCount === 0,
    genesisAnchorHash,
    headHash,
    firstDivergentIndex,
    anomalies,
    reportDigestSha256,
  };
}

/**
 * Verifies an exported array of `audit_events` offline and returns a tamper-evident
 * forensic report classifying integrity as `INTACT`, `GAP_DETECTED`, or `TAMPERED`.
 */
export function verifyAuditTrailIntegrity(
  records: readonly AuditEventRecord[],
  options: VerifyAuditTrailOptions = {}
): AuditTrailForensicReport {
  const genesisAnchorHash = (options.genesisAnchorHash ?? DEFAULT_GENESIS_ANCHOR_HASH).toLowerCase();
  if (!SHA256_HEX_RE.test(genesisAnchorHash)) {
    throw new RangeError('genesisAnchorHash must be a valid 64-hex SHA-256 digest');
  }
  const expectedStartSeq = options.expectedStartSeq ?? 1;
  if (!Number.isInteger(expectedStartSeq) || expectedStartSeq < 0) {
    throw new RangeError('expectedStartSeq must be a non-negative integer');
  }
  const skewMs = options.clockSkewToleranceMs ?? 0;
  if (!Number.isFinite(skewMs) || skewMs < 0 || skewMs > 60_000) {
    throw new RangeError('clockSkewToleranceMs must be within 0..60000');
  }

  if (!Array.isArray(records)) {
    throw new TypeError('records must be an array');
  }

  if (records.length === 0) {
    if (options.requireNonEmpty) {
      return buildReport('TAMPERED', 0, genesisAnchorHash, genesisAnchorHash, [
        {
          index: 0,
          seq: null,
          eventId: null,
          code: 'MALFORMED_RECORD',
          message: 'Exported audit_events log is unexpectedly empty',
        },
      ]);
    }
    return buildReport('INTACT', 0, genesisAnchorHash, genesisAnchorHash, []);
  }

  const anomalies: AuditTrailAnomaly[] = [];
  const seenEventIds = new Set<string>();
  let expectedPrevHash = genesisAnchorHash;
  let expectedSeq = expectedStartSeq;
  let prevTimestampMs: number | null = null;
  let headHash = genesisAnchorHash;

  for (let i = 0; i < records.length; i += 1) {
    const rec = records[i];
    if (!buildAuditRecordHelper(rec, anomalies, i)) {
      expectedSeq += 1;
      continue;
    }

    const roleUpper = typeof rec.actorRole === 'string' ? rec.actorRole.trim().toUpperCase() : '';
    if (!ALLOWED_ROLE_SET.has(roleUpper)) {
      anomalies.push({
        index: i,
        seq: rec.seq,
        eventId: rec.eventId,
        code: 'FORBIDDEN_ACTOR_ROLE',
        message: `Forbidden or invalid actorRole "${safeEcho(rec.actorRole)}" (only ADMIN|BUYER|AGENCY|WORKER permitted)`,
      });
    }

    if (seenEventIds.has(rec.eventId)) {
      anomalies.push({
        index: i,
        seq: rec.seq,
        eventId: rec.eventId,
        code: 'DUPLICATE_EVENT_ID',
        message: `Duplicate audit eventId "${rec.eventId}"`,
      });
    } else {
      seenEventIds.add(rec.eventId);
    }

    if (rec.seq !== expectedSeq) {
      anomalies.push({
        index: i,
        seq: rec.seq,
        eventId: rec.eventId,
        code: 'SEQUENCE_GAP',
        message: `Expected monotonic seq=${expectedSeq}, observed seq=${rec.seq}`,
      });
    }

    const occurredMs = parseStrictIsoMs(rec.occurredAtIso);
    if (occurredMs === null) {
      anomalies.push({
        index: i,
        seq: rec.seq,
        eventId: rec.eventId,
        code: 'MALFORMED_RECORD',
        message: `Invalid ISO-8601 occurredAtIso "${safeEcho(rec.occurredAtIso)}"`,
      });
    } else {
      if (prevTimestampMs !== null && occurredMs + skewMs < prevTimestampMs) {
        anomalies.push({
          index: i,
          seq: rec.seq,
          eventId: rec.eventId,
          code: 'TIMESTAMP_REGRESSION',
          message: `Timestamp ${rec.occurredAtIso} regressed beyond ${skewMs}ms skew tolerance`,
        });
      }
      prevTimestampMs = occurredMs;
    }

    if (rec.prevHash.toLowerCase() !== expectedPrevHash) {
      anomalies.push({
        index: i,
        seq: rec.seq,
        eventId: rec.eventId,
        code: 'CHAIN_BREAK',
        message: `prevHash mismatch at seq=${rec.seq} (chain link broken)`,
      });
    }

    try {
      const recomputedHash = computeAuditEntryHash({
        eventId: rec.eventId,
        tenantId: rec.tenantId,
        seq: rec.seq,
        occurredAtIso: rec.occurredAtIso,
        actorId: rec.actorId,
        actorRole: rec.actorRole,
        action: rec.action,
        payload: rec.payload,
        prevHash: rec.prevHash,
      });

      if (rec.entryHash.toLowerCase() !== recomputedHash) {
        anomalies.push({
          index: i,
          seq: rec.seq,
          eventId: rec.eventId,
          code: 'HASH_MISMATCH',
          message: `entryHash mismatch at seq=${rec.seq} (payload or metadata modified)`,
        });
      }
    } catch (err) {
      anomalies.push({
        index: i,
        seq: rec.seq,
        eventId: rec.eventId,
        code: 'MALFORMED_RECORD',
        message: err instanceof Error ? err.message : 'Canonical serialization failed',
      });
    }

    expectedPrevHash = rec.entryHash.toLowerCase();
    headHash = expectedPrevHash;
    expectedSeq = rec.seq + 1;
  }

  let integrityStatus: ForensicIntegrityStatus = 'INTACT';
  if (anomalies.length > 0) {
    const hasOnlySequenceGaps = anomalies.every((a) => a.code === 'SEQUENCE_GAP');
    integrityStatus = hasOnlySequenceGaps ? 'GAP_DETECTED' : 'TAMPERED';
  }

  return buildReport(integrityStatus, records.length, genesisAnchorHash, headHash, anomalies);
}
