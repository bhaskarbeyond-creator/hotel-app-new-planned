/**
 * AtithiOps V14.41 — Seeded Honest BLOCKED Multi-City Policy Pack Drafts
 *
 * ZERO fabricated minimum wages, overtime multipliers, or statutory numbers.
 * Every legal and tax field is explicitly marked PENDING_COUNSEL and strictly
 * blocks PILOT / ACTIVE promotion until counsel + CFO two-key sign-off.
 */

import {
  PENDING_COUNSEL,
  type CityPolicyPack,
} from '../domain/policyPack';

export const SEEDED_POLICY_PACKS: readonly CityPolicyPack[] = [
  {
    packId: 'AP-VIZAG-001',
    cityCode: 'VIZ',
    cityName: 'Visakhapatnam (Vizag)',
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
    approval: null,
    minimumWagePaisePerShift: PENDING_COUNSEL,
    overtimeMultiplier: PENDING_COUNSEL,
    gstSacCodesConfirmed: PENDING_COUNSEL,
    shopsAndEstablishmentsRef: PENDING_COUNSEL,
    dpdpGrievanceOfficerRef: PENDING_COUNSEL,
    notes: 'Pilot #001 draft for Visakhapatnam (IN-AP, GST 37). All statutory values awaiting written counsel sign-off.',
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
    approval: null,
    minimumWagePaisePerShift: PENDING_COUNSEL,
    overtimeMultiplier: PENDING_COUNSEL,
    gstSacCodesConfirmed: PENDING_COUNSEL,
    shopsAndEstablishmentsRef: PENDING_COUNSEL,
    dpdpGrievanceOfficerRef: PENDING_COUNSEL,
    notes: 'Expansion draft for Hyderabad (IN-TS, GST 36). All statutory values awaiting written counsel sign-off.',
  },
];

export function getPolicyPackForCity(cityCode: string): CityPolicyPack | undefined {
  const normalized = cityCode.trim().toUpperCase();
  return SEEDED_POLICY_PACKS.find((pack) => pack.cityCode === normalized);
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
