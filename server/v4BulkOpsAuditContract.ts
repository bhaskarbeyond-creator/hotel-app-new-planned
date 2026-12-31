/**
 * AtithiOps Pack W44 — Bounded Bulk-Action & Tamper-Evident Audit-Trail Contract
 *
 * Guarantees safe administrative bulk operations:
 *   1. `MAX_BULK_BATCH_SIZE = 100` strict batch bound (rejects empty `0` or `> 100` batches).
 *   2. Mandatory `ADMIN` role + explicit non-empty `reasonCode` (`<= 200` chars).
 *   3. Zero raw PII (`+91`/10-digit phones, Aadhaar, PAN, emails, GPS lat/lng) accepted or emitted
 *      inside reason codes, action notes, or persisted audit-trail entries.
 *   4. Explicit per-item success/failure map (`results` + `resultMap`) — partial failures NEVER
 *      collapse into silent success (`ok: failedCount === 0`, `partialFailure` surfaced clearly).
 *   5. Immutable frozen SHA-256 tamper-evident audit entry per batch + `verifyBatchAuditEntry(entry)`.
 */

import crypto from 'node:crypto';

export const MAX_BULK_BATCH_SIZE = 100;
export const MAX_REASON_CODE_LENGTH = 200;

export class BulkOpsContractError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'BulkOpsContractError';
    this.status = status;
    this.code = code;
  }
}

const PII_DETECTORS: ReadonlyArray<{ readonly kind: string; readonly regex: RegExp }> = [
  {
    kind: 'PHONE',
    regex: /(?:\+91[\s-]*)?(?:\b[6-9]\d{9}\b|\b[6-9]\d{4}[\s-]+\d{5}\b|\b[6-9]\d{2}[\s-]+\d{3}[\s-]+\d{4}\b)/,
  },
  {
    kind: 'AADHAAR',
    regex: /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/,
  },
  {
    kind: 'PAN',
    regex: /\b[A-Za-z]{5}\d{4}[A-Za-z]\b/,
  },
  {
    kind: 'EMAIL',
    regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/,
  },
  {
    kind: 'GPS_PAIR',
    regex: /(?:^|[\s,(;/])[+-]?(?:[1-8]?\d(?:\.\d{2,})|90(?:\.0{2,}))[\s,/\t;]+[+-]?(?:1[0-7]\d(?:\.\d{2,})|[1-9]?\d(?:\.\d{2,})|180(?:\.0{2,}))(?=$|[\s),;/])/,
  },
  {
    kind: 'GPS_GEO',
    regex: /\bgeo:\s*[+-]?\d{1,3}(?:\.\d+)?[\s,]+[+-]?\d{1,3}(?:\.\d+)?/i,
  },
  {
    kind: 'GPS_DEGREES',
    regex: /\b\d{1,3}\s*°\s*\d{1,2}\s*[′']?\s*(?:\d{1,2}(?:\.\d+)?\s*[″"]?\s*)?[NSEW]\b/i,
  },
  {
    kind: 'GPS_LAT_LNG',
    regex: /\b(?:lat|latitude)\s*[:=]\s*[+-]?\d{1,3}(?:\.\d+)?[\s,;]*(?:lng|lon|longitude)\s*[:=]\s*[+-]?\d{1,3}(?:\.\d+)?/i,
  },
];

export function containsRawPii(text: string): string | null {
  const normalized = text.normalize('NFKC');
  for (const { kind, regex } of PII_DETECTORS) {
    if (regex.test(normalized)) {
      return kind;
    }
  }
  return null;
}

function scrubUnsafeText(text: string): string {
  const normalized = text.normalize('NFKC').trim().slice(0, 240);
  if (!normalized) return 'ITEM_OPERATION_FAILED';
  return containsRawPii(normalized) ? 'ITEM_OPERATION_FAILED_REDACTED' : normalized;
}

export interface BulkActionItemInput<TPayload = unknown> {
  readonly itemId: string;
  readonly payload?: TPayload;
  readonly safeNote?: string;
}

export interface BulkItemOutcome<TResult = unknown> {
  readonly itemId: string;
  readonly status: 'SUCCEEDED' | 'FAILED';
  readonly errorCode: string | null;
  readonly errorMessage: string | null;
  readonly result?: TResult;
}

export interface AuditItemDigestSummary {
  readonly itemId: string;
  readonly status: 'SUCCEEDED' | 'FAILED';
  readonly errorCode: string | null;
}

export type BulkBatchOutcomeStatus = 'ALL_SUCCEEDED' | 'PARTIAL_FAILURE' | 'ALL_FAILED';

export interface ImmutableBulkAuditEntry {
  readonly batchId: string;
  readonly tenantId: string;
  readonly actorId: string;
  readonly actorRole: 'ADMIN';
  readonly action: string;
  readonly reasonCode: string;
  readonly totalCount: number;
  readonly succeededCount: number;
  readonly failedCount: number;
  readonly outcome: BulkBatchOutcomeStatus;
  readonly itemOutcomes: ReadonlyArray<AuditItemDigestSummary>;
  readonly prevAuditDigestSha256: string | null;
  readonly createdAt: string;
  readonly digestSha256: string;
}

export interface RunBoundedBulkActionInput<TPayload = unknown, TResult = unknown> {
  readonly batchId?: string;
  readonly tenantId: string;
  readonly actorId: string;
  readonly actorRole: string;
  readonly action: string;
  readonly reasonCode: string;
  readonly items: ReadonlyArray<BulkActionItemInput<TPayload>>;
  readonly maxBatchSize?: number;
  readonly prevAuditDigestSha256?: string | null;
  readonly nowIso?: string;
  readonly executeItem: (item: BulkActionItemInput<TPayload>) => Promise<TResult> | TResult;
}

export interface RunBoundedBulkActionResult<TResult = unknown> {
  readonly ok: boolean;
  readonly partialFailure: boolean;
  readonly status: BulkBatchOutcomeStatus;
  readonly totalCount: number;
  readonly succeededCount: number;
  readonly failedCount: number;
  readonly results: ReadonlyArray<BulkItemOutcome<TResult>>;
  readonly resultMap: Readonly<Record<string, BulkItemOutcome<TResult>>>;
  readonly auditEntry: ImmutableBulkAuditEntry;
}

function canonicalAuditPayloadJson(
  entry: Omit<ImmutableBulkAuditEntry, 'digestSha256'>
): string {
  return JSON.stringify({
    batchId: entry.batchId,
    tenantId: entry.tenantId,
    actorId: entry.actorId,
    actorRole: entry.actorRole,
    action: entry.action,
    reasonCode: entry.reasonCode,
    totalCount: entry.totalCount,
    succeededCount: entry.succeededCount,
    failedCount: entry.failedCount,
    outcome: entry.outcome,
    itemOutcomes: entry.itemOutcomes.map((item) => ({
      itemId: item.itemId,
      status: item.status,
      errorCode: item.errorCode,
    })),
    prevAuditDigestSha256: entry.prevAuditDigestSha256,
    createdAt: entry.createdAt,
  });
}

/**
 * Computes the deterministic SHA-256 tamper-evident digest for a bulk-ops audit batch entry.
 */
export function computeBatchAuditDigest(
  entry: Omit<ImmutableBulkAuditEntry, 'digestSha256'>
): string {
  return crypto
    .createHash('sha256')
    .update(canonicalAuditPayloadJson(entry), 'utf8')
    .digest('hex');
}

/**
 * Verifies an audit batch entry's SHA-256 digest in constant time and ensures zero raw PII fields leaked.
 */
export function verifyBatchAuditEntry(entry: ImmutableBulkAuditEntry): boolean {
  if (!entry || typeof entry !== 'object') return false;
  if (entry.actorRole !== 'ADMIN') return false;
  if (typeof entry.digestSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(entry.digestSha256)) {
    return false;
  }
  if (containsRawPii(entry.reasonCode) || containsRawPii(entry.action)) {
    return false;
  }
  for (const item of entry.itemOutcomes) {
    if (containsRawPii(item.itemId) || (item.errorCode && containsRawPii(item.errorCode))) {
      return false;
    }
  }

  const expected = computeBatchAuditDigest(entry);
  const actualBuf = Buffer.from(entry.digestSha256, 'hex');
  const expectedBuf = Buffer.from(expected, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

/**
 * Executes a bounded administrative bulk operation (`1 <= items.length <= 100`), capturing
 * an explicit per-item success/failure map (never swallowing partial failures) and emitting
 * a frozen, PII-free, SHA-256 tamper-evident batch audit entry.
 */
export async function runBoundedBulkAction<TPayload = unknown, TResult = unknown>(
  input: RunBoundedBulkActionInput<TPayload, TResult>
): Promise<RunBoundedBulkActionResult<TResult>> {
  if (!input || typeof input !== 'object') {
    throw new BulkOpsContractError(400, 'INVALID_PAYLOAD', 'Bulk action input must be an object.');
  }

  if (input.actorRole !== 'ADMIN') {
    throw new BulkOpsContractError(
      403,
      'ADMIN_ROLE_REQUIRED',
      'Bulk operations strictly require ADMIN role authorization.'
    );
  }

  const tenantId = typeof input.tenantId === 'string' ? input.tenantId.trim() : '';
  if (!tenantId || containsRawPii(tenantId)) {
    throw new BulkOpsContractError(
      400,
      'INVALID_TENANT_SCOPE',
      'tenantId must be a non-empty PII-free identifier.'
    );
  }

  const actorId = typeof input.actorId === 'string' ? input.actorId.trim() : '';
  if (!actorId || containsRawPii(actorId)) {
    throw new BulkOpsContractError(
      400,
      'INVALID_ACTOR_SCOPE',
      'actorId must be a non-empty PII-free identifier.'
    );
  }

  const action = typeof input.action === 'string' ? input.action.trim() : '';
  if (!action || action.length > 80 || !/^[A-Z0-9_.:-]+$/i.test(action) || containsRawPii(action)) {
    throw new BulkOpsContractError(
      400,
      'INVALID_BULK_ACTION',
      'action must be a clean PII-free operation identifier (1..80 chars).'
    );
  }

  const reasonCode =
    typeof input.reasonCode === 'string' ? input.reasonCode.normalize('NFKC').trim() : '';
  if (!reasonCode || reasonCode.length > MAX_REASON_CODE_LENGTH) {
    throw new BulkOpsContractError(
      400,
      'REASON_CODE_REQUIRED',
      `reasonCode is mandatory and must be between 1 and ${MAX_REASON_CODE_LENGTH} characters.`
    );
  }
  const reasonPii = containsRawPii(reasonCode);
  if (reasonPii) {
    throw new BulkOpsContractError(
      400,
      'PII_NOT_ALLOWED',
      `reasonCode must not contain raw PII (${reasonPii}).`
    );
  }

  const effectiveMaxBatchSize =
    input.maxBatchSize !== undefined
      ? Math.min(MAX_BULK_BATCH_SIZE, Math.max(1, Math.floor(input.maxBatchSize)))
      : MAX_BULK_BATCH_SIZE;

  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new BulkOpsContractError(
      400,
      'BATCH_SIZE_OUT_OF_BOUNDS',
      'Bulk batch must contain at least 1 item.'
    );
  }
  if (input.items.length > effectiveMaxBatchSize) {
    throw new BulkOpsContractError(
      400,
      'BATCH_SIZE_OUT_OF_BOUNDS',
      `Bulk batch size ${input.items.length} exceeds hard limit ${effectiveMaxBatchSize}.`
    );
  }

  if (typeof input.executeItem !== 'function') {
    throw new BulkOpsContractError(400, 'MISSING_ITEM_HANDLER', 'executeItem handler is required.');
  }

  const seenItemIds = new Set<string>();
  const cleanItems: BulkActionItemInput<TPayload>[] = [];
  for (let i = 0; i < input.items.length; i += 1) {
    const rawItem = input.items[i];
    const itemId = typeof rawItem?.itemId === 'string' ? rawItem.itemId.trim() : '';
    if (!itemId || itemId.length > 128 || containsRawPii(itemId)) {
      throw new BulkOpsContractError(
        400,
        'INVALID_BATCH_ITEM',
        `Item at index ${i} must provide a non-empty PII-free itemId.`
      );
    }
    if (seenItemIds.has(itemId)) {
      throw new BulkOpsContractError(
        400,
        'DUPLICATE_BATCH_ITEM_ID',
        `Duplicate itemId '${itemId}' is forbidden inside a single batch.`
      );
    }
    if (rawItem.safeNote !== undefined) {
      if (typeof rawItem.safeNote !== 'string') {
        throw new BulkOpsContractError(400, 'INVALID_BATCH_ITEM', 'safeNote must be a string.');
      }
      const notePii = containsRawPii(rawItem.safeNote);
      if (notePii) {
        throw new BulkOpsContractError(
          400,
          'PII_NOT_ALLOWED',
          `Item '${itemId}' safeNote must not contain raw PII (${notePii}).`
        );
      }
    }
    seenItemIds.add(itemId);
    cleanItems.push({ ...rawItem, itemId });
  }

  const batchId =
    typeof input.batchId === 'string' && input.batchId.trim().length > 0
      ? input.batchId.trim()
      : crypto.randomUUID();
  const createdAt =
    typeof input.nowIso === 'string' && !Number.isNaN(Date.parse(input.nowIso))
      ? new Date(Date.parse(input.nowIso)).toISOString()
      : new Date().toISOString();

  const results: BulkItemOutcome<TResult>[] = [];
  const resultMap: Record<string, BulkItemOutcome<TResult>> = {};
  let succeededCount = 0;
  let failedCount = 0;

  for (const item of cleanItems) {
    try {
      const value = await input.executeItem(item);
      const outcome: BulkItemOutcome<TResult> = Object.freeze({
        itemId: item.itemId,
        status: 'SUCCEEDED',
        errorCode: null,
        errorMessage: null,
        result: value,
      });
      results.push(outcome);
      resultMap[item.itemId] = outcome;
      succeededCount += 1;
    } catch (err) {
      const rawCode =
        err &&
        typeof err === 'object' &&
        'code' in err &&
        typeof (err as { code?: unknown }).code === 'string'
          ? String((err as { code: string }).code).trim()
          : 'ITEM_FAILED';
      const safeCode = containsRawPii(rawCode) ? 'ITEM_FAILED' : rawCode.slice(0, 64) || 'ITEM_FAILED';
      const rawMsg = err instanceof Error ? err.message : String(err);
      const outcome: BulkItemOutcome<TResult> = Object.freeze({
        itemId: item.itemId,
        status: 'FAILED',
        errorCode: safeCode,
        errorMessage: scrubUnsafeText(rawMsg),
      });
      results.push(outcome);
      resultMap[item.itemId] = outcome;
      failedCount += 1;
    }
  }

  const status: BulkBatchOutcomeStatus =
    failedCount === 0
      ? 'ALL_SUCCEEDED'
      : succeededCount === 0
        ? 'ALL_FAILED'
        : 'PARTIAL_FAILURE';

  const itemOutcomes = Object.freeze(
    results.map((r) =>
      Object.freeze({
        itemId: r.itemId,
        status: r.status,
        errorCode: r.errorCode,
      })
    )
  );

  const unsignedAudit: Omit<ImmutableBulkAuditEntry, 'digestSha256'> = {
    batchId,
    tenantId,
    actorId,
    actorRole: 'ADMIN',
    action,
    reasonCode,
    totalCount: cleanItems.length,
    succeededCount,
    failedCount,
    outcome: status,
    itemOutcomes,
    prevAuditDigestSha256: input.prevAuditDigestSha256 ?? null,
    createdAt,
  };

  const digestSha256 = computeBatchAuditDigest(unsignedAudit);
  const auditEntry: ImmutableBulkAuditEntry = Object.freeze({
    ...unsignedAudit,
    digestSha256,
  });

  return Object.freeze({
    ok: failedCount === 0,
    partialFailure: succeededCount > 0 && failedCount > 0,
    status,
    totalCount: cleanItems.length,
    succeededCount,
    failedCount,
    results: Object.freeze(results),
    resultMap: Object.freeze(resultMap),
    auditEntry,
  });
}
