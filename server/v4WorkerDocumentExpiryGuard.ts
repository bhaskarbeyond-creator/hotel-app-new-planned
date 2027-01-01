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

  const requiredSet = ROLE_MANDATORY_CREDENTIALS[input.roleCategory];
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

  const docByType = new Map<WorkerCredentialType, WorkerCredentialDocumentInput>();
  for (const doc of input.documents ?? []) {
    if (!ALL_WORKER_CREDENTIAL_TYPES.includes(doc.credentialType)) {
      continue;
    }
    const existing = docByType.get(doc.credentialType);
    if (!existing) {
      docByType.set(doc.credentialType, doc);
    } else {
      // Fail-closed: if duplicate records exist, retain any revoked record or earliest expiry.
      if (doc.revoked && !existing.revoked) {
        docByType.set(doc.credentialType, doc);
      }
    }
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
    const supplied = docByType.get(credType);

    if (!supplied || supplied.verified === false) {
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

    let parsedExpiry: { ms: number; iso: string } | null = null;
    if (supplied.expiresAtUtcIso !== undefined && supplied.expiresAtUtcIso !== null) {
      const p = parseStrictUtcTimestamp(
        supplied.expiresAtUtcIso,
        'INVALID_DOCUMENT_DATE',
        credType
      );
      parsedExpiry = { ms: p.ms, iso: p.iso };
    }

    let docStatus: CredentialDocStatus;
    if (supplied.revoked === true) {
      docStatus = 'REVOKED';
    } else if (parsedExpiry !== null) {
      if (parsedExpiry.ms <= asOf.ms) {
        docStatus = 'EXPIRED';
      } else if (parsedExpiry.ms <= asOf.ms + EXPIRING_SOON_WINDOW_MS) {
        docStatus = 'EXPIRING_SOON_30D';
      } else {
        docStatus = 'VALID';
      }
    } else {
      docStatus = 'VALID';
    }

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
