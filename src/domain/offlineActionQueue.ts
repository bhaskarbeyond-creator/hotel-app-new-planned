/**
 * AtithiOps V14.38 — Owner-Scoped Offline Action Queue (`idb` + `zod/mini`)
 *
 * Hardened IndexedDB queue for low-signal banquet halls (e.g., basement gates).
 * Security & correctness invariants (`P1-OFFLINE-01` & `P1-OFFLINE-02`):
 *  - STRICT positive allowlist for 8-segment `v3` gate tokens matching
 *    `src/domain/geoLocation.ts`:
 *      `v3.<tenantB64u>.<venueB64u>.<assignmentB64u>.<jtiB64u>.<iatMs>.<expMs>.<hmac64Hex>`
 *    Automatically rejects 2-segment AtithiOps HMAC session tokens, 3-segment JWTs,
 *    and arbitrary strings.
 *  - Derives `expiresAt` and `jti` directly from the `v3` token itself (never blindly
 *    defaults to 15 minutes).
 *  - Verifies embedded `tenantId` & `assignmentId` match the caller's owner scope.
 *  - Performs ownership, expiry/synced purge, and 100-item cap checks ATOMICALLY
 *    inside a single IndexedDB `readwrite` transaction.
 *  - Automatically purges expired & already-synced entries so stale gate tokens
 *    never linger on shared devices.
 *
 * IMPORTANT: Enqueuing locally NEVER reports server attendance success — items
 * remain `PENDING` until a real online API request confirms them.
 */

import * as z from 'zod/mini';
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { MAX_QR_ID_BYTES, MAX_QR_TOKEN_LENGTH, utf8ByteLength } from './geoLocation';

export type OfflineActionKind = 'CLOCK_QR';
export type OfflineClockAction = 'CHECK_IN' | 'CHECK_OUT';
export type OfflineActionStatus = 'PENDING' | 'FAILED_EXPIRED' | 'AMBIGUOUS_USED';

export const MAX_OFFLINE_QUEUE_PER_OWNER = 100;
export { MAX_QR_TOKEN_LENGTH };
const MAX_V3_TOKEN_TTL_MS = 15 * 60 * 1000;
const MIN_VALID_JS_DATE_MS = 0;
const MAX_VALID_JS_DATE_MS = 8_640_000_000_000_000;
const MAX_QUEUE_TIMESTAMP_HORIZON_MS = 366 * 24 * 60 * 60 * 1000;
const BASE64URL_REGEX = /^[A-Za-z0-9_-]+$/;
const DIGITS_ONLY_REGEX = /^[0-9]+$/;
const HMAC_HEX64_REGEX = /^[0-9a-fA-F]{64}$/;

export function isBoundedValidTimestampMs(ms: number, nowMs = Date.now()): boolean {
  if (!Number.isSafeInteger(ms) || ms < MIN_VALID_JS_DATE_MS || ms > MAX_VALID_JS_DATE_MS) {
    return false;
  }
  const refNow = Number.isFinite(nowMs) ? nowMs : Date.now();
  return ms <= refNow + MAX_QUEUE_TIMESTAMP_HORIZON_MS;
}

export interface OfflineQueueOwner {
  userId: string;
  tenantId: string;
}

export interface ParsedV3GateTokenStructure {
  tenantId: string;
  venueId: string;
  assignmentId: string;
  jti: string;
  issuedAtMs: number;
  expiresAtMs: number;
  expiresAtIso: string;
}

export interface OfflineActionRecord {
  idempotencyKey: string;
  kind: OfflineActionKind;
  userId: string;
  tenantId: string;
  assignmentId: string;
  jti: string;
  action: OfflineClockAction;
  token: string;
  createdAt: string;
  expiresAt: string;
  status: OfflineActionStatus;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
}

export interface EnqueueOfflineActionInput {
  kind?: OfflineActionKind;
  userId: string;
  tenantId: string;
  assignmentId: string;
  action: OfflineClockAction;
  token: string;
  idempotencyKey?: string;
  nowIso?: string;
}

interface AtithiOfflineQueueSchema extends DBSchema {
  actions: {
    key: string;
    value: OfflineActionRecord;
    indexes: {
      'by-status': OfflineActionStatus;
      'by-owner': [string, string];
    };
  };
}

const DEFAULT_DB_NAME = 'atithiops-offline-queue';
const DB_VERSION = 3;
const STORE_NAME = 'actions' as const;

function decodeBase64UrlUtf8(seg: string): string | null {
  if (!BASE64URL_REGEX.test(seg)) return null;
  try {
    const padded = seg.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(seg.length / 4) * 4, '=');
    const bin = atob(padded);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      bytes[i] = bin.charCodeAt(i);
    }
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/**
 * STRICT positive structural allowlist for 8-segment AtithiOps `v3` gate tokens.
 * Matches `mintBoundGateQrToken` / `verifyBoundGateQrToken` in `src/domain/geoLocation.ts`.
 * Automatically rejects 2-segment HMAC session tokens, 3-segment JWTs, and arbitrary text.
 * Note: Cryptographic HMAC verification always happens server-side on redemption.
 */
export function parseV3GateTokenStructure(
  rawToken: string
): { ok: true; value: ParsedV3GateTokenStructure } | { ok: false; reason: string } {
  if (typeof rawToken !== 'string') {
    return { ok: false, reason: 'Gate QR token must be a string.' };
  }
  const token = rawToken.trim();
  if (!token) {
    return { ok: false, reason: 'Gate QR token is required.' };
  }
  if (token.length > MAX_QR_TOKEN_LENGTH) {
    return { ok: false, reason: `Gate QR token exceeds maximum length of ${MAX_QR_TOKEN_LENGTH} characters.` };
  }
  const parts = token.split('.');
  if (parts.length !== 8 || parts[0] !== 'v3') {
    return {
      ok: false,
      reason: 'Only 8-segment v3 gate QR tokens are accepted (session tokens and arbitrary text are rejected).',
    };
  }
  const [, encTenant, encVenue, encAssignment, encJti, iatStr, expStr, sigHex] = parts;
  if (!DIGITS_ONLY_REGEX.test(iatStr) || !DIGITS_ONLY_REGEX.test(expStr)) {
    return { ok: false, reason: 'Invalid v3 gate QR token timestamps.' };
  }
  if (!HMAC_HEX64_REGEX.test(sigHex)) {
    return { ok: false, reason: 'Invalid v3 gate QR token signature format.' };
  }

  const tenantId = decodeBase64UrlUtf8(encTenant);
  const venueId = decodeBase64UrlUtf8(encVenue);
  const assignmentId = decodeBase64UrlUtf8(encAssignment);
  const jti = decodeBase64UrlUtf8(encJti);
  if (!tenantId || !venueId || !assignmentId || !jti) {
    return { ok: false, reason: 'Malformed base64url identifier segment in v3 gate QR token.' };
  }
  if (
    utf8ByteLength(tenantId) > MAX_QR_ID_BYTES ||
    utf8ByteLength(venueId) > MAX_QR_ID_BYTES ||
    utf8ByteLength(assignmentId) > MAX_QR_ID_BYTES ||
    utf8ByteLength(jti) > MAX_QR_ID_BYTES
  ) {
    return { ok: false, reason: `Decoded v3 token identifiers exceed ${MAX_QR_ID_BYTES} UTF-8 bytes.` };
  }

  const issuedAtMs = Number(iatStr);
  const expiresAtMs = Number(expStr);
  if (
    !Number.isSafeInteger(issuedAtMs) ||
    !Number.isSafeInteger(expiresAtMs) ||
    issuedAtMs < MIN_VALID_JS_DATE_MS ||
    issuedAtMs > MAX_VALID_JS_DATE_MS ||
    expiresAtMs < MIN_VALID_JS_DATE_MS ||
    expiresAtMs > MAX_VALID_JS_DATE_MS ||
    expiresAtMs <= issuedAtMs ||
    expiresAtMs - issuedAtMs > MAX_V3_TOKEN_TTL_MS
  ) {
    return {
      ok: false,
      reason: 'Invalid v3 gate QR token lifetime or out-of-range timestamp (must be valid Date and <=15 minutes).',
    };
  }

  return {
    ok: true,
    value: {
      tenantId: tenantId.trim().toLowerCase(),
      venueId,
      assignmentId,
      jti,
      issuedAtMs,
      expiresAtMs,
      expiresAtIso: new Date(expiresAtMs).toISOString(),
    },
  };
}

/** Convenience boolean check matching the strict positive `v3` allowlist. */
export function isValidV3GateTokenFormat(rawToken: string): boolean {
  return parseV3GateTokenStructure(rawToken).ok;
}

const nonEmptyTrimmedSchema = z
  .string()
  .check(z.refine((v) => v.trim().length > 0, { message: 'Must be non-empty.' }));

const validIsoDateSchema = z
  .string()
  .check(z.refine((v) => Number.isFinite(Date.parse(v)), { message: 'Must be a valid ISO timestamp.' }));

const validV3GateTokenSchema = z
  .string()
  .check(z.refine((v) => parseV3GateTokenStructure(v).ok, {
    message: 'Token must be a structurally valid 8-segment v3 gate QR token.',
  }));

export const offlineActionRecordSchema = z.object({
  idempotencyKey: nonEmptyTrimmedSchema,
  kind: z.literal('CLOCK_QR'),
  userId: nonEmptyTrimmedSchema,
  tenantId: nonEmptyTrimmedSchema,
  assignmentId: nonEmptyTrimmedSchema,
  jti: nonEmptyTrimmedSchema,
  action: z.enum(['CHECK_IN', 'CHECK_OUT']),
  token: validV3GateTokenSchema,
  createdAt: validIsoDateSchema,
  expiresAt: validIsoDateSchema,
  status: z.enum(['PENDING', 'FAILED_EXPIRED', 'AMBIGUOUS_USED']),
  lastErrorCode: z.nullable(z.string()),
  lastErrorMessage: z.nullable(z.string()),
});

export function isOfflineRecordExpired(
  record: Pick<OfflineActionRecord, 'expiresAt' | 'token'>,
  nowMs = Date.now()
): boolean {
  const tokenCheck = parseV3GateTokenStructure(record.token);
  if (!tokenCheck.ok) return true;
  if (tokenCheck.value.expiresAtMs <= nowMs) return true;
  const expMs = Date.parse(record.expiresAt);
  if (!Number.isFinite(expMs)) return true;
  return expMs <= nowMs;
}

export function validateOfflineActionRecord(
  payload: unknown,
  nowMs = Date.now(),
  opts?: { allowExpired?: boolean }
): { ok: true; value: OfflineActionRecord } | { ok: false; reason: string } {
  const parsed = offlineActionRecordSchema.safeParse(payload);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const pathStr = first && first.path.length > 0 ? first.path.map(String).join('.') : 'record';
    return {
      ok: false,
      reason: `Offline action invalid at "${pathStr}": ${first?.message ?? 'schema mismatch'}`,
    };
  }
  const value = parsed.data;
  const tokenInfo = parseV3GateTokenStructure(value.token);
  if (!tokenInfo.ok) {
    return { ok: false, reason: tokenInfo.reason };
  }
  if (value.tenantId.trim().toLowerCase() !== tokenInfo.value.tenantId) {
    return { ok: false, reason: 'Offline action tenantId does not match embedded v3 token tenantId.' };
  }
  if (value.assignmentId !== tokenInfo.value.assignmentId) {
    return { ok: false, reason: 'Offline action assignmentId does not match embedded v3 token assignmentId.' };
  }
  if (value.jti !== tokenInfo.value.jti) {
    return { ok: false, reason: 'Offline action jti does not match embedded v3 token jti.' };
  }
  const tokenExpMs = tokenInfo.value.expiresAtMs;
  const createdMs = Date.parse(value.createdAt);
  const recordExpMs = Date.parse(value.expiresAt);
  if (
    !isBoundedValidTimestampMs(createdMs, nowMs) ||
    !isBoundedValidTimestampMs(recordExpMs, nowMs) ||
    !isBoundedValidTimestampMs(tokenExpMs, nowMs)
  ) {
    return {
      ok: false,
      reason: 'Offline action timestamp is outside valid Date bounds or exceeds 366-day sanity horizon.',
    };
  }
  if (recordExpMs !== tokenExpMs) {
    return { ok: false, reason: 'Offline action expiresAt must match embedded v3 token expiry.' };
  }
  if (!opts?.allowExpired && tokenExpMs <= nowMs) {
    return { ok: false, reason: 'Offline gate QR token is already expired.' };
  }
  return { ok: true, value };
}

export function createClientIdempotencyKey(prefix = 'off'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

export interface OfflineActionQueue {
  /** Validates a v3 gate token, derives expiresAt/jti from it, and atomically enqueues for `owner`. */
  enqueue(input: EnqueueOfflineActionInput): Promise<OfflineActionRecord>;
  /** Returns all non-expired pending/ambiguous items across the store (ordered oldest first). */
  listPending(nowMs?: number): Promise<OfflineActionRecord[]>;
  /** Returns non-expired retryable items (`PENDING` or `AMBIGUOUS_USED`) strictly scoped to `owner`. */
  listPendingForOwner(owner: OfflineQueueOwner, nowMs?: number): Promise<OfflineActionRecord[]>;
  /** Returns expired or permanently failed items scoped to `owner` so the user can review/discard them. */
  listExpiredForOwner(owner: OfflineQueueOwner, nowMs?: number): Promise<OfflineActionRecord[]>;
  /** Updates retry outcome status (`FAILED_EXPIRED` or `AMBIGUOUS_USED`) atomically for `owner`. */
  markOutcome(
    idempotencyKey: string,
    owner: OfflineQueueOwner,
    status: 'FAILED_EXPIRED' | 'AMBIGUOUS_USED',
    errorCode: string,
    errorMessage: string
  ): Promise<OfflineActionRecord | null>;
  /** Purges expired & malformed records from IndexedDB so stale gate tokens never linger. */
  pruneExpired(nowMs?: number): Promise<number>;
  /** Removes a queued item immediately once confirmed synced by the server (never retains old tokens). */
  markSynced(
    idempotencyKey: string,
    owner: OfflineQueueOwner
  ): Promise<boolean>;
  /** Permanently removes one queued record if owned by `owner`. */
  discard(idempotencyKey: string, owner: OfflineQueueOwner): Promise<boolean>;
  /** Atomically clears all queued records belonging to `{ userId, tenantId }` (awaited on logout). */
  clearForOwner(owner: OfflineQueueOwner): Promise<number>;
  /** Removes all items from the local IndexedDB queue. */
  clearQueue(): Promise<void>;
  /** Closes the underlying database handle (helpful in cleanup/tests). */
  close(): void;
}

function assertIndexedDbAvailable(): void {
  if (typeof indexedDB === 'undefined') {
    throw new Error('IndexedDB is not available in this runtime environment.');
  }
}

function sameOwner(record: OfflineActionRecord, owner: OfflineQueueOwner): boolean {
  return (
    record.userId === owner.userId.trim() &&
    record.tenantId === owner.tenantId.trim().toLowerCase()
  );
}

export function createOfflineActionQueue(dbName: string = DEFAULT_DB_NAME): OfflineActionQueue {
  let dbPromise: Promise<IDBPDatabase<AtithiOfflineQueueSchema>> | null = null;

  const getDb = async (): Promise<IDBPDatabase<AtithiOfflineQueueSchema>> => {
    assertIndexedDbAvailable();
    if (!dbPromise) {
      dbPromise = openDB<AtithiOfflineQueueSchema>(dbName, DB_VERSION, {
        upgrade(db) {
          // Drop legacy v1/v2 stores on upgrade so older/un-scoped/synced records never persist
          if (db.objectStoreNames.contains(STORE_NAME)) {
            db.deleteObjectStore(STORE_NAME);
          }
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'idempotencyKey' });
          store.createIndex('by-status', 'status');
          store.createIndex('by-owner', ['userId', 'tenantId']);
        },
      });
    }
    return dbPromise;
  };

  return {
    async enqueue(input: EnqueueOfflineActionInput): Promise<OfflineActionRecord> {
      const nowIso = input.nowIso ?? new Date().toISOString();
      const parsedNowMs = Date.parse(nowIso);
      const nowMs = Number.isFinite(parsedNowMs) ? parsedNowMs : Date.now();
      const trimmedToken = input.token.trim();

      const parsedToken = parseV3GateTokenStructure(trimmedToken);
      if (!parsedToken.ok) {
        throw new Error(parsedToken.reason);
      }

      const key = input.idempotencyKey?.trim() || createClientIdempotencyKey('off');
      const normalizedUserId = input.userId.trim();
      const normalizedTenantId = input.tenantId.trim().toLowerCase();
      const normalizedAssignmentId = input.assignmentId.trim();

      const candidate: OfflineActionRecord = {
        idempotencyKey: key,
        kind: input.kind ?? 'CLOCK_QR',
        userId: normalizedUserId,
        tenantId: normalizedTenantId,
        assignmentId: normalizedAssignmentId,
        jti: parsedToken.value.jti,
        action: input.action,
        token: trimmedToken,
        createdAt: new Date(nowMs).toISOString(),
        // P1-OFFLINE-01: Derive expiresAt strictly from the embedded v3 gate token expiry
        expiresAt: parsedToken.value.expiresAtIso,
        status: 'PENDING',
        lastErrorCode: null,
        lastErrorMessage: null,
      };

      const check = validateOfflineActionRecord(candidate, nowMs);
      if (!check.ok) {
        throw new Error(check.reason);
      }

      const db = await getDb();
      // P1-OFFLINE-02: Atomic single-transaction purge + ownership check + cap check + put
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const ownerIndex = tx.store.index('by-owner');
      const ownerItems = await ownerIndex.getAll([normalizedUserId, normalizedTenantId]);

      let activeOwnerCount = 0;
      for (const item of ownerItems) {
        const itemCheck = validateOfflineActionRecord(item, nowMs);
        if (!itemCheck.ok) {
          await tx.store.delete(item.idempotencyKey);
        } else {
          activeOwnerCount += 1;
        }
      }

      const existing = await tx.store.get(key);
      if (existing) {
        await tx.done;
        if (!sameOwner(existing, { userId: normalizedUserId, tenantId: normalizedTenantId })) {
          throw new Error('Idempotency key collision across owners is forbidden.');
        }
        return existing;
      }

      if (activeOwnerCount >= MAX_OFFLINE_QUEUE_PER_OWNER) {
        await tx.done;
        throw new Error(
          `Offline queue limit reached (${MAX_OFFLINE_QUEUE_PER_OWNER} pending actions for this account). Sync or discard items first.`
        );
      }

      await tx.store.put(check.value);
      await tx.done;
      return check.value;
    },

    async listPending(nowMs = Date.now()): Promise<OfflineActionRecord[]> {
      const db = await getDb();
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const all = await tx.store.getAll();
      const valid: OfflineActionRecord[] = [];
      for (const item of all) {
        const check = validateOfflineActionRecord(item, nowMs);
        if (!check.ok) {
          await tx.store.delete(item.idempotencyKey);
          continue;
        }
        if (check.value.status === 'PENDING' || check.value.status === 'AMBIGUOUS_USED') {
          valid.push(check.value);
        }
      }
      await tx.done;
      return valid.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    },

    async listPendingForOwner(owner: OfflineQueueOwner, nowMs = Date.now()): Promise<OfflineActionRecord[]> {
      const userId = owner.userId.trim();
      const tenantId = owner.tenantId.trim().toLowerCase();
      if (!userId || !tenantId) return [];
      const db = await getDb();
      const raw = await db.getAllFromIndex(STORE_NAME, 'by-owner', [userId, tenantId]);
      const valid: OfflineActionRecord[] = [];
      for (const item of raw) {
        if (item.status !== 'PENDING' && item.status !== 'AMBIGUOUS_USED') continue;
        const check = validateOfflineActionRecord(item, nowMs);
        if (check.ok && sameOwner(check.value, { userId, tenantId })) {
          valid.push(check.value);
        }
      }
      return valid.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    },

    async listExpiredForOwner(owner: OfflineQueueOwner, nowMs = Date.now()): Promise<OfflineActionRecord[]> {
      const userId = owner.userId.trim();
      const tenantId = owner.tenantId.trim().toLowerCase();
      if (!userId || !tenantId) return [];
      const db = await getDb();
      const raw = await db.getAllFromIndex(STORE_NAME, 'by-owner', [userId, tenantId]);
      const expired: OfflineActionRecord[] = [];
      for (const item of raw) {
        const check = validateOfflineActionRecord(item, nowMs, { allowExpired: true });
        if (!check.ok) continue;
        if (item.status === 'FAILED_EXPIRED' || isOfflineRecordExpired(check.value, nowMs)) {
          expired.push(check.value);
        }
      }
      return expired.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    },

    async markOutcome(
      idempotencyKey: string,
      owner: OfflineQueueOwner,
      status: 'FAILED_EXPIRED' | 'AMBIGUOUS_USED',
      errorCode: string,
      errorMessage: string
    ): Promise<OfflineActionRecord | null> {
      const key = idempotencyKey.trim();
      if (!key) return null;
      const db = await getDb();
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const existing = await tx.store.get(key);
      if (!existing || !sameOwner(existing, owner)) {
        await tx.done;
        return null;
      }
      const updated: OfflineActionRecord = {
        ...existing,
        status,
        lastErrorCode: errorCode,
        lastErrorMessage: errorMessage,
      };
      await tx.store.put(updated);
      await tx.done;
      return updated;
    },

    async pruneExpired(nowMs = Date.now()): Promise<number> {
      const db = await getDb();
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const all = await tx.store.getAll();
      let removed = 0;
      for (const item of all) {
        const check = validateOfflineActionRecord(item, nowMs);
        if (!check.ok) {
          await tx.store.delete(item.idempotencyKey);
          removed += 1;
        }
      }
      await tx.done;
      return removed;
    },

    async markSynced(
      idempotencyKey: string,
      owner: OfflineQueueOwner
    ): Promise<boolean> {
      const key = idempotencyKey.trim();
      if (!key) return false;
      const db = await getDb();
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const existing = await tx.store.get(key);
      if (!existing || !sameOwner(existing, owner)) {
        await tx.done;
        return false;
      }
      // P1-OFFLINE-02: Purge synced token immediately so old gate tokens never linger in IndexedDB
      await tx.store.delete(key);
      await tx.done;
      return true;
    },

    async discard(idempotencyKey: string, owner: OfflineQueueOwner): Promise<boolean> {
      const key = idempotencyKey.trim();
      if (!key) return false;
      const db = await getDb();
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const existing = await tx.store.get(key);
      if (!existing || !sameOwner(existing, owner)) {
        await tx.done;
        return false;
      }
      await tx.store.delete(key);
      await tx.done;
      return true;
    },

    async clearForOwner(owner: OfflineQueueOwner): Promise<number> {
      const userId = owner.userId.trim();
      const tenantId = owner.tenantId.trim().toLowerCase();
      if (!userId || !tenantId) return 0;
      const db = await getDb();
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const items = await tx.store.index('by-owner').getAll([userId, tenantId]);
      for (const item of items) {
        await tx.store.delete(item.idempotencyKey);
      }
      await tx.done;
      return items.length;
    },

    async clearQueue(): Promise<void> {
      const db = await getDb();
      await db.clear(STORE_NAME);
    },

    close(): void {
      if (dbPromise) {
        void dbPromise
          .then((db) => db.close())
          .catch((err: unknown) => {
            console.warn(
              '[offlineActionQueue] IndexedDB close failed cleanly:',
              err instanceof Error ? err.message : String(err)
            );
          });
        dbPromise = null;
      }
    },
  };
}

/** Default singleton queue instance for browser venue check-in workflows. */
export const defaultOfflineActionQueue = createOfflineActionQueue();
