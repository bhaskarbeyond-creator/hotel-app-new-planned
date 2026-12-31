/**
 * AtithiOps V4 — GM25 Deterministic Zero-PII Acceptance & Chaos Fixture Factory
 * (Seedable PRNG · Deep-Frozen Immutability · Strict BigInt Paise · ₹0 Worker Fee · Zero PII/GPS)
 *
 * Covers the 6-step GM acceptance script + all 5 P0 chaos scenarios:
 *   1. Two isolated tenants (`TENANT_A`, `TENANT_B`) across all 4 roles (`BUYER`, `AGENCY`, `WORKER`, `ADMIN`).
 *   2. Exact acceptance roster headcount: 50 assigned workers + 6 eligible standby workers (total 56).
 *   3. Exactly 5 no-show triggers linked 1-to-1 to exact assigned worker IDs + standby swap candidate.
 *   4. 20-minute basement offline outage fixture (exceeds 15m autonomous QR TTL) + adversarial +6h clock-drift fixture.
 *   5. CA-approved intra-state (CGST + SGST) and inter-state (IGST) + TDS settlement fixtures in strict BigInt paise.
 *   6. Unpaid and wage-period-mismatched EPFO/ESIC challan fixtures using masked/tokenized identifiers only.
 *   7. Partial-shift, early-exit, no-show, and overtime fixtures computed strictly via BigInt half-up rules.
 *
 * Privacy Invariants:
 *   - ZERO raw 12-digit Aadhaar numbers, ZERO raw PAN codes (`AAAAA9999A`), ZERO Indian mobile numbers,
 *     and ZERO decimal/DMS GPS coordinates anywhere in the generated graph.
 *   - `workerFeePaise === 0n` enforced on every single worker/settlement/payroll line.
 */

import crypto from 'node:crypto';
import {
  calculateGstTdsSettlement,
  serializeSettlementToWireJson,
  type BigIntGstTdsSettlement,
  type DirectBankDbtRail,
  type WireDecimalGstTdsSettlement,
} from '../../src/domain/v4GstTdsSettlementContract';
import {
  evaluatePartialShiftOvertime,
  type ComputedPartialShiftLine,
  type PartialShiftOvertimeInput,
} from '../../src/domain/v4PartialShiftOvertimeContract';
import {
  AUTONOMOUS_QR_TTL_MS,
  type AutonomousQrValidationInput,
  type SupervisedOfflineRecoveryInput,
} from '../../src/domain/v4SupervisedOfflineRecovery';
import type {
  MidEventSwapCandidateInput,
  SeatStateSnapshot,
} from '../../src/domain/v4MidEventAgencySwapContract';

// ============================================================================
// Core Types & Constants
// ============================================================================

export const DEFAULT_FIXTURE_SEED = 'gm25-acceptance-v4-seed-2026' as const;
export const DEFAULT_FIXTURE_BASE_EPOCH_MS = 1_798_718_400_000; // 2026-12-31T12:00:00.000Z (aligned safe anchor)
export const FIXTURE_ASSIGNED_WORKER_COUNT = 50 as const;
export const FIXTURE_STANDBY_WORKER_COUNT = 6 as const;
export const FIXTURE_TOTAL_ROSTER_COUNT = 56 as const;
export const FIXTURE_NO_SHOW_COUNT = 5 as const;
export const FIXTURE_WORKER_FEE_PAISE: 0n = 0n;

export type Gm25ActorRole = 'BUYER' | 'AGENCY' | 'WORKER' | 'ADMIN';
export const GM25_ACTOR_ROLES: readonly Gm25ActorRole[] = Object.freeze([
  'BUYER',
  'AGENCY',
  'WORKER',
  'ADMIN',
]);

export interface FixtureTenantProfile {
  readonly tenantId: string;
  readonly tenantCode: string;
  readonly displayName: string;
  readonly cityCode: string;
  readonly stateCode: string;
  readonly maskedGstinToken: string;
  readonly coarseVenueZone: string;
}

export interface FixtureRoleActor {
  readonly actorId: string;
  readonly tenantId: string;
  readonly role: Gm25ActorRole;
  readonly displayLabel: string;
  readonly maskedEmail: string;
  readonly maskedPhone: string;
}

export interface FixtureRosterWorker {
  readonly workerId: string;
  readonly tenantId: string;
  readonly agencyId: string;
  readonly role: 'WORKER';
  readonly poolType: 'ASSIGNED' | 'ELIGIBLE_STANDBY';
  readonly seatId: string | null;
  readonly assignedZoneCode: string;
  readonly maskedUanToken: string;
  readonly maskedPhone: string;
  readonly disbursementRail: DirectBankDbtRail;
  readonly scheduledShiftWagePaise: bigint;
  readonly workerFeePaise: 0n;
}

export interface FixtureNoShowTrigger {
  readonly triggerId: string;
  readonly tenantId: string;
  readonly bookingId: string;
  readonly shiftId: string;
  readonly assignedWorkerId: string;
  readonly seatId: string;
  readonly coarseZoneCode: string;
  readonly standbyReplacementWorkerId: string;
  readonly triggeredAtIso: string;
  readonly reasonCode: 'UNREPORTED_AT_CUTOFF';
}

export interface FixtureOutageAndDriftPack {
  readonly bookingId: string;
  readonly shiftId: string;
  readonly shiftStartIso: string;
  readonly shiftEndIso: string;
  readonly basementOutage20m: {
    readonly outageDurationMinutes: 20;
    readonly autonomousQrTtlMinutes: 15;
    readonly qrValidationInput: AutonomousQrValidationInput;
    readonly supervisedRecoveryInput: SupervisedOfflineRecoveryInput;
  };
  readonly adversarialClockDrift6h: {
    readonly driftOffsetMs: number;
    readonly driftHours: 6;
    readonly futureQrInput: AutonomousQrValidationInput;
    readonly futureRecoveryInput: SupervisedOfflineRecoveryInput;
    readonly webhookFutureTimestampMs: number;
    readonly webhookServerNowMs: number;
  };
}

export interface FixtureEpfoEsicChallan {
  readonly challanId: string;
  readonly tenantId: string;
  readonly agencyId: string;
  readonly trrnToken: string;
  readonly uanBatchToken: string;
  readonly esicSubCodeToken: string;
  readonly wagePeriod: string;
  readonly billedShiftPeriod: string;
  readonly paymentStatus: 'PAID_VERIFIED' | 'UNPAID_TRRN_PENDING';
  readonly periodMismatch: boolean;
  readonly complianceBlocked: boolean;
  readonly blockReasonCode:
    | null
    | 'EPFO_ESIC_CHALLAN_UNPAID'
    | 'EPFO_ESIC_WAGE_PERIOD_MISMATCH';
  readonly workerCountCovered: number;
  readonly epfContributionPaise: bigint;
  readonly esicContributionPaise: bigint;
  readonly workerFeePaise: 0n;
}

export interface FixtureSettlementBundle {
  readonly intraStateCgstSgst: {
    readonly settlement: BigIntGstTdsSettlement;
    readonly wire: WireDecimalGstTdsSettlement;
  };
  readonly interStateIgst: {
    readonly settlement: BigIntGstTdsSettlement;
    readonly wire: WireDecimalGstTdsSettlement;
  };
  readonly workerDirectDbt: {
    readonly settlement: BigIntGstTdsSettlement;
    readonly wire: WireDecimalGstTdsSettlement;
  };
}

export interface FixturePayrollOutcomesPack {
  readonly noShowLine: ComputedPartialShiftLine;
  readonly earlyExitLine: ComputedPartialShiftLine;
  readonly partialShiftHalfUpLine: ComputedPartialShiftLine;
  readonly overtimeLine: ComputedPartialShiftLine;
}

export interface Gm25AcceptanceAndChaosFixtures {
  readonly seed: string;
  readonly seedDigestHex: string;
  readonly zeroPiiPolicy: 'SYNTHETIC_MASKED_ZERO_PII';
  readonly workerFeeInvariantPaise: 0n;
  readonly tenants: {
    readonly tenantA: FixtureTenantProfile;
    readonly tenantB: FixtureTenantProfile;
  };
  readonly rolesByTenant: {
    readonly tenantA: Readonly<Record<Gm25ActorRole, FixtureRoleActor>>;
    readonly tenantB: Readonly<Record<Gm25ActorRole, FixtureRoleActor>>;
  };
  readonly primaryAcceptanceBooking: {
    readonly bookingId: string;
    readonly shiftId: string;
    readonly tenantId: string;
    readonly agencyId: string;
    readonly assignedWorkers: readonly FixtureRosterWorker[];
    readonly standbyWorkers: readonly FixtureRosterWorker[];
    readonly totalRosterCount: number;
    readonly noShowTriggers: readonly FixtureNoShowTrigger[];
    readonly midEventSwapScenario: {
      readonly seatSnapshot: SeatStateSnapshot;
      readonly swapCandidateA: MidEventSwapCandidateInput;
      readonly swapCandidateB: MidEventSwapCandidateInput;
    };
  };
  readonly secondaryTenantBooking: {
    readonly bookingId: string;
    readonly shiftId: string;
    readonly tenantId: string;
    readonly agencyId: string;
    readonly assignedWorkers: readonly FixtureRosterWorker[];
  };
  readonly chaosOutageAndDrift: FixtureOutageAndDriftPack;
  readonly settlements: FixtureSettlementBundle;
  readonly epfoEsicChallans: {
    readonly compliantPaid: FixtureEpfoEsicChallan;
    readonly unpaidBlocked: FixtureEpfoEsicChallan;
    readonly periodMismatchedBlocked: FixtureEpfoEsicChallan;
  };
  readonly payrollOutcomes: FixturePayrollOutcomesPack;
  readonly sixStepAcceptanceSteps: readonly {
    readonly stepNumber: 1 | 2 | 3 | 4 | 5 | 6;
    readonly stepCode: string;
    readonly summary: string;
  }[];
}

// ============================================================================
// Deterministic Seedable PRNG & Deep Freeze Utilities
// ============================================================================

function hashSeedToUint32(seed: string): { u32: number; digestHex: string } {
  const digestHex = crypto.createHash('sha256').update(seed, 'utf8').digest('hex');
  const u32 = Number.parseInt(digestHex.slice(0, 8), 16) >>> 0;
  return { u32, digestHex };
}

function createMulberry32(seedU32: number): () => number {
  let state = seedU32 >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createDeterministicTokenSuffix(rng: () => number, length = 6): string {
  // Alphabet carefully avoids digits-only 10/12 sequences and uses hex-safe lowercase/digits
  const chars = '0123456789abcdef';
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += chars[Math.floor(rng() * chars.length)];
  }
  return out;
}

export function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (!Object.isFrozen(value)) {
    Object.freeze(value);
  }
  for (const key of Reflect.ownKeys(value)) {
    const child = (value as Record<string | symbol, unknown>)[key];
    if (child !== null && typeof child === 'object' && !Object.isFrozen(child)) {
      deepFreeze(child);
    }
  }
  return value;
}

/**
 * Serializes any BigInt-bearing fixture graph safely without `Number()` truncation.
 */
export function serializeFixtureGraphJson(graph: unknown): string {
  return JSON.stringify(graph, (_k, val) => (typeof val === 'bigint' ? val.toString(10) : val));
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function pad3(n: number): string {
  return String(n).padStart(3, '0');
}

function isoFromMs(ms: number): string {
  return new Date(ms).toISOString();
}

// ============================================================================
// Deterministic Factory
// ============================================================================

export interface Gm25FixtureFactoryOptions {
  seed?: string | number;
  baseEpochMs?: number;
}

export function createGm25AcceptanceAndChaosFixtures(
  options: Gm25FixtureFactoryOptions = {}
): Gm25AcceptanceAndChaosFixtures {
  const seed = String(options.seed ?? DEFAULT_FIXTURE_SEED);
  const baseEpochMs = options.baseEpochMs ?? DEFAULT_FIXTURE_BASE_EPOCH_MS;
  const { u32, digestHex } = hashSeedToUint32(seed);
  const rng = createMulberry32(u32);
  const runTag = createDeterministicTokenSuffix(rng, 6);

  // 1. Two Strictly Isolated Tenants
  const tenantA: FixtureTenantProfile = {
    tenantId: `ten_alpha_${runTag}`,
    tenantCode: 'ALPHA_HOTEL_MUM',
    displayName: 'Grand Bay Convention Resort (Synthetic)',
    cityCode: 'MUMBAI',
    stateCode: '27',
    maskedGstinToken: `27-GST-MUM-${runTag.toUpperCase()}`,
    coarseVenueZone: 'ZONE_BALLROOM_WEST',
  };

  const tenantB: FixtureTenantProfile = {
    tenantId: `ten_beta_${runTag}`,
    tenantCode: 'BETA_PAVILION_BLR',
    displayName: 'Garden City Heritage Venue (Synthetic)',
    cityCode: 'BENGALURU',
    stateCode: '29',
    maskedGstinToken: `29-GST-BLR-${runTag.toUpperCase()}`,
    coarseVenueZone: 'ZONE_ATR_SOUTH',
  };

  // 2. All 4 Roles Per Tenant (Zero Real PII)
  const makeRolesForTenant = (
    tenant: FixtureTenantProfile,
    tag: string
  ): Record<Gm25ActorRole, FixtureRoleActor> => ({
    BUYER: {
      actorId: `act_buyer_${tag}`,
      tenantId: tenant.tenantId,
      role: 'BUYER',
      displayLabel: `${tenant.tenantCode} Buyer Director`,
      maskedEmail: `b***@${tag}.example.invalid`,
      maskedPhone: '******1101',
    },
    AGENCY: {
      actorId: `act_agency_${tag}`,
      tenantId: tenant.tenantId,
      role: 'AGENCY',
      displayLabel: `${tenant.tenantCode} Partner Dispatch`,
      maskedEmail: `a***@${tag}.example.invalid`,
      maskedPhone: '******1102',
    },
    WORKER: {
      actorId: `act_worker_lead_${tag}`,
      tenantId: tenant.tenantId,
      role: 'WORKER',
      displayLabel: `${tenant.tenantCode} Roster Steward Lead`,
      maskedEmail: `w***@${tag}.example.invalid`,
      maskedPhone: '******1103',
    },
    ADMIN: {
      actorId: `act_admin_${tag}`,
      tenantId: tenant.tenantId,
      role: 'ADMIN',
      displayLabel: `${tenant.tenantCode} Compliance Auditor`,
      maskedEmail: `c***@${tag}.example.invalid`,
      maskedPhone: '******1104',
    },
  });

  const rolesA = makeRolesForTenant(tenantA, 'alpha');
  const rolesB = makeRolesForTenant(tenantB, 'beta');

  // 3. Exact 50 Assigned + 6 Eligible Standby Workers (Total 56) for Primary Acceptance Script
  const primaryBookingId = `bk_gm25_a_${runTag}`;
  const primaryShiftId = `shf_gm25_a_${runTag}`;
  const primaryAgencyId = `agc_gm25_a_${runTag}`;
  const rails: readonly DirectBankDbtRail[] = [
    'BANK_DBT_IMPS',
    'BANK_DBT_NEFT',
    'BANK_DBT_UPI_BANK',
  ];
  const coarseZones = [
    'ZONE_BALLROOM_A1',
    'ZONE_BANQUET_A2',
    'ZONE_CULINARY_B1',
    'ZONE_BASEMENT_DOCK_B2',
    'ZONE_PREFUNCTION_C1',
  ];

  const assignedWorkers: FixtureRosterWorker[] = [];
  for (let i = 1; i <= FIXTURE_ASSIGNED_WORKER_COUNT; i += 1) {
    const num = pad2(i);
    const tail = String(2000 + ((Math.floor(rng() * 7000) + i * 17) % 7999)).padStart(4, '0');
    assignedWorkers.push({
      workerId: `wrk_a_asgn_${num}_${runTag}`,
      tenantId: tenantA.tenantId,
      agencyId: primaryAgencyId,
      role: 'WORKER',
      poolType: 'ASSIGNED',
      seatId: `seat_a_${num}`,
      assignedZoneCode: coarseZones[(i - 1) % coarseZones.length],
      maskedUanToken: `UAN-TOK-A${pad3(i)}-${runTag.slice(0, 4).toUpperCase()}`,
      maskedPhone: `******${tail}`,
      disbursementRail: rails[(i - 1) % rails.length],
      scheduledShiftWagePaise: 120_000n,
      workerFeePaise: FIXTURE_WORKER_FEE_PAISE,
    });
  }

  const standbyWorkers: FixtureRosterWorker[] = [];
  for (let j = 1; j <= FIXTURE_STANDBY_WORKER_COUNT; j += 1) {
    const num = pad2(j);
    const tail = String(3000 + ((Math.floor(rng() * 6000) + j * 29) % 6999)).padStart(4, '0');
    standbyWorkers.push({
      workerId: `wrk_a_stby_${num}_${runTag}`,
      tenantId: tenantA.tenantId,
      agencyId: primaryAgencyId,
      role: 'WORKER',
      poolType: 'ELIGIBLE_STANDBY',
      seatId: null,
      assignedZoneCode: 'ZONE_STANDBY_LOUNGE',
      maskedUanToken: `UAN-TOK-S${pad3(j)}-${runTag.slice(0, 4).toUpperCase()}`,
      maskedPhone: `******${tail}`,
      disbursementRail: rails[(j - 1) % rails.length],
      scheduledShiftWagePaise: 120_000n,
      workerFeePaise: FIXTURE_WORKER_FEE_PAISE,
    });
  }

  // 4. Exactly 5 No-Show Triggers Linked to Exact Assigned Worker IDs
  const noShowIndices = [2, 11, 22, 34, 47];
  const noShowTriggers: FixtureNoShowTrigger[] = noShowIndices.map((idx, slot) => {
    const assigned = assignedWorkers[idx];
    const standby = standbyWorkers[slot];
    return {
      triggerId: `ns_trig_${pad2(slot + 1)}_${runTag}`,
      tenantId: tenantA.tenantId,
      bookingId: primaryBookingId,
      shiftId: primaryShiftId,
      assignedWorkerId: assigned.workerId,
      seatId: assigned.seatId as string,
      coarseZoneCode: assigned.assignedZoneCode,
      standbyReplacementWorkerId: standby.workerId,
      triggeredAtIso: isoFromMs(baseEpochMs + 15 * 60 * 1000 + slot * 10_000),
      reasonCode: 'UNREPORTED_AT_CUTOFF',
    };
  });

  // Mid-event swap scenario (first no-show seat & racing standby candidates)
  const shiftStartMs = baseEpochMs;
  const shiftEndMs = baseEpochMs + 8 * 60 * 60 * 1000;
  const firstAssigned = assignedWorkers[0];
  const seatSnapshot: SeatStateSnapshot = {
    seatId: firstAssigned.seatId as string,
    bookingId: primaryBookingId,
    zoneCode: firstAssigned.assignedZoneCode,
    seatStartIso: isoFromMs(shiftStartMs),
    seatEndIso: isoFromMs(shiftEndMs),
    scheduledShiftWagePaise: 120_000n,
    occupiedByWorkerId: firstAssigned.workerId,
    occupiedByAssignmentId: `asgn_a_01_${runTag}`,
    occupiedByAgencyId: primaryAgencyId,
    originalVerifiedCheckInIso: isoFromMs(shiftStartMs + 5 * 60 * 1000),
    version: 1,
    intervals: [
      {
        assignmentId: `asgn_a_01_${runTag}`,
        workerId: firstAssigned.workerId,
        agencyId: primaryAgencyId,
        startMs: shiftStartMs,
        endMs: shiftEndMs,
        status: 'ACTIVE',
      },
    ],
  };

  const handoffMs = shiftStartMs + 4 * 60 * 60 * 1000;
  const swapCommittedMs = handoffMs - 2 * 60 * 1000;
  const swapCandidateA: MidEventSwapCandidateInput = {
    swapId: `swp_win_${runTag}`,
    seatId: seatSnapshot.seatId,
    expectedSeatVersion: 1,
    outgoingWorkerId: firstAssigned.workerId,
    outgoingVerifiedCheckInIso: seatSnapshot.originalVerifiedCheckInIso,
    handoffAtIso: isoFromMs(handoffMs),
    replacementStartIso: isoFromMs(handoffMs),
    replacementEndIso: isoFromMs(shiftEndMs),
    incomingWorkerId: standbyWorkers[5].workerId,
    incomingAssignmentId: `asgn_rep_a_${runTag}`,
    incomingAgencyId: `agc_backup_b_${runTag}`,
    workerConsent: {
      actorId: firstAssigned.workerId,
      consentedAtIso: isoFromMs(handoffMs - 5 * 60 * 1000),
    },
    agencyConsent: {
      actorId: rolesA.AGENCY.actorId,
      consentedAtIso: isoFromMs(handoffMs - 4 * 60 * 1000),
    },
    swapCommittedAtIso: isoFromMs(swapCommittedMs),
    preservedEarnedWagePaise: 60_000n,
    workerFeePaise: FIXTURE_WORKER_FEE_PAISE,
  };

  const swapCandidateB: MidEventSwapCandidateInput = {
    ...swapCandidateA,
    swapId: `swp_lose_${runTag}`,
    incomingWorkerId: standbyWorkers[4].workerId,
    incomingAssignmentId: `asgn_rep_b_${runTag}`,
    workerConsent: {
      actorId: firstAssigned.workerId,
      consentedAtIso: isoFromMs(handoffMs - 5 * 60 * 1000),
    },
  };

  // Secondary tenant isolated booking (zero cross-tenant ID overlap)
  const secondaryBookingId = `bk_gm25_b_${runTag}`;
  const secondaryShiftId = `shf_gm25_b_${runTag}`;
  const secondaryAgencyId = `agc_gm25_b_${runTag}`;
  const secondaryWorkers: FixtureRosterWorker[] = [1, 2, 3].map((k) => ({
    workerId: `wrk_b_asgn_0${k}_${runTag}`,
    tenantId: tenantB.tenantId,
    agencyId: secondaryAgencyId,
    role: 'WORKER',
    poolType: 'ASSIGNED',
    seatId: `seat_b_0${k}`,
    assignedZoneCode: tenantB.coarseVenueZone,
    maskedUanToken: `UAN-TOK-B00${k}-${runTag.slice(0, 4).toUpperCase()}`,
    maskedPhone: `******420${k}`,
    disbursementRail: 'BANK_DBT_NEFT',
    scheduledShiftWagePaise: 140_000n,
    workerFeePaise: FIXTURE_WORKER_FEE_PAISE,
  }));

  // 5. 20-Minute Basement Offline Outage & +6h Clock Drift Chaos Fixtures
  const qrIssuedMs = shiftStartMs;
  const qrExpiresMs = qrIssuedMs + AUTONOMOUS_QR_TTL_MS; // strict 15m TTL
  const outage20mCapturedMs = qrIssuedMs + 20 * 60 * 1000; // 20 mins -> 5 mins past QR expiry!
  const outageApprovedMs = outage20mCapturedMs + 2 * 60 * 1000;
  const outageServerRxMs = outage20mCapturedMs + 3 * 60 * 1000;

  const driftOffsetMs = 6 * 60 * 60 * 1000; // +6h adversarial skew
  const driftServerRxMs = shiftStartMs + 20 * 60 * 1000;
  const driftFutureMs = driftServerRxMs + driftOffsetMs;

  const chaosOutageAndDrift: FixtureOutageAndDriftPack = {
    bookingId: primaryBookingId,
    shiftId: primaryShiftId,
    shiftStartIso: isoFromMs(shiftStartMs),
    shiftEndIso: isoFromMs(shiftEndMs),
    basementOutage20m: {
      outageDurationMinutes: 20,
      autonomousQrTtlMinutes: 15,
      qrValidationInput: {
        qrIssuedAtIso: isoFromMs(qrIssuedMs),
        qrExpiresAtIso: isoFromMs(qrExpiresMs),
        scannedAtIso: isoFromMs(outage20mCapturedMs),
      },
      supervisedRecoveryInput: {
        recoveryId: `rec_bsmt_20m_${runTag}`,
        idempotencyKey: `idem_bsmt_20m_${runTag}`,
        shiftId: primaryShiftId,
        workerId: assignedWorkers[1].workerId,
        eventType: 'CHECK_IN',
        zoneCode: 'ZONE_BASEMENT_DOCK_B2',
        shiftStartIso: isoFromMs(shiftStartMs),
        shiftEndIso: isoFromMs(shiftEndMs),
        capturedAtIso: isoFromMs(outage20mCapturedMs),
        serverReceivedAtIso: isoFromMs(outageServerRxMs),
        supervisorId: rolesA.BUYER.actorId,
        approvalReason: 'Basement telecom dead-zone verified by floor marshal at Gate B2.',
        approvedAtIso: isoFromMs(outageApprovedMs),
      },
    },
    adversarialClockDrift6h: {
      driftOffsetMs,
      driftHours: 6,
      futureQrInput: {
        qrIssuedAtIso: isoFromMs(qrIssuedMs),
        qrExpiresAtIso: isoFromMs(qrExpiresMs),
        scannedAtIso: isoFromMs(driftFutureMs),
      },
      futureRecoveryInput: {
        recoveryId: `rec_drift_6h_${runTag}`,
        idempotencyKey: `idem_drift_6h_${runTag}`,
        shiftId: primaryShiftId,
        workerId: assignedWorkers[3].workerId,
        eventType: 'CHECK_IN',
        zoneCode: 'ZONE_BALLROOM_A1',
        shiftStartIso: isoFromMs(shiftStartMs),
        shiftEndIso: isoFromMs(shiftEndMs),
        capturedAtIso: isoFromMs(driftFutureMs),
        serverReceivedAtIso: isoFromMs(driftServerRxMs),
        supervisorId: rolesA.BUYER.actorId,
        approvalReason: 'Device clock unsynchronized test case.',
        approvedAtIso: isoFromMs(driftServerRxMs - 10_000),
      },
      webhookFutureTimestampMs: driftServerRxMs + driftOffsetMs,
      webhookServerNowMs: driftServerRxMs,
    },
  };

  // 6. CA-Approved Intra-State (CGST+SGST) & Inter-State (IGST) + TDS Settlements in Strict BigInt Paise
  const intraSettlement = calculateGstTdsSettlement({
    settlementId: `stl_intra_${runTag}`,
    invoiceId: `inv_intra_${runTag}`,
    payeeId: primaryAgencyId,
    payeeType: 'AGENCY_CONTRACTOR',
    disbursementRail: 'BANK_DBT_NEFT',
    buyerStateCode: tenantA.stateCode, // '27'
    supplierStateCode: '27', // Same state -> CGST + SGST
    taxableAmountPaise: 5_400_105n, // Odd paise exercises BigInt half-up SGST remainder rule
    workerPassThroughWagePaise: 4_800_000n,
    workerFeePaise: FIXTURE_WORKER_FEE_PAISE,
    gstRateBps: 1800n,
    tdsSection: '194C_OTHER', // 2.00%
  });

  const interSettlement = calculateGstTdsSettlement({
    settlementId: `stl_inter_${runTag}`,
    invoiceId: `inv_inter_${runTag}`,
    payeeId: `agc_inter_${runTag}`,
    payeeType: 'AGENCY_CONTRACTOR',
    disbursementRail: 'BANK_DBT_NEFT',
    buyerStateCode: tenantA.stateCode, // '27'
    supplierStateCode: tenantB.stateCode, // '29' -> IGST
    taxableAmountPaise: 6_250_000n,
    workerPassThroughWagePaise: 5_500_000n,
    workerFeePaise: FIXTURE_WORKER_FEE_PAISE,
    gstRateBps: 1800n,
    tdsSection: '194C_OTHER',
  });

  const workerDbtSettlement = calculateGstTdsSettlement({
    settlementId: `stl_wdbt_${runTag}`,
    invoiceId: `inv_wdbt_${runTag}`,
    payeeId: assignedWorkers[0].workerId,
    payeeType: 'WORKER_DIRECT_DBT',
    disbursementRail: 'BANK_DBT_IMPS',
    buyerStateCode: tenantA.stateCode,
    supplierStateCode: tenantA.stateCode,
    taxableAmountPaise: 120_000n,
    workerPassThroughWagePaise: 120_000n,
    workerFeePaise: FIXTURE_WORKER_FEE_PAISE,
    gstRateBps: 0n,
    tdsSection: 'NONE',
  });

  const settlements: FixtureSettlementBundle = {
    intraStateCgstSgst: {
      settlement: intraSettlement,
      wire: serializeSettlementToWireJson(intraSettlement),
    },
    interStateIgst: {
      settlement: interSettlement,
      wire: serializeSettlementToWireJson(interSettlement),
    },
    workerDirectDbt: {
      settlement: workerDbtSettlement,
      wire: serializeSettlementToWireJson(workerDbtSettlement),
    },
  };

  // 7. Unpaid & Wage-Period-Mismatched EPFO/ESIC Challan Fixtures (Masked Tokens Only!)
  const epfoEsicChallans = {
    compliantPaid: {
      challanId: `chln_ok_${runTag}`,
      tenantId: tenantA.tenantId,
      agencyId: primaryAgencyId,
      trrnToken: `TRRN-MSK-202612-${runTag.slice(0, 4).toUpperCase()}`,
      uanBatchToken: `UAN-BATCH-50-${runTag.slice(0, 4).toUpperCase()}`,
      esicSubCodeToken: `ESIC-27-MSK-${runTag.slice(0, 4).toUpperCase()}`,
      wagePeriod: '2026-12',
      billedShiftPeriod: '2026-12',
      paymentStatus: 'PAID_VERIFIED' as const,
      periodMismatch: false,
      complianceBlocked: false,
      blockReasonCode: null,
      workerCountCovered: 50,
      epfContributionPaise: 720_000n,
      esicContributionPaise: 195_000n,
      workerFeePaise: FIXTURE_WORKER_FEE_PAISE,
    },
    unpaidBlocked: {
      challanId: `chln_unpaid_${runTag}`,
      tenantId: tenantA.tenantId,
      agencyId: primaryAgencyId,
      trrnToken: `TRRN-PEND-202612-${runTag.slice(0, 4).toUpperCase()}`,
      uanBatchToken: `UAN-BATCH-50-${runTag.slice(0, 4).toUpperCase()}`,
      esicSubCodeToken: `ESIC-27-MSK-${runTag.slice(0, 4).toUpperCase()}`,
      wagePeriod: '2026-12',
      billedShiftPeriod: '2026-12',
      paymentStatus: 'UNPAID_TRRN_PENDING' as const,
      periodMismatch: false,
      complianceBlocked: true,
      blockReasonCode: 'EPFO_ESIC_CHALLAN_UNPAID' as const,
      workerCountCovered: 50,
      epfContributionPaise: 720_000n,
      esicContributionPaise: 195_000n,
      workerFeePaise: FIXTURE_WORKER_FEE_PAISE,
    },
    periodMismatchedBlocked: {
      challanId: `chln_mismatch_${runTag}`,
      tenantId: tenantA.tenantId,
      agencyId: primaryAgencyId,
      trrnToken: `TRRN-OLD-202610-${runTag.slice(0, 4).toUpperCase()}`,
      uanBatchToken: `UAN-BATCH-50-${runTag.slice(0, 4).toUpperCase()}`,
      esicSubCodeToken: `ESIC-27-MSK-${runTag.slice(0, 4).toUpperCase()}`,
      wagePeriod: '2026-10',
      billedShiftPeriod: '2026-12',
      paymentStatus: 'PAID_VERIFIED' as const,
      periodMismatch: true,
      complianceBlocked: true,
      blockReasonCode: 'EPFO_ESIC_WAGE_PERIOD_MISMATCH' as const,
      workerCountCovered: 50,
      epfContributionPaise: 720_000n,
      esicContributionPaise: 195_000n,
      workerFeePaise: FIXTURE_WORKER_FEE_PAISE,
    },
  };

  // 8. Partial-Shift, Early-Exit, No-Show & Overtime Fixtures via Domain Contract
  const computeLineOrThrow = (
    input: PartialShiftOvertimeInput
  ): ComputedPartialShiftLine => {
    const res = evaluatePartialShiftOvertime(input);
    if (!res.ok) {
      throw new Error(`Fixture generation failed on ${input.invoiceLineId}: ${res.message}`);
    }
    return res.line;
  };

  const payrollOutcomes: FixturePayrollOutcomesPack = {
    noShowLine: computeLineOrThrow({
      invoiceLineId: `line_noshow_${runTag}`,
      idempotencyKey: `idem_line_ns_${runTag}`,
      shiftId: primaryShiftId,
      workerId: noShowTriggers[0].assignedWorkerId,
      outcome: 'NO_SHOW',
      scheduledMinutes: 480,
      workedMinutes: 0,
      scheduledShiftWagePaise: 120_000n,
      workerFeePaise: FIXTURE_WORKER_FEE_PAISE,
    }),
    earlyExitLine: computeLineOrThrow({
      invoiceLineId: `line_early_${runTag}`,
      idempotencyKey: `idem_line_ee_${runTag}`,
      shiftId: primaryShiftId,
      workerId: assignedWorkers[5].workerId,
      outcome: 'EARLY_DEPARTURE',
      scheduledMinutes: 480,
      workedMinutes: 300,
      scheduledShiftWagePaise: 120_000n,
      workerFeePaise: FIXTURE_WORKER_FEE_PAISE,
    }),
    partialShiftHalfUpLine: computeLineOrThrow({
      invoiceLineId: `line_partial_${runTag}`,
      idempotencyKey: `idem_line_ps_${runTag}`,
      shiftId: primaryShiftId,
      workerId: assignedWorkers[6].workerId,
      outcome: 'EARLY_DEPARTURE',
      scheduledMinutes: 480,
      workedMinutes: 245,
      scheduledShiftWagePaise: 125_003n,
      workerFeePaise: FIXTURE_WORKER_FEE_PAISE,
    }),
    overtimeLine: computeLineOrThrow({
      invoiceLineId: `line_ot_${runTag}`,
      idempotencyKey: `idem_line_ot_${runTag}`,
      shiftId: primaryShiftId,
      workerId: assignedWorkers[7].workerId,
      outcome: 'OVERTIME',
      scheduledMinutes: 480,
      workedMinutes: 600,
      scheduledShiftWagePaise: 120_000n,
      workerFeePaise: FIXTURE_WORKER_FEE_PAISE,
      overtimeMultiplierBps: 15_000n,
    }),
  };

  const fixtures: Gm25AcceptanceAndChaosFixtures = {
    seed,
    seedDigestHex: digestHex,
    zeroPiiPolicy: 'SYNTHETIC_MASKED_ZERO_PII',
    workerFeeInvariantPaise: FIXTURE_WORKER_FEE_PAISE,
    tenants: {
      tenantA,
      tenantB,
    },
    rolesByTenant: {
      tenantA: rolesA,
      tenantB: rolesB,
    },
    primaryAcceptanceBooking: {
      bookingId: primaryBookingId,
      shiftId: primaryShiftId,
      tenantId: tenantA.tenantId,
      agencyId: primaryAgencyId,
      assignedWorkers,
      standbyWorkers,
      totalRosterCount: assignedWorkers.length + standbyWorkers.length,
      noShowTriggers,
      midEventSwapScenario: {
        seatSnapshot,
        swapCandidateA,
        swapCandidateB,
      },
    },
    secondaryTenantBooking: {
      bookingId: secondaryBookingId,
      shiftId: secondaryShiftId,
      tenantId: tenantB.tenantId,
      agencyId: secondaryAgencyId,
      assignedWorkers: secondaryWorkers,
    },
    chaosOutageAndDrift,
    settlements,
    epfoEsicChallans,
    payrollOutcomes,
    sixStepAcceptanceSteps: [
      {
        stepNumber: 1,
        stepCode: 'STEP_1_BOOKING_DISPATCH',
        summary: 'Buyer creates banquet booking for 50 assigned seats + 6 eligible standby workers (56 roster).',
      },
      {
        stepNumber: 2,
        stepCode: 'STEP_2_ROSTER_AND_OFFLINE_ATTENDANCE',
        summary: 'Workers check in via coarse venue zones; 20m basement outage falls back to supervisor recovery.',
      },
      {
        stepNumber: 3,
        stepCode: 'STEP_3_NOSHOW_STANDBY_SWAP',
        summary: '5 no-show triggers map deterministically to assigned seats and eligible standby replacements.',
      },
      {
        stepNumber: 4,
        stepCode: 'STEP_4_MUSTER_PARTIAL_OVERTIME',
        summary: 'Muster roll closes with exact BigInt paise calculations for no-show, early-exit, partial shift, and overtime.',
      },
      {
        stepNumber: 5,
        stepCode: 'STEP_5_EPFO_ESIC_GST_TDS_INVOICING',
        summary: 'Unpaid and wage-period-mismatched challans block release until verified; intra/inter GST & TDS compute without float drift.',
      },
      {
        stepNumber: 6,
        stepCode: 'STEP_6_DBT_SETTLEMENT_AND_LEDGER',
        summary: 'Direct bank DBT settles with ₹0 worker fee invariant enforced across every ledger line.',
      },
    ],
  };

  return deepFreeze(fixtures);
}
