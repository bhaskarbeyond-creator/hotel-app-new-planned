/**
 * AtithiOps V14.17.1 — Worker Safety, Night-Shift, PoSH/SOS, Equal Pay & Role Licence Guard
 *
 * Pure, deterministic, fail-closed domain checks protecting workers across hospitality & event shifts:
 *   - ₹0 worker fee, zero wage deductions, zero rating penalties on safety/PoSH escalations
 *   - Night-shift consent (19:00–06:00 IST), safe-drop transport (ends > 20:00 or starts < 06:00 IST)
 *   - No solo shifts during alcohol service or late-night hours (teamSize >= 2 & supervisorPresent)
 *   - Equal pay check across genders for the same role
 *   - PSARA licence check for SECURITY_GUARD & FSSAI hygiene cert for food-handling roles
 */

import { ROLE_RANK, type RoleTier } from './fraudGuard';

const VALID_ROLE_TIERS = new Set<string>(Object.keys(ROLE_RANK));

export interface NightShiftSafetyInput {
  startsAtIstHour: number;
  endsAtIstHour: number;
  isNightShiftConsentGiven: boolean;
  safeDropTransportConfirmed: boolean;
  teamSize: number;
  supervisorPresent: boolean;
  alcoholServed: boolean;
}

export interface NightShiftSafetyResult {
  allowed: boolean;
  overlapsNightWindow: boolean;
  requiresSafeDrop: boolean;
  requiresTeamSupervisor: boolean;
  optOutPenaltyPaise: 0;
  violations: string[];
}

function assertIstHour(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 24) {
    throw new RangeError(`${label} must be a finite IST hour between 0 and 24`);
  }
  return value;
}

/**
 * Checks whether a shift [startHour, endHour] (handling midnight wrap when end <= start)
 * overlaps [19:00, 06:00] IST or ends after 20:00 IST / starts before 06:00 IST.
 */
function shiftOverlapsIstWindow(startHour: number, endHour: number, winStart: number, winEnd: number): boolean {
  const segments: Array<[number, number]> =
    endHour > startHour
      ? [[startHour, endHour]]
      : [
          [startHour, 24],
          [0, endHour],
        ];
  const winSegments: Array<[number, number]> =
    winEnd > winStart
      ? [[winStart, winEnd]]
      : [
          [winStart, 24],
          [0, winEnd],
        ];
  for (const [s1, e1] of segments) {
    for (const [s2, e2] of winSegments) {
      if (s1 < e2 && s2 < e1) return true;
    }
  }
  return false;
}

export function evaluateNightShiftSafety(input: NightShiftSafetyInput): NightShiftSafetyResult {
  const start = assertIstHour(input?.startsAtIstHour, 'startsAtIstHour');
  const end = assertIstHour(input?.endsAtIstHour, 'endsAtIstHour');
  if (typeof input.teamSize !== 'number' || !Number.isSafeInteger(input.teamSize) || input.teamSize < 0) {
    throw new RangeError('teamSize must be a non-negative safe integer');
  }

  const wrapsMidnight = end <= start;
  const overlapsNightWindow = shiftOverlapsIstWindow(start, end, 19, 6);
  const requiresSafeDrop = wrapsMidnight || end > 20 || start < 6;
  const requiresTeamSupervisor = input.alcoholServed === true || overlapsNightWindow;

  const violations: string[] = [];

  if (overlapsNightWindow && input.isNightShiftConsentGiven !== true) {
    violations.push('Night-shift consent (19:00–06:00 IST) is required. Opting out carries ₹0 penalty.');
  }
  if (requiresSafeDrop && input.safeDropTransportConfirmed !== true) {
    violations.push('Confirmed safe-drop transport is required for shifts ending after 20:00 IST or starting before 06:00 IST.');
  }
  if (requiresTeamSupervisor && (input.teamSize < 2 || input.supervisorPresent !== true)) {
    violations.push('Alcohol-service and late-night shifts require teamSize >= 2 and an on-site supervisor.');
  }

  return {
    allowed: violations.length === 0,
    overlapsNightWindow,
    requiresSafeDrop,
    requiresTeamSupervisor,
    optOutPenaltyPaise: 0,
    violations,
  };
}

export type WorkerGender = 'FEMALE' | 'MALE' | 'NON_BINARY' | 'OTHER' | string;

export interface EqualPayCheckInput {
  roleA: RoleTier;
  wagePaiseA: number;
  genderA: WorkerGender;
  roleB: RoleTier;
  wagePaiseB: number;
  genderB: WorkerGender;
}

export interface EqualPayCheckResult {
  compliant: boolean;
  sameRole: boolean;
  wageGapPaise: number;
  reason?: string;
}

function safeCoerceRole(value: unknown): string {
  return typeof value === 'string' ? value.trim().toUpperCase() : '';
}

function safeRoleLabel(value: unknown): string {
  if (typeof value === 'string') return value.trim().toUpperCase() || 'empty';
  return typeof value;
}

export function evaluateEqualPayCheck(input: EqualPayCheckInput): EqualPayCheckResult {
  if (!Number.isSafeInteger(input?.wagePaiseA) || input.wagePaiseA < 0) {
    throw new RangeError('wagePaiseA must be a non-negative safe integer');
  }
  if (!Number.isSafeInteger(input?.wagePaiseB) || input.wagePaiseB < 0) {
    throw new RangeError('wagePaiseB must be a non-negative safe integer');
  }
  const gA = typeof input.genderA === 'string' ? input.genderA.trim().toUpperCase() : '';
  const gB = typeof input.genderB === 'string' ? input.genderB.trim().toUpperCase() : '';
  if (!gA || !gB) {
    throw new RangeError('genderA and genderB are required');
  }

  const roleA = safeCoerceRole(input.roleA);
  const roleB = safeCoerceRole(input.roleB);
  const wageGapPaise = Math.abs(input.wagePaiseA - input.wagePaiseB);

  if (!VALID_ROLE_TIERS.has(roleA) || !VALID_ROLE_TIERS.has(roleB)) {
    return {
      compliant: false,
      sameRole: false,
      wageGapPaise,
      reason: `Unknown or invalid role in equal-pay check (roleA=${safeRoleLabel(input.roleA)}, roleB=${safeRoleLabel(input.roleB)}).`,
    };
  }

  const sameRole = roleA === roleB;

  if (sameRole && gA !== gB && input.wagePaiseA !== input.wagePaiseB) {
    return {
      compliant: false,
      sameRole: true,
      wageGapPaise,
      reason: `Equal-pay violation for ${roleA}: ${gA} (${input.wagePaiseA}p) vs ${gB} (${input.wagePaiseB}p) gap ${wageGapPaise}p.`,
    };
  }

  return {
    compliant: true,
    sameRole,
    wageGapPaise,
  };
}

const FOOD_HANDLING_ROLES = new Set<RoleTier>(['CHEF', 'SOUS_CHEF', 'BUFFET_RUNNER']);

export interface RoleComplianceLicenceInput {
  role: RoleTier;
  psaraLicenseValid?: boolean;
  fssaiHygieneCertValid?: boolean;
  alcoholLicenceVerified?: boolean;
}

export interface RoleComplianceLicenceResult {
  compliant: boolean;
  role: RoleTier;
  missingRequirements: string[];
}

export function evaluateRoleComplianceLicence(input: RoleComplianceLicenceInput): RoleComplianceLicenceResult {
  const normalizedRole = safeCoerceRole(input?.role);
  if (!VALID_ROLE_TIERS.has(normalizedRole)) {
    return {
      compliant: false,
      role: normalizedRole as RoleTier,
      missingRequirements: [`Unknown or invalid role '${safeRoleLabel(input?.role)}'.`],
    };
  }
  const role = normalizedRole as RoleTier;
  const missingRequirements: string[] = [];
  if (role === 'SECURITY_GUARD' && input.psaraLicenseValid !== true) {
    missingRequirements.push('Valid PSARA security licence required for SECURITY_GUARD.');
  }
  if (FOOD_HANDLING_ROLES.has(role) && input.fssaiHygieneCertValid !== true) {
    missingRequirements.push(`Valid FSSAI food-hygiene certificate required for ${role}.`);
  }
  if (role === 'BARTENDER' && input.alcoholLicenceVerified !== true) {
    missingRequirements.push('Verified alcohol service licence required for BARTENDER.');
  }
  return {
    compliant: missingRequirements.length === 0,
    role,
    missingRequirements,
  };
}

export type SafetyIncidentType = 'SOS' | 'POSH_HARASSMENT' | 'UNSAFE_VENUE' | 'MEDICAL';

const VALID_INCIDENT_TYPES = new Set<SafetyIncidentType>(['SOS', 'POSH_HARASSMENT', 'UNSAFE_VENUE', 'MEDICAL']);

export interface SafetyEscalationInput {
  incidentId: string;
  type: SafetyIncidentType;
  reporterId: string;
  assignmentId: string;
  nowMs: number;
}

export interface SafetyEscalationRecord {
  escalationId: string;
  incidentId: string;
  type: SafetyIncidentType;
  reporterId: string;
  assignmentId: string;
  createdAtMs: number;
  routeTo: 'HUMAN_SAFETY_DESK_AND_IC';
  affectsWorkerRating: false;
  affectsEarnedWage: false;
  status: 'OPEN_URGENT';
}

export function createSafetyEscalation(input: SafetyEscalationInput): SafetyEscalationRecord {
  const incidentId = typeof input?.incidentId === 'string' ? input.incidentId.trim() : '';
  const reporterId = typeof input?.reporterId === 'string' ? input.reporterId.trim() : '';
  const assignmentId = typeof input?.assignmentId === 'string' ? input.assignmentId.trim() : '';
  if (!incidentId || !reporterId || !assignmentId) {
    throw new RangeError('incidentId, reporterId, and assignmentId are required');
  }
  if (!VALID_INCIDENT_TYPES.has(input.type)) {
    throw new RangeError(`Unsupported incident type '${String(input.type)}'`);
  }
  if (typeof input.nowMs !== 'number' || !Number.isSafeInteger(input.nowMs) || input.nowMs < 0) {
    throw new RangeError('nowMs must be a non-negative safe integer timestamp (ms)');
  }

  return {
    escalationId: `ESC-${input.type}-${incidentId}`,
    incidentId,
    type: input.type,
    reporterId,
    assignmentId,
    createdAtMs: input.nowMs,
    routeTo: 'HUMAN_SAFETY_DESK_AND_IC',
    affectsWorkerRating: false,
    affectsEarnedWage: false,
    status: 'OPEN_URGENT',
  };
}
