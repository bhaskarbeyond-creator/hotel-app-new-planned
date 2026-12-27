/**
 * AtithiOps V14.37 — Owner-Scoped Offline Action Queue (`idb` + `zod/mini`)
 *
 * Hardened IndexedDB queue for low-signal banquet halls (e.g., basement gates).
 * Security & correctness invariants (`P1-OFFLINE-01`):
 *  - Strictly scoped to `{ userId, tenantId }` (never leaks across shared devices)
 *  - Validated with `zod/mini` on write AND read (drops tampered/malformed records)
 *  - Rejects session-token patterns (`product-v1`, `product-session`, 3-part JWT `eyJ...`)
 *  - Rejects oversized tokens (`> 2048` chars) and already-expired items
 *  - Caps pending/stored items at `100` per owner
 *  - Enforces TTL expiry and supports `pruneExpired()` / `clearForOwner()` on logout
 *
 * IMPORTANT: Enqueuing locally NEVER reports server attendance success — items
 * remain `PENDING` until a real online API request confirms them and calls
 * `markSynced(idempotencyKey, owner)`.
 */

import * as z from 'zod/mini';
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';

export type OfflineActionKind = 'CLOCK_QR';
export type OfflineClockAction = 'CHECK_IN' | 'CHECK_OUT';
export type OfflineActionStatus = 'PENDING' | 'SYNCED';

export const MAX_OFFLINE_QUEUE_PER_OWNER = 100;
export const MAX_QR_TOKEN_LENGTH = 2048;
export const DEFAULT_OFFLINE_TTL_MS = 15 * 60 * 1000;

export interface OfflineQueueOwner {
  userId: string;
  tenantId: string;
}

export interface OfflineActionRecord {
  idempotencyKey: string;
  kind: OfflineActionKind;
  userId: string;
  tenantId: string;
  assignmentId: string;
  action: OfflineClockAction;
  token: string;
  createdAt: string;
  expiresAt: string;
  status: OfflineActionStatus;
  syncedAt: string | null;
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
  expiresAtIso?: string;
  ttlMs?: number;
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
const DB_VERSION = 2;
const STORE_NAME = 'actions' as const;

function decodeBase64UrlSafe(segment: string): string | null {
  try {
    const padded = segment.replace(/-/g, '+').replace(/_/g, '/');
    const padLen = (4 - (padded.length % 4)) % 4;
    const normalized = padded + '='.repeat(padLen);
    if (typeof atob === 'function') {
      return atob(normalized);
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Fail-closed detector ensuring bearer session tokens are NEVER stored in the
 * offline QR queue (even if a user accidentally pastes their session token).
 */
export function isSessionTokenPattern(rawToken: string): boolean {
  const token = rawToken.trim();
  if (!token) return false;
  const lower = token.toLowerCase();
  if (lower.includes('product-v1') || lower.includes('product-session')) {
    return true;
  }
  const parts = token.split('.');
  // Standard JWT / compact session bearer format is 3 dot-separated segments
  if (parts.length === 3) {
    if (parts[0].startsWith('eyJ')) return true;
    const decodedHeader = decodeBase64UrlSafe(parts[0]);
    const decodedPayload = decodeBase64UrlSafe(parts[1]);
    const combined = `${decodedHeader ?? ''} ${decodedPayload ?? ''}`.toLowerCase();
    if (
      combined.includes('"typ":"product-session"') ||
      combined.includes('"aud":"product-v1"') ||
      combined.includes('"typ": "product-session"') ||
      combined.includes('"aud": "product-v1"') ||
      combined.includes('"alg"')
    ) {
      return true;
    }
    return true; // Reject all 3-segment tokens; gate QR tokens are multi-segment signed grants
  }
  return false;
}

const nonEmptyTrimmedSchema = z
  .string()
  .check(z.refine((v) => v.trim().length > 0, { message: 'Must be non-empty.' }));

const validIsoDateSchema = z
  .string()
  .check(z.refine((v) => Number.isFinite(Date.parse(v)), { message: 'Must be a valid ISO timestamp.' }));

const safeQrTokenSchema = z.string().check(
  z.refine((v) => v.trim().length > 0, { message: 'Signed QR token is required.' }),
  z.refine((v) => v.length <= MAX_QR_TOKEN_LENGTH, {
    message: `Token exceeds maximum length of ${MAX_QR_TOKEN_LENGTH} characters.`,
  }),
  z.refine((v) => !isSessionTokenPattern(v), {
    message: 'Session tokens are forbidden in the offline QR queue.',
  })
);

export const offlineActionRecordSchema = z.object({
  idempotencyKey: nonEmptyTrimmedSchema,
  kind: z.literal('CLOCK_QR'),
  userId: nonEmptyTrimmedSchema,
  tenantId: nonEmptyTrimmedSchema,
  assignmentId: nonEmptyTrimmedSchema,
  action: z.enum(['CHECK_IN', 'CHECK_OUT']),
  token: safeQrTokenSchema,
  createdAt: validIsoDateSchema,
  expiresAt: validIsoDateSchema,
  status: z.enum(['PENDING', 'SYNCED']),
  syncedAt: z.nullable(validIsoDateSchema),
});

export function isOfflineRecordExpired(record: Pick<OfflineActionRecord, 'expiresAt'>, nowMs = Date.now()): boolean {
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
  const createdMs = Date.parse(value.createdAt);
  const expiresMs = Date.parse(value.expiresAt);
  if (expiresMs <= createdMs) {
    return { ok: false, reason: 'Offline action expiresAt must be strictly after createdAt.' };
  }
  if (!opts?.allowExpired && expiresMs <= nowMs) {
    return { ok: false, reason: 'Offline action is already expired.' };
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
  /** Validates and persists an owner-scoped action locally as `'PENDING'`. Never claims server sync. */
  enqueue(input: EnqueueOfflineActionInput): Promise<OfflineActionRecord>;
  /** Returns all non-expired pending items across the store (ordered oldest first). */
  listPending(nowMs?: number): Promise<OfflineActionRecord[]>;
  /** Returns non-expired pending items strictly scoped to `{ userId, tenantId }`. */
  listPendingForOwner(owner: OfflineQueueOwner, nowMs?: number): Promise<OfflineActionRecord[]>;
  /** Returns expired pending items scoped to `{ userId, tenantId }` so the user can review/discard them. */
  listExpiredForOwner(owner: OfflineQueueOwner, nowMs?: number): Promise<OfflineActionRecord[]>;
  /** Deletes expired records from IndexedDB and returns the count removed. */
  pruneExpired(nowMs?: number): Promise<number>;
  /** Marks a queued item `'SYNCED'` only after confirmed server acknowledgement and owner match. */
  markSynced(
    idempotencyKey: string,
    owner: OfflineQueueOwner,
    syncedAtIso?: string
  ): Promise<OfflineActionRecord | null>;
  /** Permanently removes one queued record if owned by `owner`. */
  discard(idempotencyKey: string, owner: OfflineQueueOwner): Promise<boolean>;
  /** Clears all queued records belonging to `{ userId, tenantId }` (called on logout). */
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
    record.tenantId === owner.tenantId.trim()
  );
}

export function createOfflineActionQueue(dbName: string = DEFAULT_DB_NAME): OfflineActionQueue {
  let dbPromise: Promise<IDBPDatabase<AtithiOfflineQueueSchema>> | null = null;

  const getDb = async (): Promise<IDBPDatabase<AtithiOfflineQueueSchema>> => {
    assertIndexedDbAvailable();
    if (!dbPromise) {
      dbPromise = openDB<AtithiOfflineQueueSchema>(dbName, DB_VERSION, {
        upgrade(db) {
          // Drop legacy unowned v1 store on upgrade so un-scoped records never persist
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
      const nowMs = Date.parse(nowIso);
      const ttlMs =
        typeof input.ttlMs === 'number' && Number.isFinite(input.ttlMs) && input.ttlMs > 0
          ? input.ttlMs
          : DEFAULT_OFFLINE_TTL_MS;
      const expiresAtIso = input.expiresAtIso ?? new Date((Number.isFinite(nowMs) ? nowMs : Date.now()) + ttlMs).toISOString();
      const key = input.idempotencyKey?.trim() || createClientIdempotencyKey('off');

      const candidate: OfflineActionRecord = {
        idempotencyKey: key,
        kind: input.kind ?? 'CLOCK_QR',
        userId: input.userId.trim(),
        tenantId: input.tenantId.trim(),
        assignmentId: input.assignmentId.trim(),
        action: input.action,
        token: input.token.trim(),
        createdAt: nowIso,
        expiresAt: expiresAtIso,
        status: 'PENDING',
        syncedAt: null,
      };

      const check = validateOfflineActionRecord(candidate, Number.isFinite(nowMs) ? nowMs : Date.now());
      if (!check.ok) {
        throw new Error(check.reason);
      }

      const db = await getDb();
      const existing = await db.get(STORE_NAME, key);
      if (existing) {
        if (!sameOwner(existing, { userId: candidate.userId, tenantId: candidate.tenantId })) {
          throw new Error('Idempotency key collision across owners is forbidden.');
        }
        return existing;
      }

      const ownerItems = await db.getAllFromIndex(STORE_NAME, 'by-owner', [
        candidate.userId,
        candidate.tenantId,
      ]);
      const activeCount = ownerItems.filter(
        (item) => item.status === 'PENDING' && !isOfflineRecordExpired(item, Number.isFinite(nowMs) ? nowMs : Date.now())
      ).length;
      if (activeCount >= MAX_OFFLINE_QUEUE_PER_OWNER) {
        throw new Error(
          `Offline queue limit reached (${MAX_OFFLINE_QUEUE_PER_OWNER} pending actions for this account). Sync or discard items first.`
        );
      }

      await db.put(STORE_NAME, check.value);
      return check.value;
    },

    async listPending(nowMs = Date.now()): Promise<OfflineActionRecord[]> {
      const db = await getDb();
      const raw = await db.getAllFromIndex(STORE_NAME, 'by-status', 'PENDING');
      const valid: OfflineActionRecord[] = [];
      for (const item of raw) {
        const check = validateOfflineActionRecord(item, nowMs);
        if (check.ok) valid.push(check.value);
      }
      return valid.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    },

    async listPendingForOwner(owner: OfflineQueueOwner, nowMs = Date.now()): Promise<OfflineActionRecord[]> {
      const userId = owner.userId.trim();
      const tenantId = owner.tenantId.trim();
      if (!userId || !tenantId) return [];
      const db = await getDb();
      const raw = await db.getAllFromIndex(STORE_NAME, 'by-owner', [userId, tenantId]);
      const valid: OfflineActionRecord[] = [];
      for (const item of raw) {
        if (item.status !== 'PENDING') continue;
        const check = validateOfflineActionRecord(item, nowMs);
        if (check.ok && sameOwner(check.value, { userId, tenantId })) {
          valid.push(check.value);
        }
      }
      return valid.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    },

    async listExpiredForOwner(owner: OfflineQueueOwner, nowMs = Date.now()): Promise<OfflineActionRecord[]> {
      const userId = owner.userId.trim();
      const tenantId = owner.tenantId.trim();
      if (!userId || !tenantId) return [];
      const db = await getDb();
      const raw = await db.getAllFromIndex(STORE_NAME, 'by-owner', [userId, tenantId]);
      const expired: OfflineActionRecord[] = [];
      for (const item of raw) {
        if (item.status !== 'PENDING') continue;
        const check = validateOfflineActionRecord(item, nowMs, { allowExpired: true });
        if (check.ok && isOfflineRecordExpired(check.value, nowMs)) {
          expired.push(check.value);
        }
      }
      return expired.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    },

    async pruneExpired(nowMs = Date.now()): Promise<number> {
      const db = await getDb();
      const all = await db.getAll(STORE_NAME);
      let removed = 0;
      const tx = db.transaction(STORE_NAME, 'readwrite');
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
      owner: OfflineQueueOwner,
      syncedAtIso?: string
    ): Promise<OfflineActionRecord | null> {
      const key = idempotencyKey.trim();
      if (!key) return null;
      const db = await getDb();
      const existing = await db.get(STORE_NAME, key);
      if (!existing || !sameOwner(existing, owner)) return null;
      const updated: OfflineActionRecord = {
        ...existing,
        status: 'SYNCED',
        syncedAt: syncedAtIso ?? new Date().toISOString(),
      };
      await db.put(STORE_NAME, updated);
      return updated;
    },

    async discard(idempotencyKey: string, owner: OfflineQueueOwner): Promise<boolean> {
      const key = idempotencyKey.trim();
      if (!key) return false;
      const db = await getDb();
      const existing = await db.get(STORE_NAME, key);
      if (!existing || !sameOwner(existing, owner)) return false;
      await db.delete(STORE_NAME, key);
      return true;
    },

    async clearForOwner(owner: OfflineQueueOwner): Promise<number> {
      const userId = owner.userId.trim();
      const tenantId = owner.tenantId.trim();
      if (!userId || !tenantId) return 0;
      const db = await getDb();
      const items = await db.getAllFromIndex(STORE_NAME, 'by-owner', [userId, tenantId]);
      if (items.length === 0) return 0;
      const tx = db.transaction(STORE_NAME, 'readwrite');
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
        void dbPromise.then((db) => db.close()).catch(() => undefined);
        dbPromise = null;
      }
    },
  };
}

/** Default singleton queue instance for browser venue check-in workflows. */
export const defaultOfflineActionQueue = createOfflineActionQueue();
