/**
 * AtithiOps V4 — Zero-Dependency Dry-Run-First Data Retention Purge Planner & CLI Guard
 *
 * Security & Compliance Invariants:
 *   1. Pure planner & CLI flag validator — ZERO destructive filesystem or DB writes.
 *   2. Defaults strictly to `--mode=dry-run`.
 *   3. Rejects unknown CLI flags fail-closed.
 *   4. Strictly 4 roles (`ADMIN`, `BUYER`, `AGENCY`, `WORKER`); `--mode=apply`
 *      requires `actorRole === 'ADMIN'` strictly.
 *   5. `--mode=apply` is HARD BLOCKED unless EVERY safety gate holds:
 *      - Valid 64-hex WORM archive manifest SHA-256 (`--worm-manifest-sha256`)
 *      - Valid MFA step-up grant ID (`--mfa-grant-id`, masked in plan output)
 *      - Verified DR restore receipt ID (`--restore-receipt-id`)
 *      - `actorRole === 'ADMIN'`
 *      - Zero active legal-hold partitions (`hasLegalHold === false` for all)
 *      - Zero partitions still inside statutory retention window (`expiresAtIso <= asOfIso`)
 *   6. Deduplicates identical `(tableName, partitionKey)` candidates deterministically,
 *      sums row counts using BigInt strings, and signs canonical SHA-256 plan digests.
 */

import crypto from 'node:crypto';

export const RETENTION_PLAN_SCHEMA_VERSION = '1' as const;
export const RETENTION_PLAN_DOMAIN_TAG = 'ATITHIOPS_V4_RETENTION_PURGE_PLAN_V1' as const;

export const ALLOWED_ROLES = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER'] as const;
export type PlatformRole = (typeof ALLOWED_ROLES)[number];
export type RetentionMode = 'dry-run' | 'apply';

export type RetentionDataCategory =
  | 'CONTACT_SESSION_LOGS'
  | 'SHIFT_QR_TOKENS'
  | 'KYC_TEMP_BLOBS'
  | 'GST_INVOICE_LEDGER'
  | 'EPFO_ESIC_LEDGER'
  | 'TDS_TAX_LEDGER'
  | 'AUDIT_CHAIN';

export interface RetentionPartitionCandidate {
  readonly tableName: string;
  readonly partitionKey: string;
  readonly category: RetentionDataCategory;
  readonly expiresAtIso: string;
  readonly rowCount: bigint | string;
  readonly hasLegalHold: boolean;
}

export interface ParsedRetentionCliFlags {
  readonly planRequested: boolean;
  readonly mode: RetentionMode;
  readonly asOfIso: string | null;
  readonly wormManifestSha256: string | null;
  readonly mfaGrantId: string | null;
  readonly actorRole: string | null;
  readonly restoreReceiptId: string | null;
}

export interface NormalizedRetentionPartition {
  readonly tableName: string;
  readonly partitionKey: string;
  readonly category: RetentionDataCategory;
  readonly expiresAtIso: string;
  readonly rowCount: string;
  readonly hasLegalHold: boolean;
  readonly insideRetentionWindow: boolean;
  readonly disposition: 'ELIGIBLE_PURGE' | 'BLOCKED_LEGAL_HOLD' | 'BLOCKED_RETENTION_WINDOW';
}

export interface RetentionPurgePlan {
  readonly schemaVersion: typeof RETENTION_PLAN_SCHEMA_VERSION;
  readonly domainTag: typeof RETENTION_PLAN_DOMAIN_TAG;
  readonly mode: RetentionMode;
  readonly destructiveExecutionPerformed: false;
  readonly applyGateApproved: boolean;
  readonly asOfIso: string;
  readonly actorRole: PlatformRole | null;
  readonly wormManifestSha256: string | null;
  readonly maskedMfaGrantId: string | null;
  readonly restoreReceiptId: string | null;
  readonly dedupedDuplicateCount: number;
  readonly eligiblePartitionCount: number;
  readonly blockedPartitionCount: number;
  readonly totalEligibleRows: string;
  readonly partitions: readonly NormalizedRetentionPartition[];
  readonly applyBlockers: readonly string[];
  readonly planDigestSha256: string;
}

export type RetentionCliErrorCode =
  | 'UNKNOWN_CLI_FLAG'
  | 'INVALID_CLI_FLAG'
  | 'MALFORMED_INPUT'
  | 'UNAUTHORIZED_ROLE'
  | 'ADMIN_ROLE_REQUIRED'
  | 'MISSING_WORM_HASH'
  | 'MISSING_MFA_GRANT'
  | 'MISSING_RESTORE_RECEIPT'
  | 'ACTIVE_LEGAL_HOLD_BLOCK'
  | 'INSIDE_RETENTION_WINDOW_BLOCK'
  | 'DUPLICATE_PARTITION_CONFLICT';

export class DataRetentionCliError extends Error {
  readonly code: RetentionCliErrorCode;

  constructor(code: RetentionCliErrorCode, message: string) {
    super(message);
    this.name = 'DataRetentionCliError';
    this.code = code;
  }
}

const VALID_ROLES_SET = new Set<string>(ALLOWED_ROLES);
const VALID_CATEGORIES = new Set<RetentionDataCategory>([
  'CONTACT_SESSION_LOGS',
  'SHIFT_QR_TOKENS',
  'KYC_TEMP_BLOBS',
  'GST_INVOICE_LEDGER',
  'EPFO_ESIC_LEDGER',
  'TDS_TAX_LEDGER',
  'AUDIT_CHAIN',
]);

const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;
const SAFE_ID_RE = /^[A-Za-z0-9._:-]{6,72}$/;
const TABLE_NAME_RE = /^[a-z][a-z0-9_]{1,62}$/;
const PARTITION_KEY_RE = /^[A-Za-z0-9._-]{2,48}$/;
const INTEGER_STR_RE = /^\d{1,30}$/;
const CONTROL_CHARS_RE = /[\r\n\0\x00-\x1f\x7f]/;

const KNOWN_VALUE_FLAGS = new Set([
  '--mode',
  '--as-of',
  '--worm-manifest-sha256',
  '--mfa-grant-id',
  '--actor-role',
  '--restore-receipt-id',
]);

function maskId(id: string | null): string | null {
  if (!id) return null;
  if (id.length <= 4) return '****';
  return `${'*'.repeat(Math.min(8, id.length - 4))}${id.slice(-4)}`;
}

const STRICT_UTC_ISO_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?Z$/;

/** Echoes only letter-only tokens (roles, categories, flag names); anything else is withheld. */
function safeEchoToken(v: unknown): string {
  return typeof v === 'string' && /^[A-Za-z_]{1,24}$/.test(v) ? v : '[withheld]';
}

/**
 * Strict UTC ISO-8601 parser. Rejects impossible calendar dates (2027-02-31),
 * out-of-range clock times (T24:00:00Z) and partial forms ('2027') instead of
 * letting Date.parse roll them over.
 */
function parseIsoStrict(iso: string, field: string): { iso: string; ms: number } {
  if (typeof iso !== 'string' || CONTROL_CHARS_RE.test(iso)) {
    throw new DataRetentionCliError('MALFORMED_INPUT', `${field} must be a valid ISO-8601 string.`);
  }
  const m = STRICT_UTC_ISO_RE.exec(iso);
  if (!m) {
    throw new DataRetentionCliError('MALFORMED_INPUT', `${field} must be a strict UTC ISO-8601 timestamp.`);
  }
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const second = Number(m[6]);
  const millis = m[7] ? Number(m[7].padEnd(3, '0')) : 0;
  if (month < 1 || month > 12 || day < 1 || day > daysInMonthUtc(year, month)) {
    throw new DataRetentionCliError('MALFORMED_INPUT', `${field} contains an invalid calendar date.`);
  }
  if (hour > 23 || minute > 59 || second > 59) {
    throw new DataRetentionCliError('MALFORMED_INPUT', `${field} contains an invalid clock time.`);
  }
  const ms = Date.UTC(year, month - 1, day, hour, minute, second, millis);
  return { iso: new Date(ms).toISOString(), ms };
}

function daysInMonthUtc(year: number, month1To12: number): number {
  return new Date(Date.UTC(year, month1To12, 0)).getUTCDate();
}

function parseStrictCount(val: unknown, target: string): bigint {
  if (typeof val === 'bigint') {
    if (val < 0n) {
      throw new DataRetentionCliError('MALFORMED_INPUT', `Row count for ${target} cannot be negative.`);
    }
    return val;
  }
  if (typeof val === 'string' && INTEGER_STR_RE.test(val.trim())) {
    return BigInt(val.trim());
  }
  throw new DataRetentionCliError(
    'MALFORMED_INPUT',
    `Row count for ${target} must be a non-negative BigInt or integer string.`,
  );
}

/**
 * Parses CLI flags strictly, defaulting to `--mode=dry-run` and failing closed on
 * any unknown or duplicate flag.
 */
export function parseRetentionPurgeCliArgs(argv: readonly string[]): ParsedRetentionCliFlags {
  if (!Array.isArray(argv)) {
    throw new DataRetentionCliError('MALFORMED_INPUT', 'argv must be an array of strings.');
  }

  let planRequested = false;
  let mode: RetentionMode = 'dry-run';
  let asOfIso: string | null = null;
  let wormManifestSha256: string | null = null;
  let mfaGrantId: string | null = null;
  let actorRole: string | null = null;
  let restoreReceiptId: string | null = null;
  const seenFlags = new Set<string>();

  for (let i = 0; i < argv.length; i += 1) {
    const raw = argv[i];
    if (typeof raw !== 'string' || CONTROL_CHARS_RE.test(raw)) {
      throw new DataRetentionCliError('INVALID_CLI_FLAG', 'CLI flag contains invalid control characters.');
    }

    if (raw === '--plan') {
      if (seenFlags.has('--plan')) {
        throw new DataRetentionCliError('INVALID_CLI_FLAG', 'Duplicate --plan flag.');
      }
      seenFlags.add('--plan');
      planRequested = true;
      continue;
    }

    const eqIdx = raw.indexOf('=');
    const flagName = eqIdx >= 0 ? raw.slice(0, eqIdx) : raw;
    if (!KNOWN_VALUE_FLAGS.has(flagName)) {
      throw new DataRetentionCliError('UNKNOWN_CLI_FLAG', 'Unknown or disallowed CLI argument.');
    }
    if (seenFlags.has(flagName)) {
      throw new DataRetentionCliError('INVALID_CLI_FLAG', 'Duplicate CLI flag.');
    }
    seenFlags.add(flagName);

    let flagVal: string;
    if (eqIdx >= 0) {
      flagVal = raw.slice(eqIdx + 1);
    } else {
      if (i + 1 >= argv.length || argv[i + 1].startsWith('--')) {
        throw new DataRetentionCliError('INVALID_CLI_FLAG', 'A CLI flag requires a value.');
      }
      flagVal = argv[i + 1];
      i += 1;
    }

    if (!flagVal || CONTROL_CHARS_RE.test(flagVal)) {
      throw new DataRetentionCliError('INVALID_CLI_FLAG', 'A CLI flag received an empty or unsafe value.');
    }

    switch (flagName) {
      case '--mode': {
        if (flagVal !== 'dry-run' && flagVal !== 'apply') {
          throw new DataRetentionCliError('INVALID_CLI_FLAG', "Invalid --mode; expected dry-run or apply.");
        }
        mode = flagVal;
        break;
      }
      case '--as-of':
        asOfIso = flagVal;
        break;
      case '--worm-manifest-sha256':
        wormManifestSha256 = flagVal.toLowerCase();
        break;
      case '--mfa-grant-id':
        mfaGrantId = flagVal;
        break;
      case '--actor-role':
        actorRole = flagVal;
        break;
      case '--restore-receipt-id':
        restoreReceiptId = flagVal;
        break;
    }
  }

  return {
    planRequested: planRequested || mode === 'dry-run',
    mode,
    asOfIso,
    wormManifestSha256,
    mfaGrantId,
    actorRole,
    restoreReceiptId,
  };
}

function canonicalSort(value: unknown): unknown {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => canonicalSort(item));
  }
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>).sort()) {
    const val = (value as Record<string, unknown>)[key];
    if (val !== undefined) {
      out[key] = canonicalSort(val);
    }
  }
  return out;
}

function computePlanDigestSha256(planBody: Omit<RetentionPurgePlan, 'planDigestSha256'>): string {
  const canonicalJson = JSON.stringify(canonicalSort(planBody));
  return crypto
    .createHash('sha256')
    .update(RETENTION_PLAN_DOMAIN_TAG, 'utf8')
    .update('\0', 'utf8')
    .update(canonicalJson, 'utf8')
    .digest('hex');
}

/**
 * A re-sealed plan can carry a valid digest yet contradict itself (e.g. an approved
 * apply gate over a legal hold). The digest is not authenticity, so the internal
 * invariants are re-checked here on every verification.
 */
function isRetentionPlanInternallyConsistent(plan: RetentionPurgePlan): boolean {
  if (!Array.isArray(plan.partitions) || !Array.isArray(plan.applyBlockers)) return false;
  const asOfMs = Date.parse(plan.asOfIso);
  if (!Number.isFinite(asOfMs)) return false;

  let eligible = 0;
  let blocked = 0;
  let rows = 0n;
  let anyHold = false;
  let anyInWindow = false;
  for (const p of plan.partitions) {
    const expMs = Date.parse(p.expiresAtIso);
    if (!Number.isFinite(expMs) || typeof p.hasLegalHold !== 'boolean') return false;
    const inside = expMs > asOfMs;
    if (p.insideRetentionWindow !== inside) return false;
    const expected = p.hasLegalHold
      ? 'BLOCKED_LEGAL_HOLD'
      : inside
        ? 'BLOCKED_RETENTION_WINDOW'
        : 'ELIGIBLE_PURGE';
    if (p.disposition !== expected) return false;
    if (p.hasLegalHold) anyHold = true;
    if (inside) anyInWindow = true;
    if (p.disposition === 'ELIGIBLE_PURGE') {
      eligible += 1;
      rows += BigInt(p.rowCount);
    } else {
      blocked += 1;
    }
  }
  if (plan.eligiblePartitionCount !== eligible || plan.blockedPartitionCount !== blocked) return false;
  if (plan.totalEligibleRows !== rows.toString(10)) return false;

  const blockers = new Set(plan.applyBlockers);
  if (blockers.has('ACTIVE_LEGAL_HOLD_BLOCK') !== anyHold) return false;
  if (blockers.has('INSIDE_RETENTION_WINDOW_BLOCK') !== anyInWindow) return false;
  if (plan.applyGateApproved !== (plan.applyBlockers.length === 0)) return false;
  if (plan.applyGateApproved) {
    const ok =
      plan.actorRole === 'ADMIN' &&
      typeof plan.wormManifestSha256 === 'string' &&
      SHA256_HEX_RE.test(plan.wormManifestSha256) &&
      plan.maskedMfaGrantId !== null &&
      plan.restoreReceiptId !== null &&
      blocked === 0;
    if (!ok) return false;
  }
  return true;
}

export function verifyRetentionPlanDigest(plan: RetentionPurgePlan): boolean {
  if (!plan || typeof plan.planDigestSha256 !== 'string' || !SHA256_HEX_RE.test(plan.planDigestSha256)) {
    return false;
  }
  if (plan.destructiveExecutionPerformed !== false) {
    return false;
  }
  if (!isRetentionPlanInternallyConsistent(plan)) {
    return false;
  }
  const { planDigestSha256, ...body } = plan;
  const expected = computePlanDigestSha256(body);
  return crypto.timingSafeEqual(Buffer.from(expected, 'utf8'), Buffer.from(planDigestSha256, 'utf8'));
}

/**
 * Evaluates CLI flags and candidate partitions to build a dry-run or verified
 * apply-ready JSON retention purge plan. Hard blocks `--mode=apply` if any
 * invariant fails. Never writes to filesystem or database.
 */
export function createRetentionPurgePlan(
  argv: readonly string[],
  candidates: readonly RetentionPartitionCandidate[],
  fallbackAsOfIso = new Date().toISOString(),
): RetentionPurgePlan {
  const flags = parseRetentionPurgeCliArgs(argv);
  const asOf = parseIsoStrict(flags.asOfIso ?? fallbackAsOfIso, 'asOfIso');

  if (!Array.isArray(candidates)) {
    throw new DataRetentionCliError('MALFORMED_INPUT', 'Partition candidates must be an array.');
  }

  let validatedRole: PlatformRole | null = null;
  if (flags.actorRole !== null) {
    if (!VALID_ROLES_SET.has(flags.actorRole)) {
      throw new DataRetentionCliError(
        'UNAUTHORIZED_ROLE',
        `Role '${safeEchoToken(flags.actorRole)}' is rejected; only ADMIN, BUYER, AGENCY, WORKER are recognized.`,
      );
    }
    validatedRole = flags.actorRole as PlatformRole;
  }

  // Deduplicate identical (tableName, partitionKey) candidates deterministically
  const byKey = new Map<string, NormalizedRetentionPartition>();
  let dedupedDuplicateCount = 0;

  for (const cand of candidates) {
    if (!cand || typeof cand !== 'object') {
      throw new DataRetentionCliError('MALFORMED_INPUT', 'Malformed partition candidate.');
    }
    if (!TABLE_NAME_RE.test(cand.tableName)) {
      throw new DataRetentionCliError('MALFORMED_INPUT', 'Invalid tableName.');
    }
    if (!PARTITION_KEY_RE.test(cand.partitionKey)) {
      throw new DataRetentionCliError('MALFORMED_INPUT', 'Invalid partitionKey.');
    }
    if (!VALID_CATEGORIES.has(cand.category)) {
      throw new DataRetentionCliError('MALFORMED_INPUT', 'Invalid retention category.');
    }

    const fqn = `${cand.tableName}:${cand.partitionKey}`;
    const exp = parseIsoStrict(cand.expiresAtIso, `${fqn}.expiresAtIso`);
    const count = parseStrictCount(cand.rowCount, fqn);
    if (typeof cand.hasLegalHold !== 'boolean') {
      throw new DataRetentionCliError('MALFORMED_INPUT', `${fqn}.hasLegalHold must be a strict boolean.`);
    }
    const hasLegalHold = cand.hasLegalHold;
    const insideRetentionWindow = exp.ms > asOf.ms;

    let disposition: NormalizedRetentionPartition['disposition'] = 'ELIGIBLE_PURGE';
    if (hasLegalHold) {
      disposition = 'BLOCKED_LEGAL_HOLD';
    } else if (insideRetentionWindow) {
      disposition = 'BLOCKED_RETENTION_WINDOW';
    }

    const normalized: NormalizedRetentionPartition = {
      tableName: cand.tableName,
      partitionKey: cand.partitionKey,
      category: cand.category,
      expiresAtIso: exp.iso,
      rowCount: count.toString(10),
      hasLegalHold,
      insideRetentionWindow,
      disposition,
    };

    const existing = byKey.get(fqn);
    if (existing) {
      if (
        existing.category !== normalized.category ||
        existing.expiresAtIso !== normalized.expiresAtIso ||
        existing.rowCount !== normalized.rowCount ||
        existing.hasLegalHold !== normalized.hasLegalHold
      ) {
        throw new DataRetentionCliError(
          'DUPLICATE_PARTITION_CONFLICT',
          `Conflicting duplicate partition candidate metadata for '${fqn}'.`,
        );
      }
      dedupedDuplicateCount += 1;
      continue;
    }
    byKey.set(fqn, normalized);
  }

  const partitions = [...byKey.values()].sort((a, b) =>
    `${a.tableName}:${a.partitionKey}`.localeCompare(`${b.tableName}:${b.partitionKey}`),
  );

  const hasValidWorm =
    typeof flags.wormManifestSha256 === 'string' && SHA256_HEX_RE.test(flags.wormManifestSha256);
  const hasValidMfa = typeof flags.mfaGrantId === 'string' && SAFE_ID_RE.test(flags.mfaGrantId);
  const hasValidRestore = typeof flags.restoreReceiptId === 'string' && SAFE_ID_RE.test(flags.restoreReceiptId);
  const hasAdminRole = validatedRole === 'ADMIN';

  const legalHoldPartitions = partitions.filter((p) => p.hasLegalHold);
  const inWindowPartitions = partitions.filter((p) => p.insideRetentionWindow);

  const applyBlockers: string[] = [];
  if (!hasAdminRole) {
    applyBlockers.push('ADMIN_ROLE_REQUIRED');
  }
  if (!hasValidWorm) {
    applyBlockers.push('MISSING_WORM_HASH');
  }
  if (!hasValidMfa) {
    applyBlockers.push('MISSING_MFA_GRANT');
  }
  if (!hasValidRestore) {
    applyBlockers.push('MISSING_RESTORE_RECEIPT');
  }
  if (legalHoldPartitions.length > 0) {
    applyBlockers.push('ACTIVE_LEGAL_HOLD_BLOCK');
  }
  if (inWindowPartitions.length > 0) {
    applyBlockers.push('INSIDE_RETENTION_WINDOW_BLOCK');
  }

  // Enforce hard fail-closed blocking on `--mode=apply`
  if (flags.mode === 'apply') {
    if (!hasAdminRole) {
      throw new DataRetentionCliError(
        'ADMIN_ROLE_REQUIRED',
        'Apply mode strictly requires --actor-role=ADMIN.',
      );
    }
    if (!hasValidWorm) {
      throw new DataRetentionCliError(
        'MISSING_WORM_HASH',
        'Apply mode requires valid 64-hex --worm-manifest-sha256 digest.',
      );
    }
    if (!hasValidMfa) {
      throw new DataRetentionCliError(
        'MISSING_MFA_GRANT',
        'Apply mode requires valid --mfa-grant-id step-up grant.',
      );
    }
    if (!hasValidRestore) {
      throw new DataRetentionCliError(
        'MISSING_RESTORE_RECEIPT',
        'Apply mode requires verified --restore-receipt-id.',
      );
    }
    if (legalHoldPartitions.length > 0) {
      throw new DataRetentionCliError(
        'ACTIVE_LEGAL_HOLD_BLOCK',
        `Apply mode blocked: ${legalHoldPartitions.length} partition(s) have active legal-hold flags.`,
      );
    }
    if (inWindowPartitions.length > 0) {
      throw new DataRetentionCliError(
        'INSIDE_RETENTION_WINDOW_BLOCK',
        `Apply mode blocked: ${inWindowPartitions.length} partition(s) remain inside statutory retention window.`,
      );
    }
  }

  let eligiblePartitionCount = 0;
  let blockedPartitionCount = 0;
  let totalEligibleRows = 0n;

  for (const p of partitions) {
    if (p.disposition === 'ELIGIBLE_PURGE') {
      eligiblePartitionCount += 1;
      totalEligibleRows += BigInt(p.rowCount);
    } else {
      blockedPartitionCount += 1;
    }
  }

  const planBody: Omit<RetentionPurgePlan, 'planDigestSha256'> = {
    schemaVersion: RETENTION_PLAN_SCHEMA_VERSION,
    domainTag: RETENTION_PLAN_DOMAIN_TAG,
    mode: flags.mode,
    destructiveExecutionPerformed: false,
    applyGateApproved: applyBlockers.length === 0,
    asOfIso: asOf.iso,
    actorRole: validatedRole,
    wormManifestSha256: hasValidWorm ? flags.wormManifestSha256 : null,
    maskedMfaGrantId: maskId(hasValidMfa ? flags.mfaGrantId : null),
    restoreReceiptId: hasValidRestore ? flags.restoreReceiptId : null,
    dedupedDuplicateCount,
    eligiblePartitionCount,
    blockedPartitionCount,
    totalEligibleRows: totalEligibleRows.toString(10),
    partitions,
    applyBlockers,
  };

  return {
    ...planBody,
    planDigestSha256: computePlanDigestSha256(planBody),
  };
}
