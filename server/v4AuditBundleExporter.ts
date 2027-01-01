/**
 * AtithiOps V4 — Zero-Dependency Tamper-Evident Release Certification Receipt Exporter
 *
 * Security & Release Governance Invariants:
 *   1. Zero external dependencies (`node:crypto` only).
 *   2. Aggregates all 10 mandatory readiness gates:
 *      `tsc`, `build`, `staticSecurityP0P1`, `pg16App42`, `pg16Owner12`,
 *      `openApi31`, `envVerifier`, `wcagStatic`, `remoteCi3of3`, `externalVendors`.
 *   3. Fail-Closed Certification Policy: NEVER emits `RELEASE_CERTIFIED` unless every
 *      single required gate explicitly reports `PASS` (`true`). Any `false`, `FAIL`,
 *      `PENDING`, `SKIPPED`, or missing gate forces `verdict: 'HOLD_NOT_READY'`.
 *   4. Canonical SHA-256 `receiptDigestSha256` over domain-separated sorted JSON +
 *      optional HMAC-SHA256 attestation verified via constant-time `timingSafeEqual`.
 *   5. Rejects raw secret literals or PII inside receipt metadata/evidence fail-closed.
 */

import crypto from 'node:crypto';

export const RELEASE_CERT_SCHEMA_VERSION = '1' as const;
export const RELEASE_CERT_DOMAIN_TAG = 'ATITHIOPS_V4_RELEASE_CERT_V1' as const;

export const REQUIRED_RELEASE_GATES = [
  'tsc',
  'build',
  'staticSecurityP0P1',
  'pg16App42',
  'pg16Owner12',
  'openApi31',
  'envVerifier',
  'wcagStatic',
  'remoteCi3of3',
  'externalVendors',
] as const;

export type ReleaseGateId = (typeof REQUIRED_RELEASE_GATES)[number];
export type GateStatus = 'PASS' | 'FAIL' | 'PENDING' | 'SKIPPED';
export type ReleaseVerdict = 'RELEASE_CERTIFIED' | 'HOLD_NOT_READY';

export type ReleaseGateInput =
  | boolean
  | GateStatus
  | {
      readonly status: GateStatus;
      readonly evidence?: string;
      readonly metric?: string;
    };

export type ReleaseGateInputMap = Readonly<Record<ReleaseGateId, ReleaseGateInput>>;

export interface NormalizedGateOutcome {
  readonly gateId: ReleaseGateId;
  readonly status: GateStatus;
  readonly passed: boolean;
  readonly evidence: string | null;
  readonly metric: string | null;
}

export interface ReleaseCertificationInput {
  readonly releaseTag: string;
  readonly branch: string;
  readonly commitSha: string;
  readonly generatedAtIso: string;
  readonly generatedBy: string;
  readonly gates: ReleaseGateInputMap;
  readonly signingSecret?: string;
  readonly hmacKeyId?: string;
}

export interface ReleaseCertificationReceipt {
  readonly schemaVersion: typeof RELEASE_CERT_SCHEMA_VERSION;
  readonly domainTag: typeof RELEASE_CERT_DOMAIN_TAG;
  readonly releaseTag: string;
  readonly branch: string;
  readonly commitSha: string;
  readonly generatedAtIso: string;
  readonly generatedBy: string;
  readonly verdict: ReleaseVerdict;
  readonly certified: boolean;
  readonly summary: {
    readonly totalRequiredGates: number;
    readonly passedCount: number;
    readonly failedGates: readonly ReleaseGateId[];
    readonly pendingGates: readonly ReleaseGateId[];
    readonly skippedGates: readonly ReleaseGateId[];
    readonly blockingGates: readonly ReleaseGateId[];
  };
  readonly gates: Readonly<Record<ReleaseGateId, NormalizedGateOutcome>>;
  readonly receiptDigestSha256: string;
  readonly hmacKeyId: string | null;
  readonly hmacSha256: string | null;
}

export type ReceiptVerifyResult =
  | {
      readonly valid: true;
      readonly verdict: ReleaseVerdict;
      readonly receiptDigestSha256: string;
    }
  | {
      readonly valid: false;
      readonly code:
        | 'MALFORMED_RECEIPT'
        | 'POLICY_INCONSISTENT'
        | 'DIGEST_MISMATCH'
        | 'SIGNATURE_MISMATCH'
        | 'SIGNING_SECRET_REQUIRED';
      readonly reason: string;
    };

export class AuditBundleError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'AuditBundleError';
    this.code = code;
  }
}

const CONTROL_CHARS_RE = /[\r\n\0\x00-\x1f\x7f]/;
const COMMIT_SHA_RE = /^[0-9a-f]{7,40}$/i;
const SAFE_KEY_ID_RE = /^[A-Za-z0-9._:-]{2,64}$/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;

const FORBIDDEN_CONTENT_PATTERNS: readonly RegExp[] = [
  new RegExp(`\\b${'ghp_'}[A-Za-z0-9]{10,}`),
  new RegExp(`\\b${'github_'}${'pat_'}[A-Za-z0-9_]{12,}`),
  new RegExp(`\\b${'sk_'}${'live_'}[A-Za-z0-9]{10,}`),
  new RegExp(`\\b${'rzp_'}${'live_'}[A-Za-z0-9]{10,}`),
  new RegExp(`\\b${'AK'}${'IA'}[0-9A-Z]{16}\\b`),
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/,
  /\+?91[\s-]?[6-9]\d{9}\b/,
  /\b[A-Z]{5}[0-9]{4}[A-Z]\b/,
];

function assertSafeText(value: unknown, field: string, maxLen = 180): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new AuditBundleError('INVALID_METADATA', `${field} must be a non-empty string.`);
  }
  const trimmed = value.trim();
  if (trimmed.length > maxLen || CONTROL_CHARS_RE.test(trimmed)) {
    throw new AuditBundleError('INVALID_METADATA', `${field} exceeds bounds or contains control characters.`);
  }
  for (const re of FORBIDDEN_CONTENT_PATTERNS) {
    if (re.test(trimmed)) {
      throw new AuditBundleError('UNSAFE_RECEIPT_CONTENT', `${field} contains forbidden PII or secret literal.`);
    }
  }
  return trimmed;
}

function assertOptionalSafeText(value: unknown, field: string): string | null {
  if (value === undefined || value === null) return null;
  return assertSafeText(value, field, 240);
}

function canonicalSort(value: unknown): unknown {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'bigint') return value.toString(10);
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => canonicalSort(item));
  }
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>).sort()) {
    const val = (value as Record<string, unknown>)[key];
    if (val !== undefined) {
      sorted[key] = canonicalSort(val);
    }
  }
  return sorted;
}

function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalSort(value));
}

function deepFreeze<T>(obj: T): T {
  if (obj !== null && typeof obj === 'object') {
    Object.freeze(obj);
    for (const key of Object.keys(obj as Record<string, unknown>)) {
      deepFreeze((obj as Record<string, unknown>)[key]);
    }
  }
  return obj;
}

function normalizeGateOutcome(gateId: ReleaseGateId, raw: unknown): NormalizedGateOutcome {
  if (typeof raw === 'boolean') {
    return {
      gateId,
      status: raw ? 'PASS' : 'FAIL',
      passed: raw === true,
      evidence: null,
      metric: null,
    };
  }
  if (typeof raw === 'string') {
    if (raw === 'PASS' || raw === 'FAIL' || raw === 'PENDING' || raw === 'SKIPPED') {
      return {
        gateId,
        status: raw,
        passed: raw === 'PASS',
        evidence: null,
        metric: null,
      };
    }
    throw new AuditBundleError('INVALID_GATE_INPUT', `Unsupported status "${raw}" for gate ${gateId}.`);
  }
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const obj = raw as { status?: unknown; evidence?: unknown; metric?: unknown };
    if (
      obj.status !== 'PASS' &&
      obj.status !== 'FAIL' &&
      obj.status !== 'PENDING' &&
      obj.status !== 'SKIPPED'
    ) {
      throw new AuditBundleError('INVALID_GATE_INPUT', `Invalid gate status object for ${gateId}.`);
    }
    return {
      gateId,
      status: obj.status,
      passed: obj.status === 'PASS',
      evidence: assertOptionalSafeText(obj.evidence, `gates.${gateId}.evidence`),
      metric: assertOptionalSafeText(obj.metric, `gates.${gateId}.metric`),
    };
  }

  throw new AuditBundleError('INVALID_GATE_INPUT', `Missing or invalid gate input for ${gateId}.`);
}

function computeReceiptBodyDigest(body: Omit<ReleaseCertificationReceipt, 'receiptDigestSha256' | 'hmacKeyId' | 'hmacSha256'>): string {
  const preimage = `${RELEASE_CERT_DOMAIN_TAG}|${canonicalJson(body)}`;
  return crypto.createHash('sha256').update(preimage, 'utf8').digest('hex');
}

function timingSafeHexEquals(a: string, b: string): boolean {
  if (!SHA256_HEX_RE.test(a) || !SHA256_HEX_RE.test(b)) {
    return false;
  }
  const bufA = Buffer.from(a.toLowerCase(), 'hex');
  const bufB = Buffer.from(b.toLowerCase(), 'hex');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function assertValidSigningSecret(secret: string): string {
  const trimmed = secret.trim();
  if (trimmed.length < 16 || CONTROL_CHARS_RE.test(trimmed) || new Set(trimmed).size < 4) {
    throw new AuditBundleError(
      'WEAK_SIGNING_SECRET',
      'signingSecret must be at least 16 chars with >= 4 distinct characters.',
    );
  }
  return trimmed;
}

export function buildCertificationReceipt(
  input: ReleaseCertificationInput,
): ReleaseCertificationReceipt {
  if (!input || typeof input !== 'object') {
    throw new AuditBundleError('INVALID_INPUT', 'Certification input must be an object.');
  }

  const releaseTag = assertSafeText(input.releaseTag, 'releaseTag', 80);
  const branch = assertSafeText(input.branch, 'branch', 120);
  const commitSha = assertSafeText(input.commitSha, 'commitSha', 64);
  if (!COMMIT_SHA_RE.test(commitSha)) {
    throw new AuditBundleError('INVALID_METADATA', 'commitSha must be a 7-40 char hex commit hash.');
  }
  const generatedAtIso = assertSafeText(input.generatedAtIso, 'generatedAtIso', 64);
  if (Number.isNaN(Date.parse(generatedAtIso))) {
    throw new AuditBundleError('INVALID_METADATA', 'generatedAtIso must be valid ISO-8601.');
  }
  const generatedBy = assertSafeText(input.generatedBy, 'generatedBy', 120);

  if (!input.gates || typeof input.gates !== 'object' || Array.isArray(input.gates)) {
    throw new AuditBundleError('INVALID_GATE_INPUT', 'gates must be an object mapping all 10 required gates.');
  }

  const normalizedMap = {} as Record<ReleaseGateId, NormalizedGateOutcome>;
  const failedGates: ReleaseGateId[] = [];
  const pendingGates: ReleaseGateId[] = [];
  const skippedGates: ReleaseGateId[] = [];
  const blockingGates: ReleaseGateId[] = [];
  let passedCount = 0;

  for (const gateId of REQUIRED_RELEASE_GATES) {
    if (!Object.prototype.hasOwnProperty.call(input.gates, gateId)) {
      throw new AuditBundleError('INVALID_GATE_INPUT', `Missing required release gate "${gateId}".`);
    }
    const outcome = normalizeGateOutcome(gateId, input.gates[gateId]);
    normalizedMap[gateId] = outcome;

    if (outcome.status === 'PASS') {
      passedCount += 1;
    } else {
      blockingGates.push(gateId);
      if (outcome.status === 'FAIL') failedGates.push(gateId);
      if (outcome.status === 'PENDING') pendingGates.push(gateId);
      if (outcome.status === 'SKIPPED') skippedGates.push(gateId);
    }
  }

  // HARD FAIL-CLOSED CERTIFICATION INVARIANT:
  // RELEASE_CERTIFIED is strictly impossible if even a single required gate is non-PASS.
  const certified =
    blockingGates.length === 0 && passedCount === REQUIRED_RELEASE_GATES.length;
  const verdict: ReleaseVerdict = certified ? 'RELEASE_CERTIFIED' : 'HOLD_NOT_READY';

  const body: Omit<ReleaseCertificationReceipt, 'receiptDigestSha256' | 'hmacKeyId' | 'hmacSha256'> = {
    schemaVersion: RELEASE_CERT_SCHEMA_VERSION,
    domainTag: RELEASE_CERT_DOMAIN_TAG,
    releaseTag,
    branch,
    commitSha,
    generatedAtIso,
    generatedBy,
    verdict,
    certified,
    summary: {
      totalRequiredGates: REQUIRED_RELEASE_GATES.length,
      passedCount,
      failedGates,
      pendingGates,
      skippedGates,
      blockingGates,
    },
    gates: normalizedMap,
  };

  const receiptDigestSha256 = computeReceiptBodyDigest(body);

  let hmacKeyId: string | null = null;
  let hmacSha256: string | null = null;
  if (input.signingSecret !== undefined) {
    const cleanSecret = assertValidSigningSecret(input.signingSecret);
    const keyIdRaw = input.hmacKeyId ?? 'cert-key-v1';
    if (!SAFE_KEY_ID_RE.test(keyIdRaw)) {
      throw new AuditBundleError('INVALID_METADATA', 'hmacKeyId contains unsafe characters.');
    }
    hmacKeyId = keyIdRaw;
    hmacSha256 = crypto
      .createHmac('sha256', cleanSecret)
      .update(`${RELEASE_CERT_DOMAIN_TAG}|${hmacKeyId}|${receiptDigestSha256}`, 'utf8')
      .digest('hex');
  }

  return deepFreeze({
    ...body,
    receiptDigestSha256,
    hmacKeyId,
    hmacSha256,
  });
}

export function verifyCertificationReceipt(
  receipt: unknown,
  signingSecret?: string,
): ReceiptVerifyResult {
  if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt)) {
    return { valid: false, code: 'MALFORMED_RECEIPT', reason: 'Receipt must be a JSON object.' };
  }
  const r = receipt as Partial<ReleaseCertificationReceipt>;
  if (
    r.schemaVersion !== RELEASE_CERT_SCHEMA_VERSION ||
    r.domainTag !== RELEASE_CERT_DOMAIN_TAG ||
    typeof r.releaseTag !== 'string' ||
    typeof r.branch !== 'string' ||
    typeof r.commitSha !== 'string' ||
    typeof r.generatedAtIso !== 'string' ||
    typeof r.generatedBy !== 'string' ||
    (r.verdict !== 'RELEASE_CERTIFIED' && r.verdict !== 'HOLD_NOT_READY') ||
    typeof r.certified !== 'boolean' ||
    !r.summary ||
    !r.gates ||
    typeof r.receiptDigestSha256 !== 'string'
  ) {
    return { valid: false, code: 'MALFORMED_RECEIPT', reason: 'Missing required certification fields.' };
  }

  // Policy consistency check: prevent tampered receipts claiming RELEASE_CERTIFIED
  for (const gateId of REQUIRED_RELEASE_GATES) {
    const entry = r.gates[gateId];
    if (!entry || typeof entry.status !== 'string' || typeof entry.passed !== 'boolean') {
      return {
        valid: false,
        code: 'MALFORMED_RECEIPT',
        reason: `Missing or malformed gate "${gateId}" in receipt.`,
      };
    }
    if (r.verdict === 'RELEASE_CERTIFIED' && (entry.status !== 'PASS' || entry.passed !== true)) {
      return {
        valid: false,
        code: 'POLICY_INCONSISTENT',
        reason: `Receipt claims RELEASE_CERTIFIED despite blocking gate "${gateId}" (${entry.status}).`,
      };
    }
  }
  if (r.verdict === 'RELEASE_CERTIFIED' && (!r.certified || r.summary.blockingGates.length > 0)) {
    return {
      valid: false,
      code: 'POLICY_INCONSISTENT',
      reason: 'Receipt verdict contradicts certified/blockingGates flags.',
    };
  }

  const body = {
    schemaVersion: r.schemaVersion,
    domainTag: r.domainTag,
    releaseTag: r.releaseTag,
    branch: r.branch,
    commitSha: r.commitSha,
    generatedAtIso: r.generatedAtIso,
    generatedBy: r.generatedBy,
    verdict: r.verdict,
    certified: r.certified,
    summary: r.summary,
    gates: r.gates,
  };
  const expectedDigest = computeReceiptBodyDigest(body);
  if (!timingSafeHexEquals(r.receiptDigestSha256, expectedDigest)) {
    return {
      valid: false,
      code: 'DIGEST_MISMATCH',
      reason: 'Receipt SHA-256 digest does not match canonical contents.',
    };
  }

  if (r.hmacSha256 !== null && r.hmacSha256 !== undefined) {
    if (!signingSecret) {
      return {
        valid: false,
        code: 'SIGNING_SECRET_REQUIRED',
        reason: 'HMAC verification secret is required for signed certification receipt.',
      };
    }
    const keyId = r.hmacKeyId ?? 'cert-key-v1';
    const expectedHmac = crypto
      .createHmac('sha256', signingSecret.trim())
      .update(`${RELEASE_CERT_DOMAIN_TAG}|${keyId}|${expectedDigest}`, 'utf8')
      .digest('hex');
    if (!timingSafeHexEquals(r.hmacSha256, expectedHmac)) {
      return {
        valid: false,
        code: 'SIGNATURE_MISMATCH',
        reason: 'Receipt HMAC-SHA256 signature verification failed.',
      };
    }
  }

  return {
    valid: true,
    verdict: r.verdict,
    receiptDigestSha256: expectedDigest,
  };
}
