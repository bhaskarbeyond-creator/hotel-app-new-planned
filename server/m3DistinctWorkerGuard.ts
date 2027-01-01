/**
 * M3 Distinct-Worker k>=5 Privacy Guard & Complementary Differencing Detector
 *
 * Guarantees:
 * - Always counts DISTINCT `worker_id` (never raw shift, assignment, or event row counts).
 * - Distinguishes `UNKNOWN` (null/undefined/unmapped) from `0`, `SUPPRESSED` (< minK),
 *   `5-9`, `10-19`, and `20+`.
 * - Detects complementary & set-difference cohort leaks (`assertNoSmallCohortLeak`).
 * - Zero JS number casts or floating-point operations on `*_paise` monetary values (strict `bigint` / decimal string).
 * - Zero raw worker IDs or PII in returned summary payloads or error diagnostics.
 */

export const M3_MIN_K = 5 as const;

export type M3CohortBand =
  | 'UNKNOWN'
  | '0'
  | 'SUPPRESSED'
  | '5-9'
  | '10-19'
  | '20+';

export type M3PrivacyErrorCode =
  | 'SMALL_COHORT_DIFFERENCING_LEAK'
  | 'INVALID_WORKER_RECORD'
  | 'TENANT_MISMATCH'
  | 'INVALID_PAISE_AMOUNT'
  | 'NON_ZERO_WORKER_FEE'
  | 'UNMASKED_PII_OR_WORKER_ID';

export class M3PrivacyViolationError extends Error {
  public readonly code: M3PrivacyErrorCode;

  public constructor(code: M3PrivacyErrorCode, message: string) {
    super(message);
    this.name = 'M3PrivacyViolationError';
    this.code = code;
  }
}

export interface WorkerCohortRecord {
  readonly worker_id?: string | null;
  readonly workerId?: string | null;
  readonly worker_user_id?: string | null;
  readonly workerUserId?: string | null;
  readonly tenant_id?: string | null;
  readonly tenantId?: string | null;
  readonly shift_id?: string | null;
  readonly shiftId?: string | null;
  readonly assignment_id?: string | null;
  readonly assignmentId?: string | null;
  readonly gross_amount_paise?: bigint | string | null;
  readonly grossAmountPaise?: bigint | string | null;
  readonly worker_fee_paise?: bigint | string | null;
  readonly workerFeePaise?: bigint | string | null;
}

export interface M3DistinctWorkerSummary {
  readonly band: M3CohortBand;
  readonly suppressed: boolean;
  readonly minK: number;
  readonly hasData: boolean;
  readonly grossTotalPaise: string | null;
  readonly workerFeePaise: '0';
  readonly exactCountRedacted: true;
  readonly rawWorkerIdsRedacted: true;
}

export interface SummarizeDistinctWorkersOptions {
  readonly minK?: number;
  readonly expectedTenantId?: string;
}

const RAW_AADHAAR_RE = /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/;
const RAW_PAN_RE = /\b[A-Z]{5}\d{4}[A-Z]\b/;
const RAW_IN_MOBILE_RE = /(?:\+?91[\s-]?)?[6-9]\d{9}\b/;
const DECIMAL_PAISE_RE = /^(?:0|[1-9]\d*)$/;

const FORBIDDEN_OUTPUT_KEYS = new Set([
  'worker_id',
  'workerid',
  'worker_user_id',
  'workeruserid',
  'worker_ids',
  'workerids',
  'distinct_worker_count',
  'distinctworkercount',
  'raw_worker_count',
  'rawworkercount',
  'exact_count',
  'exactcount',
]);

function normalizeMinK(minK?: number): number {
  if (minK === undefined || minK === null || !Number.isFinite(minK)) {
    return M3_MIN_K;
  }
  return Math.max(M3_MIN_K, Math.floor(minK));
}

function resolveRawWorkerId(record: WorkerCohortRecord): string {
  const candidate =
    record.worker_id ??
    record.workerId ??
    record.worker_user_id ??
    record.workerUserId;

  if (typeof candidate !== 'string') {
    throw new M3PrivacyViolationError(
      'INVALID_WORKER_RECORD',
      'Every worker cohort record must carry a non-empty string worker_id'
    );
  }
  const trimmed = candidate.trim();
  if (trimmed.length === 0) {
    throw new M3PrivacyViolationError(
      'INVALID_WORKER_RECORD',
      'worker_id must not be blank'
    );
  }
  if (
    RAW_AADHAAR_RE.test(trimmed) ||
    RAW_PAN_RE.test(trimmed) ||
    RAW_IN_MOBILE_RE.test(trimmed)
  ) {
    throw new M3PrivacyViolationError(
      'UNMASKED_PII_OR_WORKER_ID',
      'worker_id must be an opaque ID, never raw Aadhaar, PAN, or phone number'
    );
  }
  return trimmed.toLowerCase();
}

function resolveTenantId(record: WorkerCohortRecord): string | null {
  const tenant = record.tenant_id ?? record.tenantId;
  if (tenant === undefined || tenant === null) return null;
  if (typeof tenant !== 'string' || tenant.trim().length === 0) {
    throw new M3PrivacyViolationError(
      'TENANT_MISMATCH',
      'Invalid tenant_id on worker cohort record'
    );
  }
  return tenant.trim().toLowerCase();
}

/**
 * Parses non-negative integer paise strictly as `bigint` (zero JS number/float coercion).
 */
export function parseSafePaiseBigInt(
  raw: bigint | string | null | undefined,
  fieldLabel = 'amount_paise'
): bigint {
  if (raw === null || raw === undefined) return 0n;
  if (typeof raw === 'bigint') {
    if (raw < 0n) {
      throw new M3PrivacyViolationError(
        'INVALID_PAISE_AMOUNT',
        `${fieldLabel} must be non-negative`
      );
    }
    return raw;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!DECIMAL_PAISE_RE.test(trimmed)) {
      throw new M3PrivacyViolationError(
        'INVALID_PAISE_AMOUNT',
        `${fieldLabel} must be a non-negative base-10 integer string`
      );
    }
    return BigInt(trimmed);
  }
  throw new M3PrivacyViolationError(
    'INVALID_PAISE_AMOUNT',
    `${fieldLabel} must be bigint or decimal string (never number/float)`
  );
}

/**
 * Maps an already-deduplicated distinct worker count to an M3 privacy band.
 * - `null` / `undefined` / non-finite / negative -> `UNKNOWN` (`suppressed: true`)
 * - `0` -> `'0'` (`suppressed: false`)
 * - `1 .. minK - 1` -> `'SUPPRESSED'` (`suppressed: true`)
 * - `5 .. 9` -> `'5-9'` (`suppressed: false`)
 * - `10 .. 19` -> `'10-19'` (`suppressed: false`)
 * - `20+` -> `'20+'` (`suppressed: false`)
 */
export function classifyDistinctWorkerBand(
  distinctWorkerCount: number | null | undefined,
  minK: number = M3_MIN_K
): { band: M3CohortBand; suppressed: boolean; minK: number } {
  const safeMinK = normalizeMinK(minK);

  if (
    distinctWorkerCount === null ||
    distinctWorkerCount === undefined ||
    typeof distinctWorkerCount !== 'number' ||
    !Number.isFinite(distinctWorkerCount) ||
    distinctWorkerCount < 0
  ) {
    return { band: 'UNKNOWN', suppressed: true, minK: safeMinK };
  }

  const count = Math.floor(distinctWorkerCount);
  if (count === 0) {
    return { band: '0', suppressed: false, minK: safeMinK };
  }
  if (count < safeMinK) {
    return { band: 'SUPPRESSED', suppressed: true, minK: safeMinK };
  }
  if (count <= 9) {
    return { band: '5-9', suppressed: false, minK: safeMinK };
  }
  if (count <= 19) {
    return { band: '10-19', suppressed: false, minK: safeMinK };
  }
  return { band: '20+', suppressed: false, minK: safeMinK };
}

/**
 * Internal helper that computes the deduplicated worker ID set across raw rows.
 * Never exported directly in response payloads.
 */
function buildDistinctWorkerSet(
  records: ReadonlyArray<WorkerCohortRecord>,
  expectedTenantId?: string
): { workerSet: Set<string>; grossTotalPaise: bigint } {
  const normalizedExpectedTenant =
    typeof expectedTenantId === 'string' && expectedTenantId.trim().length > 0
      ? expectedTenantId.trim().toLowerCase()
      : null;

  const workerSet = new Set<string>();
  let grossTotalPaise = 0n;

  for (const row of records) {
    if (!row || typeof row !== 'object') {
      throw new M3PrivacyViolationError(
        'INVALID_WORKER_RECORD',
        'Cohort record must be an object'
      );
    }

    if (normalizedExpectedTenant !== null) {
      const rowTenant = resolveTenantId(row);
      if (rowTenant === null || rowTenant !== normalizedExpectedTenant) {
        throw new M3PrivacyViolationError(
          'TENANT_MISMATCH',
          'Cross-tenant or unscoped record rejected fail-closed'
        );
      }
    }

    const workerId = resolveRawWorkerId(row);
    workerSet.add(workerId);

    const feeRaw = row.worker_fee_paise ?? row.workerFeePaise;
    const workerFee = parseSafePaiseBigInt(feeRaw, 'worker_fee_paise');
    if (workerFee !== 0n) {
      throw new M3PrivacyViolationError(
        'NON_ZERO_WORKER_FEE',
        'Worker fee invariant violated: worker_fee_paise must equal 0'
      );
    }

    const grossRaw = row.gross_amount_paise ?? row.grossAmountPaise;
    grossTotalPaise += parseSafePaiseBigInt(grossRaw, 'gross_amount_paise');
  }

  return { workerSet, grossTotalPaise };
}

/**
 * Summarizes raw shift/event/assignment records by deduplicating DISTINCT `worker_id`.
 * Never counts raw rows as workers. Suppresses aggregate monetary totals when cohort is
 * `UNKNOWN` or `SUPPRESSED` (`< minK`) to prevent wage-based worker inference.
 */
export function summarizeDistinctWorkers(
  records: ReadonlyArray<WorkerCohortRecord> | null | undefined,
  options: SummarizeDistinctWorkersOptions = {}
): M3DistinctWorkerSummary {
  const safeMinK = normalizeMinK(options.minK);

  if (records === null || records === undefined) {
    const bucket = classifyDistinctWorkerBand(null, safeMinK);
    return {
      band: bucket.band,
      suppressed: true,
      minK: bucket.minK,
      hasData: false,
      grossTotalPaise: null,
      workerFeePaise: '0',
      exactCountRedacted: true,
      rawWorkerIdsRedacted: true,
    };
  }

  if (!Array.isArray(records)) {
    throw new M3PrivacyViolationError(
      'INVALID_WORKER_RECORD',
      'records must be an array, null, or undefined'
    );
  }

  const { workerSet, grossTotalPaise } = buildDistinctWorkerSet(
    records,
    options.expectedTenantId
  );

  const bucket = classifyDistinctWorkerBand(workerSet.size, safeMinK);
  const exposeMoney = bucket.band !== 'UNKNOWN' && !bucket.suppressed;

  return {
    band: bucket.band,
    suppressed: bucket.suppressed,
    minK: bucket.minK,
    hasData: true,
    grossTotalPaise: exposeMoney ? grossTotalPaise.toString() : null,
    workerFeePaise: '0',
    exactCountRedacted: true,
    rawWorkerIdsRedacted: true,
  };
}

export interface CohortSliceInput {
  readonly sliceKey: string;
  readonly records: ReadonlyArray<WorkerCohortRecord>;
}

export interface PairedQueryCohortInput {
  readonly labelA: string;
  readonly recordsA: ReadonlyArray<WorkerCohortRecord>;
  readonly labelB: string;
  readonly recordsB: ReadonlyArray<WorkerCohortRecord>;
}

export interface PartitionLeakCheckInput {
  readonly minK?: number;
  readonly expectedTenantId?: string;
  /**
   * Superset/parent cohort rows vs one or more named slice cohorts derived from the same universe.
   */
  readonly parentRecords?: ReadonlyArray<WorkerCohortRecord>;
  readonly slices?: ReadonlyArray<CohortSliceInput>;
  /**
   * Two overlapping or successive query cohorts (e.g., unfiltered vs filtered by property/shift/zone).
   */
  readonly pairedQueries?: PairedQueryCohortInput;
  /**
   * Optional already-summarized partition slices (checks single-cell complementary suppression rule).
   */
  readonly summaryPartition?: ReadonlyArray<{
    readonly sliceKey: string;
    readonly summary: M3DistinctWorkerSummary;
  }>;
  readonly parentTotalKnown?: boolean;
}

/**
 * Complementary differencing & single-cell suppression detector (`M3`).
 *
 * Catches:
 * 1. Set-difference / complement leaks between `parentRecords` and any `slices[i]`:
 *    even if both Parent (e.g. 8 workers -> `5-9`) and Slice (e.g. 6 workers -> `5-9`)
 *    individually satisfy `k>=5`, their set complement `Parent \ Slice` has 2 distinct
 *    workers (`1 <= |diff| < minK`), exposing a sub-k cohort!
 * 2. Residual remainder leaks (`Parent \ union(slices)`) when `1 <= |remainder| < minK`.
 * 3. Paired-query differencing (`|A \ B|` or `|B \ A|` in `1 .. minK - 1`).
 * 4. Single suppressed cell in a partition breakdown when parent total is known
 *    (complementary cell suppression violation).
 *
 * Throws `M3PrivacyViolationError('SMALL_COHORT_DIFFERENCING_LEAK', ...)` fail-closed
 * without revealing raw worker IDs or small-cohort exact sizes.
 */
export function assertNoSmallCohortLeak(input: PartitionLeakCheckInput): void {
  const safeMinK = normalizeMinK(input.minK);

  if (input.parentRecords && input.slices) {
    const parentSet = buildDistinctWorkerSet(
      input.parentRecords,
      input.expectedTenantId
    ).workerSet;

    const unionSliceWorkers = new Set<string>();
    let suppressedSlicesCount = 0;
    let nonEmptyVisibleSlicesCount = 0;

    for (const slice of input.slices) {
      const sliceSet = buildDistinctWorkerSet(
        slice.records,
        input.expectedTenantId
      ).workerSet;

      if (sliceSet.size > 0 && sliceSet.size < safeMinK) {
        suppressedSlicesCount += 1;
      } else if (sliceSet.size >= safeMinK) {
        nonEmptyVisibleSlicesCount += 1;
      }

      for (const wid of sliceSet) {
        unionSliceWorkers.add(wid);
      }

      // Check complement: workers in parent not in this slice
      let complementSize = 0;
      for (const wid of parentSet) {
        if (!sliceSet.has(wid)) {
          complementSize += 1;
        }
      }
      if (complementSize > 0 && complementSize < safeMinK) {
        throw new M3PrivacyViolationError(
          'SMALL_COHORT_DIFFERENCING_LEAK',
          `Complementary differencing leak detected on slice "${slice.sliceKey}": excluded worker complement falls below k>=${safeMinK}`
        );
      }

      // Check reverse difference if slice is not a strict subset
      let extraSize = 0;
      for (const wid of sliceSet) {
        if (!parentSet.has(wid)) {
          extraSize += 1;
        }
      }
      if (extraSize > 0 && extraSize < safeMinK) {
        throw new M3PrivacyViolationError(
          'SMALL_COHORT_DIFFERENCING_LEAK',
          `Cohort differencing leak detected on slice "${slice.sliceKey}": non-overlapping delta falls below k>=${safeMinK}`
        );
      }
    }

    // Check unrepresented remainder across all slices combined
    let remainderSize = 0;
    for (const wid of parentSet) {
      if (!unionSliceWorkers.has(wid)) {
        remainderSize += 1;
      }
    }
    if (remainderSize > 0 && remainderSize < safeMinK) {
      throw new M3PrivacyViolationError(
        'SMALL_COHORT_DIFFERENCING_LEAK',
        `Partition remainder falls below k>=${safeMinK} across combined slices`
      );
    }

    // Complementary cell suppression: a partition with exactly 1 suppressed cell reveals that cell if parent is known
    if (
      suppressedSlicesCount === 1 &&
      (nonEmptyVisibleSlicesCount > 0 || input.parentTotalKnown === true)
    ) {
      throw new M3PrivacyViolationError(
        'SMALL_COHORT_DIFFERENCING_LEAK',
        `Single-cell complementary suppression leak: exactly one slice is <${safeMinK} alongside visible cohort totals`
      );
    }
  }

  if (input.pairedQueries) {
    const { labelA, recordsA, labelB, recordsB } = input.pairedQueries;
    const setA = buildDistinctWorkerSet(recordsA, input.expectedTenantId).workerSet;
    const setB = buildDistinctWorkerSet(recordsB, input.expectedTenantId).workerSet;

    let onlyInA = 0;
    for (const wid of setA) {
      if (!setB.has(wid)) onlyInA += 1;
    }

    let onlyInB = 0;
    for (const wid of setB) {
      if (!setA.has(wid)) onlyInB += 1;
    }

    if (onlyInA > 0 && onlyInA < safeMinK) {
      throw new M3PrivacyViolationError(
        'SMALL_COHORT_DIFFERENCING_LEAK',
        `Paired-query differencing leak between "${labelA}" and "${labelB}": isolated cohort difference below k>=${safeMinK}`
      );
    }
    if (onlyInB > 0 && onlyInB < safeMinK) {
      throw new M3PrivacyViolationError(
        'SMALL_COHORT_DIFFERENCING_LEAK',
        `Paired-query differencing leak between "${labelB}" and "${labelA}": isolated cohort difference below k>=${safeMinK}`
      );
    }
  }

  if (input.summaryPartition && input.summaryPartition.length > 0) {
    let suppressedCount = 0;
    let unknownCount = 0;
    let visibleNonZeroCount = 0;
    for (const item of input.summaryPartition) {
      if (item.summary.band === 'SUPPRESSED') suppressedCount += 1;
      else if (item.summary.band === 'UNKNOWN') unknownCount += 1;
      else if (item.summary.band !== '0') visibleNonZeroCount += 1;
    }
    if (
      suppressedCount === 1 &&
      unknownCount === 0 &&
      (visibleNonZeroCount > 0 || input.parentTotalKnown === true)
    ) {
      throw new M3PrivacyViolationError(
        'SMALL_COHORT_DIFFERENCING_LEAK',
        'Single suppressed partition cell can be inferred by subtraction from visible totals'
      );
    }
  }
}

/**
 * Recursively asserts that a serialized API response contains zero raw worker IDs,
 * zero forbidden exact-count property names, and zero unmasked Indian PII.
 */
export function assertNoRawWorkerIdsInPayload(
  payload: unknown,
  knownRawWorkerIds: ReadonlyArray<string> = []
): void {
  const normalizedForbiddenValues = new Set(
    knownRawWorkerIds
      .map((id) => id.trim().toLowerCase())
      .filter((id) => id.length >= 3)
  );

  const visit = (node: unknown, pathLabel: string): void => {
    if (node === null || node === undefined) return;
    if (typeof node === 'string') {
      const lower = node.toLowerCase();
      for (const rawId of normalizedForbiddenValues) {
        if (lower.includes(rawId)) {
          throw new M3PrivacyViolationError(
            'UNMASKED_PII_OR_WORKER_ID',
            `Raw worker ID leaked in payload at ${pathLabel}`
          );
        }
      }
      if (
        RAW_AADHAAR_RE.test(node) ||
        RAW_PAN_RE.test(node) ||
        RAW_IN_MOBILE_RE.test(node)
      ) {
        throw new M3PrivacyViolationError(
          'UNMASKED_PII_OR_WORKER_ID',
          `Unmasked PII pattern detected in payload at ${pathLabel}`
        );
      }
      return;
    }
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i += 1) {
        visit(node[i], `${pathLabel}[${i}]`);
      }
      return;
    }
    if (typeof node === 'object') {
      for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
        if (FORBIDDEN_OUTPUT_KEYS.has(k.toLowerCase())) {
          throw new M3PrivacyViolationError(
            'UNMASKED_PII_OR_WORKER_ID',
            `Forbidden raw worker/exact-count field "${k}" at ${pathLabel}`
          );
        }
        visit(v, `${pathLabel}.${k}`);
      }
    }
  };

  visit(payload, '$');
}
