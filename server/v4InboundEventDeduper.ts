import crypto from 'node:crypto';

/**
 * AtithiOps V4 Inbound Webhook & Callback Idempotency + Replay-Protection Engine
 *
 * Invariants:
 *   - Pure Node built-ins only (`node:crypto`). Zero external dependencies.
 *   - Strictly 4 actor roles (`ADMIN | BUYER | AGENCY | WORKER`).
 *   - Uses Map / Set / Object.hasOwn ONLY — never uses the `in` operator.
 *   - Composite `(provider, eventId)` keys are prototype-safe (`constructor`, `__proto__`, etc.).
 *   - Bounded capacity evicts EXPIRED records first; never silently drops active unexpired records
 *     (fails closed with `CAPACITY_EXCEEDED`).
 */

export type SystemActorRole = 'ADMIN' | 'BUYER' | 'AGENCY' | 'WORKER';

export type InboundEventOutcome =
  | 'FIRST_SEEN'
  | 'IDEMPOTENT_DUPLICATE'
  | 'PAYLOAD_CONFLICT'
  | 'EXPIRED_REPLAY';

export type StoredEventStatus = 'ACCEPTED' | 'PROCESSED';

export type InboundDeduperErrorCode =
  | 'UNAUTHORIZED_ACTOR_ROLE'
  | 'INVALID_CONFIG'
  | 'INVALID_PROVIDER_OR_EVENT_ID'
  | 'INVALID_TIMESTAMP'
  | 'INVALID_PAYLOAD'
  | 'INVALID_INITIAL_STATUS'
  | 'CAPACITY_EXCEEDED';

export class InboundEventDeduperError extends Error {
  readonly code: InboundDeduperErrorCode;

  constructor(code: InboundDeduperErrorCode, message: string) {
    super(message);
    this.name = 'InboundEventDeduperError';
    this.code = code;
  }
}

export const SYSTEM_ACTOR_ROLES: readonly SystemActorRole[] = Object.freeze([
  'ADMIN',
  'BUYER',
  'AGENCY',
  'WORKER',
]);

const ALLOWED_ROLE_SET: ReadonlySet<string> = new Set(SYSTEM_ACTOR_ROLES);

const UTC_ISO_REGEX =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const CALENDAR_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

export interface InboundEventRecord {
  readonly provider: string;
  readonly eventId: string;
  readonly payloadSha256: string;
  readonly firstSeenUtcIso: string;
  readonly expiresAtUtcIso: string;
  readonly status: StoredEventStatus;
}

export interface InboundEventCheckInput {
  readonly provider: string;
  readonly eventId: string;
  readonly eventTimestampUtcIso: string;
  readonly nowUtcIso: string;
  readonly payload: string | Uint8Array | Record<string, unknown>;
  readonly initialStatus?: StoredEventStatus;
  readonly requestedByRole?: SystemActorRole;
}

export interface InboundEventCheckResult {
  readonly outcome: InboundEventOutcome;
  readonly httpStatus: 200 | 409;
  readonly shouldProcess: boolean;
  readonly securityAlert: boolean;
  readonly payloadSha256: string;
  readonly record: InboundEventRecord | null;
  readonly activeEntryCount: number;
  readonly evictedExpiredCount: number;
}

export interface InboundEventDeduperConfig {
  readonly maxEntries: number;
  readonly ttlSeconds: number;
  readonly replayWindowSeconds: number;
  readonly maxFutureSkewSeconds?: number;
}

export interface InboundDeduperStoreContract {
  checkAndRecord(input: InboundEventCheckInput): InboundEventCheckResult;
  peek(provider: string, eventId: string): InboundEventRecord | null;
  markProcessed(
    provider: string,
    eventId: string,
    requestedByRole?: SystemActorRole
  ): InboundEventRecord | null;
  pruneExpired(nowUtcIso: string): number;
  size(): number;
}

function parseStrictUtcIso(
  raw: unknown,
  label: string
): { ms: number; iso: string } {
  if (typeof raw !== 'string') {
    throw new InboundEventDeduperError(
      'INVALID_TIMESTAMP',
      `${label} must be a strict UTC ISO-8601 timestamp.`
    );
  }
  const trimmed = raw.trim();
  if (!UTC_ISO_REGEX.test(trimmed)) {
    throw new InboundEventDeduperError(
      'INVALID_TIMESTAMP',
      `${label} must match YYYY-MM-DDTHH:mm:ss(.sss)Z.`
    );
  }
  const calMatch = CALENDAR_DATE_REGEX.exec(trimmed.slice(0, 10));
  if (!calMatch) {
    throw new InboundEventDeduperError(
      'INVALID_TIMESTAMP',
      `${label} has invalid calendar prefix.`
    );
  }
  const year = Number(calMatch[1]);
  const month = Number(calMatch[2]);
  const day = Number(calMatch[3]);
  const calCheck = new Date(Date.UTC(year, month - 1, day));
  if (
    calCheck.getUTCFullYear() !== year ||
    calCheck.getUTCMonth() !== month - 1 ||
    calCheck.getUTCDate() !== day
  ) {
    throw new InboundEventDeduperError(
      'INVALID_TIMESTAMP',
      `${label} contains a non-existent calendar date.`
    );
  }
  // Clock-range check before Date.parse, which would otherwise roll T24:00:00Z into the next day.
  const hour = Number(trimmed.slice(11, 13));
  const minute = Number(trimmed.slice(14, 16));
  const second = Number(trimmed.slice(17, 19));
  if (hour > 23 || minute > 59 || second > 59) {
    throw new InboundEventDeduperError(
      'INVALID_TIMESTAMP',
      `${label} has an out-of-range clock time.`
    );
  }
  const ms = Date.parse(trimmed);
  if (!Number.isFinite(ms)) {
    throw new InboundEventDeduperError(
      'INVALID_TIMESTAMP',
      `${label} could not be parsed as UTC epoch milliseconds.`
    );
  }
  return { ms, iso: new Date(ms).toISOString() };
}

function assertNonEmptyToken(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new InboundEventDeduperError(
      'INVALID_PROVIDER_OR_EVENT_ID',
      `${label} must be a non-empty string.`
    );
  }
  return value.trim();
}

function compositeKey(provider: string, eventId: string): string {
  // JSON tuple prevents delimiter collisions AND prototype-chain lookups are impossible in Map.
  return JSON.stringify([provider, eventId]);
}

function canonicalizeValue(
  value: unknown,
  ancestors: WeakSet<object>
): unknown {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean'
  ) {
    return value;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new InboundEventDeduperError(
        'INVALID_PAYLOAD',
        'Payload numbers must be finite.'
      );
    }
    return value;
  }
  if (typeof value === 'bigint') {
    // BigInt would canonicalize to the same bytes as the equivalent string; reject the ambiguity.
    throw new InboundEventDeduperError(
      'INVALID_PAYLOAD',
      'BigInt payload values are not supported; encode them as strings.'
    );
  }
  if (Array.isArray(value)) {
    if (ancestors.has(value)) {
      throw new InboundEventDeduperError(
        'INVALID_PAYLOAD',
        'Circular array reference in payload.'
      );
    }
    ancestors.add(value);
    const normalized = value.map((item) => canonicalizeValue(item, ancestors));
    ancestors.delete(value);
    return normalized;
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if (ancestors.has(obj)) {
      throw new InboundEventDeduperError(
        'INVALID_PAYLOAD',
        'Circular object reference in payload.'
      );
    }
    // Map, Set, Date, class instances have no own enumerable keys and would all collapse to '{}'.
    const proto = Object.getPrototypeOf(obj);
    if (proto !== Object.prototype && proto !== null) {
      throw new InboundEventDeduperError(
        'INVALID_PAYLOAD',
        'Payload objects must be plain JSON objects.'
      );
    }
    ancestors.add(obj);
    const sortedKeys = Object.keys(obj).sort();
    const out = new Map<string, unknown>();
    for (const k of sortedKeys) {
      if (!Object.hasOwn(obj, k)) {
        continue;
      }
      const v = obj[k];
      if (v !== undefined) {
        out.set(k, canonicalizeValue(v, ancestors));
      }
    }
    ancestors.delete(obj);
    return Object.fromEntries(out);
  }
  throw new InboundEventDeduperError(
    'INVALID_PAYLOAD',
    `Unsupported payload value type: ${typeof value}.`
  );
}

export function computePayloadSha256(
  payload: string | Uint8Array | Record<string, unknown>
): string {
  if (typeof payload === 'string') {
    return crypto.createHash('sha256').update(payload, 'utf8').digest('hex');
  }
  if (payload instanceof Uint8Array) {
    return crypto.createHash('sha256').update(payload).digest('hex');
  }
  if (payload !== null && typeof payload === 'object' && !Array.isArray(payload)) {
    const canonicalObj = canonicalizeValue(payload, new WeakSet<object>());
    const serialized = JSON.stringify(canonicalObj);
    return crypto.createHash('sha256').update(serialized, 'utf8').digest('hex');
  }
  throw new InboundEventDeduperError(
    'INVALID_PAYLOAD',
    'Payload must be a string, Uint8Array, or plain JSON object.'
  );
}

interface InternalStoredEntry {
  readonly record: InboundEventRecord;
  readonly expiresAtMs: number;
}

export class InMemoryInboundEventDeduper
  implements InboundDeduperStoreContract
{
  private readonly maxEntries: number;
  private readonly ttlMs: number;
  private readonly replayWindowMs: number;
  private readonly maxFutureSkewMs: number;
  private readonly entries = new Map<string, InternalStoredEntry>();

  constructor(config: InboundEventDeduperConfig) {
    if (
      !Number.isInteger(config.maxEntries) ||
      config.maxEntries < 1 ||
      !Number.isInteger(config.ttlSeconds) ||
      config.ttlSeconds < 1 ||
      !Number.isInteger(config.replayWindowSeconds) ||
      config.replayWindowSeconds < 1
    ) {
      throw new InboundEventDeduperError(
        'INVALID_CONFIG',
        'maxEntries, ttlSeconds, and replayWindowSeconds must be positive integers.'
      );
    }
    // A dedupe record must outlive the replay window, or a replay after pruning is processed again.
    if (config.ttlSeconds < config.replayWindowSeconds) {
      throw new InboundEventDeduperError(
        'INVALID_CONFIG',
        'ttlSeconds must be at least replayWindowSeconds.'
      );
    }
    const skewSec = config.maxFutureSkewSeconds ?? 300;
    if (!Number.isInteger(skewSec) || skewSec < 0) {
      throw new InboundEventDeduperError(
        'INVALID_CONFIG',
        'maxFutureSkewSeconds must be a non-negative integer.'
      );
    }
    this.maxEntries = config.maxEntries;
    this.ttlMs = config.ttlSeconds * 1000;
    this.replayWindowMs = config.replayWindowSeconds * 1000;
    this.maxFutureSkewMs = skewSec * 1000;
  }

  private assertRole(role?: SystemActorRole): void {
    if (role !== undefined && !ALLOWED_ROLE_SET.has(role)) {
      throw new InboundEventDeduperError(
        'UNAUTHORIZED_ACTOR_ROLE',
        'Actor role is outside allowed roles (ADMIN | BUYER | AGENCY | WORKER).'
      );
    }
  }

  private pruneExpiredByMs(nowMs: number): number {
    let evicted = 0;
    for (const [k, entry] of this.entries.entries()) {
      if (entry.expiresAtMs <= nowMs) {
        this.entries.delete(k);
        evicted += 1;
      }
    }
    return evicted;
  }

  pruneExpired(nowUtcIso: string): number {
    const now = parseStrictUtcIso(nowUtcIso, 'nowUtcIso');
    return this.pruneExpiredByMs(now.ms);
  }

  size(): number {
    return this.entries.size;
  }

  peek(provider: string, eventId: string): InboundEventRecord | null {
    const p = assertNonEmptyToken(provider, 'provider');
    const e = assertNonEmptyToken(eventId, 'eventId');
    const found = this.entries.get(compositeKey(p, e));
    return found ? found.record : null;
  }

  markProcessed(
    provider: string,
    eventId: string,
    requestedByRole?: SystemActorRole
  ): InboundEventRecord | null {
    this.assertRole(requestedByRole);
    const p = assertNonEmptyToken(provider, 'provider');
    const e = assertNonEmptyToken(eventId, 'eventId');
    const key = compositeKey(p, e);
    const existing = this.entries.get(key);
    if (!existing) {
      return null;
    }
    const updatedRecord: InboundEventRecord = Object.freeze({
      ...existing.record,
      status: 'PROCESSED',
    });
    this.entries.set(key, {
      record: updatedRecord,
      expiresAtMs: existing.expiresAtMs,
    });
    return updatedRecord;
  }

  checkAndRecord(input: InboundEventCheckInput): InboundEventCheckResult {
    this.assertRole(input.requestedByRole);

    const provider = assertNonEmptyToken(input.provider, 'provider');
    const eventId = assertNonEmptyToken(input.eventId, 'eventId');
    const eventTs = parseStrictUtcIso(
      input.eventTimestampUtcIso,
      'eventTimestampUtcIso'
    );
    const nowTs = parseStrictUtcIso(input.nowUtcIso, 'nowUtcIso');
    const payloadSha256 = computePayloadSha256(input.payload);

    // 1. Prune strictly expired entries first; never evict unexpired active entries.
    const evictedExpiredCount = this.pruneExpiredByMs(nowTs.ms);

    // 2. Enforce bounded replay window & future clock-skew limit BEFORE recording.
    const ageMs = nowTs.ms - eventTs.ms;
    const futureSkewMs = eventTs.ms - nowTs.ms;
    if (ageMs > this.replayWindowMs || futureSkewMs > this.maxFutureSkewMs) {
      return Object.freeze({
        outcome: 'EXPIRED_REPLAY',
        httpStatus: 409,
        shouldProcess: false,
        securityAlert: true,
        payloadSha256,
        record: null,
        activeEntryCount: this.entries.size,
        evictedExpiredCount,
      });
    }

    const key = compositeKey(provider, eventId);
    const existing = this.entries.get(key);

    if (existing) {
      if (existing.record.payloadSha256 === payloadSha256) {
        return Object.freeze({
          outcome: 'IDEMPOTENT_DUPLICATE',
          httpStatus: 200,
          shouldProcess: false,
          securityAlert: false,
          payloadSha256,
          record: existing.record,
          activeEntryCount: this.entries.size,
          evictedExpiredCount,
        });
      }

      return Object.freeze({
        outcome: 'PAYLOAD_CONFLICT',
        httpStatus: 409,
        shouldProcess: false,
        securityAlert: true,
        payloadSha256,
        record: existing.record,
        activeEntryCount: this.entries.size,
        evictedExpiredCount,
      });
    }

    // 3. Fail closed if store is still at capacity with active unexpired entries.
    if (this.entries.size >= this.maxEntries) {
      throw new InboundEventDeduperError(
        'CAPACITY_EXCEEDED',
        `Inbound event deduper capacity exceeded (${this.maxEntries} active unexpired entries).`
      );
    }

    const initialStatus = input.initialStatus ?? 'ACCEPTED';
    if (initialStatus !== 'ACCEPTED') {
      throw new InboundEventDeduperError(
        'INVALID_INITIAL_STATUS',
        'A first-seen event must be stored as ACCEPTED; PROCESSED is set only by markProcessed.'
      );
    }

    const expiresAtMs = nowTs.ms + this.ttlMs;
    const record: InboundEventRecord = Object.freeze({
      provider,
      eventId,
      payloadSha256,
      firstSeenUtcIso: nowTs.iso,
      expiresAtUtcIso: new Date(expiresAtMs).toISOString(),
      status: initialStatus,
    });

    this.entries.set(key, { record, expiresAtMs });

    return Object.freeze({
      outcome: 'FIRST_SEEN',
      httpStatus: 200,
      shouldProcess: true,
      securityAlert: false,
      payloadSha256,
      record,
      activeEntryCount: this.entries.size,
      evictedExpiredCount,
    });
  }
}

export function createInMemoryInboundEventDeduper(
  config: InboundEventDeduperConfig
): InMemoryInboundEventDeduper {
  return new InMemoryInboundEventDeduper(config);
}
