/**
 * AtithiOps V4 — GM25 Durable Offline Sync Engine State Machine
 *
 * Pure, deterministic TypeScript module (zero CSS, zero non-CSPRNG RNG, zero ambient clock fabrication):
 *   - Abstract durable storage adapter (`Gm25SyncStorageAdapter`) + IndexedDB-compatible wrapper.
 *   - Exponential reconnect backoff with deterministic cap & jitter injection.
 *   - Strict 15-minute QR token TTL enforcement (never weakens or bypasses expired QR tokens).
 *   - >15-minute basement outage escalation to supervised recovery with server timestamp bounds
 *     (rejects future clock skew and requires explicit supervisor approval metadata).
 *   - CSPRNG RFC-4122 UUIDv4 idempotency key generation via WebCrypto.
 */

export const GM25_QR_MAX_TTL_MS = 15 * 60 * 1000; // 900,000 ms (15 minutes)
export const GM25_DEFAULT_BASE_BACKOFF_MS = 1_000;
export const GM25_DEFAULT_MAX_BACKOFF_MS = 60_000;
export const GM25_DEFAULT_JITTER_RATIO = 0.25;
export const GM25_DEFAULT_MAX_FUTURE_SKEW_MS = 30_000; // 30s tolerance against server clock

const MIN_VALID_EPOCH_MS = 0;
const MAX_VALID_EPOCH_MS = 8_640_000_000_000_000;

export type Gm25SyncItemStatus =
  | 'PENDING'
  | 'BACKOFF_RETRY'
  | 'ESCALATED_SUPERVISOR_RECOVERY'
  | 'SYNCED'
  | 'REJECTED_EXPIRED';

export type Gm25SyncErrorCode =
  | 'INVALID_TIMESTAMP'
  | 'FUTURE_CLOCK_SKEW_REJECTED'
  | 'INVALID_BACKOFF_INPUT'
  | 'INVALID_IDEMPOTENCY_KEY'
  | 'CSPRNG_UNAVAILABLE'
  | 'QR_TTL_EXCEEDED'
  | 'QR_EXPIRED'
  | 'BASEMENT_OUTAGE_ESCALATION_REQUIRED'
  | 'SUPERVISOR_RECOVERY_REQUIRED'
  | 'SELF_SUPERVISION_FORBIDDEN'
  | 'TENANT_MISMATCH'
  | 'DUPLICATE_IDEMPOTENCY_KEY'
  | 'ITEM_NOT_FOUND'
  | 'ALREADY_SYNCED'
  | 'INVALID_STATE_TRANSITION'
  | 'TRANSPORT_FAILED'
  | 'INVALID_INPUT';

export type Gm25SyncResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly code: Gm25SyncErrorCode; readonly message: string };

export interface Gm25SupervisorApprovalMetadata {
  readonly supervisorUserId: string;
  readonly supervisorRole: 'SUPERVISOR' | 'BUYER_GATE_LEAD' | 'ADMIN';
  readonly approvedAtServerMs: number;
  readonly approvalId: string;
  readonly recoveryReason: string;
}

export interface Gm25QueuedSyncItem {
  readonly idempotencyKey: string;
  readonly tenantId: string;
  readonly workerUserId: string;
  readonly assignmentId: string;
  readonly venueId: string;
  readonly action: 'CHECK_IN' | 'CHECK_OUT';
  readonly qrTokenId: string;
  readonly qrIssuedAtMs: number;
  readonly qrExpiresAtMs: number;
  readonly queuedAtClientMs: number;
  readonly attemptCount: number;
  readonly nextRetryAtMs: number | null;
  readonly status: Gm25SyncItemStatus;
  readonly escalationReason: string | null;
  readonly supervisorApproval: Gm25SupervisorApprovalMetadata | null;
  readonly syncedAtServerMs: number | null;
  readonly lastErrorCode: Gm25SyncErrorCode | null;
}

export interface Gm25SyncStorageAdapter {
  getItem: (idempotencyKey: string) => Promise<Gm25QueuedSyncItem | null>;
  putItem: (item: Gm25QueuedSyncItem) => Promise<void>;
  listByTenant: (tenantId: string) => Promise<readonly Gm25QueuedSyncItem[]>;
}

export interface IndexedDbObjectStoreLike {
  get: (key: string) => { result?: unknown; onsuccess: (() => void) | null; onerror: (() => void) | null; error?: unknown };
  put: (value: unknown) => { onsuccess: (() => void) | null; onerror: (() => void) | null; error?: unknown };
  getAll: () => { result?: unknown; onsuccess: (() => void) | null; onerror: (() => void) | null; error?: unknown };
}

export interface IndexedDbTransactionLike {
  objectStore: (name: string) => IndexedDbObjectStoreLike;
  oncomplete: (() => void) | null;
  onerror: (() => void) | null;
  error?: unknown;
}

export interface IndexedDbLike {
  transaction: (storeNames: string | string[], mode: 'readonly' | 'readwrite') => IndexedDbTransactionLike;
}

export interface EnqueueOfflineActionRequest {
  readonly tenantId: string;
  readonly workerUserId: string;
  readonly assignmentId: string;
  readonly venueId: string;
  readonly action: 'CHECK_IN' | 'CHECK_OUT';
  readonly qrTokenId: string;
  readonly qrIssuedAtMs: number;
  readonly qrExpiresAtMs: number;
  readonly clientClockMs: number;
  readonly idempotencyKey?: string;
}

export interface SyncTransportOutcome {
  readonly ok: boolean;
  readonly serverNowMs: number;
  readonly retryable?: boolean;
  readonly errorCode?: Gm25SyncErrorCode;
  readonly message?: string;
}

export type Gm25SyncTransport = (item: Gm25QueuedSyncItem) => Promise<SyncTransportOutcome>;

export interface BackoffOptions {
  readonly baseDelayMs?: number;
  readonly maxDelayMs?: number;
  readonly jitterRatio?: number;
  /** Deterministic test injection in `[0, 1)`. Defaults to CSPRNG fraction when omitted. */
  readonly randomUnit?: number;
}

export interface EvaluateSyncOptions {
  readonly serverNowMs: number;
  readonly maxAllowedFutureSkewMs?: number;
  readonly maxBasementOutageMs?: number;
}

const UUID_V4_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isValidEpochMs(ms: unknown): ms is number {
  return (
    typeof ms === 'number' &&
    Number.isSafeInteger(ms) &&
    ms >= MIN_VALID_EPOCH_MS &&
    ms <= MAX_VALID_EPOCH_MS
  );
}

function getCryptoProvider(): Crypto {
  const c = globalThis.crypto;
  if (!c || (typeof c.randomUUID !== 'function' && typeof c.getRandomValues !== 'function')) {
    throw new Error('CSPRNG_UNAVAILABLE');
  }
  return c;
}

/**
 * Generates an RFC-4122 UUIDv4 idempotency key strictly via WebCrypto CSPRNG.
 * Never uses non-cryptographic PRNGs.
 */
export function generateCsprngIdempotencyKey(): string {
  const c = getCryptoProvider();
  if (typeof c.randomUUID === 'function') {
    return c.randomUUID().toLowerCase();
  }
  const bytes = new Uint8Array(16);
  c.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function csprngUnitFraction(): number {
  const c = getCryptoProvider();
  const buf = new Uint32Array(1);
  c.getRandomValues(buf);
  return buf[0] / 4_294_967_296;
}

/**
 * Pure exponential reconnect backoff with deterministic cap & optional jitter injection.
 * Uses CSPRNG when `randomUnit` is omitted (never non-cryptographic RNG).
 */
export function computeReconnectBackoffMs(
  attemptIndex: number,
  options: BackoffOptions = {}
): Gm25SyncResult<number> {
  if (!Number.isSafeInteger(attemptIndex) || attemptIndex < 0 || attemptIndex > 30) {
    return {
      ok: false,
      code: 'INVALID_BACKOFF_INPUT',
      message: 'attemptIndex must be a safe integer between 0 and 30',
    };
  }
  const baseDelayMs = options.baseDelayMs ?? GM25_DEFAULT_BASE_BACKOFF_MS;
  const maxDelayMs = options.maxDelayMs ?? GM25_DEFAULT_MAX_BACKOFF_MS;
  const jitterRatio = options.jitterRatio ?? GM25_DEFAULT_JITTER_RATIO;

  if (
    !Number.isSafeInteger(baseDelayMs) ||
    baseDelayMs <= 0 ||
    !Number.isSafeInteger(maxDelayMs) ||
    maxDelayMs < baseDelayMs ||
    typeof jitterRatio !== 'number' ||
    !Number.isFinite(jitterRatio) ||
    jitterRatio < 0 ||
    jitterRatio > 1
  ) {
    return {
      ok: false,
      code: 'INVALID_BACKOFF_INPUT',
      message: 'Invalid backoff configuration bounds',
    };
  }

  let unit: number;
  if (options.randomUnit !== undefined) {
    if (
      typeof options.randomUnit !== 'number' ||
      !Number.isFinite(options.randomUnit) ||
      options.randomUnit < 0 ||
      options.randomUnit >= 1
    ) {
      return {
        ok: false,
        code: 'INVALID_BACKOFF_INPUT',
        message: 'randomUnit must be in [0, 1)',
      };
    }
    unit = options.randomUnit;
  } else {
    try {
      unit = csprngUnitFraction();
    } catch {
      return {
        ok: false,
        code: 'CSPRNG_UNAVAILABLE',
        message: 'WebCrypto CSPRNG unavailable for backoff jitter',
      };
    }
  }

  const uncapped = baseDelayMs * 2 ** attemptIndex;
  const cappedBase = Math.min(maxDelayMs, uncapped);
  if (jitterRatio === 0) {
    return { ok: true, value: cappedBase };
  }
  // Symmetric deterministic jitter within [cappedBase * (1 - jitterRatio), cappedBase], capped <= maxDelayMs
  const minBound = Math.max(1, Math.floor(cappedBase * (1 - jitterRatio)));
  const span = cappedBase - minBound;
  const jittered = minBound + Math.round(span * unit);
  return { ok: true, value: Math.min(maxDelayMs, jittered) };
}

/**
 * In-memory durable storage adapter for unit tests and ephemeral contexts.
 */
export function createInMemorySyncStorage(
  initialItems: readonly Gm25QueuedSyncItem[] = []
): Gm25SyncStorageAdapter {
  const map = new Map<string, Gm25QueuedSyncItem>();
  for (const item of initialItems) {
    map.set(item.idempotencyKey, Object.freeze({ ...item }));
  }
  return {
    async getItem(idempotencyKey: string) {
      return map.get(idempotencyKey) ?? null;
    },
    async putItem(item: Gm25QueuedSyncItem) {
      map.set(item.idempotencyKey, Object.freeze({ ...item }));
    },
    async listByTenant(tenantId: string) {
      const normalized = tenantId.trim().toLowerCase();
      return Array.from(map.values()).filter(
        (item) => item.tenantId.trim().toLowerCase() === normalized
      );
    },
  };
}

/**
 * IndexedDB-compatible storage adapter wrapping any standard IDBDatabase / mock IDB interface.
 */
export function createIndexedDbSyncStorageAdapter(
  db: IndexedDbLike,
  storeName = 'actions'
): Gm25SyncStorageAdapter {
  return {
    getItem(idempotencyKey: string): Promise<Gm25QueuedSyncItem | null> {
      return new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readonly');
        const req = tx.objectStore(storeName).get(idempotencyKey);
        req.onsuccess = () => {
          const val = req.result as Gm25QueuedSyncItem | undefined;
          resolve(val ? Object.freeze({ ...val }) : null);
        };
        req.onerror = () => reject(req.error ?? new Error('IDB_READ_FAILED'));
      });
    },
    putItem(item: Gm25QueuedSyncItem): Promise<void> {
      return new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);
        store.put({ ...item });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('IDB_WRITE_FAILED'));
      });
    },
    listByTenant(tenantId: string): Promise<readonly Gm25QueuedSyncItem[]> {
      const normalized = tenantId.trim().toLowerCase();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readonly');
        const req = tx.objectStore(storeName).getAll();
        req.onsuccess = () => {
          const all = Array.isArray(req.result) ? (req.result as Gm25QueuedSyncItem[]) : [];
          resolve(
            all
              .filter((item) => item.tenantId.trim().toLowerCase() === normalized)
              .map((item) => Object.freeze({ ...item }))
          );
        };
        req.onerror = () => reject(req.error ?? new Error('IDB_LIST_FAILED'));
      });
    },
  };
}

/**
 * Enqueues an offline attendance action durably into storage with strict 15-minute QR TTL checks
 * and CSPRNG idempotencyKey generation. Requires explicit `clientClockMs` (zero fabricated clocks).
 */
export async function enqueueOfflineSyncAction(
  storage: Gm25SyncStorageAdapter,
  req: EnqueueOfflineActionRequest
): Promise<Gm25SyncResult<Gm25QueuedSyncItem>> {
  const tenantId = typeof req.tenantId === 'string' ? req.tenantId.trim() : '';
  const workerUserId = typeof req.workerUserId === 'string' ? req.workerUserId.trim() : '';
  const assignmentId = typeof req.assignmentId === 'string' ? req.assignmentId.trim() : '';
  const venueId = typeof req.venueId === 'string' ? req.venueId.trim() : '';
  const qrTokenId = typeof req.qrTokenId === 'string' ? req.qrTokenId.trim() : '';

  if (!tenantId || !workerUserId || !assignmentId || !venueId || !qrTokenId) {
    return {
      ok: false,
      code: 'INVALID_INPUT',
      message: 'tenantId, workerUserId, assignmentId, venueId, and qrTokenId are required',
    };
  }
  if (
    !isValidEpochMs(req.clientClockMs) ||
    !isValidEpochMs(req.qrIssuedAtMs) ||
    !isValidEpochMs(req.qrExpiresAtMs)
  ) {
    return {
      ok: false,
      code: 'INVALID_TIMESTAMP',
      message: 'Explicit finite integer timestamps are required',
    };
  }

  const ttlMs = req.qrExpiresAtMs - req.qrIssuedAtMs;
  if (ttlMs <= 0 || ttlMs > GM25_QR_MAX_TTL_MS) {
    return {
      ok: false,
      code: 'QR_TTL_EXCEEDED',
      message: 'QR token lifetime must be between 1ms and 15 minutes (900,000ms)',
    };
  }

  if (req.qrExpiresAtMs <= req.clientClockMs) {
    return {
      ok: false,
      code: 'QR_EXPIRED',
      message: 'Refusing to enqueue already-expired QR token',
    };
  }

  if (req.clientClockMs < req.qrIssuedAtMs) {
    return {
      ok: false,
      code: 'INVALID_TIMESTAMP',
      message: 'clientClockMs cannot precede qrIssuedAtMs',
    };
  }

  let idempotencyKey: string;
  if (req.idempotencyKey !== undefined) {
    const cleanKey = typeof req.idempotencyKey === 'string' ? req.idempotencyKey.trim() : '';
    if (!UUID_V4_REGEX.test(cleanKey)) {
      return {
        ok: false,
        code: 'INVALID_IDEMPOTENCY_KEY',
        message: 'idempotencyKey must be a valid RFC-4122 UUIDv4',
      };
    }
    idempotencyKey = cleanKey.toLowerCase();
  } else {
    try {
      idempotencyKey = generateCsprngIdempotencyKey();
    } catch {
      return {
        ok: false,
        code: 'CSPRNG_UNAVAILABLE',
        message: 'WebCrypto CSPRNG unavailable for idempotencyKey generation',
      };
    }
  }

  const existing = await storage.getItem(idempotencyKey);
  if (existing) {
    return {
      ok: false,
      code: 'DUPLICATE_IDEMPOTENCY_KEY',
      message: 'An offline sync action with this idempotencyKey is already queued',
    };
  }

  const item: Gm25QueuedSyncItem = Object.freeze({
    idempotencyKey,
    tenantId,
    workerUserId,
    assignmentId,
    venueId,
    action: req.action,
    qrTokenId,
    qrIssuedAtMs: req.qrIssuedAtMs,
    qrExpiresAtMs: req.qrExpiresAtMs,
    queuedAtClientMs: req.clientClockMs,
    attemptCount: 0,
    nextRetryAtMs: null,
    status: 'PENDING',
    escalationReason: null,
    supervisorApproval: null,
    syncedAtServerMs: null,
    lastErrorCode: null,
  });

  await storage.putItem(item);
  return { ok: true, value: item };
}

/**
 * Evaluates whether a queued offline action can sync autonomously or must reject / escalate
 * based strictly on authoritative server clock & 15-minute QR expiry.
 */
export function evaluateSyncEligibility(
  item: Gm25QueuedSyncItem,
  options: EvaluateSyncOptions
): Gm25SyncResult<{ readonly outageDurationMs: number; readonly requiresSupervisedRecovery: boolean }> {
  if (!isValidEpochMs(options.serverNowMs)) {
    return {
      ok: false,
      code: 'INVALID_TIMESTAMP',
      message: 'serverNowMs must be a valid finite integer timestamp',
    };
  }
  const maxFutureSkewMs = options.maxAllowedFutureSkewMs ?? GM25_DEFAULT_MAX_FUTURE_SKEW_MS;
  const maxBasementOutageMs = options.maxBasementOutageMs ?? GM25_QR_MAX_TTL_MS;

  if (!Number.isSafeInteger(maxFutureSkewMs) || maxFutureSkewMs < 0) {
    return {
      ok: false,
      code: 'INVALID_INPUT',
      message: 'maxAllowedFutureSkewMs must be a non-negative integer',
    };
  }

  // Reject manipulated client clocks skewed into the future beyond allowed server skew
  if (item.queuedAtClientMs > options.serverNowMs + maxFutureSkewMs) {
    return {
      ok: false,
      code: 'FUTURE_CLOCK_SKEW_REJECTED',
      message: 'Queued client timestamp exceeds authoritative server clock skew bound',
    };
  }

  const ttlMs = item.qrExpiresAtMs - item.qrIssuedAtMs;
  if (ttlMs <= 0 || ttlMs > GM25_QR_MAX_TTL_MS) {
    return {
      ok: false,
      code: 'QR_TTL_EXCEEDED',
      message: 'QR token TTL exceeds hard 15-minute ceiling',
    };
  }

  const outageDurationMs = Math.max(0, options.serverNowMs - item.queuedAtClientMs);
  const expired = item.qrExpiresAtMs <= options.serverNowMs;
  const exceedsBasementThreshold = outageDurationMs > maxBasementOutageMs;

  if (expired || exceedsBasementThreshold) {
    return {
      ok: false,
      code: expired ? 'QR_EXPIRED' : 'BASEMENT_OUTAGE_ESCALATION_REQUIRED',
      message: expired
        ? '15-minute QR token expired before reconnect; autonomous sync blocked (supervised recovery required)'
        : 'Outage exceeded 15 minutes; autonomous sync blocked (supervised recovery required)',
    };
  }

  return {
    ok: true,
    value: {
      outageDurationMs,
      requiresSupervisedRecovery: false,
    },
  };
}

/**
 * Escalates an offline item to `ESCALATED_SUPERVISOR_RECOVERY` when a >15m basement outage
 * or QR expiry prevents autonomous sync. Rejects future clock skew fail-closed.
 */
export async function escalateBasementOutageItem(
  storage: Gm25SyncStorageAdapter,
  idempotencyKey: string,
  options: EvaluateSyncOptions
): Promise<Gm25SyncResult<Gm25QueuedSyncItem>> {
  const item = await storage.getItem(idempotencyKey);
  if (!item) {
    return { ok: false, code: 'ITEM_NOT_FOUND', message: 'Queued item not found' };
  }
  if (item.status === 'SYNCED') {
    return { ok: false, code: 'ALREADY_SYNCED', message: 'Item is already synced' };
  }
  if (!isValidEpochMs(options.serverNowMs)) {
    return { ok: false, code: 'INVALID_TIMESTAMP', message: 'Invalid serverNowMs' };
  }
  const maxFutureSkewMs = options.maxAllowedFutureSkewMs ?? GM25_DEFAULT_MAX_FUTURE_SKEW_MS;
  if (item.queuedAtClientMs > options.serverNowMs + maxFutureSkewMs) {
    return {
      ok: false,
      code: 'FUTURE_CLOCK_SKEW_REJECTED',
      message: 'Cannot escalate item with manipulated future client timestamp',
    };
  }

  const outageMs = Math.max(0, options.serverNowMs - item.queuedAtClientMs);
  const expired = item.qrExpiresAtMs <= options.serverNowMs;
  const maxBasementOutageMs = options.maxBasementOutageMs ?? GM25_QR_MAX_TTL_MS;

  if (!expired && outageMs <= maxBasementOutageMs) {
    return {
      ok: false,
      code: 'INVALID_STATE_TRANSITION',
      message: 'Item is still within valid 15-minute autonomous sync window',
    };
  }

  const escalated: Gm25QueuedSyncItem = Object.freeze({
    ...item,
    status: 'ESCALATED_SUPERVISOR_RECOVERY',
    escalationReason:
      outageMs > maxBasementOutageMs
        ? `BASEMENT_OUTAGE_${Math.round(outageMs / 60_000)}M`
        : 'QR_EXPIRED_DURING_OUTAGE',
    lastErrorCode: expired ? 'QR_EXPIRED' : 'BASEMENT_OUTAGE_ESCALATION_REQUIRED',
  });
  await storage.putItem(escalated);
  return { ok: true, value: escalated };
}

/**
 * Supervised recovery commit after >15m outage: requires explicit supervisor approval metadata
 * (`supervisorUserId !== workerUserId`), bounded server timestamps, and idempotency against duplicates.
 */
export async function applySupervisedRecovery(
  storage: Gm25SyncStorageAdapter,
  idempotencyKey: string,
  approval: Gm25SupervisorApprovalMetadata,
  options: {
    readonly serverNowMs: number;
    readonly maxApprovalAgeMs?: number;
    readonly maxAllowedFutureSkewMs?: number;
  }
): Promise<Gm25SyncResult<Gm25QueuedSyncItem>> {
  const item = await storage.getItem(idempotencyKey);
  if (!item) {
    return { ok: false, code: 'ITEM_NOT_FOUND', message: 'Queued item not found' };
  }
  if (item.status === 'SYNCED') {
    return { ok: false, code: 'ALREADY_SYNCED', message: 'Item already recovered and synced' };
  }
  if (item.status !== 'ESCALATED_SUPERVISOR_RECOVERY') {
    return {
      ok: false,
      code: 'SUPERVISOR_RECOVERY_REQUIRED',
      message: 'Item must be escalated to ESCALATED_SUPERVISOR_RECOVERY before supervisor approval',
    };
  }

  const supId = typeof approval?.supervisorUserId === 'string' ? approval.supervisorUserId.trim() : '';
  const approvalId = typeof approval?.approvalId === 'string' ? approval.approvalId.trim() : '';
  const reason = typeof approval?.recoveryReason === 'string' ? approval.recoveryReason.trim() : '';
  if (!supId || !approvalId || reason.length < 5) {
    return {
      ok: false,
      code: 'SUPERVISOR_RECOVERY_REQUIRED',
      message: 'Complete supervisorUserId, approvalId, and recoveryReason (>= 5 chars) required',
    };
  }
  if (supId.toLowerCase() === item.workerUserId.trim().toLowerCase()) {
    return {
      ok: false,
      code: 'SELF_SUPERVISION_FORBIDDEN',
      message: 'Maker != Checker: worker cannot self-approve supervised outage recovery',
    };
  }

  if (!isValidEpochMs(options.serverNowMs) || !isValidEpochMs(approval.approvedAtServerMs)) {
    return {
      ok: false,
      code: 'INVALID_TIMESTAMP',
      message: 'Valid server timestamps required for supervised recovery',
    };
  }

  const maxFutureSkewMs = options.maxAllowedFutureSkewMs ?? GM25_DEFAULT_MAX_FUTURE_SKEW_MS;
  if (
    item.queuedAtClientMs > options.serverNowMs + maxFutureSkewMs ||
    approval.approvedAtServerMs > options.serverNowMs + maxFutureSkewMs
  ) {
    return {
      ok: false,
      code: 'FUTURE_CLOCK_SKEW_REJECTED',
      message: 'Timestamps exceed authoritative server clock skew tolerance',
    };
  }

  const maxApprovalAgeMs = options.maxApprovalAgeMs ?? 60 * 60 * 1000;
  if (options.serverNowMs - approval.approvedAtServerMs > maxApprovalAgeMs) {
    return {
      ok: false,
      code: 'INVALID_TIMESTAMP',
      message: 'Supervisor approval timestamp is stale',
    };
  }

  const synced: Gm25QueuedSyncItem = Object.freeze({
    ...item,
    status: 'SYNCED',
    supervisorApproval: Object.freeze({
      supervisorUserId: supId,
      supervisorRole: approval.supervisorRole,
      approvedAtServerMs: approval.approvedAtServerMs,
      approvalId,
      recoveryReason: reason,
    }),
    syncedAtServerMs: options.serverNowMs,
    lastErrorCode: null,
  });
  await storage.putItem(synced);
  return { ok: true, value: synced };
}

/**
 * Attempts autonomous reconnect sync for a queued item using injected server clock and transport.
 * Strictly blocks expired QR tokens and >15m basement outages by escalating instead of syncing.
 */
export async function attemptReconnectSyncItem(
  storage: Gm25SyncStorageAdapter,
  idempotencyKey: string,
  transport: Gm25SyncTransport,
  options: EvaluateSyncOptions & { readonly backoff?: BackoffOptions }
): Promise<Gm25SyncResult<Gm25QueuedSyncItem>> {
  const item = await storage.getItem(idempotencyKey);
  if (!item) {
    return { ok: false, code: 'ITEM_NOT_FOUND', message: 'Queued item not found' };
  }
  if (item.status === 'SYNCED') {
    return { ok: true, value: item };
  }
  if (item.status === 'ESCALATED_SUPERVISOR_RECOVERY') {
    return {
      ok: false,
      code: 'SUPERVISOR_RECOVERY_REQUIRED',
      message: 'Item escalated for >15m outage; autonomous retry blocked until supervisor approves',
    };
  }

  const eligibility = evaluateSyncEligibility(item, options);
  if (!eligibility.ok) {
    if (
      eligibility.code === 'QR_EXPIRED' ||
      eligibility.code === 'BASEMENT_OUTAGE_ESCALATION_REQUIRED'
    ) {
      await escalateBasementOutageItem(storage, idempotencyKey, options);
    }
    return eligibility;
  }

  const outcome = await transport(item);
  if (outcome.ok) {
    if (!isValidEpochMs(outcome.serverNowMs)) {
      return {
        ok: false,
        code: 'INVALID_TIMESTAMP',
        message: 'Transport must return authoritative serverNowMs',
      };
    }
    const synced: Gm25QueuedSyncItem = Object.freeze({
      ...item,
      status: 'SYNCED',
      attemptCount: item.attemptCount + 1,
      nextRetryAtMs: null,
      syncedAtServerMs: outcome.serverNowMs,
      lastErrorCode: null,
    });
    await storage.putItem(synced);
    return { ok: true, value: synced };
  }

  const backoffRes = computeReconnectBackoffMs(item.attemptCount, options.backoff);
  const delayMs = backoffRes.ok ? backoffRes.value : GM25_DEFAULT_MAX_BACKOFF_MS;
  const retryAtMs = isValidEpochMs(outcome.serverNowMs)
    ? outcome.serverNowMs + delayMs
    : options.serverNowMs + delayMs;

  const updated: Gm25QueuedSyncItem = Object.freeze({
    ...item,
    status: outcome.retryable === false ? 'REJECTED_EXPIRED' : 'BACKOFF_RETRY',
    attemptCount: item.attemptCount + 1,
    nextRetryAtMs: outcome.retryable === false ? null : retryAtMs,
    lastErrorCode: outcome.errorCode ?? 'TRANSPORT_FAILED',
  });
  await storage.putItem(updated);
  return {
    ok: false,
    code: outcome.errorCode ?? 'TRANSPORT_FAILED',
    message: outcome.message ?? 'Reconnect sync transport failed',
  };
}
