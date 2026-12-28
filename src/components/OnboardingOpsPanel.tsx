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
import { Button, StatusPill, SurfaceCard, type StatusPillTone } from '../ui';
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

function istPillTone(state: SpecialistLicence['istStatus']): StatusPillTone {
  if (state === 'EXPIRED') return 'danger';
  if (state === 'EXPIRING_SOON') return 'warn';
  return 'success';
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
      {
        header: 'Radius (m)',
        cell: ({ row }) => (
          <span className="font-mono tabular-nums text-[var(--ao-ink)]">
            {row.original.radiusMeters}
          </span>
        ),
      },
      { header: 'Active', cell: ({ row }) => (row.original.active ? 'YES' : 'NO') },
      {
        header: 'Ver',
        cell: ({ row }) => (
          <span className="font-mono tabular-nums text-[var(--ao-ink-soft)]">
            {row.original.rowVersion}
          </span>
        ),
      },
    ],
    []
  );

  const licenceCols = useMemo<ColumnDef<SpecialistLicence>[]>(
    () => [
      { header: 'Category', accessorKey: 'licenceCategory' },
      { header: 'Masked Ref', accessorKey: 'refMasked' },
      {
        header: 'Expiry',
        cell: ({ row }) => (
          <span className="font-mono tabular-nums text-[var(--ao-ink)]">
            {row.original.expiryDate}
          </span>
        ),
      },
      {
        header: 'IST Status',
        cell: ({ row }) => (
          <StatusPill tone={istPillTone(row.original.istStatus)} label={row.original.istStatus} mono />
        ),
      },
      { header: 'Review', accessorKey: 'status' },
    ],
    []
  );

  const inputClass =
    'ao-focus w-full min-h-11 px-3 border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] text-xs bg-[var(--ao-surface)] text-[var(--ao-ink)]';

  return (
    <section
      data-testid="onboarding-ops-panel"
      aria-labelledby="onboarding-ops-heading"
      className="space-y-4"
    >
      <SurfaceCard elevation={1} className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2
              id="onboarding-ops-heading"
              className="text-lg font-semibold text-[var(--ao-ink)] flex items-center gap-2"
            >
              <UserCheck className="h-5 w-5 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
              <span>Onboarding, Venue Config &amp; Preferences (Wave O)</span>
            </h2>
            <p className="text-xs text-[var(--ao-ink-soft)] mt-0.5">
              Forced-RLS PG16 onboarding metadata · masked refs &amp; coarse zone codes only · ₹0 worker fee forever.
            </p>
          </div>
          <span data-testid="onboarding-source-badge" className="inline-flex w-fit">
            <StatusPill
              tone={isLive ? 'success' : 'warn'}
              label={isLive ? ONBOARDING_LIVE_BADGE : ONBOARDING_OFFLINE_BADGE}
              mono
            />
          </span>
        </div>

        <div
          role="tablist"
          aria-label="Onboarding workspace tabs"
          className="flex flex-wrap gap-2 border-b border-[var(--ao-border)] pb-3"
        >
          {visibleTabs.map((t) => (
            <button
              key={t.id}
              role="tab"
              type="button"
              aria-selected={activeTab === t.id}
              onClick={() => handleTabChange(t.id)}
              className={`ao-focus min-h-11 px-3 text-xs font-medium rounded-[var(--ao-radius-md)] border ${
                activeTab === t.id
                  ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] border-[var(--ao-petrol)]'
                  : 'bg-[var(--ao-surface)] text-[var(--ao-ink-soft)] border-[var(--ao-border-control)] hover:bg-[var(--ao-hover-tint)]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {!authToken && (
          <div
            role="status"
            className="bg-[var(--ao-warn-bg)] border border-[var(--ao-warn-border)] text-[var(--ao-warn-fg)] rounded-[var(--ao-radius-md)] p-3 text-xs"
          >
            Sign in with a verified product session to load or save live PG16 onboarding records.
          </div>
        )}
        {feedback && (
          <div
            role="status"
            className="bg-[var(--ao-success-bg)] border border-[var(--ao-success-border)] text-[var(--ao-success-fg)] rounded-[var(--ao-radius-md)] p-3 text-xs"
          >
            {feedback}
          </div>
        )}
        {mutError && (
          <div
            role="alert"
            className="bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] text-[var(--ao-danger-fg)] rounded-[var(--ao-radius-md)] p-3 text-xs"
          >
            {mutError}
          </div>
        )}
      </SurfaceCard>

      {isProfileTab && isTabAllowed && (
        <SurfaceCard elevation={1} className="space-y-4">
          {activeTab === 'buyer-billing' && (
            <div className="bg-[var(--ao-petrol-tint)] border border-[var(--ao-petrol-border)] text-[var(--ao-ink)] rounded-[var(--ao-radius-md)] p-3 text-xs">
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
                <span className="text-[var(--ao-ink-soft)] font-medium">Organization Label</span>
                <input
                  value={orgLabel}
                  onChange={(e) => setOrgLabel(e.target.value)}
                  placeholder="Masked org name"
                  className={inputClass}
                />
              </label>
              <label className="block text-xs space-y-1">
                <span className="text-[var(--ao-ink-soft)] font-medium">Plan Tier</span>
                <select
                  value={planTier}
                  onChange={(e) => setPlanTier(e.target.value as 'PAY_PER_EVENT' | 'STARTER_15')}
                  className={inputClass}
                >
                  <option value="PAY_PER_EVENT">PAY_PER_EVENT</option>
                  <option value="STARTER_15">STARTER_15</option>
                </select>
              </label>
              <label className="block text-xs space-y-1">
                <span className="text-[var(--ao-ink-soft)] font-medium">Masked Tax Ref</span>
                <input
                  value={taxRefMasked}
                  onChange={(e) => setTaxRefMasked(e.target.value.toUpperCase())}
                  placeholder="TAX-9A2B (4–20 chars)"
                  className={`${inputClass} font-mono`}
                />
              </label>
            </div>
          )}
          {authToken && (
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                disabled={saving}
                onClick={() => void handleSaveProfile('DRAFT')}
                className="text-xs"
              >
                Save Draft
              </Button>
              <Button
                variant="primary"
                disabled={saving}
                onClick={() => void handleSaveProfile('SUBMITTED')}
                className="text-xs"
              >
                Submit for Review
              </Button>
            </div>
          )}
        </SurfaceCard>
      )}

      {activeTab === 'buyer-venues' && isTabAllowed && (
        <div className="space-y-4">
          {authToken && (
            <SurfaceCard elevation={1} padding="sm">
              <form
                onSubmit={(e) => void handleCreateVenue(e)}
                className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end"
              >
                <label className="block text-xs space-y-1">
                  <span className="text-[var(--ao-ink-soft)] font-medium">Venue Label</span>
                  <input
                    required
                    value={venueLabel}
                    onChange={(e) => setVenueLabel(e.target.value)}
                    placeholder="Grand Ballroom"
                    className={inputClass}
                  />
                </label>
                <label className="block text-xs space-y-1">
                  <span className="text-[var(--ao-ink-soft)] font-medium">Coarse Zone Code</span>
                  <input
                    required
                    value={zoneCode}
                    onChange={(e) => setZoneCode(e.target.value.toUpperCase())}
                    placeholder="HYD_WEST_01"
                    className={`${inputClass} font-mono`}
                  />
                </label>
                <label className="block text-xs space-y-1">
                  <span className="text-[var(--ao-ink-soft)] font-medium">Radius (50–1000m)</span>
                  <input
                    required
                    type="number"
                    min={50}
                    max={1000}
                    value={radiusMeters}
                    onChange={(e) => setRadiusMeters(e.target.value)}
                    className={`${inputClass} font-mono tabular-nums`}
                  />
                </label>
                <Button type="submit" variant="primary" disabled={saving} className="text-xs">
                  Add Zone
                </Button>
              </form>
            </SurfaceCard>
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
            <SurfaceCard elevation={1} padding="sm">
              <form
                onSubmit={(e) => void handleCreateLicence(e)}
                className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end"
              >
                <label className="block text-xs space-y-1">
                  <span className="text-[var(--ao-ink-soft)] font-medium">Category</span>
                  <select
                    value={licenceCategory}
                    onChange={(e) =>
                      setLicenceCategory(
                        e.target.value as 'BARTENDER' | 'FSSAI_FOOD' | 'FIRE_SAFETY' | 'FIRST_AID'
                      )
                    }
                    className={inputClass}
                  >
                    <option value="BARTENDER">BARTENDER</option>
                    <option value="FSSAI_FOOD">FSSAI_FOOD</option>
                    <option value="FIRE_SAFETY">FIRE_SAFETY</option>
                    <option value="FIRST_AID">FIRST_AID</option>
                  </select>
                </label>
                <label className="block text-xs space-y-1">
                  <span className="text-[var(--ao-ink-soft)] font-medium">Masked Ref</span>
                  <input
                    required
                    value={refMasked}
                    onChange={(e) => setRefMasked(e.target.value.toUpperCase())}
                    placeholder="BL-A1B2C3"
                    className={`${inputClass} font-mono`}
                  />
                </label>
                <label className="block text-xs space-y-1">
                  <span className="text-[var(--ao-ink-soft)] font-medium">Expiry Date</span>
                  <input
                    required
                    type="date"
                    value={expiryDate}
                    onChange={(e) => setExpiryDate(e.target.value)}
                    className={`${inputClass} font-mono tabular-nums`}
                  />
                </label>
                <Button type="submit" variant="primary" disabled={saving} className="text-xs">
                  Submit Licence
                </Button>
              </form>
            </SurfaceCard>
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
        <SurfaceCard elevation={1}>
          <form onSubmit={(e) => void handleSaveLocale(e)} className="space-y-4">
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
                  <span className="text-[var(--ao-ink-soft)] font-medium">Preferred Language</span>
                  <select
                    value={localeChoice}
                    onChange={(e) => setLocaleChoice(e.target.value as 'en' | 'te' | 'hi')}
                    className={inputClass}
                  >
                    <option value="en">English (en)</option>
                    <option value="te">తెలుగు (te)</option>
                    <option value="hi">हिन्दी (hi)</option>
                  </select>
                </label>
                <Button type="submit" variant="primary" disabled={saving} className="text-xs">
                  Save Language Preference
                </Button>
              </div>
            )}
          </form>
        </SurfaceCard>
      )}
    </section>
  );
}

function MetricBox({ label, value }: { label: string; value: string }) {
  return (
    <div className="border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] rounded-[var(--ao-radius-md)] p-3">
      <p className="text-xs font-mono text-[var(--ao-muted)] uppercase">{label}</p>
      <p className="text-sm font-semibold mt-1 font-mono tabular-nums text-[var(--ao-ink)]">{value}</p>
    </div>
  );
}

export default OnboardingOpsPanel;
