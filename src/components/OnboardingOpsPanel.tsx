/**
 * AtithiOps V14.66 — Wave O Onboarding, Venue Config, Specialist Licences & Locale Panel
 * (`B-00`, `B-01`, `B-04`, `A-00`, `A-03`, `W-00`).
 *
 * Lazy-loaded, strictly `previewData: null`, honest per-tab `LIVE PG16` badge,
 * role-filtered `visibleTabs` (Buyer: B-00/B-01/B-04; Agency: A-00/A-03; Worker: W-00; Admin: all).
 * Zero raw Aadhaar/PAN/GSTIN/GPS fields.
 */
import React, { useEffect, useMemo, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { UserCheck } from 'lucide-react';
import { DataTableShell } from './DataTableShell';
import { usePilotOpsResource } from '../hooks/usePilotOpsResource';
import type { ClientSessionUser } from '../domain/productApiClient';
import {
  ONBOARDING_LIVE_BADGE,
  ONBOARDING_OFFLINE_BADGE,
  createOnboardingVenue,
  createSpecialistLicence,
  fetchLocalePreference,
  fetchOnboardingProfile,
  fetchOnboardingVenues,
  fetchSpecialistLicences,
  localePreferenceResponseSchema,
  onboardingProfileGetResponseSchema,
  saveLocalePreference,
  saveOnboardingProfile,
  specialistLicenceListResponseSchema,
  venueListResponseSchema,
  type LocalePreferenceResponse,
  type OnboardingProfileGetResponse,
  type SpecialistLicence,
  type SpecialistLicenceListResponse,
  type VenueGeofence,
  type VenueListResponse,
} from '../domain/waveOClient';

export interface OnboardingOpsPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
}

type OnboardingTab =
  | 'buyer-profile'
  | 'buyer-venues'
  | 'buyer-billing'
  | 'agency-profile'
  | 'agency-licences'
  | 'worker-locale';

const TABS: Array<{
  id: OnboardingTab;
  label: string;
  roles: Array<'BUYER' | 'AGENCY' | 'WORKER' | 'ADMIN'>;
}> = [
  { id: 'buyer-profile', label: 'Venue Plan (B-00)', roles: ['BUYER', 'ADMIN'] },
  { id: 'buyer-venues', label: 'Venue Zones (B-01)', roles: ['BUYER', 'ADMIN'] },
  { id: 'buyer-billing', label: 'Billing Metadata (B-04)', roles: ['BUYER', 'ADMIN'] },
  { id: 'agency-profile', label: 'Agency Eligibility (A-00)', roles: ['AGENCY', 'ADMIN'] },
  { id: 'agency-licences', label: 'Specialist Licences (A-03)', roles: ['AGENCY', 'ADMIN'] },
  { id: 'worker-locale', label: 'Language Pref (W-00)', roles: ['WORKER', 'ADMIN'] },
];

function istBadgeClass(state: SpecialistLicence['istStatus']): string {
  if (state === 'EXPIRED') return 'bg-[#FEF2F2] text-[#7F1D1D] border-[#FCA5A5]';
  if (state === 'EXPIRING_SOON') return 'bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]';
  return 'bg-[#F0FDF4] text-[#14532D] border-[#BBF7D0]';
}

export function OnboardingOpsPanel({ authToken, authUser }: OnboardingOpsPanelProps) {
  const visibleTabs = useMemo(() => {
    const role = authUser?.role;
    if (!role) return TABS;
    return TABS.filter((t) => t.roles.includes(role));
  }, [authUser?.role]);

  const [activeTab, setActiveTab] = useState<OnboardingTab>(visibleTabs[0]?.id ?? 'buyer-profile');
  const [cursor, setCursor] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [mutError, setMutError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Profile form state (B-00 / B-04 / A-00)
  const [orgLabel, setOrgLabel] = useState('');
  const [planTier, setPlanTier] = useState<'PAY_PER_EVENT' | 'STARTER_15'>('PAY_PER_EVENT');
  const [taxRefMasked, setTaxRefMasked] = useState('');

  // Venue form state (B-01)
  const [venueLabel, setVenueLabel] = useState('');
  const [zoneCode, setZoneCode] = useState('');
  const [radiusMeters, setRadiusMeters] = useState('150');

  // Licence form state (A-03)
  const [licenceCategory, setLicenceCategory] = useState<
    'BARTENDER' | 'FSSAI_FOOD' | 'FIRE_SAFETY' | 'FIRST_AID'
  >('BARTENDER');
  const [refMasked, setRefMasked] = useState('');
  const [expiryDate, setExpiryDate] = useState('');

  // Locale form state (W-00)
  const [localeChoice, setLocaleChoice] = useState<'en' | 'te' | 'hi'>('en');

  useEffect(() => {
    if (visibleTabs.length > 0 && !visibleTabs.some((t) => t.id === activeTab)) {
      setActiveTab(visibleTabs[0].id);
      setCursor(null);
      setFeedback(null);
      setMutError(null);
    }
  }, [visibleTabs, activeTab]);

  const isTabAllowed = visibleTabs.some((t) => t.id === activeTab);
  const profileTabKind: 'BUYER' | 'AGENCY' =
    activeTab === 'agency-profile' ? 'AGENCY' : 'BUYER';
  const isProfileTab =
    activeTab === 'buyer-profile' || activeTab === 'buyer-billing' || activeTab === 'agency-profile';

  const profileRes = usePilotOpsResource<OnboardingProfileGetResponse>({
    authToken,
    enabled: Boolean(authToken && isTabAllowed && isProfileTab),
    resourceKey: `wo-prof|${profileTabKind}`,
    loader: (t) => fetchOnboardingProfile(t, { profileKind: profileTabKind }),
    schema: onboardingProfileGetResponseSchema,
    previewData: null,
  });

  const venuesRes = usePilotOpsResource<VenueListResponse>({
    authToken,
    enabled: Boolean(authToken && isTabAllowed && activeTab === 'buyer-venues'),
    resourceKey: `wo-venues|${cursor ?? ''}`,
    loader: (t) => fetchOnboardingVenues(t, { limit: 20, cursor }),
    schema: venueListResponseSchema,
    previewData: null,
  });

  const licencesRes = usePilotOpsResource<SpecialistLicenceListResponse>({
    authToken,
    enabled: Boolean(authToken && isTabAllowed && activeTab === 'agency-licences'),
    resourceKey: `wo-licences|${cursor ?? ''}`,
    loader: (t) => fetchSpecialistLicences(t, { limit: 20, cursor }),
    schema: specialistLicenceListResponseSchema,
    previewData: null,
  });

  const localeRes = usePilotOpsResource<LocalePreferenceResponse>({
    authToken,
    enabled: Boolean(authToken && isTabAllowed && activeTab === 'worker-locale'),
    resourceKey: 'wo-locale',
    loader: (t) => fetchLocalePreference(t),
    schema: localePreferenceResponseSchema,
    previewData: null,
  });

  useEffect(() => {
    if (localeRes.status === 'live' && localeRes.data) {
      setLocaleChoice(localeRes.data.locale);
    }
  }, [localeRes.status, localeRes.data]);

  const activeStatus = isProfileTab
    ? profileRes.status
    : activeTab === 'buyer-venues'
      ? venuesRes.status
      : activeTab === 'agency-licences'
        ? licencesRes.status
        : localeRes.status;

  const isLive = activeStatus === 'live';

  const handleTabChange = (next: OnboardingTab) => {
    if (!visibleTabs.some((t) => t.id === next)) return;
    setActiveTab(next);
    setCursor(null);
    setFeedback(null);
    setMutError(null);
  };

  const handleSaveProfile = async (targetStatus: 'DRAFT' | 'SUBMITTED') => {
    if (!authToken) return;
    setSaving(true);
    setFeedback(null);
    setMutError(null);
    const existing = profileRes.data?.profile ?? null;
    const res = await saveOnboardingProfile(authToken, {
      profileKind: profileTabKind,
      planTier,
      orgLabel: orgLabel.trim() || existing?.orgLabel || 'Organization',
      taxRefMasked: taxRefMasked.trim() === '' ? (existing?.taxRefMasked ?? null) : taxRefMasked.trim(),
      status: targetStatus,
      expectedRowVersion: existing ? existing.rowVersion : 0,
    });
    setSaving(false);
    if (!res.ok) {
      setMutError(`${res.code}: ${res.error}`);
      return;
    }
    setFeedback(`Saved profile v${res.data.profile.rowVersion} (${res.data.profile.status}).`);
    profileRes.reload();
  };

  const handleCreateVenue = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken) return;
    setSaving(true);
    setFeedback(null);
    setMutError(null);
    const res = await createOnboardingVenue(authToken, {
      venueLabel: venueLabel.trim(),
      zoneCode: zoneCode.trim().toUpperCase(),
      radiusMeters: Number(radiusMeters),
    });
    setSaving(false);
    if (!res.ok) {
      setMutError(`${res.code}: ${res.error}`);
      return;
    }
    setVenueLabel('');
    setZoneCode('');
    setFeedback(`Added venue zone ${res.data.venue.zoneCode}.`);
    venuesRes.reload();
  };

  const handleCreateLicence = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken) return;
    setSaving(true);
    setFeedback(null);
    setMutError(null);
    const res = await createSpecialistLicence(authToken, {
      licenceCategory,
      refMasked: refMasked.trim().toUpperCase(),
      expiryDate: expiryDate.trim(),
    });
    setSaving(false);
    if (!res.ok) {
      setMutError(`${res.code}: ${res.error}`);
      return;
    }
    setRefMasked('');
    setExpiryDate('');
    setFeedback(`Submitted masked licence ${res.data.licence.refMasked} (PENDING).`);
    licencesRes.reload();
  };

  const handleSaveLocale = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken) return;
    setSaving(true);
    setFeedback(null);
    setMutError(null);
    const res = await saveLocalePreference(authToken, localeChoice);
    setSaving(false);
    if (!res.ok) {
      setMutError(`${res.code}: ${res.error}`);
      return;
    }
    setFeedback(`Saved language preference: ${res.data.locale}.`);
    localeRes.reload();
  };

  const venueCols = useMemo<ColumnDef<VenueGeofence>[]>(
    () => [
      { header: 'Venue', accessorKey: 'venueLabel' },
      { header: 'Zone Code', accessorKey: 'zoneCode' },
      { header: 'Radius (m)', accessorKey: 'radiusMeters' },
      { header: 'Active', cell: ({ row }) => (row.original.active ? 'YES' : 'NO') },
      { header: 'Ver', accessorKey: 'rowVersion' },
    ],
    []
  );

  const licenceCols = useMemo<ColumnDef<SpecialistLicence>[]>(
    () => [
      { header: 'Category', accessorKey: 'licenceCategory' },
      { header: 'Masked Ref', accessorKey: 'refMasked' },
      { header: 'Expiry', accessorKey: 'expiryDate' },
      {
        header: 'IST Status',
        cell: ({ row }) => (
          <span
            className={`inline-flex px-2 py-0.5 text-[11px] font-mono rounded border ${istBadgeClass(row.original.istStatus)}`}
          >
            {row.original.istStatus}
          </span>
        ),
      },
      { header: 'Review', accessorKey: 'status' },
    ],
    []
  );

  return (
    <section
      data-testid="onboarding-ops-panel"
      aria-labelledby="onboarding-ops-heading"
      className="space-y-4"
    >
      <div className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2
              id="onboarding-ops-heading"
              className="text-lg font-semibold text-[#0F172A] flex items-center gap-2"
            >
              <UserCheck className="h-5 w-5 text-[#1D4ED8] shrink-0" aria-hidden="true" />
              <span>Onboarding, Venue Config &amp; Preferences (Wave O)</span>
            </h2>
            <p className="text-xs text-[#475569] mt-0.5">
              Forced-RLS PG16 onboarding metadata · masked refs &amp; coarse zone codes only · ₹0 worker fee forever.
            </p>
          </div>
          <span
            data-testid="onboarding-source-badge"
            className={`inline-flex items-center px-2.5 py-1 text-[11px] font-mono rounded border w-fit ${
              isLive
                ? 'bg-[#F0FDF4] text-[#14532D] border-[#BBF7D0]'
                : 'bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]'
            }`}
          >
            {isLive ? ONBOARDING_LIVE_BADGE : ONBOARDING_OFFLINE_BADGE}
          </span>
        </div>

        <div
          role="tablist"
          aria-label="Onboarding workspace tabs"
          className="flex flex-wrap gap-2 border-b border-[#E2E8F0] pb-3"
        >
          {visibleTabs.map((t) => (
            <button
              key={t.id}
              role="tab"
              type="button"
              aria-selected={activeTab === t.id}
              onClick={() => handleTabChange(t.id)}
              className={`min-h-[44px] px-3 text-xs font-medium rounded-md border ${
                activeTab === t.id
                  ? 'bg-[#0F172A] text-white border-[#0F172A]'
                  : 'bg-white text-[#334155] border-[#CBD5E1] hover:bg-[#F8FAFC]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {!authToken && (
          <div
            role="status"
            className="bg-[#FFFBEB] border border-[#FDE68A] text-[#92400E] rounded-md p-3 text-xs"
          >
            Sign in with a verified product session to load or save live PG16 onboarding records.
          </div>
        )}
        {feedback && (
          <div
            role="status"
            className="bg-[#F0FDF4] border border-[#BBF7D0] text-[#14532D] rounded-md p-3 text-xs"
          >
            {feedback}
          </div>
        )}
        {mutError && (
          <div
            role="alert"
            className="bg-[#FEF2F2] border border-[#FECACA] text-[#7F1D1D] rounded-md p-3 text-xs"
          >
            {mutError}
          </div>
        )}
      </div>

      {isProfileTab && isTabAllowed && (
        <div className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-4">
          {activeTab === 'buyer-billing' && (
            <div className="bg-[#EFF6FF] border border-[#BFDBFE] text-[#1E3A8A] rounded-md p-3 text-xs">
              Billing profile metadata only — live GSTIN verification is pending external API review. Enter masked refs only (never raw GSTIN/PAN/Aadhaar).
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <MetricBox
              label="Current Status"
              value={profileRes.status === 'live' && profileRes.data?.profile ? profileRes.data.profile.status : '—'}
            />
            <MetricBox
              label="Plan Tier"
              value={profileRes.status === 'live' && profileRes.data?.profile ? profileRes.data.profile.planTier : '—'}
            />
            <MetricBox
              label="Row Version"
              value={profileRes.status === 'live' && profileRes.data?.profile ? String(profileRes.data.profile.rowVersion) : '—'}
            />
          </div>
          {authToken && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label className="block text-xs space-y-1">
                <span className="text-[#334155] font-medium">Organization Label</span>
                <input
                  value={orgLabel}
                  onChange={(e) => setOrgLabel(e.target.value)}
                  placeholder="Masked org name"
                  className="w-full min-h-[44px] px-3 border border-[#CBD5E1] rounded-md text-xs"
                />
              </label>
              <label className="block text-xs space-y-1">
                <span className="text-[#334155] font-medium">Plan Tier</span>
                <select
                  value={planTier}
                  onChange={(e) => setPlanTier(e.target.value as 'PAY_PER_EVENT' | 'STARTER_15')}
                  className="w-full min-h-[44px] px-3 border border-[#CBD5E1] rounded-md text-xs bg-white"
                >
                  <option value="PAY_PER_EVENT">PAY_PER_EVENT</option>
                  <option value="STARTER_15">STARTER_15</option>
                </select>
              </label>
              <label className="block text-xs space-y-1">
                <span className="text-[#334155] font-medium">Masked Tax Ref</span>
                <input
                  value={taxRefMasked}
                  onChange={(e) => setTaxRefMasked(e.target.value.toUpperCase())}
                  placeholder="TAX-9A2B (4–20 chars)"
                  className="w-full min-h-[44px] px-3 border border-[#CBD5E1] rounded-md text-xs font-mono"
                />
              </label>
            </div>
          )}
          {authToken && (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveProfile('DRAFT')}
                className="min-h-[44px] px-4 text-xs font-medium rounded-md border border-[#CBD5E1] bg-white hover:bg-[#F8FAFC] disabled:opacity-60"
              >
                Save Draft
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveProfile('SUBMITTED')}
                className="min-h-[44px] px-4 text-xs font-medium rounded-md bg-[#0F172A] text-white hover:bg-[#1E293B] disabled:opacity-60"
              >
                Submit for Review
              </button>
            </div>
          )}
        </div>
      )}

      {activeTab === 'buyer-venues' && isTabAllowed && (
        <div className="space-y-4">
          {authToken && (
            <form
              onSubmit={(e) => void handleCreateVenue(e)}
              className="bg-white border border-[#E2E8F0] rounded-lg p-4 grid grid-cols-1 sm:grid-cols-4 gap-3 items-end"
            >
              <label className="block text-xs space-y-1">
                <span className="text-[#334155] font-medium">Venue Label</span>
                <input
                  required
                  value={venueLabel}
                  onChange={(e) => setVenueLabel(e.target.value)}
                  placeholder="Grand Ballroom"
                  className="w-full min-h-[44px] px-3 border border-[#CBD5E1] rounded-md text-xs"
                />
              </label>
              <label className="block text-xs space-y-1">
                <span className="text-[#334155] font-medium">Coarse Zone Code</span>
                <input
                  required
                  value={zoneCode}
                  onChange={(e) => setZoneCode(e.target.value.toUpperCase())}
                  placeholder="HYD_WEST_01"
                  className="w-full min-h-[44px] px-3 border border-[#CBD5E1] rounded-md text-xs font-mono"
                />
              </label>
              <label className="block text-xs space-y-1">
                <span className="text-[#334155] font-medium">Radius (50–1000m)</span>
                <input
                  required
                  type="number"
                  min={50}
                  max={1000}
                  value={radiusMeters}
                  onChange={(e) => setRadiusMeters(e.target.value)}
                  className="w-full min-h-[44px] px-3 border border-[#CBD5E1] rounded-md text-xs font-mono"
                />
              </label>
              <button
                type="submit"
                disabled={saving}
                className="min-h-[44px] px-4 text-xs font-medium rounded-md bg-[#0F172A] text-white hover:bg-[#1E293B] disabled:opacity-60"
              >
                Add Zone
              </button>
            </form>
          )}
          <DataTableShell
            ariaLabel="Venue coarse zone and radius configs"
            testId="onboarding-venues-table"
            data={venuesRes.status === 'live' && venuesRes.data ? venuesRes.data.items : []}
            columns={venueCols}
            loading={venuesRes.status === 'loading'}
            error={venuesRes.status === 'error' ? `${venuesRes.errorCode}: ${venuesRes.error}` : null}
            emptyMessage="No venue coarse zone configs recorded yet."
            nextCursor={venuesRes.data?.nextCursor ?? null}
            onNextPage={() => venuesRes.data?.nextCursor && setCursor(venuesRes.data.nextCursor)}
            onRefresh={() => {
              setCursor(null);
              venuesRes.reload();
            }}
          />
        </div>
      )}

      {activeTab === 'agency-licences' && isTabAllowed && (
        <div className="space-y-4">
          {authToken && (
            <form
              onSubmit={(e) => void handleCreateLicence(e)}
              className="bg-white border border-[#E2E8F0] rounded-lg p-4 grid grid-cols-1 sm:grid-cols-4 gap-3 items-end"
            >
              <label className="block text-xs space-y-1">
                <span className="text-[#334155] font-medium">Category</span>
                <select
                  value={licenceCategory}
                  onChange={(e) =>
                    setLicenceCategory(
                      e.target.value as 'BARTENDER' | 'FSSAI_FOOD' | 'FIRE_SAFETY' | 'FIRST_AID'
                    )
                  }
                  className="w-full min-h-[44px] px-3 border border-[#CBD5E1] rounded-md text-xs bg-white"
                >
                  <option value="BARTENDER">BARTENDER</option>
                  <option value="FSSAI_FOOD">FSSAI_FOOD</option>
                  <option value="FIRE_SAFETY">FIRE_SAFETY</option>
                  <option value="FIRST_AID">FIRST_AID</option>
                </select>
              </label>
              <label className="block text-xs space-y-1">
                <span className="text-[#334155] font-medium">Masked Ref</span>
                <input
                  required
                  value={refMasked}
                  onChange={(e) => setRefMasked(e.target.value.toUpperCase())}
                  placeholder="BL-A1B2C3"
                  className="w-full min-h-[44px] px-3 border border-[#CBD5E1] rounded-md text-xs font-mono"
                />
              </label>
              <label className="block text-xs space-y-1">
                <span className="text-[#334155] font-medium">Expiry Date</span>
                <input
                  required
                  type="date"
                  value={expiryDate}
                  onChange={(e) => setExpiryDate(e.target.value)}
                  className="w-full min-h-[44px] px-3 border border-[#CBD5E1] rounded-md text-xs font-mono"
                />
              </label>
              <button
                type="submit"
                disabled={saving}
                className="min-h-[44px] px-4 text-xs font-medium rounded-md bg-[#0F172A] text-white hover:bg-[#1E293B] disabled:opacity-60"
              >
                Submit Licence
              </button>
            </form>
          )}
          <DataTableShell
            ariaLabel="Agency specialist licences"
            testId="onboarding-licences-table"
            data={licencesRes.status === 'live' && licencesRes.data ? licencesRes.data.items : []}
            columns={licenceCols}
            loading={licencesRes.status === 'loading'}
            error={
              licencesRes.status === 'error'
                ? `${licencesRes.errorCode}: ${licencesRes.error}`
                : null
            }
            emptyMessage="No specialist licence metadata records found."
            nextCursor={licencesRes.data?.nextCursor ?? null}
            onNextPage={() =>
              licencesRes.data?.nextCursor && setCursor(licencesRes.data.nextCursor)
            }
            onRefresh={() => {
              setCursor(null);
              licencesRes.reload();
            }}
          />
        </div>
      )}

      {activeTab === 'worker-locale' && isTabAllowed && (
        <form
          onSubmit={(e) => void handleSaveLocale(e)}
          className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-4"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <MetricBox
              label="Persisted Locale"
              value={localeRes.status === 'live' && localeRes.data ? localeRes.data.locale : '—'}
            />
            <MetricBox
              label="Last Updated"
              value={
                localeRes.status === 'live' && localeRes.data?.updatedAt
                  ? localeRes.data.updatedAt.slice(0, 16).replace('T', ' ')
                  : '—'
              }
            />
          </div>
          {authToken && (
            <div className="flex flex-wrap items-end gap-3">
              <label className="block text-xs space-y-1">
                <span className="text-[#334155] font-medium">Preferred Language</span>
                <select
                  value={localeChoice}
                  onChange={(e) => setLocaleChoice(e.target.value as 'en' | 'te' | 'hi')}
                  className="min-h-[44px] px-3 border border-[#CBD5E1] rounded-md text-xs bg-white"
                >
                  <option value="en">English (en)</option>
                  <option value="te">తెలుగు (te)</option>
                  <option value="hi">हिन्दी (hi)</option>
                </select>
              </label>
              <button
                type="submit"
                disabled={saving}
                className="min-h-[44px] px-4 text-xs font-medium rounded-md bg-[#0F172A] text-white hover:bg-[#1E293B] disabled:opacity-60"
              >
                Save Language Preference
              </button>
            </div>
          )}
        </form>
      )}
    </section>
  );
}

function MetricBox({ label, value }: { label: string; value: string }) {
  return (
    <div className="border border-[#E2E8F0] bg-[#F8FAFC] rounded-md p-3">
      <p className="text-[11px] font-mono text-[#64748B] uppercase">{label}</p>
      <p className="text-sm font-semibold mt-1 font-mono text-[#0F172A]">{value}</p>
    </div>
  );
}

export default OnboardingOpsPanel;
