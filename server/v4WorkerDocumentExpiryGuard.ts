import crypto from 'node:crypto';

/**
 * AtithiOps V4 Worker Hospitality Credential & Shift-Assignment Eligibility Guard
 *
 * Invariants:
 *   - Pure Node built-ins only (`node:crypto`). Zero external dependencies.
 *   - Strictly 4 system actor roles (`ADMIN | BUYER | AGENCY | WORKER`).
 *   - Zero raw DOB, Aadhaar, PAN, phone, email, or secret literals in errors or findings.
 *   - Fail-closed on unknown role categories, malformed calendar/ISO dates, or underage workers.
 */

export type SystemActorRole = 'ADMIN' | 'BUYER' | 'AGENCY' | 'WORKER';

export type WorkerCredentialType =
  | 'FSSAI_FOOD_HANDLER'
  | 'POLICE_VERIFICATION'
  | 'FIRE_SAFETY'
  | 'FIRST_AID'
  | 'AGE_18_ATTESTATION'
  | 'BANK_DBT_VERIFIED';

export type HospitalityRoleCategory =
  | 'FOH_BANQUET'
  | 'KITCHEN_PREP'
  | 'HOUSEKEEPING'
  | 'STEWARDING';

export type CredentialDocStatus =
  | 'VALID'
  | 'EXPIRING_SOON_30D'
  | 'EXPIRED'
  | 'REVOKED'
  | 'MISSING_REQUIRED';

export type EligibilityVerdict = 'ELIGIBLE' | 'BLOCKED';

export type GuardErrorCode =
  | 'UNKNOWN_ROLE_CATEGORY'
  | 'INVALID_AS_OF_TIMESTAMP'
  | 'INVALID_DOB_CALENDAR_DATE'
  | 'INVALID_DOCUMENT_DATE'
  | 'UNAUTHORIZED_ACTOR_ROLE';

export class WorkerCredentialGuardError extends Error {
  readonly code: GuardErrorCode;

  constructor(code: GuardErrorCode, message: string) {
    super(message);
    this.name = 'WorkerCredentialGuardError';
    this.code = code;
  }
}

export const SYSTEM_ACTOR_ROLES: readonly SystemActorRole[] = Object.freeze([
  'ADMIN',
  'BUYER',
  'AGENCY',
  'WORKER',
]);

export const ALL_WORKER_CREDENTIAL_TYPES: readonly WorkerCredentialType[] =
  Object.freeze([
    'FSSAI_FOOD_HANDLER',
    'POLICE_VERIFICATION',
    'FIRE_SAFETY',
    'FIRST_AID',
    'AGE_18_ATTESTATION',
    'BANK_DBT_VERIFIED',
  ]);

export const ROLE_MANDATORY_CREDENTIALS: Readonly<
  Record<HospitalityRoleCategory, readonly WorkerCredentialType[]>
> = Object.freeze({
  FOH_BANQUET: Object.freeze([
    'POLICE_VERIFICATION',
    'FIRST_AID',
    'AGE_18_ATTESTATION',
    'BANK_DBT_VERIFIED',
  ] as const),
  KITCHEN_PREP: Object.freeze([
    'FSSAI_FOOD_HANDLER',
    'POLICE_VERIFICATION',
    'FIRE_SAFETY',
    'AGE_18_ATTESTATION',
    'BANK_DBT_VERIFIED',
  ] as const),
  HOUSEKEEPING: Object.freeze([
    'POLICE_VERIFICATION',
    'FIRST_AID',
    'AGE_18_ATTESTATION',
    'BANK_DBT_VERIFIED',
  ] as const),
  STEWARDING: Object.freeze([
    'FSSAI_FOOD_HANDLER',
    'POLICE_VERIFICATION',
    'AGE_18_ATTESTATION',
    'BANK_DBT_VERIFIED',
  ] as const),
});

const EXPIRING_SOON_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
const CALENDAR_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
const UTC_ISO_REGEX =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;

export interface WorkerCredentialDocumentInput {
  readonly credentialType: WorkerCredentialType;
  readonly expiresAtUtcIso?: string | null;
  readonly revoked?: boolean;
  readonly verified?: boolean;
}

export interface WorkerEligibilityInput {
  readonly workerRefId: string;
  readonly requestedByRole?: SystemActorRole;
  readonly roleCategory: HospitalityRoleCategory;
  readonly asOfUtcIso: string;
  readonly dobIso: string;
  readonly documents: readonly WorkerCredentialDocumentInput[];
}

export interface EvaluatedDocumentFinding {
  readonly credentialType: WorkerCredentialType;
  readonly requiredForRole: boolean;
  readonly status: CredentialDocStatus;
  readonly expiresAtUtcIso: string | null;
}

export interface WorkerEligibilityResult {
  readonly workerRefId: string;
  readonly roleCategory: HospitalityRoleCategory;
  readonly asOfUtcIso: string;
  readonly verdict: EligibilityVerdict;
  readonly eligible: boolean;
  readonly age18PlusVerified: boolean;
  readonly blockerCodes: readonly string[];
  readonly warningCodes: readonly string[];
  readonly earliestExpiryUtcIso: string | null;
  readonly documentFindings: readonly EvaluatedDocumentFinding[];
  readonly verificationDigestSha256: string;
}

interface ParsedCalendarDate {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

function parseStrictCalendarDate(
  raw: unknown,
  errorCode: GuardErrorCode,
  label: string
): ParsedCalendarDate {
  if (typeof raw !== 'string') {
    throw new WorkerCredentialGuardError(
      errorCode,
      `Invalid calendar date format for ${label}.`
    );
  }
  const trimmed = raw.trim();
  const match = CALENDAR_DATE_REGEX.exec(trimmed);
  if (!match) {
    throw new WorkerCredentialGuardError(
      errorCode,
      `Invalid calendar date format for ${label}.`
    );
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utc = new Date(Date.UTC(year, month - 1, day));
  if (
    utc.getUTCFullYear() !== year ||
    utc.getUTCMonth() !== month - 1 ||
    utc.getUTCDate() !== day
  ) {
    throw new WorkerCredentialGuardError(
      errorCode,
      `Invalid calendar date for ${label}.`
    );
  }
  return { year, month, day };
}

function parseStrictUtcTimestamp(
  raw: unknown,
  errorCode: GuardErrorCode,
  label: string
): { ms: number; iso: string; calendar: ParsedCalendarDate } {
  if (typeof raw !== 'string') {
    throw new WorkerCredentialGuardError(
      errorCode,
      `Invalid UTC ISO timestamp for ${label}.`
    );
  }
  const trimmed = raw.trim();
  if (!UTC_ISO_REGEX.test(trimmed)) {
    throw new WorkerCredentialGuardError(
      errorCode,
      `Invalid UTC ISO timestamp for ${label}.`
    );
  }
  const datePart = parseStrictCalendarDate(trimmed.slice(0, 10), errorCode, label);
  const ms = Date.parse(trimmed);
  if (!Number.isFinite(ms)) {
    throw new WorkerCredentialGuardError(
      errorCode,
      `Invalid UTC ISO timestamp for ${label}.`
    );
  }
  return {
    ms,
    iso: new Date(ms).toISOString(),
    calendar: datePart,
  };
}

function isAtLeast18YearsOld(
  dob: ParsedCalendarDate,
  asOf: ParsedCalendarDate
): boolean {
  const yearDiff = asOf.year - dob.year;
  if (yearDiff > 18) return true;
  if (yearDiff < 18) return false;
  if (asOf.month > dob.month) return true;
  if (asOf.month < dob.month) return false;
  return asOf.day >= dob.day;
}

function statusPriority(status: CredentialDocStatus): number {
  switch (status) {
    case 'REVOKED':
      return 5;
    case 'EXPIRED':
      return 4;
    case 'MISSING_REQUIRED':
      return 3;
    case 'EXPIRING_SOON_30D':
      return 2;
    case 'VALID':
      return 1;
  }
}

type AssessedStatus = CredentialDocStatus | 'UNVERIFIED';

interface AssessedDocument {
  readonly status: AssessedStatus;
  readonly expiryMs: number | null;
  readonly expiryIso: string | null;
}

/**
 * Assesses one supplied record. `verified` must be exactly true: an omitted flag
 * used to count as verified, so an unvetted document satisfied a mandatory credential.
 * Revocation is checked first because it is the most restrictive outcome.
 */
function assessDocument(
  doc: WorkerCredentialDocumentInput,
  credType: WorkerCredentialType,
  asOfMs: number
): AssessedDocument {
  let expiryMs: number | null = null;
  let expiryIso: string | null = null;
  if (doc.expiresAtUtcIso !== undefined && doc.expiresAtUtcIso !== null) {
    const p = parseStrictUtcTimestamp(doc.expiresAtUtcIso, 'INVALID_DOCUMENT_DATE', credType);
    expiryMs = p.ms;
    expiryIso = p.iso;
  }
  if (doc.revoked === true) {
    return Object.freeze({ status: 'REVOKED', expiryMs, expiryIso });
  }
  if (doc.verified !== true) {
    return Object.freeze({ status: 'UNVERIFIED', expiryMs, expiryIso });
  }
  let status: CredentialDocStatus = 'VALID';
  if (expiryMs !== null) {
    if (expiryMs <= asOfMs) {
      status = 'EXPIRED';
    } else if (expiryMs <= asOfMs + EXPIRING_SOON_WINDOW_MS) {
      status = 'EXPIRING_SOON_30D';
    }
  }
  return Object.freeze({ status, expiryMs, expiryIso });
}

const RESTRICTIVENESS_RANK: Readonly<Record<AssessedStatus, number>> = Object.freeze({
  REVOKED: 5,
  EXPIRED: 4,
  UNVERIFIED: 3,
  EXPIRING_SOON_30D: 2,
  VALID: 1,
  MISSING_REQUIRED: 3,
});

function restrictivenessRank(status: AssessedStatus): number {
  return RESTRICTIVENESS_RANK[status];
}

/** Positive when `a` is more restrictive than `b`. Ties: earlier expiry wins; no expiry is least restrictive. */
function compareRestrictive(a: AssessedDocument, b: AssessedDocument): number {
  const byStatus = restrictivenessRank(a.status) - restrictivenessRank(b.status);
  if (byStatus !== 0) return byStatus;
  const aExp = a.expiryMs ?? Number.POSITIVE_INFINITY;
  const bExp = b.expiryMs ?? Number.POSITIVE_INFINITY;
  if (aExp === bExp) return 0;
  return aExp < bExp ? 1 : -1;
}

export function evaluateWorkerCredentialEligibility(
  input: WorkerEligibilityInput
): WorkerEligibilityResult {
  if (
    input.requestedByRole !== undefined &&
    !SYSTEM_ACTOR_ROLES.includes(input.requestedByRole)
  ) {
    throw new WorkerCredentialGuardError(
      'UNAUTHORIZED_ACTOR_ROLE',
      'Actor role is outside allowed roles (ADMIN | BUYER | AGENCY | WORKER).'
    );
  }

  // Own-property lookup: "constructor"/"__proto__" must hit UNKNOWN_ROLE_CATEGORY,
  // not return an inherited function that crashed later with a TypeError.
  const requiredSet = Object.prototype.hasOwnProperty.call(
    ROLE_MANDATORY_CREDENTIALS,
    input.roleCategory
  )
    ? ROLE_MANDATORY_CREDENTIALS[input.roleCategory]
    : undefined;
  if (!requiredSet) {
    throw new WorkerCredentialGuardError(
      'UNKNOWN_ROLE_CATEGORY',
      `Unknown hospitality role category: ${String(input.roleCategory)}.`
    );
  }

  const asOf = parseStrictUtcTimestamp(
    input.asOfUtcIso,
    'INVALID_AS_OF_TIMESTAMP',
    'asOfUtcIso'
  );
  // Strict calendar validation without echoing raw dobIso in error messages.
  const dob = parseStrictCalendarDate(
    input.dobIso,
    'INVALID_DOB_CALENDAR_DATE',
    'worker_dob'
  );
  const age18PlusVerified = isAtLeast18YearsOld(dob, asOf.calendar);

  const docsByType = new Map<WorkerCredentialType, WorkerCredentialDocumentInput[]>();
  for (const doc of input.documents ?? []) {
    if (!ALL_WORKER_CREDENTIAL_TYPES.includes(doc.credentialType)) {
      continue;
    }
    const list = docsByType.get(doc.credentialType) ?? [];
    list.push(doc);
    docsByType.set(doc.credentialType, list);
  }

  const requiredLookup = new Set<WorkerCredentialType>(requiredSet);
  const blockerCodes: string[] = [];
  const warningCodes: string[] = [];
  const findings: EvaluatedDocumentFinding[] = [];

  if (!age18PlusVerified) {
    blockerCodes.push('UNDERAGE_WORKER_BLOCKED');
  }

  let earliestExpiryMs: number | null = null;
  let earliestExpiryIso: string | null = null;

  for (const credType of ALL_WORKER_CREDENTIAL_TYPES) {
    const requiredForRole = requiredLookup.has(credType);
    const assessed = (docsByType.get(credType) ?? []).map((doc) =>
      assessDocument(doc, credType, asOf.ms)
    );
    // Duplicates: the MOST RESTRICTIVE record governs. The previous code kept the
    // first record seen, so a valid duplicate hid an expired or unverified one.
    let worst: AssessedDocument | null = null;
    for (const candidate of assessed) {
      if (worst === null || compareRestrictive(candidate, worst) > 0) {
        worst = candidate;
      }
    }

    if (worst === null || worst.status === 'UNVERIFIED') {
      if (requiredForRole) {
        findings.push(
          Object.freeze({
            credentialType: credType,
            requiredForRole: true,
            status: 'MISSING_REQUIRED',
            expiresAtUtcIso: null,
          })
        );
        blockerCodes.push(`MISSING_${credType}`);
      }
      continue;
    }

    const docStatus: CredentialDocStatus = worst.status;
    const parsedExpiry =
      worst.expiryMs !== null && worst.expiryIso !== null
        ? { ms: worst.expiryMs, iso: worst.expiryIso }
        : null;

    if (
      parsedExpiry !== null &&
      docStatus !== 'REVOKED' &&
      (earliestExpiryMs === null || parsedExpiry.ms < earliestExpiryMs)
    ) {
      earliestExpiryMs = parsedExpiry.ms;
      earliestExpiryIso = parsedExpiry.iso;
    }

    findings.push(
      Object.freeze({
        credentialType: credType,
        requiredForRole,
        status: docStatus,
        expiresAtUtcIso: parsedExpiry ? parsedExpiry.iso : null,
      })
    );

    if (docStatus === 'REVOKED') {
      if (requiredForRole) {
        blockerCodes.push(`REVOKED_${credType}`);
      }
    } else if (docStatus === 'EXPIRED') {
      if (requiredForRole) {
        blockerCodes.push(`EXPIRED_${credType}`);
      }
    } else if (docStatus === 'EXPIRING_SOON_30D') {
      warningCodes.push(`EXPIRING_SOON_30D:${credType}`);
    }
  }

  blockerCodes.sort();
  warningCodes.sort();

  const sortedFindings = findings.sort(
    (a, b) =>
      statusPriority(b.status) - statusPriority(a.status) ||
      a.credentialType.localeCompare(b.credentialType)
  );

  const verdict: EligibilityVerdict =
    blockerCodes.length === 0 ? 'ELIGIBLE' : 'BLOCKED';

  const canonical = [
    input.workerRefId.trim(),
    input.roleCategory,
    asOf.iso,
    String(age18PlusVerified),
    verdict,
    blockerCodes.join(','),
    warningCodes.join(','),
    earliestExpiryIso ?? 'NONE',
    sortedFindings
      .map(
        (f) =>
          `${f.credentialType}:${f.requiredForRole}:${f.status}:${f.expiresAtUtcIso ?? 'NONE'}`
      )
      .join(';'),
  ].join('|');

  const verificationDigestSha256 = crypto
    .createHash('sha256')
    .update(canonical, 'utf8')
    .digest('hex');

  return Object.freeze({
    workerRefId: input.workerRefId.trim(),
    roleCategory: input.roleCategory,
    asOfUtcIso: asOf.iso,
    verdict,
    eligible: verdict === 'ELIGIBLE',
    age18PlusVerified,
    blockerCodes: Object.freeze(blockerCodes),
    warningCodes: Object.freeze(warningCodes),
    earliestExpiryUtcIso: earliestExpiryIso,
    documentFindings: Object.freeze(sortedFindings),
    verificationDigestSha256,
  });
}
