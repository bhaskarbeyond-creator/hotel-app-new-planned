/**
 * AtithiOps V14.41.3 — Effective-Dated Multi-City Policy Pack Engine
 *
 * Enforces:
 *  - Canonical Indian GST state codes (IN-AP->37, IN-TS->36, IN-TN->33, IN-KA->29)
 *  - Strict calendar-valid ISO-8601 timestamp parsing with explicit timezone
 *  - Half-open [effectiveFrom, effectiveTo) windows & canonical city-code overlap checks
 *  - `asOfIso` enforcement inside `getPolicyPackBlockers()` & `canPromotePolicyPack()`
 *    (expired, not-yet-effective, and future-dated approvals cannot pass promotion!)
 *  - Strict 6-digit Indian SAC regex (/^\d{6}$/) on `gstSacCodesConfirmed`
 *  - Valid https:// `approvalEvidenceUrl` required on both LEGAL_COUNSEL and CFO approvals
 *  - TRUE two-key approval: BOTH LEGAL_COUNSEL AND CFO independent approvals,
 *    distinct approver IDs, both !== createdBy, and both approvedAt <= asOfIso
 */

import * as z from 'zod/mini';

export const CANONICAL_GST_STATE_CODES = {
  'IN-AP': '37',
  'IN-TS': '36',
  'IN-TN': '33',
  'IN-KA': '29',
} as const;

export type PolicyStateIso = keyof typeof CANONICAL_GST_STATE_CODES;
export type PolicyGstStateCode = (typeof CANONICAL_GST_STATE_CODES)[PolicyStateIso];
export type PolicyPackStatus = 'BLOCKED' | 'DRAFT' | 'PILOT' | 'ACTIVE';
export type PolicyApproverRole = 'LEGAL_COUNSEL' | 'CFO';

export const PENDING_COUNSEL = 'PENDING_COUNSEL' as const;
export type PendingCounsel = typeof PENDING_COUNSEL;

const INDIAN_SAC_CODE_REGEX = /^\d{6}$/;
const HTTPS_URL_REGEX = /^https:\/\/\S+$/i;
const STRICT_ISO_TIMESTAMP_REGEX =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|([+-])(\d{2}):(\d{2}))$/;

/**
 * Strict calendar-valid ISO-8601 timestamp parser requiring explicit timezone (`Z` or `±HH:MM`).
 * Rejects impossible calendar dates (e.g. `2027-02-30T00:00:00Z`, `2027-13-01T00:00:00Z`),
 * invalid clock times, malformed offsets, and timestamps missing a timezone.
 */
export function parseStrictIsoTimestampMs(value: string): number | null {
  if (typeof value !== 'string' || value.length < 20 || value !== value.trim()) return null;
  const match = STRICT_ISO_TIMESTAMP_REGEX.exec(value);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const fracStr = match[7] ?? '';
  const tzSign = match[9];
  const tzHour = match[10] ? Number(match[10]) : 0;
  const tzMinute = match[11] ? Number(match[11]) : 0;

  if (month < 1 || month > 12) return null;
  if (hour < 0 || hour > 23) return null;
  if (minute < 0 || minute > 59) return null;
  if (second < 0 || second > 59) return null;
  if (tzSign && (tzHour > 23 || tzMinute > 59)) return null;

  // Verify real Gregorian calendar date (catches 2027-02-30, non-leap 2027-02-29, etc.)
  const dateCheck = new Date(Date.UTC(year, month - 1, day));
  if (
    dateCheck.getUTCFullYear() !== year ||
    dateCheck.getUTCMonth() + 1 !== month ||
    dateCheck.getUTCDate() !== day
  ) {
    return null;
  }

  const ms = fracStr.length > 0 ? Number(fracStr.slice(0, 3).padEnd(3, '0')) : 0;
  let utcMs = Date.UTC(year, month - 1, day, hour, minute, second, ms);
  if (tzSign) {
    const offsetMs = (tzHour * 60 + tzMinute) * 60_000;
    utcMs += tzSign === '+' ? -offsetMs : offsetMs;
  }
  return Number.isFinite(utcMs) ? utcMs : null;
}

const nonBlankStringSchema = z.string().check(
  z.minLength(1),
  z.refine((v) => v.trim().length > 0, 'Must not be empty or whitespace-only'),
  z.refine((v) => v === v.trim(), 'Must not have leading or trailing whitespace')
);

/** Rejects case/whitespace/punctuation variants like "pending_counsel", " PENDING_COUNSEL", or "PENDING-COUNSEL". */
function isMalformedPendingCounselMarker(value: string): boolean {
  if (value === PENDING_COUNSEL) return false;
  const compact = value.trim().toUpperCase().replace(/[\s-]+/g, '_');
  return compact === PENDING_COUNSEL;
}

function isValidHttpsUrl(value: string | null | undefined): boolean {
  if (typeof value !== 'string') return false;
  if (value.trim().length === 0 || value !== value.trim()) return false;
  if (!HTTPS_URL_REGEX.test(value)) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' && parsed.hostname.length > 0;
  } catch {
    return false;
  }
}

function normalizeUserId(value: string): string {
  return value.trim().toLowerCase();
}

function normalizeCityCode(value: string): string {
  return value.trim().toUpperCase();
}

const strictEvidenceRefSchema = z.string().check(
  z.minLength(2),
  z.refine((v) => v.trim().length > 0, 'Evidence reference must not be whitespace-only'),
  z.refine((v) => v === v.trim(), 'Evidence reference must not have leading or trailing whitespace'),
  z.refine((v) => !isMalformedPendingCounselMarker(v), 'Malformed PENDING_COUNSEL marker')
);

const optionalHttpsUrlSchema = z.optional(
  z.nullable(
    z.string().check(
      z.refine((v) => isValidHttpsUrl(v), 'Evidence URL must be a valid https:// URL')
    )
  )
);

/** P1-POLICY-03: Strict 6-digit Indian SAC code validation (rejects PENDING_COUNSEL, text, or wrong length). */
const sacCodeSchema = z.string().check(
  z.refine((v) => INDIAN_SAC_CODE_REGEX.test(v), 'SAC code must be exactly 6 numeric digits')
);

export const policyStateIsoSchema = z.enum(['IN-AP', 'IN-TS', 'IN-TN', 'IN-KA']);
export const policyPackStatusSchema = z.enum(['BLOCKED', 'DRAFT', 'PILOT', 'ACTIVE']);
export const policyApproverRoleSchema = z.enum(['LEGAL_COUNSEL', 'CFO']);
export const policyLangSchema = z.enum(['en', 'te', 'hi']);

const isoTimestampSchema = z.string().check(
  z.minLength(20),
  z.refine(
    (v) => parseStrictIsoTimestampMs(v) !== null,
    'Invalid calendar ISO-8601 timestamp (explicit timezone required)'
  )
);

export const policyApprovalSchema = z.object({
  approvedBy: nonBlankStringSchema.check(z.minLength(2)),
  approverRole: policyApproverRoleSchema,
  approvedAt: isoTimestampSchema,
  approvalEvidenceUrl: optionalHttpsUrlSchema,
});

export type PolicyApproval = z.infer<typeof policyApprovalSchema>;

export const policyPackSchema = z.object({
  packId: nonBlankStringSchema.check(z.minLength(3)),
  cityCode: nonBlankStringSchema.check(z.minLength(2), z.maxLength(8)),
  cityName: nonBlankStringSchema.check(z.minLength(2)),
  stateIso: policyStateIsoSchema,
  gstStateCode: nonBlankStringSchema.check(z.minLength(2), z.maxLength(2)),
  currency: z.literal('INR'),
  timezone: z.literal('Asia/Kolkata'),
  defaultGeofenceRadiusMeters: z.number().check(z.gt(0), z.lte(2000)),
  primaryLocalLang: policyLangSchema,
  status: policyPackStatusSchema,
  effectiveFrom: isoTimestampSchema,
  effectiveTo: z.nullable(isoTimestampSchema),
  createdBy: nonBlankStringSchema.check(z.minLength(2)),
  approvals: z.array(policyApprovalSchema),
  minimumWagePaisePerShift: z.union([z.literal(PENDING_COUNSEL), z.number().check(z.gt(0))]),
  overtimeMultiplier: z.union([z.literal(PENDING_COUNSEL), z.number().check(z.gte(1), z.lte(3))]),
  gstSacCodesConfirmed: z.union([
    z.literal(PENDING_COUNSEL),
    z.array(sacCodeSchema).check(z.minLength(1)),
  ]),
  shopsAndEstablishmentsRef: strictEvidenceRefSchema,
  dpdpGrievanceOfficerRef: strictEvidenceRefSchema,
  evidenceUrl: optionalHttpsUrlSchema,
  notes: nonBlankStringSchema,
});

export type CityPolicyPack = z.infer<typeof policyPackSchema>;

export type PolicyBlockerCode =
  | 'SCHEMA_INVALID'
  | 'GST_CODE_MISMATCH'
  | 'INVALID_EFFECTIVE_WINDOW'
  | 'INVALID_AS_OF_DATE'
  | 'POLICY_NOT_YET_EFFECTIVE'
  | 'POLICY_EXPIRED'
  | 'OVERLAPPING_EFFECTIVE_WINDOW'
  | 'PENDING_COUNSEL_FIELD'
  | 'FABRICATED_STATUTORY_VALUE'
  | 'MISSING_TWO_KEY_APPROVAL'
  | 'MISSING_COUNSEL_APPROVAL'
  | 'MISSING_CFO_APPROVAL'
  | 'MISSING_APPROVAL_EVIDENCE_URL'
  | 'SELF_APPROVAL_FORBIDDEN'
  | 'DUPLICATE_APPROVER_FORBIDDEN'
  | 'FUTURE_DATED_APPROVAL'
  | 'INVALID_APPROVER_ROLE';

export interface PolicyPackBlocker {
  readonly code: PolicyBlockerCode;
  readonly field: string;
  readonly message: string;
}

export interface PolicyPackResolution {
  readonly ok: boolean;
  readonly reason: 'RESOLVED' | 'NOT_FOUND' | 'AMBIGUOUS_OVERLAP' | 'INVALID_AS_OF_DATE';
  readonly pack: CityPolicyPack | null;
  readonly matches: readonly CityPolicyPack[];
}

function parseWindowBound(iso: string | null): number | null {
  if (iso === null) return Number.POSITIVE_INFINITY;
  return parseStrictIsoTimestampMs(iso);
}

/**
 * Checks whether two half-open [effectiveFrom, effectiveTo) windows overlap.
 * Adjacent windows like [2026-01-01, 2026-07-01) and [2026-07-01, 2027-01-01)
 * do NOT overlap.
 */
export function effectiveWindowsOverlap(
  a: Pick<CityPolicyPack, 'effectiveFrom' | 'effectiveTo'>,
  b: Pick<CityPolicyPack, 'effectiveFrom' | 'effectiveTo'>
): boolean {
  const aStart = parseStrictIsoTimestampMs(a.effectiveFrom);
  const aEnd = parseWindowBound(a.effectiveTo);
  const bStart = parseStrictIsoTimestampMs(b.effectiveFrom);
  const bEnd = parseWindowBound(b.effectiveTo);
  if (aStart === null || bStart === null || aEnd === null || bEnd === null) return false;
  return aStart < bEnd && bStart < aEnd;
}

/** Detects overlapping [effectiveFrom, effectiveTo) windows within the same canonical cityCode. */
export function findOverlappingPolicyPacks(
  packs: readonly CityPolicyPack[]
): Array<{ readonly cityCode: string; readonly firstPackId: string; readonly secondPackId: string }> {
  const overlaps: Array<{ cityCode: string; firstPackId: string; secondPackId: string }> = [];
  for (let i = 0; i < packs.length; i += 1) {
    for (let j = i + 1; j < packs.length; j += 1) {
      const a = packs[i];
      const b = packs[j];
      const cityA = normalizeCityCode(a.cityCode);
      const cityB = normalizeCityCode(b.cityCode);
      if (cityA !== cityB) continue;
      if (effectiveWindowsOverlap(a, b)) {
        overlaps.push({
          cityCode: cityA,
          firstPackId: a.packId,
          secondPackId: b.packId,
        });
      }
    }
  }
  return overlaps;
}

/**
 * Deterministic `asOfDate` city lookup (`effectiveFrom <= asOf < effectiveTo`).
 * Rejects invalid dates and ambiguous overlapping windows instead of returning
 * the first match.
 */
export function resolveActivePolicyPackForCity(
  packs: readonly CityPolicyPack[],
  cityCode: string,
  asOfIso: string
): PolicyPackResolution {
  const asOfMs = parseStrictIsoTimestampMs(asOfIso);
  if (asOfMs === null) {
    return { ok: false, reason: 'INVALID_AS_OF_DATE', pack: null, matches: [] };
  }
  const normalizedCity = normalizeCityCode(cityCode);
  const matches = packs.filter((pack) => {
    if (normalizeCityCode(pack.cityCode) !== normalizedCity) return false;
    const startMs = parseStrictIsoTimestampMs(pack.effectiveFrom);
    const endMs = parseWindowBound(pack.effectiveTo);
    if (startMs === null || endMs === null || endMs <= startMs) return false;
    return startMs <= asOfMs && asOfMs < endMs;
  });

  if (matches.length === 0) {
    return { ok: false, reason: 'NOT_FOUND', pack: null, matches: [] };
  }
  if (matches.length > 1) {
    return { ok: false, reason: 'AMBIGUOUS_OVERLAP', pack: null, matches };
  }
  return { ok: true, reason: 'RESOLVED', pack: matches[0], matches };
}

/**
 * True two-key approval check (`P1-POLICY-01`, `P1-POLICY-02`, `P1-POLICY-03`):
 * Requires BOTH a `LEGAL_COUNSEL` approval AND a `CFO` approval,
 * with distinct approver IDs, neither equal to `createdBy`, valid
 * https:// `approvalEvidenceUrl` on both, and `approvedAt <= asOfIso`
 * when `asOfIso` is provided.
 */
export function hasValidTwoKeyApproval(pack: CityPolicyPack, asOfIso?: string): boolean {
  const creator = normalizeUserId(pack.createdBy);
  const asOfMs = asOfIso !== undefined ? parseStrictIsoTimestampMs(asOfIso) : null;
  if (asOfIso !== undefined && asOfMs === null) return false;

  const isTimely = (approvedAt: string): boolean => {
    const approvedAtMs = parseStrictIsoTimestampMs(approvedAt);
    if (approvedAtMs === null) return false;
    return asOfMs === null || approvedAtMs <= asOfMs;
  };

  const counsel = pack.approvals.find(
    (a) =>
      a.approverRole === 'LEGAL_COUNSEL' &&
      normalizeUserId(a.approvedBy) !== creator &&
      isValidHttpsUrl(a.approvalEvidenceUrl) &&
      isTimely(a.approvedAt)
  );
  const cfo = pack.approvals.find(
    (a) =>
      a.approverRole === 'CFO' &&
      normalizeUserId(a.approvedBy) !== creator &&
      isValidHttpsUrl(a.approvalEvidenceUrl) &&
      isTimely(a.approvedAt)
  );
  if (!counsel || !cfo) return false;
  return normalizeUserId(counsel.approvedBy) !== normalizeUserId(cfo.approvedBy);
}

/**
 * Computes all activation blockers for promoting `pack` to `targetStatus`.
 * Enforces `asOfIso` (defaults to current UTC ISO time) so expired or
 * not-yet-effective packs cannot pass `PILOT` / `ACTIVE` promotion.
 */
export function getPolicyPackBlockers(
  pack: CityPolicyPack,
  targetStatus: PolicyPackStatus,
  peerPacks: readonly CityPolicyPack[] = [],
  asOfIso: string = new Date().toISOString()
): PolicyPackBlocker[] {
  const blockers: PolicyPackBlocker[] = [];

  const parsed = policyPackSchema.safeParse(pack);
  if (!parsed.success) {
    blockers.push({
      code: 'SCHEMA_INVALID',
      field: 'pack',
      message: 'Policy pack failed strict schema validation (check 6-digit SAC codes, https:// URLs, whitespace-only refs, or malformed PENDING_COUNSEL markers).',
    });
    return blockers;
  }

  // 1. Canonical GST state code check
  const expectedGstCode = CANONICAL_GST_STATE_CODES[pack.stateIso];
  if (pack.gstStateCode !== expectedGstCode) {
    blockers.push({
      code: 'GST_CODE_MISMATCH',
      field: 'gstStateCode',
      message: `State ${pack.stateIso} requires canonical GST code ${expectedGstCode}, got ${pack.gstStateCode}.`,
    });
  }

  // 2. Half-open [effectiveFrom, effectiveTo) window check
  const startMs = parseStrictIsoTimestampMs(pack.effectiveFrom);
  const endMs = parseWindowBound(pack.effectiveTo);
  const windowValid = startMs !== null && endMs !== null && endMs > startMs;
  if (!windowValid) {
    blockers.push({
      code: 'INVALID_EFFECTIVE_WINDOW',
      field: 'effectiveTo',
      message: 'Half-open window [effectiveFrom, effectiveTo) requires effectiveTo strictly after effectiveFrom.',
    });
  }

  // 3. Canonical city-code non-overlap check against peer packs
  const canonicalCity = normalizeCityCode(pack.cityCode);
  for (const peer of peerPacks) {
    if (peer.packId === pack.packId || normalizeCityCode(peer.cityCode) !== canonicalCity) continue;
    if (effectiveWindowsOverlap(pack, peer)) {
      blockers.push({
        code: 'OVERLAPPING_EFFECTIVE_WINDOW',
        field: 'effectiveFrom',
        message: `Effective window overlaps with ${peer.packId} for city ${canonicalCity}.`,
      });
    }
  }

  // 4. `asOfIso` applicability gate for PILOT / ACTIVE promotion (P1-POLICY-02)
  const requiresActivationGate = targetStatus === 'PILOT' || targetStatus === 'ACTIVE';
  const asOfMs = parseStrictIsoTimestampMs(asOfIso);
  if (requiresActivationGate) {
    if (asOfMs === null) {
      blockers.push({
        code: 'INVALID_AS_OF_DATE',
        field: 'asOfIso',
        message: 'Promotion check requires a calendar-valid ISO-8601 asOfIso timestamp with explicit timezone.',
      });
    } else if (windowValid) {
      if (asOfMs < startMs) {
        blockers.push({
          code: 'POLICY_NOT_YET_EFFECTIVE',
          field: 'effectiveFrom',
          message: `Policy pack ${pack.packId} is not yet effective as of ${asOfIso}.`,
        });
      } else if (asOfMs >= endMs) {
        blockers.push({
          code: 'POLICY_EXPIRED',
          field: 'effectiveTo',
          message: `Policy pack ${pack.packId} has expired as of ${asOfIso}.`,
        });
      }
    }
  }

  // 5. Reject fabricated statutory numbers without independent, timely LEGAL_COUNSEL + CFO approval (with evidence URLs)
  const approvedByCounselAndCfo = hasValidTwoKeyApproval(pack, requiresActivationGate ? asOfIso : undefined);
  const hasNumericWage = typeof pack.minimumWagePaisePerShift === 'number';
  const hasNumericOvertime = typeof pack.overtimeMultiplier === 'number';
  const hasConfirmedSac = Array.isArray(pack.gstSacCodesConfirmed);

  if (!approvedByCounselAndCfo && (hasNumericWage || hasNumericOvertime || hasConfirmedSac)) {
    blockers.push({
      code: 'FABRICATED_STATUTORY_VALUE',
      field: hasNumericWage
        ? 'minimumWagePaisePerShift'
        : hasNumericOvertime
          ? 'overtimeMultiplier'
          : 'gstSacCodesConfirmed',
      message:
        'Unapproved policy packs cannot contain numeric minimum wages, overtime multipliers, or confirmed SAC codes without independent LEGAL_COUNSEL and CFO approvals with https:// evidence URLs.',
    });
  }

  // 6. Strict independent two-key approval & https:// approvalEvidenceUrl checks
  const creatorId = normalizeUserId(pack.createdBy);
  const seenApprovers = new Map<string, PolicyApproverRole>();

  let hasSelfApproval = false;
  let hasDuplicateApprover = false;
  let hasCounsel = false;
  let hasCfo = false;
  let hasMissingEvidenceUrl = false;
  let hasFutureDatedApproval = false;

  for (const entry of pack.approvals) {
    if (entry.approverRole !== 'LEGAL_COUNSEL' && entry.approverRole !== 'CFO') {
      blockers.push({
        code: 'INVALID_APPROVER_ROLE',
        field: 'approvals',
        message: 'Approver role must be LEGAL_COUNSEL or CFO.',
      });
      continue;
    }
    const approverId = normalizeUserId(entry.approvedBy);
    if (approverId === creatorId) {
      hasSelfApproval = true;
    }
    if (seenApprovers.has(approverId)) {
      hasDuplicateApprover = true;
    } else {
      seenApprovers.set(approverId, entry.approverRole);
    }
    if (requiresActivationGate && !isValidHttpsUrl(entry.approvalEvidenceUrl)) {
      hasMissingEvidenceUrl = true;
    }
    const approvedAtMs = parseStrictIsoTimestampMs(entry.approvedAt);
    const isFutureDated =
      requiresActivationGate && asOfMs !== null && (approvedAtMs === null || approvedAtMs > asOfMs);
    if (isFutureDated) {
      hasFutureDatedApproval = true;
    }
    if (entry.approverRole === 'LEGAL_COUNSEL' && approverId !== creatorId && !isFutureDated) hasCounsel = true;
    if (entry.approverRole === 'CFO' && approverId !== creatorId && !isFutureDated) hasCfo = true;
  }

  if (hasSelfApproval) {
    blockers.push({
      code: 'SELF_APPROVAL_FORBIDDEN',
      field: 'approvals',
      message: 'Two-key control violated: neither LEGAL_COUNSEL nor CFO approver may equal createdBy.',
    });
  }
  if (hasDuplicateApprover) {
    blockers.push({
      code: 'DUPLICATE_APPROVER_FORBIDDEN',
      field: 'approvals',
      message: 'Two-key control violated: LEGAL_COUNSEL and CFO approvals must come from distinct approvers.',
    });
  }
  if (hasMissingEvidenceUrl) {
    blockers.push({
      code: 'MISSING_APPROVAL_EVIDENCE_URL',
      field: 'approvals.approvalEvidenceUrl',
      message: 'Promotion requires a valid https:// approvalEvidenceUrl on both LEGAL_COUNSEL and CFO approvals.',
    });
  }
  if (hasFutureDatedApproval) {
    blockers.push({
      code: 'FUTURE_DATED_APPROVAL',
      field: 'approvals.approvedAt',
      message: `Promotion requires both LEGAL_COUNSEL and CFO approvals to have approvedAt <= ${asOfIso}.`,
    });
  }

  if (requiresActivationGate) {
    if (pack.approvals.length === 0) {
      blockers.push({
        code: 'MISSING_TWO_KEY_APPROVAL',
        field: 'approvals',
        message: `Promotion to ${targetStatus} requires two independent approvals: LEGAL_COUNSEL and CFO.`,
      });
    } else {
      if (!hasCounsel) {
        blockers.push({
          code: 'MISSING_COUNSEL_APPROVAL',
          field: 'approvals',
          message: `Promotion to ${targetStatus} requires an independent LEGAL_COUNSEL approval.`,
        });
      }
      if (!hasCfo) {
        blockers.push({
          code: 'MISSING_CFO_APPROVAL',
          field: 'approvals',
          message: `Promotion to ${targetStatus} requires an independent CFO approval.`,
        });
      }
    }
  }

  // 7. PENDING_COUNSEL strictly blocks PILOT and ACTIVE
  if (requiresActivationGate) {
    const counselFields: Array<[string, unknown]> = [
      ['minimumWagePaisePerShift', pack.minimumWagePaisePerShift],
      ['overtimeMultiplier', pack.overtimeMultiplier],
      ['gstSacCodesConfirmed', pack.gstSacCodesConfirmed],
      ['shopsAndEstablishmentsRef', pack.shopsAndEstablishmentsRef],
      ['dpdpGrievanceOfficerRef', pack.dpdpGrievanceOfficerRef],
    ];
    for (const [field, value] of counselFields) {
      if (value === PENDING_COUNSEL) {
        blockers.push({
          code: 'PENDING_COUNSEL_FIELD',
          field,
          message: `${field} is PENDING_COUNSEL and blocks ${targetStatus} activation.`,
        });
      }
    }
  }

  return blockers;
}

/** Validates an entire set of policy packs for schema, GST, asOfDate, counsel, approval, and overlaps. */
export function validatePolicyPackSet(
  packs: readonly CityPolicyPack[],
  targetStatus: PolicyPackStatus,
  asOfIso: string = new Date().toISOString()
): {
  readonly ok: boolean;
  readonly blockersByPackId: Record<string, PolicyPackBlocker[]>;
  readonly overlaps: ReturnType<typeof findOverlappingPolicyPacks>;
} {
  const overlaps = findOverlappingPolicyPacks(packs);
  const blockersByPackId: Record<string, PolicyPackBlocker[]> = {};
  let hasAnyBlocker = overlaps.length > 0;

  for (const pack of packs) {
    const blockers = getPolicyPackBlockers(pack, targetStatus, packs, asOfIso);
    blockersByPackId[pack.packId] = blockers;
    if (blockers.length > 0) hasAnyBlocker = true;
  }

  return { ok: !hasAnyBlocker, blockersByPackId, overlaps };
}

/** Returns true only if `pack` passes every activation check for `targetStatus` as of `asOfIso`. */
export function canPromotePolicyPack(
  pack: CityPolicyPack,
  targetStatus: PolicyPackStatus,
  peerPacks: readonly CityPolicyPack[] = [],
  asOfIso: string = new Date().toISOString()
): boolean {
  return getPolicyPackBlockers(pack, targetStatus, peerPacks, asOfIso).length === 0;
}
