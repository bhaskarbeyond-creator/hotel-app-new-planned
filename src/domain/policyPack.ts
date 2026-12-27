/**
 * AtithiOps V14.41 — Effective-Dated Multi-City Policy Pack Engine
 *
 * Enforces:
 *  - Canonical Indian GST state codes (IN-AP->37, IN-TS->36, IN-TN->33, IN-KA->29)
 *  - Half-open [effectiveFrom, effectiveTo) windows & non-overlap validation
 *  - Strict PENDING_COUNSEL gating (zero fabricated minimum wages or statutory numbers)
 *  - Two-key approval check (approvedBy !== createdBy, role in LEGAL_COUNSEL | CFO)
 *  - Live computed blocker list for PILOT / ACTIVE promotion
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

export const policyStateIsoSchema = z.enum(['IN-AP', 'IN-TS', 'IN-TN', 'IN-KA']);
export const policyPackStatusSchema = z.enum(['BLOCKED', 'DRAFT', 'PILOT', 'ACTIVE']);
export const policyApproverRoleSchema = z.enum(['LEGAL_COUNSEL', 'CFO']);
export const policyLangSchema = z.enum(['en', 'te', 'hi']);

const isoTimestampSchema = z.string().check(
  z.minLength(10),
  z.refine((v) => Number.isFinite(Date.parse(v)), 'Invalid ISO date/timestamp')
);

export const policyApprovalSchema = z.object({
  approvedBy: z.string().check(z.minLength(2)),
  approverRole: policyApproverRoleSchema,
  approvedAt: isoTimestampSchema,
});

export type PolicyApproval = z.infer<typeof policyApprovalSchema>;

export const policyPackSchema = z.object({
  packId: z.string().check(z.minLength(3)),
  cityCode: z.string().check(z.minLength(2), z.maxLength(8)),
  cityName: z.string().check(z.minLength(2)),
  stateIso: policyStateIsoSchema,
  gstStateCode: z.string().check(z.minLength(2), z.maxLength(2)),
  currency: z.literal('INR'),
  timezone: z.literal('Asia/Kolkata'),
  defaultGeofenceRadiusMeters: z.number().check(z.gt(0), z.lte(2000)),
  primaryLocalLang: policyLangSchema,
  status: policyPackStatusSchema,
  effectiveFrom: isoTimestampSchema,
  effectiveTo: z.nullable(isoTimestampSchema),
  createdBy: z.string().check(z.minLength(2)),
  approval: z.nullable(policyApprovalSchema),
  minimumWagePaisePerShift: z.union([z.literal(PENDING_COUNSEL), z.number().check(z.gt(0))]),
  overtimeMultiplier: z.union([z.literal(PENDING_COUNSEL), z.number().check(z.gte(1), z.lte(3))]),
  gstSacCodesConfirmed: z.union([z.literal(PENDING_COUNSEL), z.array(z.string().check(z.minLength(4)))]),
  shopsAndEstablishmentsRef: z.string().check(z.minLength(2)),
  dpdpGrievanceOfficerRef: z.string().check(z.minLength(2)),
  notes: z.string(),
});

export type CityPolicyPack = z.infer<typeof policyPackSchema>;

export type PolicyBlockerCode =
  | 'SCHEMA_INVALID'
  | 'GST_CODE_MISMATCH'
  | 'INVALID_EFFECTIVE_WINDOW'
  | 'OVERLAPPING_EFFECTIVE_WINDOW'
  | 'PENDING_COUNSEL_FIELD'
  | 'FABRICATED_STATUTORY_VALUE'
  | 'MISSING_TWO_KEY_APPROVAL'
  | 'SELF_APPROVAL_FORBIDDEN'
  | 'INVALID_APPROVER_ROLE';

export interface PolicyPackBlocker {
  readonly code: PolicyBlockerCode;
  readonly field: string;
  readonly message: string;
}

function normalizeUserId(value: string): string {
  return value.trim().toLowerCase();
}

function parseWindowBound(iso: string | null): number {
  if (iso === null) return Number.POSITIVE_INFINITY;
  return Date.parse(iso);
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
  const aStart = Date.parse(a.effectiveFrom);
  const aEnd = parseWindowBound(a.effectiveTo);
  const bStart = Date.parse(b.effectiveFrom);
  const bEnd = parseWindowBound(b.effectiveTo);
  if (!Number.isFinite(aStart) || !Number.isFinite(bStart)) return false;
  if (Number.isNaN(aEnd) || Number.isNaN(bEnd)) return false;
  return aStart < bEnd && bStart < aEnd;
}

/** Detects overlapping [effectiveFrom, effectiveTo) windows within the same cityCode. */
export function findOverlappingPolicyPacks(
  packs: readonly CityPolicyPack[]
): Array<{ readonly cityCode: string; readonly firstPackId: string; readonly secondPackId: string }> {
  const overlaps: Array<{ cityCode: string; firstPackId: string; secondPackId: string }> = [];
  for (let i = 0; i < packs.length; i += 1) {
    for (let j = i + 1; j < packs.length; j += 1) {
      const a = packs[i];
      const b = packs[j];
      if (a.cityCode !== b.cityCode) continue;
      if (effectiveWindowsOverlap(a, b)) {
        overlaps.push({
          cityCode: a.cityCode,
          firstPackId: a.packId,
          secondPackId: b.packId,
        });
      }
    }
  }
  return overlaps;
}

function hasValidTwoKeyApproval(pack: CityPolicyPack): boolean {
  if (!pack.approval) return false;
  if (pack.approval.approverRole !== 'LEGAL_COUNSEL' && pack.approval.approverRole !== 'CFO') {
    return false;
  }
  return normalizeUserId(pack.approval.approvedBy) !== normalizeUserId(pack.createdBy);
}

/**
 * Computes all activation blockers for promoting `pack` to `targetStatus`.
 * Optionally accepts `peerPacks` to enforce non-overlapping half-open windows.
 */
export function getPolicyPackBlockers(
  pack: CityPolicyPack,
  targetStatus: PolicyPackStatus,
  peerPacks: readonly CityPolicyPack[] = []
): PolicyPackBlocker[] {
  const blockers: PolicyPackBlocker[] = [];

  const parsed = policyPackSchema.safeParse(pack);
  if (!parsed.success) {
    blockers.push({
      code: 'SCHEMA_INVALID',
      field: 'pack',
      message: 'Policy pack failed schema validation.',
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
  const startMs = Date.parse(pack.effectiveFrom);
  if (pack.effectiveTo !== null) {
    const endMs = Date.parse(pack.effectiveTo);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
      blockers.push({
        code: 'INVALID_EFFECTIVE_WINDOW',
        field: 'effectiveTo',
        message: 'Half-open window [effectiveFrom, effectiveTo) requires effectiveTo strictly after effectiveFrom.',
      });
    }
  }

  // 3. Non-overlap check against peer packs for the same city
  for (const peer of peerPacks) {
    if (peer.packId === pack.packId || peer.cityCode !== pack.cityCode) continue;
    if (effectiveWindowsOverlap(pack, peer)) {
      blockers.push({
        code: 'OVERLAPPING_EFFECTIVE_WINDOW',
        field: 'effectiveFrom',
        message: `Effective window overlaps with ${peer.packId} for city ${pack.cityCode}.`,
      });
    }
  }

  // 4. Reject fabricated statutory numbers in unapproved drafts / blocked packs
  const approvedByCounselOrCfo = hasValidTwoKeyApproval(pack);
  const hasNumericWage = typeof pack.minimumWagePaisePerShift === 'number';
  const hasNumericOvertime = typeof pack.overtimeMultiplier === 'number';
  const hasConfirmedSac = Array.isArray(pack.gstSacCodesConfirmed);

  if (!approvedByCounselOrCfo && (hasNumericWage || hasNumericOvertime || hasConfirmedSac)) {
    blockers.push({
      code: 'FABRICATED_STATUTORY_VALUE',
      field: hasNumericWage
        ? 'minimumWagePaisePerShift'
        : hasNumericOvertime
          ? 'overtimeMultiplier'
          : 'gstSacCodesConfirmed',
      message:
        'Unapproved policy packs cannot contain numeric minimum wages, overtime multipliers, or confirmed SAC codes without LEGAL_COUNSEL or CFO two-key approval.',
    });
  }

  // 5. Two-key approval integrity check (when approval is present OR required for promotion)
  const requiresActivationGate = targetStatus === 'PILOT' || targetStatus === 'ACTIVE';
  if (pack.approval) {
    if (pack.approval.approverRole !== 'LEGAL_COUNSEL' && pack.approval.approverRole !== 'CFO') {
      blockers.push({
        code: 'INVALID_APPROVER_ROLE',
        field: 'approval.approverRole',
        message: 'Approver role must be LEGAL_COUNSEL or CFO.',
      });
    }
    if (normalizeUserId(pack.approval.approvedBy) === normalizeUserId(pack.createdBy)) {
      blockers.push({
        code: 'SELF_APPROVAL_FORBIDDEN',
        field: 'approval.approvedBy',
        message: 'Two-key control violated: approvedBy must differ from createdBy.',
      });
    }
  } else if (requiresActivationGate) {
    blockers.push({
      code: 'MISSING_TWO_KEY_APPROVAL',
      field: 'approval',
      message: `Promotion to ${targetStatus} requires two-key approval from LEGAL_COUNSEL or CFO.`,
    });
  }

  // 6. PENDING_COUNSEL strictly blocks PILOT and ACTIVE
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

/** Validates an entire set of policy packs for schema, GST, counsel, approval, and overlaps. */
export function validatePolicyPackSet(
  packs: readonly CityPolicyPack[],
  targetStatus: PolicyPackStatus
): {
  readonly ok: boolean;
  readonly blockersByPackId: Record<string, PolicyPackBlocker[]>;
  readonly overlaps: ReturnType<typeof findOverlappingPolicyPacks>;
} {
  const overlaps = findOverlappingPolicyPacks(packs);
  const blockersByPackId: Record<string, PolicyPackBlocker[]> = {};
  let hasAnyBlocker = overlaps.length > 0;

  for (const pack of packs) {
    const blockers = getPolicyPackBlockers(pack, targetStatus, packs);
    blockersByPackId[pack.packId] = blockers;
    if (blockers.length > 0) hasAnyBlocker = true;
  }

  return { ok: !hasAnyBlocker, blockersByPackId, overlaps };
}

/** Returns true only if `pack` passes every activation check for `targetStatus`. */
export function canPromotePolicyPack(
  pack: CityPolicyPack,
  targetStatus: PolicyPackStatus,
  peerPacks: readonly CityPolicyPack[] = []
): boolean {
  return getPolicyPackBlockers(pack, targetStatus, peerPacks).length === 0;
}
