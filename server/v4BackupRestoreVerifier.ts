/**
 * AtithiOps V4 — Zero-Dependency PostgreSQL 16 Backup & Restore Integrity Verifier
 *
 * Disaster Recovery Invariants Enforced (Fail-Closed):
 *   1. PostgreSQL major version pinned at `16` (`pgMajorVersion === 16`).
 *   2. Backup manifest SHA-256 checksum parity across every dump/WAL artifact using
 *      constant-time comparison (`crypto.timingSafeEqual`).
 *   3. Exact pre-backup vs post-restore table & row-count reconciliation using
 *      strict `bigint` / decimal integer strings (immune to `Number()` precision loss).
 *   4. `FORCE ROW LEVEL SECURITY` (`rlsEnabled && forceRlsEnabled`) verified intact
 *      post-restore on EVERY table carrying a `tenant_id` column, plus `app_runtime`
 *      non-superuser / `NOBYPASSRLS` verification.
 *   5. Hard SLA bounds: `RPO <= 15 minutes` (900s) and `RTO <= 60 minutes` (3600s).
 *   6. Immutable audit-chain digest continuity (`headSeq`, `chainLength`, `headDigestHex`)
 *      preserved byte-for-byte from pre-backup checkpoint to post-restore ledger.
 */

import crypto from 'node:crypto';

export const MAX_ALLOWED_RPO_MINUTES = 15 as const;
export const MAX_ALLOWED_RTO_MINUTES = 60 as const;
export const MAX_ALLOWED_RPO_SECONDS = MAX_ALLOWED_RPO_MINUTES * 60; // 900
export const MAX_ALLOWED_RTO_SECONDS = MAX_ALLOWED_RTO_MINUTES * 60; // 3600
export const REQUIRED_PG_MAJOR_VERSION = 16 as const;
export const DR_REPORT_DOMAIN_TAG = 'ATITHIOPS_V4_PG16_DR_REPORT_V1' as const;

export type CountInput = bigint | string;

export type DrFailureCode =
  | 'INVALID_INPUT'
  | 'UNSUPPORTED_PG_VERSION'
  | 'EMPTY_MANIFEST'
  | 'DUPLICATE_ARTIFACT'
  | 'INVALID_ARTIFACT_CHECKSUM'
  | 'MANIFEST_CHECKSUM_MISMATCH'
  | 'DUPLICATE_TABLE_ENTRY'
  | 'INVALID_ROW_COUNT'
  | 'MISSING_RESTORED_TABLE'
  | 'ROW_COUNT_MISMATCH'
  | 'RLS_NOT_ENABLED'
  | 'FORCE_RLS_MISSING'
  | 'PRIVILEGED_ROLE_DRIFT'
  | 'INVALID_SLA_TIMESTAMPS'
  | 'INVALID_SLA_THRESHOLD'
  | 'RPO_SLA_BREACH'
  | 'RTO_SLA_BREACH'
  | 'INVALID_AUDIT_CHECKPOINT'
  | 'AUDIT_CHAIN_CONTINUITY_BROKEN'
  | 'AUDIT_CHAIN_DIGEST_MISMATCH'
  | 'SECRET_OR_CREDENTIAL_LEAK';

export interface DrFailure {
  readonly code: DrFailureCode;
  readonly target: string;
  readonly message: string;
}

export interface BackupArtifactChecksum {
  readonly artifactName: string;
  readonly expectedSha256: string;
  readonly actualSha256: string;
  readonly sizeBytes: number;
}

export interface TableRestoreSnapshot {
  readonly schema: string;
  readonly table: string;
  readonly hasTenantIdColumn: boolean;
  readonly preBackupRowCount: CountInput;
  readonly postRestoreRowCount: CountInput;
  readonly postRestoreRlsEnabled: boolean;
  readonly postRestoreForceRlsEnabled: boolean;
}

export interface RuntimeRolePosture {
  readonly roleName: string;
  readonly isSuperuser: boolean;
  readonly canBypassRls: boolean;
}

export interface AuditChainCheckpoint {
  readonly headSeq: number;
  readonly chainLength: number;
  readonly headDigestHex: string;
}

export interface DrBackupRestoreInput {
  readonly drillId: string;
  readonly environment: string;
  readonly pgMajorVersion: number | string;
  readonly artifacts: readonly BackupArtifactChecksum[];
  readonly tables: readonly TableRestoreSnapshot[];
  readonly runtimeRole?: RuntimeRolePosture;
  readonly rpoWindow: {
    readonly lastCommittedPointIso: string;
    readonly outageOrCutoffIso: string;
    readonly maxRpoMinutes?: number;
  };
  readonly rtoWindow: {
    readonly restoreStartedIso: string;
    readonly restoreVerifiedIso: string;
    readonly maxRtoMinutes?: number;
  };
  readonly auditChain: {
    readonly preBackup: AuditChainCheckpoint;
    readonly postRestore: AuditChainCheckpoint;
  };
  readonly expectedManifestDigestSha256?: string;
}

export interface DrVerificationReport {
  readonly domainTag: typeof DR_REPORT_DOMAIN_TAG;
  readonly drillId: string;
  readonly environment: string;
  readonly pgMajorVersion: number;
  readonly verdict: 'RESTORE_VERIFIED' | 'RESTORE_FAILED';
  readonly verified: boolean;
  readonly artifactCount: number;
  readonly manifestDigestSha256: string;
  readonly tableCount: number;
  readonly tenantScopedTableCount: number;
  readonly totalRowsReconciled: string;
  readonly rpoSeconds: number;
  readonly rtoSeconds: number;
  readonly auditChainVerified: boolean;
  readonly failures: readonly DrFailure[];
  readonly reportDigestSha256: string;
}

export class DrVerifierError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'DrVerifierError';
    this.code = code;
  }
}

const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;
const SAFE_IDENT_RE = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;
const SAFE_ARTIFACT_RE = /^[A-Za-z0-9._/-]{2,180}$/;
const CONTROL_CHAR_RE = /[\r\n\0\x00-\x1f\x7f]/;
const UNSIGNED_INT_STR_RE = /^(?:0|[1-9]\d*)$/;

const CREDENTIAL_LEAK_PATTERNS: readonly RegExp[] = [
  /\bpostgres(?:ql)?:\/\/[^:\s]+:[^@\s]+@/i,
  /\bPGPASSWORD\s*=/i,
  new RegExp(`\\b${'ghp_'}[A-Za-z0-9]{10,}`),
  new RegExp(`\\b${'sk_'}${'live_'}[A-Za-z0-9]{10,}`),
  new RegExp(`\\b${'rzp_'}${'live_'}[A-Za-z0-9]{10,}`),
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
];

function timingSafeHexEquals(a: string, b: string): boolean {
  if (!SHA256_HEX_RE.test(a) || !SHA256_HEX_RE.test(b)) return false;
  const bufA = Buffer.from(a.toLowerCase(), 'hex');
  const bufB = Buffer.from(b.toLowerCase(), 'hex');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function assertSafeText(val: unknown, field: string): string {
  if (typeof val !== 'string' || val.trim().length === 0 || CONTROL_CHAR_RE.test(val)) {
    throw new DrVerifierError('INVALID_INPUT', `${field} must be a clean non-empty string.`);
  }
  const trimmed = val.trim();
  for (const re of CREDENTIAL_LEAK_PATTERNS) {
    if (re.test(trimmed)) {
      throw new DrVerifierError('SECRET_OR_CREDENTIAL_LEAK', `${field} contains forbidden secret or DB credential.`);
    }
  }
  return trimmed;
}

function parsePgMajorVersion(raw: number | string): number {
  if (typeof raw === 'number') {
    return Number.isInteger(raw) ? raw : -1;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    const m = trimmed.match(/^(\d+)(?:\.\d+)?$/);
    return m ? Number(m[1]) : -1;
  }
  return -1;
}

function parseStrictNonNegativeCount(raw: unknown): bigint | null {
  if (typeof raw === 'bigint') {
    return raw >= 0n ? raw : null;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!UNSIGNED_INT_STR_RE.test(trimmed)) return null;
    return BigInt(trimmed);
  }
  return null;
}

function canonicalManifestDigest(artifacts: readonly BackupArtifactChecksum[]): string {
  const normalized = [...artifacts]
    .map((a) => ({
      name: a.artifactName.trim(),
      sha256: a.actualSha256.trim().toLowerCase(),
      sizeBytes: a.sizeBytes,
    }))
    .sort((x, y) => x.name.localeCompare(y.name));
  return crypto
    .createHash('sha256')
    .update(`PG16_MANIFEST_V1|${JSON.stringify(normalized)}`, 'utf8')
    .digest('hex');
}

function computeReportDigest(
  body: Omit<DrVerificationReport, 'reportDigestSha256'>,
): string {
  const sortVal = (v: unknown): unknown => {
    if (v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map(sortVal);
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v as Record<string, unknown>).sort()) {
      out[k] = sortVal((v as Record<string, unknown>)[k]);
    }
    return out;
  };
  return crypto
    .createHash('sha256')
    .update(`${DR_REPORT_DOMAIN_TAG}|${JSON.stringify(sortVal(body))}`, 'utf8')
    .digest('hex');
}

function deepFreeze<T>(obj: T): T {
  if (obj !== null && typeof obj === 'object') {
    Object.freeze(obj);
    for (const k of Object.keys(obj as Record<string, unknown>)) {
      deepFreeze((obj as Record<string, unknown>)[k]);
    }
  }
  return obj;
}

export function verifyBackupRestoreIntegrity(
  input: DrBackupRestoreInput,
): DrVerificationReport {
  if (!input || typeof input !== 'object') {
    throw new DrVerifierError('INVALID_INPUT', 'Backup/restore verification input must be an object.');
  }

  const drillId = assertSafeText(input.drillId, 'drillId');
  const environment = assertSafeText(input.environment, 'environment');
  const failures: DrFailure[] = [];

  // 1. PostgreSQL 16 major version check
  const pgMajorVersion = parsePgMajorVersion(input.pgMajorVersion);
  if (pgMajorVersion !== REQUIRED_PG_MAJOR_VERSION) {
    failures.push({
      code: 'UNSUPPORTED_PG_VERSION',
      target: 'pgMajorVersion',
      message: `PostgreSQL major version must be 16 (got ${String(input.pgMajorVersion)}).`,
    });
  }

  // 2. Artifact checksum & manifest integrity
  const seenArtifacts = new Set<string>();
  const artifacts = Array.isArray(input.artifacts) ? input.artifacts : [];
  if (artifacts.length === 0) {
    failures.push({
      code: 'EMPTY_MANIFEST',
      target: 'artifacts',
      message: 'Backup manifest must contain at least one verified dump or WAL artifact.',
    });
  }

  for (const art of artifacts) {
    const cleanName = assertSafeText(art?.artifactName, 'artifactName');
    if (!SAFE_ARTIFACT_RE.test(cleanName)) {
      failures.push({
        code: 'INVALID_ARTIFACT_CHECKSUM',
        target: cleanName,
        message: `Unsafe or malformed artifact name "${cleanName}".`,
      });
      continue;
    }
    if (seenArtifacts.has(cleanName)) {
      failures.push({
        code: 'DUPLICATE_ARTIFACT',
        target: cleanName,
        message: `Duplicate artifact entry "${cleanName}" in manifest.`,
      });
    }
    seenArtifacts.add(cleanName);

    if (!Number.isSafeInteger(art.sizeBytes) || art.sizeBytes <= 0) {
      failures.push({
        code: 'INVALID_ARTIFACT_CHECKSUM',
        target: cleanName,
        message: `Artifact "${cleanName}" must have positive sizeBytes.`,
      });
    }
    if (!SHA256_HEX_RE.test(art.expectedSha256) || !SHA256_HEX_RE.test(art.actualSha256)) {
      failures.push({
        code: 'INVALID_ARTIFACT_CHECKSUM',
        target: cleanName,
        message: `Artifact "${cleanName}" requires valid 64-hex SHA-256 digests.`,
      });
    } else if (!timingSafeHexEquals(art.expectedSha256, art.actualSha256)) {
      failures.push({
        code: 'MANIFEST_CHECKSUM_MISMATCH',
        target: cleanName,
        message: `SHA-256 checksum mismatch for backup artifact "${cleanName}".`,
      });
    }
  }

  const manifestDigestSha256 =
    artifacts.length > 0 ? canonicalManifestDigest(artifacts) : ''.padStart(64, '0');
  if (input.expectedManifestDigestSha256 !== undefined) {
    if (!timingSafeHexEquals(input.expectedManifestDigestSha256, manifestDigestSha256)) {
      failures.push({
        code: 'MANIFEST_CHECKSUM_MISMATCH',
        target: 'manifestDigestSha256',
        message: 'Computed manifest SHA-256 digest does not match expectedManifestDigestSha256.',
      });
    }
  }

  // 3. Table row reconciliation + FORCE RLS enforcement on every tenant_id table
  const tables = Array.isArray(input.tables) ? input.tables : [];
  if (tables.length === 0) {
    failures.push({
      code: 'MISSING_RESTORED_TABLE',
      target: 'tables',
      message: 'Table reconciliation list cannot be empty.',
    });
  }

  const seenTables = new Set<string>();
  let tenantScopedTableCount = 0;
  let totalRowsReconciled = 0n;

  for (const tbl of tables) {
    const schema = assertSafeText(tbl?.schema, 'table.schema');
    const tableName = assertSafeText(tbl?.table, 'table.table');
    if (!SAFE_IDENT_RE.test(schema) || !SAFE_IDENT_RE.test(tableName)) {
      failures.push({
        code: 'INVALID_INPUT',
        target: `${schema}.${tableName}`,
        message: `Invalid SQL identifier "${schema}.${tableName}".`,
      });
      continue;
    }
    const fqn = `${schema}.${tableName}`;
    if (seenTables.has(fqn)) {
      failures.push({
        code: 'DUPLICATE_TABLE_ENTRY',
        target: fqn,
        message: `Duplicate table reconciliation entry "${fqn}".`,
      });
    }
    seenTables.add(fqn);

    const pre = parseStrictNonNegativeCount(tbl.preBackupRowCount);
    const post = parseStrictNonNegativeCount(tbl.postRestoreRowCount);
    if (pre === null || post === null) {
      failures.push({
        code: 'INVALID_ROW_COUNT',
        target: fqn,
        message: `Table "${fqn}" must specify non-negative BigInt or integer-string row counts (numbers forbidden).`,
      });
    } else if (pre !== post) {
      failures.push({
        code: 'ROW_COUNT_MISMATCH',
        target: fqn,
        message: `Table "${fqn}" row count mismatch (pre=${pre.toString(10)}, post=${post.toString(10)}).`,
      });
    } else {
      totalRowsReconciled += post;
    }

    if (tbl.hasTenantIdColumn) {
      tenantScopedTableCount += 1;
      if (tbl.postRestoreRlsEnabled !== true) {
        failures.push({
          code: 'RLS_NOT_ENABLED',
          target: fqn,
          message: `Tenant-scoped table "${fqn}" is missing ENABLE ROW LEVEL SECURITY post-restore.`,
        });
      }
      if (tbl.postRestoreForceRlsEnabled !== true) {
        failures.push({
          code: 'FORCE_RLS_MISSING',
          target: fqn,
          message: `Tenant-scoped table "${fqn}" is missing FORCE ROW LEVEL SECURITY post-restore.`,
        });
      }
    }
  }

  // Optional runtime role privilege drift check
  if (input.runtimeRole) {
    const roleName = assertSafeText(input.runtimeRole.roleName, 'runtimeRole.roleName');
    if (input.runtimeRole.isSuperuser || input.runtimeRole.canBypassRls) {
      failures.push({
        code: 'PRIVILEGED_ROLE_DRIFT',
        target: roleName,
        message: `Runtime role "${roleName}" gained SUPERUSER or BYPASSRLS post-restore.`,
      });
    }
  }

  // 4. RPO <= 15m and RTO <= 60m SLA verification
  let rpoSeconds = -1;
  let rtoSeconds = -1;

  const rpoMaxMin = input.rpoWindow?.maxRpoMinutes ?? MAX_ALLOWED_RPO_MINUTES;
  const rtoMaxMin = input.rtoWindow?.maxRtoMinutes ?? MAX_ALLOWED_RTO_MINUTES;
  if (
    !Number.isFinite(rpoMaxMin) ||
    rpoMaxMin <= 0 ||
    rpoMaxMin > MAX_ALLOWED_RPO_MINUTES ||
    !Number.isFinite(rtoMaxMin) ||
    rtoMaxMin <= 0 ||
    rtoMaxMin > MAX_ALLOWED_RTO_MINUTES
  ) {
    failures.push({
      code: 'INVALID_SLA_THRESHOLD',
      target: 'slaThresholds',
      message: `SLA caps cannot exceed RPO=${MAX_ALLOWED_RPO_MINUTES}m or RTO=${MAX_ALLOWED_RTO_MINUTES}m.`,
    });
  }

  const effectiveRpoMaxSec =
    Math.min(
      Number.isFinite(rpoMaxMin) && rpoMaxMin > 0 ? rpoMaxMin : MAX_ALLOWED_RPO_MINUTES,
      MAX_ALLOWED_RPO_MINUTES,
    ) * 60;
  const effectiveRtoMaxSec =
    Math.min(
      Number.isFinite(rtoMaxMin) && rtoMaxMin > 0 ? rtoMaxMin : MAX_ALLOWED_RTO_MINUTES,
      MAX_ALLOWED_RTO_MINUTES,
    ) * 60;

  const lastCommitMs = Date.parse(input.rpoWindow?.lastCommittedPointIso ?? '');
  const outageMs = Date.parse(input.rpoWindow?.outageOrCutoffIso ?? '');
  if (!Number.isFinite(lastCommitMs) || !Number.isFinite(outageMs) || outageMs < lastCommitMs) {
    failures.push({
      code: 'INVALID_SLA_TIMESTAMPS',
      target: 'rpoWindow',
      message: 'RPO timestamps must be valid ISO-8601 with outageOrCutoffIso >= lastCommittedPointIso.',
    });
  } else {
    rpoSeconds = Math.ceil((outageMs - lastCommitMs) / 1000);
    if (rpoSeconds > effectiveRpoMaxSec) {
      failures.push({
        code: 'RPO_SLA_BREACH',
        target: 'rpoWindow',
        message: `RPO (${rpoSeconds}s) exceeded maximum SLA of ${effectiveRpoMaxSec}s.`,
      });
    }
  }

  const restoreStartMs = Date.parse(input.rtoWindow?.restoreStartedIso ?? '');
  const restoreVerifiedMs = Date.parse(input.rtoWindow?.restoreVerifiedIso ?? '');
  if (
    !Number.isFinite(restoreStartMs) ||
    !Number.isFinite(restoreVerifiedMs) ||
    restoreVerifiedMs < restoreStartMs
  ) {
    failures.push({
      code: 'INVALID_SLA_TIMESTAMPS',
      target: 'rtoWindow',
      message: 'RTO timestamps must be valid ISO-8601 with restoreVerifiedIso >= restoreStartedIso.',
    });
  } else {
    rtoSeconds = Math.ceil((restoreVerifiedMs - restoreStartMs) / 1000);
    if (rtoSeconds > effectiveRtoMaxSec) {
      failures.push({
        code: 'RTO_SLA_BREACH',
        target: 'rtoWindow',
        message: `RTO (${rtoSeconds}s) exceeded maximum SLA of ${effectiveRtoMaxSec}s.`,
      });
    }
  }

  // 5. Immutable audit-chain digest continuity pre-vs-post
  let auditChainVerified = false;
  const preAudit = input.auditChain?.preBackup;
  const postAudit = input.auditChain?.postRestore;
  if (
    !preAudit ||
    !postAudit ||
    !Number.isSafeInteger(preAudit.headSeq) ||
    preAudit.headSeq < 1 ||
    !Number.isSafeInteger(postAudit.headSeq) ||
    postAudit.headSeq < 1 ||
    !Number.isSafeInteger(preAudit.chainLength) ||
    preAudit.chainLength < 1 ||
    !Number.isSafeInteger(postAudit.chainLength) ||
    postAudit.chainLength < 1 ||
    !SHA256_HEX_RE.test(preAudit.headDigestHex) ||
    !SHA256_HEX_RE.test(postAudit.headDigestHex)
  ) {
    failures.push({
      code: 'INVALID_AUDIT_CHECKPOINT',
      target: 'auditChain',
      message: 'Audit chain preBackup and postRestore checkpoints require positive integer headSeq/chainLength and 64-hex digests.',
    });
  } else if (
    preAudit.headSeq !== postAudit.headSeq ||
    preAudit.chainLength !== postAudit.chainLength
  ) {
    failures.push({
      code: 'AUDIT_CHAIN_CONTINUITY_BROKEN',
      target: 'auditChain',
      message: `Audit chain sequence/length changed across restore (pre=${preAudit.headSeq}/${preAudit.chainLength}, post=${postAudit.headSeq}/${postAudit.chainLength}).`,
    });
  } else if (!timingSafeHexEquals(preAudit.headDigestHex, postAudit.headDigestHex)) {
    failures.push({
      code: 'AUDIT_CHAIN_DIGEST_MISMATCH',
      target: 'auditChain.headDigestHex',
      message: 'Post-restore audit chain head SHA-256 digest does not match pre-backup checkpoint.',
    });
  } else {
    auditChainVerified = true;
  }

  const verified = failures.length === 0;
  const reportBody: Omit<DrVerificationReport, 'reportDigestSha256'> = {
    domainTag: DR_REPORT_DOMAIN_TAG,
    drillId,
    environment,
    pgMajorVersion,
    verdict: verified ? 'RESTORE_VERIFIED' : 'RESTORE_FAILED',
    verified,
    artifactCount: artifacts.length,
    manifestDigestSha256,
    tableCount: tables.length,
    tenantScopedTableCount,
    totalRowsReconciled: totalRowsReconciled.toString(10),
    rpoSeconds,
    rtoSeconds,
    auditChainVerified,
    failures,
  };

  return deepFreeze({
    ...reportBody,
    reportDigestSha256: computeReportDigest(reportBody),
  });
}

export function verifyDrReportSignatureDigest(report: DrVerificationReport): boolean {
  if (!report || typeof report !== 'object' || !SHA256_HEX_RE.test(report.reportDigestSha256)) {
    return false;
  }
  const { reportDigestSha256, ...body } = report;
  if (report.verified && (report.verdict !== 'RESTORE_VERIFIED' || report.failures.length > 0)) {
    return false;
  }
  const expected = computeReportDigest(body);
  return timingSafeHexEquals(reportDigestSha256, expected);
}
