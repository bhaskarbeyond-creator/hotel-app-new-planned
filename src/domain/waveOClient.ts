/**
 * AtithiOps V14.66 — Pure browser client for Wave O Onboarding API
 * (`/api/v1/onboarding/*` covering `B-00`, `B-01`, `B-04`, `A-00`, `A-03`, `W-00`).
 *
 * Zero Node / DB / server imports. All 2xx payloads fail closed through `zod/mini`.
 */

import * as z from 'zod/mini';
import { pilotOpsFetch, type PilotOpsResult } from './pilotOpsClient';
import { buildKeysetQueryString, type KeysetQueryParams } from './waveCClient';

export const ONBOARDING_LIVE_BADGE = 'LIVE PG16';
export const ONBOARDING_OFFLINE_BADGE = 'PREVIEW / OFFLINE — sign in for live PG16';

const nonEmptyStr = z.string().check(z.minLength(1));
const posInt = z.number().check(z.int(), z.minimum(1));

export const profileKindSchema = z.enum(['BUYER', 'AGENCY']);
export const planTierSchema = z.enum(['PAY_PER_EVENT', 'STARTER_15']);
export const profileStatusSchema = z.enum(['DRAFT', 'SUBMITTED', 'VERIFIED', 'REJECTED']);
export const licenceCategorySchema = z.enum(['BARTENDER', 'FSSAI_FOOD', 'FIRE_SAFETY', 'FIRST_AID']);
export const licenceStatusSchema = z.enum(['PENDING', 'VERIFIED', 'REJECTED']);
export const supportedLocaleSchema = z.enum(['en', 'te', 'hi']);

export const onboardingProfileSchema = z.object({
  id: nonEmptyStr,
  tenantId: nonEmptyStr,
  userId: nonEmptyStr,
  profileKind: profileKindSchema,
  planTier: planTierSchema,
  orgLabel: nonEmptyStr,
  taxRefMasked: z.nullable(z.string()),
  status: profileStatusSchema,
  rowVersion: posInt,
  createdAt: nonEmptyStr,
  updatedAt: nonEmptyStr,
});
export type OnboardingProfile = z.infer<typeof onboardingProfileSchema>;

export const onboardingProfileGetResponseSchema = z.object({
  source: z.literal('PG16_LIVE'),
  profile: z.nullable(onboardingProfileSchema),
  profiles: z.array(onboardingProfileSchema),
});
export type OnboardingProfileGetResponse = z.infer<typeof onboardingProfileGetResponseSchema>;

export const onboardingProfilePutResponseSchema = z.object({
  source: z.literal('PG16_LIVE'),
  profile: onboardingProfileSchema,
});
export type OnboardingProfilePutResponse = z.infer<typeof onboardingProfilePutResponseSchema>;

export const venueGeofenceSchema = z.object({
  id: nonEmptyStr,
  tenantId: nonEmptyStr,
  buyerUserId: nonEmptyStr,
  venueLabel: nonEmptyStr,
  zoneCode: nonEmptyStr,
  radiusMeters: z.number().check(z.int(), z.minimum(50), z.maximum(1000)),
  active: z.boolean(),
  rowVersion: posInt,
  createdAt: nonEmptyStr,
  updatedAt: nonEmptyStr,
});
export type VenueGeofence = z.infer<typeof venueGeofenceSchema>;

export const venueListResponseSchema = z.object({
  source: z.literal('PG16_LIVE'),
  items: z.array(venueGeofenceSchema),
  nextCursor: z.nullable(z.string()),
});
export type VenueListResponse = z.infer<typeof venueListResponseSchema>;

export const venueSingleResponseSchema = z.object({
  source: z.literal('PG16_LIVE'),
  venue: venueGeofenceSchema,
});
export type VenueSingleResponse = z.infer<typeof venueSingleResponseSchema>;

export const specialistLicenceSchema = z.object({
  id: nonEmptyStr,
  tenantId: nonEmptyStr,
  agencyUserId: nonEmptyStr,
  licenceCategory: licenceCategorySchema,
  refMasked: nonEmptyStr,
  expiryDate: nonEmptyStr,
  istStatus: z.enum(['VALID', 'EXPIRING_SOON', 'EXPIRED']),
  status: licenceStatusSchema,
  createdAt: nonEmptyStr,
});
export type SpecialistLicence = z.infer<typeof specialistLicenceSchema>;

export const specialistLicenceListResponseSchema = z.object({
  source: z.literal('PG16_LIVE'),
  items: z.array(specialistLicenceSchema),
  nextCursor: z.nullable(z.string()),
});
export type SpecialistLicenceListResponse = z.infer<typeof specialistLicenceListResponseSchema>;

export const specialistLicenceSingleResponseSchema = z.object({
  source: z.literal('PG16_LIVE'),
  licence: specialistLicenceSchema,
});
export type SpecialistLicenceSingleResponse = z.infer<typeof specialistLicenceSingleResponseSchema>;

export const localePreferenceResponseSchema = z.object({
  source: z.literal('PG16_LIVE'),
  userId: nonEmptyStr,
  locale: supportedLocaleSchema,
  updatedAt: z.nullable(z.string()),
});
export type LocalePreferenceResponse = z.infer<typeof localePreferenceResponseSchema>;

export function fetchOnboardingProfile(
  authToken: string,
  params?: { userId?: string; profileKind?: 'BUYER' | 'AGENCY' },
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<OnboardingProfileGetResponse>> {
  const qs = new URLSearchParams();
  if (params?.userId) qs.set('userId', params.userId);
  if (params?.profileKind) qs.set('profileKind', params.profileKind);
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return pilotOpsFetch(
    `/api/v1/onboarding/profile${suffix}`,
    onboardingProfileGetResponseSchema,
    { authToken, fetchImpl }
  );
}

export function saveOnboardingProfile(
  authToken: string,
  payload: {
    userId?: string;
    profileKind?: 'BUYER' | 'AGENCY';
    planTier: 'PAY_PER_EVENT' | 'STARTER_15';
    orgLabel: string;
    taxRefMasked: string | null;
    status: 'DRAFT' | 'SUBMITTED' | 'VERIFIED' | 'REJECTED';
    expectedRowVersion?: number;
  },
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<OnboardingProfilePutResponse>> {
  return pilotOpsFetch(
    '/api/v1/onboarding/profile',
    onboardingProfilePutResponseSchema,
    {
      method: 'PUT',
      authToken,
      body: payload,
      fetchImpl,
    }
  );
}

export function fetchOnboardingVenues(
  authToken: string,
  params: KeysetQueryParams = {},
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<VenueListResponse>> {
  const qs = buildKeysetQueryString({
    sort: params.sort,
    dir: params.dir,
    limit: params.limit,
    cursor: params.cursor,
  });
  return pilotOpsFetch(`/api/v1/onboarding/venues${qs}`, venueListResponseSchema, {
    authToken,
    fetchImpl,
  });
}

export function createOnboardingVenue(
  authToken: string,
  payload: {
    venueLabel: string;
    zoneCode: string;
    radiusMeters: number;
    active?: boolean;
  },
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<VenueSingleResponse>> {
  return pilotOpsFetch('/api/v1/onboarding/venues', venueSingleResponseSchema, {
    method: 'POST',
    authToken,
    body: payload,
    fetchImpl,
  });
}

export function updateOnboardingVenue(
  authToken: string,
  venueId: string,
  payload: {
    expectedRowVersion: number;
    venueLabel?: string;
    zoneCode?: string;
    radiusMeters?: number;
    active?: boolean;
  },
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<VenueSingleResponse>> {
  return pilotOpsFetch(
    `/api/v1/onboarding/venues/${encodeURIComponent(venueId)}`,
    venueSingleResponseSchema,
    {
      method: 'PATCH',
      authToken,
      body: payload,
      fetchImpl,
    }
  );
}

export function fetchSpecialistLicences(
  authToken: string,
  params: KeysetQueryParams = {},
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<SpecialistLicenceListResponse>> {
  const qs = buildKeysetQueryString({
    sort: params.sort,
    dir: params.dir,
    limit: params.limit,
    cursor: params.cursor,
  });
  return pilotOpsFetch(
    `/api/v1/onboarding/specialist-licences${qs}`,
    specialistLicenceListResponseSchema,
    { authToken, fetchImpl }
  );
}

export function createSpecialistLicence(
  authToken: string,
  payload: {
    licenceCategory: 'BARTENDER' | 'FSSAI_FOOD' | 'FIRE_SAFETY' | 'FIRST_AID';
    refMasked: string;
    expiryDate: string;
  },
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<SpecialistLicenceSingleResponse>> {
  return pilotOpsFetch(
    '/api/v1/onboarding/specialist-licences',
    specialistLicenceSingleResponseSchema,
    {
      method: 'POST',
      authToken,
      body: payload,
      fetchImpl,
    }
  );
}

export function fetchLocalePreference(
  authToken: string,
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<LocalePreferenceResponse>> {
  return pilotOpsFetch('/api/v1/onboarding/locale', localePreferenceResponseSchema, {
    authToken,
    fetchImpl,
  });
}

export function saveLocalePreference(
  authToken: string,
  locale: 'en' | 'te' | 'hi',
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<LocalePreferenceResponse>> {
  return pilotOpsFetch('/api/v1/onboarding/locale', localePreferenceResponseSchema, {
    method: 'PUT',
    authToken,
    body: { locale },
    fetchImpl,
  });
}
