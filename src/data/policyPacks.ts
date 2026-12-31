/**
 * AtithiOps V14.41.1 — Seeded Honest BLOCKED Multi-City Policy Pack Drafts
 *
 * ZERO fabricated minimum wages, overtime multipliers, or statutory numbers.
 * Every legal and tax field is explicitly marked PENDING_COUNSEL and strictly
 * blocks PILOT / ACTIVE promotion until independent LEGAL_COUNSEL + CFO approvals.
 */

import {
  PENDING_COUNSEL,
  resolveActivePolicyPackForCity,
  type CityPolicyPack,
  type PolicyPackResolution,
} from '../domain/policyPack';

export const SEEDED_POLICY_PACKS: readonly CityPolicyPack[] = [
  {
    packId: 'AP-VIZAG-001',
    cityCode: 'VIZ',
    cityName: 'Visakhapatnam',
    stateIso: 'IN-AP',
    gstStateCode: '37',
    currency: 'INR',
    timezone: 'Asia/Kolkata',
    defaultGeofenceRadiusMeters: 150,
    primaryLocalLang: 'te',
    status: 'BLOCKED',
    effectiveFrom: '2026-01-01T00:00:00.000Z',
    effectiveTo: null,
    createdBy: 'ops-seed-draft',
    approvals: [],
    minimumWagePaisePerShift: PENDING_COUNSEL,
    overtimeMultiplier: PENDING_COUNSEL,
    gstSacCodesConfirmed: PENDING_COUNSEL,
    shopsAndEstablishmentsRef: PENDING_COUNSEL,
    dpdpGrievanceOfficerRef: PENDING_COUNSEL,
    evidenceUrl: null,
    notes: 'Pan-India multi-city rollout draft for Visakhapatnam (IN-AP, GST 37). All statutory values awaiting written counsel sign-off.',
  },
  {
    packId: 'TS-HYD-001',
    cityCode: 'HYD',
    cityName: 'Hyderabad',
    stateIso: 'IN-TS',
    gstStateCode: '36',
    currency: 'INR',
    timezone: 'Asia/Kolkata',
    defaultGeofenceRadiusMeters: 200,
    primaryLocalLang: 'te',
    status: 'BLOCKED',
    effectiveFrom: '2026-01-01T00:00:00.000Z',
    effectiveTo: null,
    createdBy: 'ops-seed-draft',
    approvals: [],
    minimumWagePaisePerShift: PENDING_COUNSEL,
    overtimeMultiplier: PENDING_COUNSEL,
    gstSacCodesConfirmed: PENDING_COUNSEL,
    shopsAndEstablishmentsRef: PENDING_COUNSEL,
    dpdpGrievanceOfficerRef: PENDING_COUNSEL,
    evidenceUrl: null,
    notes: 'Expansion draft for Hyderabad (IN-TS, GST 36). All statutory values awaiting written counsel sign-off.',
  },
];

/**
 * Deterministic `asOfDate` lookup against seeded policy packs.
 * Defaults `asOfIso` to current ISO timestamp when omitted.
 */
export function resolveSeededPolicyPackForCity(
  cityCode: string,
  asOfIso: string = new Date().toISOString()
): PolicyPackResolution {
  return resolveActivePolicyPackForCity(SEEDED_POLICY_PACKS, cityCode, asOfIso);
}

/** Convenience wrapper backed by deterministic `asOfDate` lookup (returns undefined on miss/overlap). */
export function getPolicyPackForCity(
  cityCode: string,
  asOfIso: string = new Date().toISOString()
): CityPolicyPack | undefined {
  const res = resolveSeededPolicyPackForCity(cityCode, asOfIso);
  return res.ok ? res.pack ?? undefined : undefined;
}

/** Reference gate coordinates for city readiness map previews (public city-center landmarks). */
export const CITY_PREVIEW_GATE_COORDS: Readonly<
  Record<string, { readonly gateLabel: string; readonly lat: number; readonly lng: number; readonly sampleWorkerLat: number; readonly sampleWorkerLng: number }>
> = {
  VIZ: {
    gateLabel: 'Venue Gate',
    lat: 17.7145,
    lng: 83.3212,
    sampleWorkerLat: 17.7156,
    sampleWorkerLng: 83.3228,
  },
  HYD: {
    gateLabel: 'Venue Gate',
    lat: 17.4401,
    lng: 78.3489,
    sampleWorkerLat: 17.4414,
    sampleWorkerLng: 78.3502,
  },
};
