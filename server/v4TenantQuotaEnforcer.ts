/**
 * AtithiOps V4 — Zero-Dependency Tenant-Scoped Resource Quota & Burst Enforcer
 *
 * Security & Correctness Invariants:
 *   1. Enforces per-tenant quotas across:
 *      - `maxBookingsPerDay`   (`bookingsPerDay`, default 24h window)
 *      - `maxWorkersPerTenant` (`workersPerTenant`, active capacity or optional window)
 *      - `maxExportsPerHour`   (`exportsPerHour`, default 1h window)
 *      - `maxWebhooksPerTenant`(`webhooksPerTenant`, default 60s window + optional burst)
 *   2. Deterministic rolling and UTC-aligned fixed bucket windows driven by an injectable
 *      clock (`now?: () => number` or explicit `nowMs`) for repeatable tests and zero drift.
 *   3. Atomic two-phase `reserve() -> commit() | rollback()` + `withQuota()` wrapper so
 *      failed downstream operations never leak primary or burst quota capacity.
 *   4. Fail-closed enforcement:
 *      - Quota / burst exhaustion -> `429 QUOTA_EXCEEDED` with integer `retryAfterSec >= 1`.
 *      - Invalid/negative/zero/NaN/fractional quantities, bad timestamps, or invalid
 *        tenant/resource inputs -> `400`.
 *      - Cross-tenant ID mismatches or unauthorized tenant access -> `403`.
 *      - Invalid reservation state transitions -> `409`.
 *   5. Zero external dependencies (standard `node:crypto` UUID only).
 */

import crypto from 'node:crypto';

export type QuotaResource =
  | 'bookingsPerDay'
  | 'workersPerTenant'
  | 'exportsPerHour'
  | 'webhooksPerTenant';

export type QuotaWindowMode = 'rolling' | 'bucket';

export type QuotaReservationStatus = 'RESERVED' | 'COMMITTED' | 'ROLLED_BACK' | 'EXPIRED';

export interface TenantQuotaLimits {
  readonly maxBookingsPerDay: number;
  readonly maxWorkersPerTenant: number;
  readonly maxExportsPerHour: number;
  readonly maxWebhooksPerTenant: number;
}

export interface BurstQuotaRule {
  readonly maxBurst: number;
  readonly windowMs: number;
}

export interface QuotaResourceWindowConfig {
  readonly windowMs: number | null; // null = capacity-based (explicit release or lease expiry)
  readonly mode?: QuotaWindowMode;
}

export interface TenantQuotaEnforcerConfig {
  readonly defaultLimits: TenantQuotaLimits;
  readonly tenantLimits?: Readonly<Record<string, Partial<TenantQuotaLimits>>>;
  readonly allowedTenants?: readonly string[];
  readonly windowMode?: QuotaWindowMode;
  readonly windows?: Partial<Record<QuotaResource, QuotaResourceWindowConfig>>;
  readonly burst?: Partial<Record<QuotaResource, BurstQuotaRule>>;
  readonly reservationLeaseMs?: number;
  readonly capacityRetryAfterSec?: number;
  readonly now?: () => number;
}

export interface ReserveQuotaInput {
  readonly tenantId: string;
  readonly resource: QuotaResource;
  readonly quantity?: number;
  readonly expectedTenantId?: string;
  readonly actorTenantId?: string;
  readonly nowMs?: number;
  readonly leaseMs?: number;
}

export interface QuotaHttpErrorBody {
  readonly ok: false;
  readonly status: number;
  readonly code: string;
  readonly message: string;
  readonly retryable: boolean;
  readonly retryAfterSec?: number;
  readonly resource?: QuotaResource;
  readonly limit?: number;
  readonly used?: number;
  readonly requested?: number;
  readonly remaining?: number;
}

export interface QuotaExceededPayload {
  readonly ok: false;
  readonly status: 429;
  readonly code: 'QUOTA_EXCEEDED';
  readonly message: string;
  readonly retryable: true;
  readonly retryAfterSec: number;
  readonly resource: QuotaResource;
  readonly tenantId: string;
  readonly limit: number;
  readonly used: number;
  readonly requested: number;
  readonly remaining: number;
  readonly resetAtMs: number;
  readonly burstExceeded: boolean;
}

export interface QuotaReservationHandle {
  readonly id: string;
  readonly tenantId: string;
  readonly resource: QuotaResource;
  readonly quantity: number;
  readonly reservedAtMs: number;
  readonly leaseExpiresAtMs: number;
  readonly windowExpiresAtMs: number | null;
  getStatus: (nowMs?: number) => QuotaReservationStatus;
  commit: (expectedTenantId?: string, nowMs?: number) => QuotaCommitResult;
  rollback: (expectedTenantId?: string) => QuotaRollbackResult;
}

export type TryReserveQuotaResult =
  | {
      readonly ok: true;
      readonly status: 200;
      readonly reservation: QuotaReservationHandle;
      readonly resource: QuotaResource;
      readonly limit: number;
      readonly used: number;
      readonly remaining: number;
    }
  | QuotaExceededPayload;

export interface QuotaCommitResult {
  readonly ok: true;
  readonly reservationId: string;
  readonly tenantId: string;
  readonly resource: QuotaResource;
  readonly quantity: number;
  readonly status: 'COMMITTED';
  readonly idempotent: boolean;
}

export interface QuotaRollbackResult {
  readonly ok: true;
  readonly reservationId: string;
  readonly tenantId: string;
  readonly resource: QuotaResource;
  readonly quantity: number;
  readonly status: 'ROLLED_BACK';
  readonly idempotent: boolean;
}

export interface QuotaResourceSnapshot {
  readonly resource: QuotaResource;
  readonly limit: number;
  readonly committed: number;
  readonly reserved: number;
  readonly used: number;
  readonly remaining: number;
  readonly windowMs: number | null;
  readonly mode: QuotaWindowMode | 'capacity';
  readonly burst?: {
    readonly maxBurst: number;
    readonly windowMs: number;
    readonly used: number;
    readonly remaining: number;
  };
}

export type TenantQuotaSnapshot = {
  readonly tenantId: string;
  readonly capturedAtMs: number;
  readonly resources: Readonly<Record<QuotaResource, QuotaResourceSnapshot>>;
};

export const DEFAULT_BOOKING_WINDOW_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_EXPORT_WINDOW_MS = 60 * 60 * 1000;
export const DEFAULT_WEBHOOK_WINDOW_MS = 60 * 1000;
export const DEFAULT_RESERVATION_LEASE_MS = 30 * 1000;
export const DEFAULT_CAPACITY_RETRY_AFTER_SEC = 60;

const VALID_TENANT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const FORBIDDEN_TENANT_TOKENS = new Set([
  'all',
  'global',
  'any',
  'wildcard',
  'null',
  'undefined',
  '*',
]);

const QUOTA_RESOURCES: readonly QuotaResource[] = [
  'bookingsPerDay',
  'workersPerTenant',
  'exportsPerHour',
  'webhooksPerTenant',
];

const QUOTA_RESOURCE_SET = new Set<string>(QUOTA_RESOURCES);

export class QuotaEnforcerError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryable: boolean;

  constructor(status: number, code: string, message: string, retryable = false) {
    super(message);
    this.name = 'QuotaEnforcerError';
    this.status = status;
    this.code = code;
    this.retryable = retryable;
  }

  toJSON(): QuotaHttpErrorBody {
    return {
      ok: false,
      status: this.status,
      code: this.code,
      message: this.message,
      retryable: this.retryable,
    };
  }
}

export class QuotaInputError extends QuotaEnforcerError {
  constructor(code: string, message: string) {
    super(400, code, message, false);
    this.name = 'QuotaInputError';
  }
}

export class CrossTenantQuotaError extends QuotaEnforcerError {
  constructor(message = 'Cross-tenant quota access is forbidden') {
    super(403, 'CROSS_TENANT_FORBIDDEN', message, false);
    this.name = 'CrossTenantQuotaError';
  }
}

export class QuotaReservationConflictError extends QuotaEnforcerError {
  constructor(code: 'RESERVATION_NOT_FOUND' | 'RESERVATION_STATE_CONFLICT', message: string) {
    super(409, code, message, false);
    this.name = 'QuotaReservationConflictError';
  }
}

export class QuotaExceededError extends QuotaEnforcerError {
  readonly retryAfterSec: number;
  readonly resource: QuotaResource;
  readonly tenantId: string;
  readonly limit: number;
  readonly used: number;
  readonly requested: number;
  readonly remaining: number;
  readonly resetAtMs: number;
  readonly burstExceeded: boolean;

  constructor(payload: QuotaExceededPayload) {
    super(429, 'QUOTA_EXCEEDED', payload.message, true);
    this.name = 'QuotaExceededError';
    this.retryAfterSec = payload.retryAfterSec;
    this.resource = payload.resource;
    this.tenantId = payload.tenantId;
    this.limit = payload.limit;
    this.used = payload.used;
    this.requested = payload.requested;
    this.remaining = payload.remaining;
    this.resetAtMs = payload.resetAtMs;
    this.burstExceeded = payload.burstExceeded;
  }

  override toJSON(): QuotaHttpErrorBody & { readonly retryAfterSec: number } {
    return {
      ok: false,
      status: 429,
      code: 'QUOTA_EXCEEDED',
      message: this.message,
      retryable: true,
      retryAfterSec: this.retryAfterSec,
      resource: this.resource,
      limit: this.limit,
      used: this.used,
      requested: this.requested,
      remaining: this.remaining,
    };
  }
}

interface PrimaryLedgerEntry {
  readonly id: string;
  readonly amount: number;
  readonly atMs: number;
  readonly bucketStartMs: number | null;
  readonly windowExpiresAtMs: number | null;
  status: 'RESERVED' | 'COMMITTED';
  leaseExpiresAtMs: number;
}

interface BurstLedgerEntry {
  readonly id: string;
  readonly amount: number;
  readonly atMs: number;
  readonly expiresAtMs: number;
  status: 'RESERVED' | 'COMMITTED';
  leaseExpiresAtMs: number;
}

interface ReservationRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly resource: QuotaResource;
  readonly quantity: number;
  readonly reservedAtMs: number;
  readonly leaseExpiresAtMs: number;
  readonly windowExpiresAtMs: number | null;
  status: QuotaReservationStatus;
}

interface TenantResourceState {
  primaryEntries: PrimaryLedgerEntry[];
  burstEntries: BurstLedgerEntry[];
}

function assertSafeNonNegativeInt(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value) || value < 0) {
    throw new QuotaInputError('INVALID_QUOTA_CONFIG', `${field} must be a finite integer >= 0`);
  }
  return value;
}

function assertPositiveInt(value: unknown, field: string, code = 'INVALID_QUANTITY'): number {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    !Number.isSafeInteger(value) ||
    value <= 0
  ) {
    throw new QuotaInputError(code, `${field} must be a finite positive safe integer`);
  }
  return value;
}

function assertValidTimestamp(value: unknown, field = 'nowMs'): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new QuotaInputError('INVALID_TIMESTAMP', `${field} must be a finite non-negative number`);
  }
  return value;
}

export function assertValidTenantId(tenantId: unknown, field = 'tenantId'): string {
  if (typeof tenantId !== 'string') {
    throw new QuotaInputError('INVALID_TENANT_ID', `${field} must be a non-empty string`);
  }
  const trimmed = tenantId.trim();
  if (trimmed !== tenantId || trimmed.length === 0) {
    throw new QuotaInputError('INVALID_TENANT_ID', `${field} must not be blank or padded`);
  }
  if (trimmed.includes('..') || FORBIDDEN_TENANT_TOKENS.has(trimmed.toLowerCase())) {
    throw new QuotaInputError('INVALID_TENANT_ID', `${field} contains forbidden wildcard or traversal token`);
  }
  if (!VALID_TENANT_ID_RE.test(trimmed)) {
    throw new QuotaInputError('INVALID_TENANT_ID', `${field} contains invalid characters`);
  }
  return trimmed;
}

function assertValidResource(resource: unknown): QuotaResource {
  if (typeof resource !== 'string' || !QUOTA_RESOURCE_SET.has(resource)) {
    throw new QuotaInputError('INVALID_QUOTA_RESOURCE', `Unknown quota resource: ${String(resource)}`);
  }
  return resource as QuotaResource;
}

function validateLimitsObject(limits: TenantQuotaLimits, label: string): TenantQuotaLimits {
  if (!limits || typeof limits !== 'object') {
    throw new QuotaInputError('INVALID_QUOTA_CONFIG', `${label} must be an object`);
  }
  return {
    maxBookingsPerDay: assertSafeNonNegativeInt(limits.maxBookingsPerDay, `${label}.maxBookingsPerDay`),
    maxWorkersPerTenant: assertSafeNonNegativeInt(limits.maxWorkersPerTenant, `${label}.maxWorkersPerTenant`),
    maxExportsPerHour: assertSafeNonNegativeInt(limits.maxExportsPerHour, `${label}.maxExportsPerHour`),
    maxWebhooksPerTenant: assertSafeNonNegativeInt(limits.maxWebhooksPerTenant, `${label}.maxWebhooksPerTenant`),
  };
}

function limitForResource(limits: TenantQuotaLimits, resource: QuotaResource): number {
  switch (resource) {
    case 'bookingsPerDay':
      return limits.maxBookingsPerDay;
    case 'workersPerTenant':
      return limits.maxWorkersPerTenant;
    case 'exportsPerHour':
      return limits.maxExportsPerHour;
    case 'webhooksPerTenant':
      return limits.maxWebhooksPerTenant;
  }
}

export class TenantQuotaEnforcer {
  private readonly defaultLimits: TenantQuotaLimits;
  private readonly tenantLimits = new Map<string, TenantQuotaLimits>();
  private readonly allowedTenants: ReadonlySet<string> | null;
  private readonly windowConfigs: Readonly<Record<QuotaResource, { windowMs: number | null; mode: QuotaWindowMode }>>;
  private readonly burstRules: Readonly<Partial<Record<QuotaResource, BurstQuotaRule>>>;
  private readonly reservationLeaseMs: number;
  private readonly capacityRetryAfterSec: number;
  private readonly clock: () => number;

  private readonly stateByTenant = new Map<string, Map<QuotaResource, TenantResourceState>>();
  private readonly reservations = new Map<string, ReservationRecord>();

  constructor(config: TenantQuotaEnforcerConfig) {
    if (!config || typeof config !== 'object') {
      throw new QuotaInputError('INVALID_QUOTA_CONFIG', 'Enforcer config must be an object');
    }
    this.defaultLimits = validateLimitsObject(config.defaultLimits, 'defaultLimits');

    const defaultMode: QuotaWindowMode = config.windowMode ?? 'rolling';
    if (defaultMode !== 'rolling' && defaultMode !== 'bucket') {
      throw new QuotaInputError('INVALID_QUOTA_CONFIG', 'windowMode must be "rolling" or "bucket"');
    }

    const resolveWindow = (
      resource: QuotaResource,
      fallbackWindowMs: number | null
    ): { windowMs: number | null; mode: QuotaWindowMode } => {
      const override = config.windows?.[resource];
      const windowMs = override === undefined ? fallbackWindowMs : override.windowMs;
      const mode = override?.mode ?? defaultMode;
      if (mode !== 'rolling' && mode !== 'bucket') {
        throw new QuotaInputError('INVALID_QUOTA_CONFIG', `windows.${resource}.mode must be "rolling" or "bucket"`);
      }
      if (windowMs !== null) {
        assertPositiveInt(windowMs, `windows.${resource}.windowMs`, 'INVALID_QUOTA_CONFIG');
      }
      return { windowMs, mode };
    };

    this.windowConfigs = {
      bookingsPerDay: resolveWindow('bookingsPerDay', DEFAULT_BOOKING_WINDOW_MS),
      workersPerTenant: resolveWindow('workersPerTenant', null),
      exportsPerHour: resolveWindow('exportsPerHour', DEFAULT_EXPORT_WINDOW_MS),
      webhooksPerTenant: resolveWindow('webhooksPerTenant', DEFAULT_WEBHOOK_WINDOW_MS),
    };

    const validatedBurst: Partial<Record<QuotaResource, BurstQuotaRule>> = {};
    if (config.burst) {
      for (const res of QUOTA_RESOURCES) {
        const rule = config.burst[res];
        if (rule !== undefined) {
          validatedBurst[res] = {
            maxBurst: assertSafeNonNegativeInt(rule.maxBurst, `burst.${res}.maxBurst`),
            windowMs: assertPositiveInt(rule.windowMs, `burst.${res}.windowMs`, 'INVALID_QUOTA_CONFIG'),
          };
        }
      }
    }
    this.burstRules = validatedBurst;

    this.reservationLeaseMs =
      config.reservationLeaseMs === undefined
        ? DEFAULT_RESERVATION_LEASE_MS
        : assertPositiveInt(config.reservationLeaseMs, 'reservationLeaseMs', 'INVALID_QUOTA_CONFIG');

    this.capacityRetryAfterSec =
      config.capacityRetryAfterSec === undefined
        ? DEFAULT_CAPACITY_RETRY_AFTER_SEC
        : assertPositiveInt(config.capacityRetryAfterSec, 'capacityRetryAfterSec', 'INVALID_QUOTA_CONFIG');

    this.clock = config.now ?? (() => Date.now());

    if (config.allowedTenants) {
      const set = new Set<string>();
      for (const t of config.allowedTenants) {
        set.add(assertValidTenantId(t, 'allowedTenants[]'));
      }
      this.allowedTenants = set;
    } else {
      this.allowedTenants = null;
    }

    if (config.tenantLimits) {
      for (const [rawTenantId, partial] of Object.entries(config.tenantLimits)) {
        const tid = assertValidTenantId(rawTenantId, 'tenantLimits key');
        const merged = validateLimitsObject(
          { ...this.defaultLimits, ...partial },
          `tenantLimits[${tid}]`
        );
        this.tenantLimits.set(tid, merged);
      }
    }
  }

  private assertTenantAuthorized(
    tenantIdInput: unknown,
    expectedTenantId?: unknown,
    actorTenantId?: unknown
  ): string {
    const tenantId = assertValidTenantId(tenantIdInput, 'tenantId');
    if (expectedTenantId !== undefined) {
      const expected = assertValidTenantId(expectedTenantId, 'expectedTenantId');
      if (expected !== tenantId) {
        throw new CrossTenantQuotaError(
          `Tenant scope mismatch: requested=${tenantId}, expected=${expected}`
        );
      }
    }
    if (actorTenantId !== undefined) {
      const actor = assertValidTenantId(actorTenantId, 'actorTenantId');
      if (actor !== tenantId) {
        throw new CrossTenantQuotaError(
          `Cross-tenant actor mismatch: target=${tenantId}, actor=${actor}`
        );
      }
    }
    if (this.allowedTenants !== null && !this.allowedTenants.has(tenantId)) {
      throw new CrossTenantQuotaError(`Tenant ${tenantId} is not in allowedTenants`);
    }
    return tenantId;
  }

  private getLimitsForTenant(tenantId: string): TenantQuotaLimits {
    return this.tenantLimits.get(tenantId) ?? this.defaultLimits;
  }

  private getOrCreateResourceState(tenantId: string, resource: QuotaResource): TenantResourceState {
    let byResource = this.stateByTenant.get(tenantId);
    if (!byResource) {
      byResource = new Map<QuotaResource, TenantResourceState>();
      this.stateByTenant.set(tenantId, byResource);
    }
    let state = byResource.get(resource);
    if (!state) {
      state = { primaryEntries: [], burstEntries: [] };
      byResource.set(resource, state);
    }
    return state;
  }

  private pruneState(tenantId: string, resource: QuotaResource, nowMs: number): TenantResourceState {
    const state = this.getOrCreateResourceState(tenantId, resource);
    const winCfg = this.windowConfigs[resource];
    const currentBucketStart =
      winCfg.windowMs !== null && winCfg.mode === 'bucket'
        ? Math.floor(nowMs / winCfg.windowMs) * winCfg.windowMs
        : null;

    state.primaryEntries = state.primaryEntries.filter((entry) => {
      if (entry.status === 'RESERVED' && nowMs >= entry.leaseExpiresAtMs) {
        const rec = this.reservations.get(entry.id);
        if (rec && rec.status === 'RESERVED') {
          rec.status = 'EXPIRED';
        }
        return false;
      }
      if (winCfg.windowMs !== null) {
        if (winCfg.mode === 'bucket') {
          if (entry.bucketStartMs !== currentBucketStart) {
            return false;
          }
        } else if (entry.windowExpiresAtMs !== null && nowMs >= entry.windowExpiresAtMs) {
          return false;
        }
      }
      return true;
    });

    state.burstEntries = state.burstEntries.filter((entry) => {
      if (entry.status === 'RESERVED' && nowMs >= entry.leaseExpiresAtMs) {
        const rec = this.reservations.get(entry.id);
        if (rec && rec.status === 'RESERVED') {
          rec.status = 'EXPIRED';
        }
        return false;
      }
      return nowMs < entry.expiresAtMs;
    });

    return state;
  }

  private computePrimaryRetry(
    entries: readonly PrimaryLedgerEntry[],
    used: number,
    requested: number,
    limit: number,
    nowMs: number,
    windowMs: number | null,
    mode: QuotaWindowMode
  ): { retryAfterSec: number; resetAtMs: number } {
    if (windowMs !== null && mode === 'bucket') {
      const resetAtMs = (Math.floor(nowMs / windowMs) + 1) * windowMs;
      const waitMs = Math.max(1, resetAtMs - nowMs);
      return {
        retryAfterSec: Math.max(1, Math.ceil(waitMs / 1000)),
        resetAtMs,
      };
    }

    const needed = used + requested - limit;
    if (requested > limit || limit === 0) {
      const fallbackWindowMs = windowMs ?? this.capacityRetryAfterSec * 1000;
      return {
        retryAfterSec: Math.max(1, Math.ceil(fallbackWindowMs / 1000)),
        resetAtMs: nowMs + fallbackWindowMs,
      };
    }

    const releases = entries
      .map((entry) => {
        const releaseAt =
          entry.status === 'RESERVED'
            ? entry.windowExpiresAtMs !== null
              ? Math.min(entry.leaseExpiresAtMs, entry.windowExpiresAtMs)
              : entry.leaseExpiresAtMs
            : entry.windowExpiresAtMs;
        return { amount: entry.amount, releaseAt };
      })
      .filter((x): x is { amount: number; releaseAt: number } => x.releaseAt !== null)
      .sort((a, b) => a.releaseAt - b.releaseAt);

    let freed = 0;
    for (const item of releases) {
      freed += item.amount;
      if (freed >= needed) {
        const waitMs = Math.max(1, item.releaseAt - nowMs);
        return {
          retryAfterSec: Math.max(1, Math.ceil(waitMs / 1000)),
          resetAtMs: item.releaseAt,
        };
      }
    }

    const waitMs = this.capacityRetryAfterSec * 1000;
    return {
      retryAfterSec: Math.max(1, this.capacityRetryAfterSec),
      resetAtMs: nowMs + waitMs,
    };
  }

  private computeBurstRetry(
    entries: readonly BurstLedgerEntry[],
    used: number,
    requested: number,
    rule: BurstQuotaRule,
    nowMs: number
  ): { retryAfterSec: number; resetAtMs: number } {
    if (requested > rule.maxBurst || rule.maxBurst === 0) {
      return {
        retryAfterSec: Math.max(1, Math.ceil(rule.windowMs / 1000)),
        resetAtMs: nowMs + rule.windowMs,
      };
    }
    const needed = used + requested - rule.maxBurst;
    const releases = entries
      .map((entry) => ({
        amount: entry.amount,
        releaseAt:
          entry.status === 'RESERVED'
            ? Math.min(entry.leaseExpiresAtMs, entry.expiresAtMs)
            : entry.expiresAtMs,
      }))
      .sort((a, b) => a.releaseAt - b.releaseAt);

    let freed = 0;
    for (const item of releases) {
      freed += item.amount;
      if (freed >= needed) {
        const waitMs = Math.max(1, item.releaseAt - nowMs);
        return {
          retryAfterSec: Math.max(1, Math.ceil(waitMs / 1000)),
          resetAtMs: item.releaseAt,
        };
      }
    }
    return {
      retryAfterSec: Math.max(1, Math.ceil(rule.windowMs / 1000)),
      resetAtMs: nowMs + rule.windowMs,
    };
  }

  tryReserve(input: ReserveQuotaInput): TryReserveQuotaResult {
    const tenantId = this.assertTenantAuthorized(
      input.tenantId,
      input.expectedTenantId,
      input.actorTenantId
    );
    const resource = assertValidResource(input.resource);
    const quantity = assertPositiveInt(input.quantity ?? 1, 'quantity');
    const nowMs = assertValidTimestamp(input.nowMs ?? this.clock(), 'nowMs');
    const leaseMs =
      input.leaseMs === undefined
        ? this.reservationLeaseMs
        : assertPositiveInt(input.leaseMs, 'leaseMs', 'INVALID_QUANTITY');

    const limits = this.getLimitsForTenant(tenantId);
    const limit = limitForResource(limits, resource);
    const winCfg = this.windowConfigs[resource];
    const burstRule = this.burstRules[resource];

    const state = this.pruneState(tenantId, resource, nowMs);
    const used = state.primaryEntries.reduce((sum, e) => sum + e.amount, 0);
    const primaryDenied = used + quantity > limit;

    const burstUsed = state.burstEntries.reduce((sum, e) => sum + e.amount, 0);
    const burstDenied = burstRule !== undefined && burstUsed + quantity > burstRule.maxBurst;

    if (primaryDenied || burstDenied) {
      const primaryRetry = primaryDenied
        ? this.computePrimaryRetry(
            state.primaryEntries,
            used,
            quantity,
            limit,
            nowMs,
            winCfg.windowMs,
            winCfg.mode
          )
        : null;
      const burstRetry =
        burstDenied && burstRule
          ? this.computeBurstRetry(state.burstEntries, burstUsed, quantity, burstRule, nowMs)
          : null;

      const retryAfterSec = Math.max(
        1,
        primaryRetry?.retryAfterSec ?? 0,
        burstRetry?.retryAfterSec ?? 0
      );
      const resetAtMs = Math.max(
        nowMs + 1000,
        primaryRetry?.resetAtMs ?? 0,
        burstRetry?.resetAtMs ?? 0
      );

      const effectiveLimit = burstDenied && !primaryDenied && burstRule ? burstRule.maxBurst : limit;
      const effectiveUsed = burstDenied && !primaryDenied ? burstUsed : used;

      return {
        ok: false,
        status: 429,
        code: 'QUOTA_EXCEEDED',
        message: burstDenied && !primaryDenied
          ? `Burst quota exceeded for ${resource} (${burstUsed}+${quantity} > ${burstRule?.maxBurst})`
          : `Tenant quota exceeded for ${resource} (${used}+${quantity} > ${limit})`,
        retryable: true,
        retryAfterSec,
        resource,
        tenantId,
        limit: effectiveLimit,
        used: effectiveUsed,
        requested: quantity,
        remaining: Math.max(0, effectiveLimit - effectiveUsed),
        resetAtMs,
        burstExceeded: burstDenied,
      };
    }

    const reservationId = crypto.randomUUID();
    const leaseExpiresAtMs = nowMs + leaseMs;
    const bucketStartMs =
      winCfg.windowMs !== null && winCfg.mode === 'bucket'
        ? Math.floor(nowMs / winCfg.windowMs) * winCfg.windowMs
        : null;
    const windowExpiresAtMs =
      winCfg.windowMs === null
        ? null
        : winCfg.mode === 'bucket' && bucketStartMs !== null
          ? bucketStartMs + winCfg.windowMs
          : nowMs + winCfg.windowMs;

    state.primaryEntries.push({
      id: reservationId,
      amount: quantity,
      atMs: nowMs,
      bucketStartMs,
      windowExpiresAtMs,
      status: 'RESERVED',
      leaseExpiresAtMs,
    });

    if (burstRule !== undefined) {
      state.burstEntries.push({
        id: reservationId,
        amount: quantity,
        atMs: nowMs,
        expiresAtMs: nowMs + burstRule.windowMs,
        status: 'RESERVED',
        leaseExpiresAtMs,
      });
    }

    const record: ReservationRecord = {
      id: reservationId,
      tenantId,
      resource,
      quantity,
      reservedAtMs: nowMs,
      leaseExpiresAtMs,
      windowExpiresAtMs,
      status: 'RESERVED',
    };
    this.reservations.set(reservationId, record);

    const handle: QuotaReservationHandle = {
      id: reservationId,
      tenantId,
      resource,
      quantity,
      reservedAtMs: nowMs,
      leaseExpiresAtMs,
      windowExpiresAtMs,
      getStatus: (checkNowMs?: number) => {
        const ts = assertValidTimestamp(checkNowMs ?? this.clock(), 'nowMs');
        this.pruneState(tenantId, resource, ts);
        return record.status;
      },
      commit: (expectedTenantId?: string, commitNowMs?: number) =>
        this.commit(reservationId, expectedTenantId ?? tenantId, commitNowMs),
      rollback: (expectedTenantId?: string) =>
        this.rollback(reservationId, expectedTenantId ?? tenantId),
    };

    const newUsed = used + quantity;
    return {
      ok: true,
      status: 200,
      reservation: handle,
      resource,
      limit,
      used: newUsed,
      remaining: Math.max(0, limit - newUsed),
    };
  }

  reserve(input: ReserveQuotaInput): QuotaReservationHandle {
    const result = this.tryReserve(input);
    if (!result.ok) {
      throw new QuotaExceededError(result);
    }
    return result.reservation;
  }

  commit(reservationId: string, tenantId: string, nowMs?: number): QuotaCommitResult {
    const safeTenant = this.assertTenantAuthorized(tenantId);
    const rec = this.reservations.get(reservationId);
    if (!rec) {
      throw new QuotaReservationConflictError(
        'RESERVATION_NOT_FOUND',
        `Reservation ${reservationId} does not exist`
      );
    }
    if (rec.tenantId !== safeTenant) {
      throw new CrossTenantQuotaError('Cannot commit quota reservation belonging to another tenant');
    }

    const checkMs = assertValidTimestamp(nowMs ?? this.clock(), 'nowMs');
    const state = this.pruneState(rec.tenantId, rec.resource, checkMs);

    if (rec.status === 'COMMITTED') {
      return {
        ok: true,
        reservationId: rec.id,
        tenantId: rec.tenantId,
        resource: rec.resource,
        quantity: rec.quantity,
        status: 'COMMITTED',
        idempotent: true,
      };
    }

    if (rec.status !== 'RESERVED') {
      throw new QuotaReservationConflictError(
        'RESERVATION_STATE_CONFLICT',
        `Cannot commit reservation in ${rec.status} state`
      );
    }

    const primaryEntry = state.primaryEntries.find((e) => e.id === rec.id);
    if (!primaryEntry) {
      rec.status = 'EXPIRED';
      throw new QuotaReservationConflictError(
        'RESERVATION_STATE_CONFLICT',
        'Reservation expired before commit'
      );
    }

    primaryEntry.status = 'COMMITTED';
    const burstEntry = state.burstEntries.find((e) => e.id === rec.id);
    if (burstEntry) {
      burstEntry.status = 'COMMITTED';
    }
    rec.status = 'COMMITTED';

    return {
      ok: true,
      reservationId: rec.id,
      tenantId: rec.tenantId,
      resource: rec.resource,
      quantity: rec.quantity,
      status: 'COMMITTED',
      idempotent: false,
    };
  }

  rollback(reservationId: string, tenantId: string): QuotaRollbackResult {
    const safeTenant = this.assertTenantAuthorized(tenantId);
    const rec = this.reservations.get(reservationId);
    if (!rec) {
      throw new QuotaReservationConflictError(
        'RESERVATION_NOT_FOUND',
        `Reservation ${reservationId} does not exist`
      );
    }
    if (rec.tenantId !== safeTenant) {
      throw new CrossTenantQuotaError('Cannot rollback quota reservation belonging to another tenant');
    }

    if (rec.status === 'ROLLED_BACK') {
      return {
        ok: true,
        reservationId: rec.id,
        tenantId: rec.tenantId,
        resource: rec.resource,
        quantity: rec.quantity,
        status: 'ROLLED_BACK',
        idempotent: true,
      };
    }

    if (rec.status === 'COMMITTED') {
      throw new QuotaReservationConflictError(
        'RESERVATION_STATE_CONFLICT',
        'Cannot rollback an already COMMITTED quota reservation'
      );
    }

    const state = this.getOrCreateResourceState(rec.tenantId, rec.resource);
    state.primaryEntries = state.primaryEntries.filter((e) => e.id !== rec.id);
    state.burstEntries = state.burstEntries.filter((e) => e.id !== rec.id);
    rec.status = 'ROLLED_BACK';

    return {
      ok: true,
      reservationId: rec.id,
      tenantId: rec.tenantId,
      resource: rec.resource,
      quantity: rec.quantity,
      status: 'ROLLED_BACK',
      idempotent: false,
    };
  }

  releaseCapacity(tenantId: string, resource: QuotaResource, quantity = 1): number {
    const safeTenant = this.assertTenantAuthorized(tenantId);
    const safeResource = assertValidResource(resource);
    const qty = assertPositiveInt(quantity, 'quantity');
    if (this.windowConfigs[safeResource].windowMs !== null) {
      throw new QuotaInputError(
        'INVALID_QUOTA_RESOURCE',
        `releaseCapacity only applies to capacity-based resources (not windowed ${safeResource})`
      );
    }

    const state = this.getOrCreateResourceState(safeTenant, safeResource);
    const committedTotal = state.primaryEntries
      .filter((e) => e.status === 'COMMITTED')
      .reduce((sum, e) => sum + e.amount, 0);

    if (qty > committedTotal) {
      throw new QuotaInputError(
        'INVALID_QUANTITY',
        `Cannot release ${qty} ${safeResource} when only ${committedTotal} committed`
      );
    }

    let remainingToRelease = qty;
    const nextEntries: PrimaryLedgerEntry[] = [];
    for (const entry of state.primaryEntries) {
      if (entry.status !== 'COMMITTED' || remainingToRelease === 0) {
        nextEntries.push(entry);
        continue;
      }
      if (entry.amount <= remainingToRelease) {
        remainingToRelease -= entry.amount;
      } else {
        nextEntries.push({
          ...entry,
          amount: entry.amount - remainingToRelease,
        });
        remainingToRelease = 0;
      }
    }
    state.primaryEntries = nextEntries;
    return committedTotal - qty;
  }

  async withQuota<T>(
    input: ReserveQuotaInput,
    operation: (reservation: QuotaReservationHandle) => Promise<T> | T
  ): Promise<T> {
    const reservation = this.reserve(input);
    try {
      const result = await operation(reservation);
      reservation.commit(input.expectedTenantId ?? reservation.tenantId);
      return result;
    } catch (err) {
      if (reservation.getStatus() === 'RESERVED') {
        reservation.rollback(input.expectedTenantId ?? reservation.tenantId);
      }
      throw err;
    }
  }

  getSnapshot(
    tenantIdInput: string,
    options?: { readonly expectedTenantId?: string; readonly nowMs?: number }
  ): TenantQuotaSnapshot {
    const tenantId = this.assertTenantAuthorized(tenantIdInput, options?.expectedTenantId);
    const nowMs = assertValidTimestamp(options?.nowMs ?? this.clock(), 'nowMs');
    const limits = this.getLimitsForTenant(tenantId);

    const buildResourceSnapshot = (resource: QuotaResource): QuotaResourceSnapshot => {
      const state = this.pruneState(tenantId, resource, nowMs);
      const limit = limitForResource(limits, resource);
      let committed = 0;
      let reserved = 0;
      for (const e of state.primaryEntries) {
        if (e.status === 'COMMITTED') committed += e.amount;
        else reserved += e.amount;
      }
      const used = committed + reserved;
      const winCfg = this.windowConfigs[resource];
      const burstRule = this.burstRules[resource];
      const burstUsed = state.burstEntries.reduce((sum, e) => sum + e.amount, 0);

      return {
        resource,
        limit,
        committed,
        reserved,
        used,
        remaining: Math.max(0, limit - used),
        windowMs: winCfg.windowMs,
        mode: winCfg.windowMs === null ? 'capacity' : winCfg.mode,
        ...(burstRule
          ? {
              burst: {
                maxBurst: burstRule.maxBurst,
                windowMs: burstRule.windowMs,
                used: burstUsed,
                remaining: Math.max(0, burstRule.maxBurst - burstUsed),
              },
            }
          : {}),
      };
    };

    return {
      tenantId,
      capturedAtMs: nowMs,
      resources: {
        bookingsPerDay: buildResourceSnapshot('bookingsPerDay'),
        workersPerTenant: buildResourceSnapshot('workersPerTenant'),
        exportsPerHour: buildResourceSnapshot('exportsPerHour'),
        webhooksPerTenant: buildResourceSnapshot('webhooksPerTenant'),
      },
    };
  }
}

export function createTenantQuotaEnforcer(config: TenantQuotaEnforcerConfig): TenantQuotaEnforcer {
  return new TenantQuotaEnforcer(config);
}
