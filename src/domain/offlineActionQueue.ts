/**
 * AtithiOps V14.35 — Typed Offline Action Queue (`idb` / IndexedDB)
 *
 * Pure local persistence queue for weak-signal banquet venues (e.g., basement
 * check-in/check-out attempts). Every queued action carries a client-generated
 * idempotency key so retries remain safe.
 *
 * IMPORTANT: Enqueuing locally NEVER reports server attendance success — items
 * remain `PENDING` until a real online API request confirms them and calls
 * `markSynced(idempotencyKey)`.
 */

import { openDB, type DBSchema, type IDBPDatabase } from 'idb';

export type OfflineActionType = 'CHECK_IN' | 'CHECK_OUT' | 'NOTE';
export type OfflineActionStatus = 'PENDING' | 'SYNCED';

export interface OfflineActionRecord<TPayload = Record<string, unknown>> {
  idempotencyKey: string;
  actionType: OfflineActionType;
  assignmentId: string;
  payload: TPayload;
  status: OfflineActionStatus;
  createdAt: string;
  syncedAt: string | null;
}

export interface EnqueueOfflineActionInput<TPayload = Record<string, unknown>> {
  actionType: OfflineActionType;
  assignmentId: string;
  payload: TPayload;
  idempotencyKey?: string;
  nowIso?: string;
}

interface AtithiOfflineQueueSchema extends DBSchema {
  actions: {
    key: string;
    value: OfflineActionRecord;
    indexes: { 'by-status': OfflineActionStatus };
  };
}

const DEFAULT_DB_NAME = 'atithiops-offline-queue';
const DB_VERSION = 1;
const STORE_NAME = 'actions' as const;

export function createClientIdempotencyKey(prefix = 'off'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

export interface OfflineActionQueue {
  /** Persists a new action locally with `status: 'PENDING'`. Never claims server sync. */
  enqueue<TPayload extends Record<string, unknown>>(
    input: EnqueueOfflineActionInput<TPayload>
  ): Promise<OfflineActionRecord<TPayload>>;
  /** Returns all actions whose status is still `'PENDING'`, ordered oldest first. */
  listPending(): Promise<OfflineActionRecord[]>;
  /** Marks a queued item as `'SYNCED'` only after confirmed server acknowledgement. */
  markSynced(idempotencyKey: string, syncedAtIso?: string): Promise<OfflineActionRecord | null>;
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

export function createOfflineActionQueue(dbName: string = DEFAULT_DB_NAME): OfflineActionQueue {
  let dbPromise: Promise<IDBPDatabase<AtithiOfflineQueueSchema>> | null = null;

  const getDb = async (): Promise<IDBPDatabase<AtithiOfflineQueueSchema>> => {
    assertIndexedDbAvailable();
    if (!dbPromise) {
      dbPromise = openDB<AtithiOfflineQueueSchema>(dbName, DB_VERSION, {
        upgrade(db) {
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            const store = db.createObjectStore(STORE_NAME, { keyPath: 'idempotencyKey' });
            store.createIndex('by-status', 'status');
          }
        },
      });
    }
    return dbPromise;
  };

  return {
    async enqueue<TPayload extends Record<string, unknown>>(
      input: EnqueueOfflineActionInput<TPayload>
    ): Promise<OfflineActionRecord<TPayload>> {
      const assignmentId = input.assignmentId.trim();
      if (!assignmentId) {
        throw new Error('assignmentId is required to enqueue an offline action.');
      }
      const key = input.idempotencyKey?.trim() || createClientIdempotencyKey('off');
      const record: OfflineActionRecord<TPayload> = {
        idempotencyKey: key,
        actionType: input.actionType,
        assignmentId,
        payload: input.payload,
        status: 'PENDING',
        createdAt: input.nowIso ?? new Date().toISOString(),
        syncedAt: null,
      };
      const db = await getDb();
      const existing = await db.get(STORE_NAME, key);
      if (existing) {
        return existing as OfflineActionRecord<TPayload>;
      }
      await db.put(STORE_NAME, record);
      return record;
    },

    async listPending(): Promise<OfflineActionRecord[]> {
      const db = await getDb();
      const pending = await db.getAllFromIndex(STORE_NAME, 'by-status', 'PENDING');
      return pending.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    },

    async markSynced(
      idempotencyKey: string,
      syncedAtIso?: string
    ): Promise<OfflineActionRecord | null> {
      const key = idempotencyKey.trim();
      if (!key) return null;
      const db = await getDb();
      const existing = await db.get(STORE_NAME, key);
      if (!existing) return null;
      const updated: OfflineActionRecord = {
        ...existing,
        status: 'SYNCED',
        syncedAt: syncedAtIso ?? new Date().toISOString(),
      };
      await db.put(STORE_NAME, updated);
      return updated;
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
