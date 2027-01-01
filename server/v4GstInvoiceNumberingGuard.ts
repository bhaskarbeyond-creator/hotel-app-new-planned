/**
 * AtithiOps V4 — Zero-Dependency GST Rule 46 Sequential Invoice & Note Numbering Guard
 *
 * Statutory & Security Invariants:
 *   1. GST Rule 46 Format: Max 16 characters, strict charset `[A-Za-z0-9/-]`.
 *   2. Indian Financial Year (`Apr 1 – Mar 31` IST +05:30) automatic series rollover.
 *   3. Contiguous sequence continuity per `(supplierGstin, fiscalYear, docType)`
 *      (`TAX_INVOICE | CREDIT_NOTE | DEBIT_NOTE`) with zero gaps and zero duplicates.
 *   4. Hard-delete of any issued document is STRICTLY FORBIDDEN — only linked
 *      `CREDIT_NOTE` reversals are allowed.
 *   5. Credit/Debit notes must reference an existing issued `TAX_INVOICE` under the
 *      same tenant and supplier GSTIN.
 *   6. Cancellation requires `ADMIN` or `BUYER` checker with fresh MFA step-up and
 *      `maker !== checker` (4 roles ONLY: `ADMIN`, `BUYER`, `AGENCY`, `WORKER`).
 *   7. Uses `Map`/`Set`/`Object.hasOwn` ONLY, strict `Date.UTC` ISO-8601 parser,
 *      last-4 masked GSTINs in errors, and deterministic SHA-256 registry digest.
 */

import crypto from 'node:crypto';

export const GST_NUMBERING_SCHEMA_VERSION = '1' as const;
export const GST_NUMBERING_DOMAIN_TAG = 'ATITHIOPS_V4_GST_NUMBERING_V1' as const;

export const ALLOWED_ROLES = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER'] as const;
export type PlatformRole = (typeof ALLOWED_ROLES)[number];

export type GstDocumentType = 'TAX_INVOICE' | 'CREDIT_NOTE' | 'DEBIT_NOTE';
export type IssuedDocumentStatus = 'ISSUED' | 'CANCELLED_REVERSED';

export const MAX_RULE46_DOC_NUMBER_LENGTH = 16 as const;
export const MFA_STEP_UP_MAX_AGE_SECONDS = 900 as const;

const IST_OFFSET_MS = 330 * 60_000;
const RULE46_DOC_NUMBER_RE = /^[A-Za-z0-9/-]{1,16}$/;
const GSTIN_FORMAT_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const UTC_ISO_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?Z$/;
const SAFE_ID_RE = /^[A-Za-z0-9._:-]{3,80}$/;
const CONTROL_CHARS_RE = /[\r\n\0\x00-\x1f\x7f]/;

const VALID_ROLES_SET = new Set<string>(ALLOWED_ROLES);
const VALID_DOC_TYPES_SET = new Set<string>(['TAX_INVOICE', 'CREDIT_NOTE', 'DEBIT_NOTE']);
const CHECKER_ROLES_SET = new Set<string>(['ADMIN', 'BUYER']);
const ISSUER_ROLES_SET = new Set<string>(['ADMIN', 'AGENCY', 'BUYER']);

export type GstNumberingErrorCode =
  | 'MALFORMED_INPUT'
  | 'UNAUTHORIZED_ROLE'
  | 'ISSUER_NOT_ALLOWED'
  | 'CHECKER_NOT_ALLOWED'
  | 'MAKER_CHECKER_CONFLICT'
  | 'MFA_STEP_UP_REQUIRED'
  | 'MFA_STEP_UP_EXPIRED'
  | 'INVALID_TIMESTAMP'
  | 'INVALID_GSTIN'
  | 'RULE46_LENGTH_EXCEEDED'
  | 'RULE46_INVALID_CHARSET'
  | 'DUPLICATE_INVOICE_NUMBER'
  | 'SEQUENCE_GAP_DETECTED'
  | 'SEQUENCE_REGRESSION_DETECTED'
  | 'ORIGINAL_INVOICE_NOT_FOUND'
  | 'INVOICE_ALREADY_CANCELLED'
  | 'CREDIT_NOTE_VALUE_EXCEEDS_INVOICE'
  | 'HARD_DELETE_FORBIDDEN';

export class GstNumberingGuardError extends Error {
  readonly code: GstNumberingErrorCode;

  constructor(code: GstNumberingErrorCode, message: string) {
    super(message);
    this.name = 'GstNumberingGuardError';
    this.code = code;
  }
}

export interface IssueGstDocumentInput {
  readonly tenantId: string;
  readonly supplierGstin: string;
  readonly docType: GstDocumentType;
  readonly documentNumber: string;
  readonly sequenceNumber: number;
  readonly issuedAtUtcIso: string;
  readonly issuerActorId: string;
  readonly issuerRole: string;
  readonly totalInvoicePaise: bigint;
  readonly originalInvoiceNumber?: string;
}

export interface CancelGstDocumentInput {
  readonly tenantId: string;
  readonly supplierGstin: string;
  readonly fiscalYear: string;
  readonly documentNumber: string;
  readonly reversalCreditNoteNumber: string;
  readonly checkerActorId: string;
  readonly checkerRole: string;
  readonly checkerMfaStepUpVerified: boolean;
  readonly checkerMfaVerifiedAtUtcIso: string;
  readonly cancelledAtUtcIso: string;
}

export interface IssuedGstDocumentRecord {
  readonly tenantId: string;
  readonly supplierGstinMasked: string;
  readonly supplierGstinHash: string;
  readonly fiscalYear: string;
  readonly docType: GstDocumentType;
  readonly documentNumber: string;
  readonly sequenceNumber: number;
  readonly issuedAtUtcIso: string;
  readonly issuerActorId: string;
  readonly issuerRole: PlatformRole;
  readonly totalInvoicePaise: string;
  readonly originalInvoiceNumber: string | null;
  readonly status: IssuedDocumentStatus;
  readonly linkedReversalCreditNote: string | null;
  readonly cancelledByActorId: string | null;
  readonly cancelledAtUtcIso: string | null;
}

export interface RegistrySnapshot {
  readonly schemaVersion: typeof GST_NUMBERING_SCHEMA_VERSION;
  readonly domainTag: typeof GST_NUMBERING_DOMAIN_TAG;
  readonly documentCount: number;
  readonly documents: readonly IssuedGstDocumentRecord[];
  readonly digestSha256: string;
}

export function maskGstinLast4(raw: string): string {
  const clean = String(raw).replace(CONTROL_CHARS_RE, '').trim().toUpperCase();
  if (clean.length <= 4) return '****';
  return `${'*'.repeat(clean.length - 4)}${clean.slice(-4)}`;
}

function hashGstinForKey(normalizedGstin: string): string {
  return crypto.createHash('sha256').update(normalizedGstin, 'utf8').digest('hex').slice(0, 16);
}

function daysInMonthUtc(year: number, month1To12: number): number {
  return new Date(Date.UTC(year, month1To12, 0)).getUTCDate();
}

export function parseStrictUtcIsoMs(iso: unknown, field: string): { iso: string; ms: number } {
  if (typeof iso !== 'string' || CONTROL_CHARS_RE.test(iso)) {
    throw new GstNumberingGuardError('INVALID_TIMESTAMP', `${field} must be a strict UTC ISO-8601 string.`);
  }
  const m = UTC_ISO_RE.exec(iso);
  if (!m) {
    throw new GstNumberingGuardError(
      'INVALID_TIMESTAMP',
      `${field} must strictly match YYYY-MM-DDTHH:mm:ss(.sss)?Z.`,
    );
  }
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const second = Number(m[6]);
  const millis = m[7] ? Number(m[7].padEnd(3, '0')) : 0;

  if (month < 1 || month > 12 || day < 1 || day > daysInMonthUtc(year, month)) {
    throw new GstNumberingGuardError('INVALID_TIMESTAMP', `${field} contains invalid calendar date.`);
  }
  if (hour > 23 || minute > 59 || second > 59) {
    throw new GstNumberingGuardError('INVALID_TIMESTAMP', `${field} contains invalid clock time.`);
  }

  const ms = Date.UTC(year, month - 1, day, hour, minute, second, millis);
  return { iso: new Date(ms).toISOString(), ms };
}

/**
 * Resolves Indian GST Financial Year (`FY2026-27`) from strict UTC ISO-8601
 * using IST (+05:30) Apr 1 – Mar 31 rollover boundaries.
 */
export function resolveIndianFiscalYear(utcIso: string): string {
  const { ms } = parseStrictUtcIsoMs(utcIso, 'issuedAtUtcIso');
  const ist = new Date(ms + IST_OFFSET_MS);
  const year = ist.getUTCFullYear();
  const month = ist.getUTCMonth() + 1;
  if (month >= 4) {
    return `FY${year}-${String((year + 1) % 100).padStart(2, '0')}`;
  }
  return `FY${year - 1}-${String(year % 100).padStart(2, '0')}`;
}

export function validateRule46DocumentNumber(rawDocNum: unknown): string {
  if (typeof rawDocNum !== 'string' || CONTROL_CHARS_RE.test(rawDocNum)) {
    throw new GstNumberingGuardError('MALFORMED_INPUT', 'documentNumber must be a non-empty string.');
  }
  const trimmed = rawDocNum.trim();
  if (trimmed.length === 0) {
    throw new GstNumberingGuardError('RULE46_INVALID_CHARSET', 'documentNumber cannot be blank.');
  }
  if (trimmed.length > MAX_RULE46_DOC_NUMBER_LENGTH) {
    throw new GstNumberingGuardError(
      'RULE46_LENGTH_EXCEEDED',
      `GST Rule 46 caps documentNumber at ${MAX_RULE46_DOC_NUMBER_LENGTH} characters (got ${trimmed.length}).`,
    );
  }
  if (!RULE46_DOC_NUMBER_RE.test(trimmed)) {
    throw new GstNumberingGuardError(
      'RULE46_INVALID_CHARSET',
      'GST Rule 46 allows strictly [A-Za-z0-9/-] characters in documentNumber.',
    );
  }
  return trimmed;
}

function assertRole(role: unknown, roleSet: ReadonlySet<string>, context: string): PlatformRole {
  if (typeof role !== 'string' || !VALID_ROLES_SET.has(role)) {
    throw new GstNumberingGuardError(
      'UNAUTHORIZED_ROLE',
      `A role was rejected for ${context}; only ADMIN, BUYER, AGENCY, WORKER permitted.`,
    );
  }
  if (!roleSet.has(role)) {
    throw new GstNumberingGuardError(
      context === 'issuer' ? 'ISSUER_NOT_ALLOWED' : 'CHECKER_NOT_ALLOWED',
      `Role '${role}' is not permitted as ${context}.`,
    );
  }
  return role as PlatformRole;
}

function assertSafeId(value: unknown, field: string): string {
  if (typeof value !== 'string' || !SAFE_ID_RE.test(value.trim())) {
    throw new GstNumberingGuardError('MALFORMED_INPUT', `${field} must match safe identifier pattern.`);
  }
  return value.trim();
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
    if (!Object.hasOwn(value as object, key)) continue;
    const val = (value as Record<string, unknown>)[key];
    if (val !== undefined) {
      out[key] = canonicalSort(val);
    }
  }
  return out;
}

function computeSnapshotDigest(docs: readonly IssuedGstDocumentRecord[]): string {
  const payload = {
    schemaVersion: GST_NUMBERING_SCHEMA_VERSION,
    domainTag: GST_NUMBERING_DOMAIN_TAG,
    documentCount: docs.length,
    documents: docs,
  };
  return crypto
    .createHash('sha256')
    .update(GST_NUMBERING_DOMAIN_TAG, 'utf8')
    .update('\0', 'utf8')
    .update(JSON.stringify(canonicalSort(payload)), 'utf8')
    .digest('hex');
}

export function verifyRegistrySnapshotDigest(snapshot: RegistrySnapshot): boolean {
  if (!snapshot || typeof snapshot.digestSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(snapshot.digestSha256)) {
    return false;
  }
  // documentCount is not covered by the digest unless it is bound to the document list here.
  if (!Array.isArray(snapshot.documents) || snapshot.documentCount !== snapshot.documents.length) {
    return false;
  }
  const expected = computeSnapshotDigest(snapshot.documents);
  return crypto.timingSafeEqual(Buffer.from(expected, 'utf8'), Buffer.from(snapshot.digestSha256, 'utf8'));
}

/**
 * Append-only in-memory GST Rule 46 sequential numbering ledger backed solely by
 * `Map` and `Set` (prototype-pollution safe).
 */
export class GstInvoiceNumberingLedger {
  private readonly recordsByScopedNum = new Map<string, IssuedGstDocumentRecord>();
  private readonly lastSequenceBySeries = new Map<string, number>();

  private buildSeriesKey(gstinNorm: string, fy: string, docType: GstDocumentType): string {
    return `${gstinNorm}:${fy}:${docType}`;
  }

  private buildDocLookupKey(gstinNorm: string, fy: string, docType: GstDocumentType, docNumUpper: string): string {
    return `${gstinNorm}:${fy}:${docType}:${docNumUpper}`;
  }

  issueDocument(input: IssueGstDocumentInput): IssuedGstDocumentRecord {
    if (!input || typeof input !== 'object') {
      throw new GstNumberingGuardError('MALFORMED_INPUT', 'Issue document input is required.');
    }

    const tenantId = assertSafeId(input.tenantId, 'tenantId');
    const issuerActorId = assertSafeId(input.issuerActorId, 'issuerActorId');
    const issuerRole = assertRole(input.issuerRole, ISSUER_ROLES_SET, 'issuer');

    if (!VALID_DOC_TYPES_SET.has(input.docType)) {
      throw new GstNumberingGuardError('MALFORMED_INPUT', `Unsupported docType '${String(input.docType)}'.`);
    }

    if (typeof input.supplierGstin !== 'string' || CONTROL_CHARS_RE.test(input.supplierGstin)) {
      throw new GstNumberingGuardError('INVALID_GSTIN', 'Supplier GSTIN (****) is missing.');
    }
    const gstinNorm = input.supplierGstin.trim().toUpperCase();
    const gstinMasked = maskGstinLast4(gstinNorm);
    if (!GSTIN_FORMAT_RE.test(gstinNorm)) {
      throw new GstNumberingGuardError('INVALID_GSTIN', `Supplier GSTIN (${gstinMasked}) is invalid.`);
    }

    const documentNumber = validateRule46DocumentNumber(input.documentNumber);
    if (!Number.isSafeInteger(input.sequenceNumber) || input.sequenceNumber < 1) {
      throw new GstNumberingGuardError('MALFORMED_INPUT', 'sequenceNumber must be a positive integer >= 1.');
    }
    if (typeof input.totalInvoicePaise !== 'bigint' || input.totalInvoicePaise <= 0n) {
      throw new GstNumberingGuardError('MALFORMED_INPUT', 'totalInvoicePaise must be a positive BigInt.');
    }

    const issued = parseStrictUtcIsoMs(input.issuedAtUtcIso, 'issuedAtUtcIso');
    const fiscalYear = resolveIndianFiscalYear(issued.iso);

    const seriesKey = this.buildSeriesKey(gstinNorm, fiscalYear, input.docType);
    const docLookupKey = this.buildDocLookupKey(gstinNorm, fiscalYear, input.docType, documentNumber.toUpperCase());

    if (this.recordsByScopedNum.has(docLookupKey)) {
      throw new GstNumberingGuardError(
        'DUPLICATE_INVOICE_NUMBER',
        `Document number '${documentNumber}' already issued for supplier (${gstinMasked}) in ${fiscalYear}.`,
      );
    }

    const prevSeq = this.lastSequenceBySeries.get(seriesKey) ?? 0;
    const expectedSeq = prevSeq + 1;
    if (input.sequenceNumber < expectedSeq) {
      throw new GstNumberingGuardError(
        'SEQUENCE_REGRESSION_DETECTED',
        `Sequence ${input.sequenceNumber} precedes expected ${expectedSeq} for ${input.docType} in ${fiscalYear}.`,
      );
    }
    if (input.sequenceNumber > expectedSeq) {
      throw new GstNumberingGuardError(
        'SEQUENCE_GAP_DETECTED',
        `Rule 46 contiguous sequence violation: expected ${expectedSeq}, received ${input.sequenceNumber} for ${input.docType} in ${fiscalYear}.`,
      );
    }

    let originalInvoiceNumber: string | null = null;
    if (input.docType === 'CREDIT_NOTE' || input.docType === 'DEBIT_NOTE') {
      if (!input.originalInvoiceNumber) {
        throw new GstNumberingGuardError(
          'ORIGINAL_INVOICE_NOT_FOUND',
          `${input.docType} requires originalInvoiceNumber referencing an issued TAX_INVOICE.`,
        );
      }
      const origNum = validateRule46DocumentNumber(input.originalInvoiceNumber);
      // Search issued TAX_INVOICE across supplier FYs (supports CN issued in next FY against prior FY invoice)
      let matchedOriginal: IssuedGstDocumentRecord | null = null;
      const supplierHash = hashGstinForKey(gstinNorm);
      for (const rec of this.recordsByScopedNum.values()) {
        if (
          rec.tenantId === tenantId &&
          rec.supplierGstinHash === supplierHash &&
          rec.docType === 'TAX_INVOICE' &&
          rec.documentNumber.toUpperCase() === origNum.toUpperCase()
        ) {
          matchedOriginal = rec;
          break;
        }
      }
      if (!matchedOriginal) {
        throw new GstNumberingGuardError(
          'ORIGINAL_INVOICE_NOT_FOUND',
          `Referenced TAX_INVOICE '${origNum}' not found for supplier (${gstinMasked}).`,
        );
      }
      if (matchedOriginal.status !== 'ISSUED') {
        throw new GstNumberingGuardError(
          'INVOICE_ALREADY_CANCELLED',
          `Referenced TAX_INVOICE '${origNum}' is already cancelled and cannot be credited again.`,
        );
      }
      if (input.docType === 'CREDIT_NOTE') {
        // Cumulative credits against one invoice may not exceed its value (Section 34 CGST Act).
        let creditedSoFar = 0n;
        for (const rec of this.recordsByScopedNum.values()) {
          if (
            rec.tenantId === tenantId &&
            rec.supplierGstinHash === supplierHash &&
            rec.docType === 'CREDIT_NOTE' &&
            rec.originalInvoiceNumber?.toUpperCase() === matchedOriginal.documentNumber.toUpperCase()
          ) {
            creditedSoFar += BigInt(rec.totalInvoicePaise);
          }
        }
        if (creditedSoFar + input.totalInvoicePaise > BigInt(matchedOriginal.totalInvoicePaise)) {
          throw new GstNumberingGuardError(
            'CREDIT_NOTE_VALUE_EXCEEDS_INVOICE',
            `Cumulative credit notes would exceed the value of TAX_INVOICE '${origNum}'.`,
          );
        }
      }
      originalInvoiceNumber = matchedOriginal.documentNumber;
    }

    const record: IssuedGstDocumentRecord = {
      tenantId,
      supplierGstinMasked: gstinMasked,
      supplierGstinHash: hashGstinForKey(gstinNorm),
      fiscalYear,
      docType: input.docType,
      documentNumber,
      sequenceNumber: input.sequenceNumber,
      issuedAtUtcIso: issued.iso,
      issuerActorId,
      issuerRole,
      totalInvoicePaise: input.totalInvoicePaise.toString(10),
      originalInvoiceNumber,
      status: 'ISSUED',
      linkedReversalCreditNote: null,
      cancelledByActorId: null,
      cancelledAtUtcIso: null,
    };

    this.recordsByScopedNum.set(docLookupKey, record);
    this.lastSequenceBySeries.set(seriesKey, input.sequenceNumber);
    return record;
  }

  /**
   * Explicitly forbids hard deletion of any GST document (Rule 46 audit continuity).
   */
  forbidHardDeleteDocument(documentNumber: string): never {
    const clean = typeof documentNumber === 'string' ? documentNumber.trim() : 'unknown';
    throw new GstNumberingGuardError(
      'HARD_DELETE_FORBIDDEN',
      `Hard deletion of issued GST document '${clean}' is strictly forbidden; issue a linked CREDIT_NOTE reversal instead.`,
    );
  }

  /**
   * Marks an issued TAX_INVOICE as `CANCELLED_REVERSED` ONLY when backed by an
   * issued CREDIT_NOTE referencing it, verified ADMIN/BUYER checker with MFA step-up,
   * and strict `maker !== checker`.
   */
  cancelInvoiceWithCreditNote(input: CancelGstDocumentInput): IssuedGstDocumentRecord {
    const tenantId = assertSafeId(input.tenantId, 'tenantId');
    const checkerActorId = assertSafeId(input.checkerActorId, 'checkerActorId');
    assertRole(input.checkerRole, CHECKER_ROLES_SET, 'checker');

    const gstinNorm = input.supplierGstin.trim().toUpperCase();
    if (!GSTIN_FORMAT_RE.test(gstinNorm)) {
      throw new GstNumberingGuardError('INVALID_GSTIN', `Supplier GSTIN (${maskGstinLast4(gstinNorm)}) is invalid.`);
    }

    const docNum = validateRule46DocumentNumber(input.documentNumber);
    const cnNum = validateRule46DocumentNumber(input.reversalCreditNoteNumber);
    const invKey = this.buildDocLookupKey(gstinNorm, input.fiscalYear, 'TAX_INVOICE', docNum.toUpperCase());
    const invoice = this.recordsByScopedNum.get(invKey);
    if (!invoice || invoice.tenantId !== tenantId) {
      throw new GstNumberingGuardError(
        'ORIGINAL_INVOICE_NOT_FOUND',
        `TAX_INVOICE '${docNum}' not found in ${input.fiscalYear} for tenant '${tenantId}'.`,
      );
    }
    if (invoice.status !== 'ISSUED') {
      throw new GstNumberingGuardError(
        'INVOICE_ALREADY_CANCELLED',
        `TAX_INVOICE '${docNum}' is already cancelled; its cancellation record is immutable.`,
      );
    }

    if (checkerActorId.toLowerCase() === invoice.issuerActorId.toLowerCase()) {
      throw new GstNumberingGuardError(
        'MAKER_CHECKER_CONFLICT',
        `Issuer '${invoice.issuerActorId}' cannot act as checker on invoice cancellation.`,
      );
    }

    const cancelledAt = parseStrictUtcIsoMs(input.cancelledAtUtcIso, 'cancelledAtUtcIso');
    if (input.checkerMfaStepUpVerified !== true || !input.checkerMfaVerifiedAtUtcIso) {
      throw new GstNumberingGuardError(
        'MFA_STEP_UP_REQUIRED',
        'Invoice cancellation requires checkerMfaStepUpVerified === true.',
      );
    }
    const mfaAt = parseStrictUtcIsoMs(input.checkerMfaVerifiedAtUtcIso, 'checkerMfaVerifiedAtUtcIso');
    const mfaAgeSec = (cancelledAt.ms - mfaAt.ms) / 1000;
    if (mfaAgeSec < 0 || mfaAgeSec > MFA_STEP_UP_MAX_AGE_SECONDS) {
      throw new GstNumberingGuardError(
        'MFA_STEP_UP_EXPIRED',
        `Checker MFA step-up expired or post-dated (ageSeconds=${Math.round(mfaAgeSec)}).`,
      );
    }

    // Verify linked reversal CREDIT_NOTE actually exists
    const supplierHash = hashGstinForKey(gstinNorm);
    let linkedCn: IssuedGstDocumentRecord | null = null;
    for (const rec of this.recordsByScopedNum.values()) {
      if (
        rec.tenantId === tenantId &&
        rec.supplierGstinHash === supplierHash &&
        rec.docType === 'CREDIT_NOTE' &&
        rec.documentNumber.toUpperCase() === cnNum.toUpperCase() &&
        rec.originalInvoiceNumber?.toUpperCase() === invoice.documentNumber.toUpperCase()
      ) {
        linkedCn = rec;
        break;
      }
    }
    if (!linkedCn) {
      throw new GstNumberingGuardError(
        'ORIGINAL_INVOICE_NOT_FOUND',
        `Linked reversal CREDIT_NOTE '${cnNum}' referencing '${invoice.documentNumber}' not found.`,
      );
    }

    const updated: IssuedGstDocumentRecord = {
      ...invoice,
      status: 'CANCELLED_REVERSED',
      linkedReversalCreditNote: linkedCn.documentNumber,
      cancelledByActorId: checkerActorId,
      cancelledAtUtcIso: cancelledAt.iso,
    };
    this.recordsByScopedNum.set(invKey, updated);
    return updated;
  }

  exportSnapshot(): RegistrySnapshot {
    const documents = [...this.recordsByScopedNum.values()].sort((a, b) =>
      `${a.supplierGstinHash}:${a.fiscalYear}:${a.docType}:${String(a.sequenceNumber).padStart(8, '0')}`.localeCompare(
        `${b.supplierGstinHash}:${b.fiscalYear}:${b.docType}:${String(b.sequenceNumber).padStart(8, '0')}`,
      ),
    );
    return {
      schemaVersion: GST_NUMBERING_SCHEMA_VERSION,
      domainTag: GST_NUMBERING_DOMAIN_TAG,
      documentCount: documents.length,
      documents,
      digestSha256: computeSnapshotDigest(documents),
    };
  }
}
