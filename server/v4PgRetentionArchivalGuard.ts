/**
 * AtithiOps V4 — Zero-Dependency PostgreSQL 16 Partition & Retention Archival Guard
 *
 * Enforces strict multi-tenant PostgreSQL 16 partition hygiene and fail-closed
 * archival / drop safety gates:
 *   - Strict partition & identifier validation (`<base_table>_yYYYYmMM`, `[a-z][a-z0-9_]*`, <= 63 bytes)
 *   - Retention policies (`audit_chain` 8y locked, `tax_payroll_ledger` 8y locked,
 *     `attendance_shifts` 3y, `webhook_events` 90d, `notifications_log` 180d)
 *   - Deterministic DDL generation with `ENABLE ROW LEVEL SECURITY`,
 *     `FORCE ROW LEVEL SECURITY`, and `tenant_isolation` scoping `app.tenant_id`
 *   - Fail-closed drop/archive checks: legal hold, retention window, verified SHA-256
 *     manifest checksum, `ADMIN`-only checker role with MFA step-up, and restore receipt
 *
 * Zero external runtime dependencies (zero `import` / `require`).
 */

export const ALLOWED_FOUR_ROLES = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER'] as const;
export type AllowedFourRole = (typeof ALLOWED_FOUR_ROLES)[number];

export const RETENTION_CLASS_POLICIES = {
  audit_chain: {
    retentionClass: 'audit_chain',
    minRetentionDays: 2922, // 8 years statutory financial & audit log retention
    minRetentionLabel: '8y',
    legalHoldLocked: true,
    description: 'Hash-chained tamper-evident audit journals',
  },
  tax_payroll_ledger: {
    retentionClass: 'tax_payroll_ledger',
    minRetentionDays: 2922, // 8 years GST / TDS / EPFO / ESIC statutory ledger retention
    minRetentionLabel: '8y',
    legalHoldLocked: true,
    description: 'Immutable GST, TDS/TCS, and direct DBT payroll ledgers',
  },
  attendance_shifts: {
    retentionClass: 'attendance_shifts',
    minRetentionDays: 1095, // 3 years operational muster & attendance history
    minRetentionLabel: '3y',
    legalHoldLocked: false,
    description: 'QR attendance scans, muster rolls, and shift completions',
  },
  webhook_events: {
    retentionClass: 'webhook_events',
    minRetentionDays: 90,
    minRetentionLabel: '90d',
    legalHoldLocked: false,
    description: 'Idempotent RazorpayX / WhatsApp webhook replay logs',
  },
  notifications_log: {
    retentionClass: 'notifications_log',
    minRetentionDays: 180,
    minRetentionLabel: '180d',
    legalHoldLocked: false,
    description: 'Masked WhatsApp / SMS / push delivery dispatch receipts',
  },
} as const;

export type RetentionClass = keyof typeof RETENTION_CLASS_POLICIES;

/**
 * Own-property lookup only. The `in` operator is true for inherited keys ('constructor', 'toString', '__proto__'),
 * which previously let a forged retentionClass skip the retention window AND the 8y legal-hold lock (fail-open).
 */
export function isRetentionClass(value: unknown): value is RetentionClass {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(RETENTION_CLASS_POLICIES, value);
}

export type ArchivalBlockCode =
  | 'INVALID_PARTITION_NAME'
  | 'INVALID_IDENTIFIER'
  | 'INVALID_RETENTION_CLASS'
  | 'INVALID_TIMESTAMP'
  | 'LEGAL_HOLD_ACTIVE'
  | 'WITHIN_MINIMUM_RETENTION_WINDOW'
  | 'MISSING_ARCHIVE_CHECKSUM'
  | 'MISSING_WORM_STORAGE_URI'
  | 'FORBIDDEN_ROLE'
  | 'CHECKER_ROLE_NOT_ADMIN'
  | 'MFA_STEP_UP_REQUIRED'
  | 'MISSING_RESTORE_VERIFICATION_RECEIPT';

export interface ChildPartitionSpec {
  schema?: string;
  baseTable: string;
  year: number;
  month: number;
  retentionClass: RetentionClass;
  tenantColumn?: string;
  partitionName?: string;
}

export interface GeneratedPartitionDdl {
  schema: string;
  baseTable: string;
  partitionName: string;
  retentionClass: RetentionClass;
  rangeStartIso: string;
  rangeEndIso: string;
  rlsEnabled: true;
  rlsForced: true;
  statements: readonly string[];
  sqlScript: string;
}

export interface PartitionDropPlan {
  schema?: string;
  baseTable: string;
  partitionName: string;
  retentionClass: RetentionClass;
  partitionEndIso: string;
  evaluatedAtIso: string;
  explicitLegalHold?: boolean;
  archiveManifestSha256?: string | null;
  archiveWormUri?: string | null;
  checkerRole?: string | null;
  checkerActorId?: string | null;
  checkerMfaVerified?: boolean;
  checkerMfaGrantId?: string | null;
  restoreTestPassed?: boolean;
  restoreVerificationReceiptId?: string | null;
}

export interface PartitionDropDecision {
  partitionName: string;
  baseTable: string;
  retentionClass: RetentionClass | string;
  allowed: boolean;
  status: 'APPROVED_FOR_ARCHIVE_DROP' | 'BLOCKED';
  blockCodes: readonly ArchivalBlockCode[];
  reasons: readonly string[];
  ageDays: number | null;
  minRetentionDays: number | null;
  archiveDdl: readonly string[];
}

const PG_IDENT_RE = /^[a-z][a-z0-9_]{0,62}$/;
const PARTITION_NAME_RE = /^([a-z][a-z0-9_]+)_y(\d{4})m(0[1-9]|1[0-2])$/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;
const WORM_URI_RE = /^(?:s3|gs):\/\/[a-z0-9][a-z0-9.-]{2,62}\/[A-Za-z0-9._/-]+$/;
const OPAQUE_ID_RE = /^[A-Za-z0-9._:-]{6,128}$/;
const ISO_TS_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|([+-])(\d{2}):(\d{2}))$/;

const ALLOWED_ROLE_SET = new Set<string>(ALLOWED_FOUR_ROLES);
const FORBIDDEN_ROLES = new Set<string>(['SYSTEM', 'OPERATOR', 'SUPER_ADMIN']);
const RESERVED_SQL_WORDS = new Set<string>([
  'select', 'insert', 'update', 'delete', 'drop', 'truncate', 'alter', 'create', 'union', 'where', 'table', 'user',
]);

export function validatePgIdentifier(raw: unknown, label = 'identifier'): { ok: true; value: string } | { ok: false; error: string } {
  if (typeof raw !== 'string') {
    return { ok: false, error: `${label} must be a lowercase string` };
  }
  if (!PG_IDENT_RE.test(raw) || raw.length > 63 || RESERVED_SQL_WORDS.has(raw)) {
    return { ok: false, error: `Unsafe or invalid PostgreSQL ${label}: "${raw}"` };
  }
  return { ok: true, value: raw };
}

/** WORM URI must match the scheme/bucket/key pattern AND have no empty, '.', or '..' key segments. */
function isSafeWormUri(uri: string): boolean {
  if (!WORM_URI_RE.test(uri)) return false;
  const keySegments = uri.replace(/^(?:s3|gs):\/\/[^/]+\//, '').split('/');
  return keySegments.every((seg) => seg.length > 0 && seg !== '.' && seg !== '..');
}

export function parseStrictPartitionName(
  partitionName: unknown,
  expectedBaseTable?: string
): { ok: true; baseTable: string; year: number; month: number; name: string } | { ok: false; error: string } {
  if (typeof partitionName !== 'string' || partitionName.length > 63) {
    return { ok: false, error: 'Partition name must be a string <= 63 characters' };
  }
  const m = PARTITION_NAME_RE.exec(partitionName);
  if (!m) {
    return { ok: false, error: `Partition "${partitionName}" must match <base_table>_yYYYYmMM` };
  }
  const baseTable = m[1];
  const baseCheck = validatePgIdentifier(baseTable, 'baseTable');
  if (!baseCheck.ok) return { ok: false, error: baseCheck.error };

  const year = Number.parseInt(m[2], 10);
  const month = Number.parseInt(m[3], 10);
  if (year < 2020 || year > 2100) {
    return { ok: false, error: `Partition year ${year} out of supported range 2020..2100` };
  }
  if (expectedBaseTable !== undefined && baseTable !== expectedBaseTable) {
    return { ok: false, error: `Partition "${partitionName}" does not belong to baseTable "${expectedBaseTable}"` };
  }
  return { ok: true, baseTable, year, month, name: partitionName };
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

/**
 * Generates parameterized-safe PG16 child partition DDL with mandatory
 * `ENABLE ROW LEVEL SECURITY`, `FORCE ROW LEVEL SECURITY`, and `tenant_isolation` policy.
 */
export function generateChildPartitionDdl(spec: ChildPartitionSpec): GeneratedPartitionDdl {
  const schemaCheck = validatePgIdentifier(spec.schema ?? 'atithi_product_v1', 'schema');
  if (!schemaCheck.ok) throw new Error(schemaCheck.error);

  const tableCheck = validatePgIdentifier(spec.baseTable, 'baseTable');
  if (!tableCheck.ok) throw new Error(tableCheck.error);

  const tenantColCheck = validatePgIdentifier(spec.tenantColumn ?? 'tenant_id', 'tenantColumn');
  if (!tenantColCheck.ok) throw new Error(tenantColCheck.error);

  if (!isRetentionClass(spec.retentionClass)) {
    throw new Error(`Unsupported retentionClass "${String(spec.retentionClass)}"`);
  }
  if (!Number.isInteger(spec.year) || spec.year < 2020 || spec.year > 2100) {
    throw new Error(`Invalid partition year ${String(spec.year)}`);
  }
  if (!Number.isInteger(spec.month) || spec.month < 1 || spec.month > 12) {
    throw new Error(`Invalid partition month ${String(spec.month)}`);
  }

  const mm = String(spec.month).padStart(2, '0');
  const expectedName = `${tableCheck.value}_y${spec.year}m${mm}`;
  const candidateName = spec.partitionName ?? expectedName;
  const partCheck = parseStrictPartitionName(candidateName, tableCheck.value);
  if (!partCheck.ok) throw new Error(partCheck.error);
  if (candidateName !== expectedName) {
    throw new Error(`Partition name "${candidateName}" mismatch expected "${expectedName}"`);
  }

  const nextYear = spec.month === 12 ? spec.year + 1 : spec.year;
  const nextMonth = spec.month === 12 ? '01' : String(spec.month + 1).padStart(2, '0');
  const rangeStartIso = `${spec.year}-${mm}-01T00:00:00Z`;
  const rangeEndIso = `${nextYear}-${nextMonth}-01T00:00:00Z`;

  const fqPartition = `${schemaCheck.value}.${candidateName}`;
  const fqBase = `${schemaCheck.value}.${tableCheck.value}`;
  const statements: readonly string[] = [
    `CREATE TABLE IF NOT EXISTS ${fqPartition} PARTITION OF ${fqBase} FOR VALUES FROM ('${rangeStartIso}') TO ('${rangeEndIso}');`,
    `ALTER TABLE ${fqPartition} ENABLE ROW LEVEL SECURITY;`,
    `ALTER TABLE ${fqPartition} FORCE ROW LEVEL SECURITY;`,
    `DROP POLICY IF EXISTS tenant_isolation ON ${fqPartition};`,
    `CREATE POLICY tenant_isolation ON ${fqPartition} USING (${tenantColCheck.value} = atithi_product_v1.require_tenant_id()) WITH CHECK (${tenantColCheck.value} = atithi_product_v1.require_tenant_id());`,
  ];

  return {
    schema: schemaCheck.value,
    baseTable: tableCheck.value,
    partitionName: candidateName,
    retentionClass: spec.retentionClass,
    rangeStartIso,
    rangeEndIso,
    rlsEnabled: true,
    rlsForced: true,
    statements,
    sqlScript: `${statements.join('\n')}\n`,
  };
}

/**
 * Evaluates whether an expired monthly child partition may safely be archived/dropped.
 * Fails closed if ANY statutory, legal-hold, checksum, RBAC/MFA, or restore gate is unmet.
 */
export function evaluatePartitionDropSafety(plan: PartitionDropPlan): PartitionDropDecision {
  const blockCodes: ArchivalBlockCode[] = [];
  const reasons: string[] = [];

  const schemaCheck = validatePgIdentifier(plan.schema ?? 'atithi_product_v1', 'schema');
  if (!schemaCheck.ok) {
    blockCodes.push('INVALID_IDENTIFIER');
    reasons.push(schemaCheck.error);
  }

  const baseCheck = validatePgIdentifier(plan.baseTable, 'baseTable');
  if (!baseCheck.ok) {
    blockCodes.push('INVALID_IDENTIFIER');
    reasons.push(baseCheck.error);
  }

  const partCheck = parseStrictPartitionName(plan.partitionName, baseCheck.ok ? baseCheck.value : undefined);
  if (!partCheck.ok) {
    blockCodes.push('INVALID_PARTITION_NAME');
    reasons.push(partCheck.error);
  }

  const hasValidRetentionClass = isRetentionClass(plan.retentionClass);
  if (!hasValidRetentionClass) {
    blockCodes.push('INVALID_RETENTION_CLASS');
    reasons.push(`Unsupported retentionClass "${String(plan.retentionClass)}"`);
  }
  const policy = hasValidRetentionClass ? RETENTION_CLASS_POLICIES[plan.retentionClass as RetentionClass] : null;

  const endMs = parseStrictIsoMs(plan.partitionEndIso);
  const evalMs = parseStrictIsoMs(plan.evaluatedAtIso);
  let ageDays: number | null = null;
  if (endMs === null || evalMs === null) {
    blockCodes.push('INVALID_TIMESTAMP');
    reasons.push('partitionEndIso and evaluatedAtIso must be valid ISO-8601 timestamps');
  } else {
    ageDays = Math.floor((evalMs - endMs) / 86_400_000);
    if (policy && ageDays < policy.minRetentionDays) {
      blockCodes.push('WITHIN_MINIMUM_RETENTION_WINDOW');
      reasons.push(
        `Partition age (${ageDays}d) is inside minimum retention window (${policy.minRetentionDays}d / ${policy.minRetentionLabel})`
      );
    }
  }

  // (a) Legal hold lock check
  if (policy?.legalHoldLocked || plan.explicitLegalHold === true) {
    blockCodes.push('LEGAL_HOLD_ACTIVE');
    reasons.push(
      policy?.legalHoldLocked
        ? `Retention class "${policy.retentionClass}" carries mandatory 8-year statutory legal-hold lock`
        : 'Explicit legal hold is active on partition'
    );
  }

  // (c) Verified SHA-256 WORM archive checksum check
  if (typeof plan.archiveManifestSha256 !== 'string' || !SHA256_HEX_RE.test(plan.archiveManifestSha256)) {
    blockCodes.push('MISSING_ARCHIVE_CHECKSUM');
    reasons.push('Verified 64-hex SHA-256 archive manifest checksum is required before partition drop');
  }
  if (typeof plan.archiveWormUri !== 'string' || !isSafeWormUri(plan.archiveWormUri)) {
    blockCodes.push('MISSING_WORM_STORAGE_URI');
    reasons.push('Valid WORM archive URI (s3:// or gs://) is required');
  }

  // (d) Checker role (`ADMIN` ONLY — forbids BUYER/AGENCY/WORKER/SYSTEM) + MFA step-up
  const upperRole = typeof plan.checkerRole === 'string' ? plan.checkerRole.trim().toUpperCase() : '';
  if (FORBIDDEN_ROLES.has(upperRole)) {
    blockCodes.push('FORBIDDEN_ROLE');
    reasons.push(`Forbidden role "${upperRole}" rejected (strictly 4 roles only: ADMIN|BUYER|AGENCY|WORKER)`);
  } else if (!ALLOWED_ROLE_SET.has(upperRole) || upperRole !== 'ADMIN') {
    blockCodes.push('CHECKER_ROLE_NOT_ADMIN');
    reasons.push('Dual-control archival drop strictly requires checkerRole === "ADMIN"');
  }

  if (
    plan.checkerMfaVerified !== true ||
    typeof plan.checkerMfaGrantId !== 'string' ||
    !OPAQUE_ID_RE.test(plan.checkerMfaGrantId) ||
    typeof plan.checkerActorId !== 'string' ||
    !OPAQUE_ID_RE.test(plan.checkerActorId)
  ) {
    blockCodes.push('MFA_STEP_UP_REQUIRED');
    reasons.push('Verified ADMIN MFA step-up grant and checkerActorId are required');
  }

  // (e) Restore verification receipt
  if (
    plan.restoreTestPassed !== true ||
    typeof plan.restoreVerificationReceiptId !== 'string' ||
    !OPAQUE_ID_RE.test(plan.restoreVerificationReceiptId)
  ) {
    blockCodes.push('MISSING_RESTORE_VERIFICATION_RECEIPT');
    reasons.push('Verified WORM archive restore drill receipt is required before DROP TABLE');
  }

  const uniqueCodes = [...new Set(blockCodes)].sort();
  const allowed = uniqueCodes.length === 0;
  const archiveDdl: readonly string[] =
    allowed && schemaCheck.ok && baseCheck.ok && partCheck.ok
      ? [
          `ALTER TABLE ${schemaCheck.value}.${baseCheck.value} DETACH PARTITION ${schemaCheck.value}.${partCheck.name} CONCURRENTLY;`,
          `DROP TABLE ${schemaCheck.value}.${partCheck.name};`,
        ]
      : [];

  return {
    partitionName: String(plan.partitionName),
    baseTable: String(plan.baseTable),
    retentionClass: String(plan.retentionClass),
    allowed,
    status: allowed ? 'APPROVED_FOR_ARCHIVE_DROP' : 'BLOCKED',
    blockCodes: uniqueCodes,
    reasons,
    ageDays,
    minRetentionDays: policy ? policy.minRetentionDays : null,
    archiveDdl,
  };
}

/**
 * Evaluates and sorts a batch of partition archival plans deterministically by
 * `(retentionClass, partitionName)` without mutating input arrays.
 */
export function planPartitionArchivalBatch(
  plans: readonly PartitionDropPlan[]
): readonly PartitionDropDecision[] {
  return [...plans]
    .sort((a, b) => {
      const clsCmp = String(a.retentionClass).localeCompare(String(b.retentionClass));
      if (clsCmp !== 0) return clsCmp;
      return String(a.partitionName).localeCompare(String(b.partitionName));
    })
    .map((plan) => evaluatePartitionDropSafety(plan));
}
