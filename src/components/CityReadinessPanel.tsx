/**
 * AtithiOps V14.33 / V14.41 — Multi-City 8-Gate Activation Readiness Panel
 *
 * Consumes src/data/cityLaunchConfig.ts and live computed blockers from
 * src/domain/policyPack.ts (`getPolicyPackBlockers`). Explicitly shows
 * ACTIVATION BLOCKED whenever any mandatory gate or policy blocker is pending.
 * Strictly lazy-loads Leaflet VenueGeofenceCard on user toggle.
 */

import { Suspense, lazy, useMemo, useState } from 'react';
import { CheckCircle2, Clock, MapPin, ShieldAlert } from 'lucide-react';
import { listLaunchCities, type CityLaunchConfig } from '../data/cityLaunchConfig';
import {
  CITY_PREVIEW_GATE_COORDS,
  SEEDED_POLICY_PACKS,
  getPolicyPackForCity,
} from '../data/policyPacks';
import { getPolicyPackBlockers } from '../domain/policyPack';
import { useI18n } from '../i18n';
import { useFeatureText } from '../i18n/useFeatureText';

const LazyVenueGeofenceCard = lazy(() => import('./VenueGeofenceCard'));

export type GateStatus = 'READY' | 'PENDING' | 'BLOCKED';

export interface CityActivationGate {
  id: string;
  label: string;
  status: GateStatus;
  detail: string;
}

export const ACTIVATION_GATE_DEFINITIONS: ReadonlyArray<{ id: string; label: string }> = [
  { id: 'config', label: 'Config' },
  { id: 'ca-tax', label: 'CA Tax/Invoice' },
  { id: 'legal', label: 'Legal Labour/DPDP' },
  { id: 'agencies', label: 'Verified Agencies' },
  { id: 'hotels', label: 'Paying Hotels' },
  { id: 'e2e', label: 'E2E Test' },
  { id: 'unit-econ', label: 'Unit Economics' },
  { id: 'ops-signoff', label: 'Ops Sign-Off' },
];

export function evaluateCityGates(city: CityLaunchConfig): CityActivationGate[] {
  const isPilot = city.launchStatus === 'PILOT';
  const policyPack = getPolicyPackForCity(city.code);
  const policyTarget = isPilot ? 'PILOT' : 'ACTIVE';
  const policyBlockers = policyPack
    ? getPolicyPackBlockers(policyPack, policyTarget, SEEDED_POLICY_PACKS)
    : [];
  const gstCodeNote = policyPack
    ? `${policyPack.packId} · ${policyPack.stateIso} GST ${policyPack.gstStateCode} (${policyBlockers.filter((b) => b.field.includes('gst')).length} tax blocker)`
    : `${city.stateGstCodePlaceholder} · §393 & SAC 998513/14/19/96/315 pending CA confirmation`;
  const legalBlockerCount = policyBlockers.filter((b) =>
    ['minimumWagePaisePerShift', 'overtimeMultiplier', 'shopsAndEstablishmentsRef', 'dpdpGrievanceOfficerRef'].includes(b.field)
  ).length;

  return [
    {
      id: 'config',
      label: 'Config',
      status: 'READY',
      detail: `${city.code} · ${city.currency} · ${city.timezone} · ${policyPack?.defaultGeofenceRadiusMeters ?? city.defaultGeofenceRadiusMeters}m geofence`,
    },
    {
      id: 'ca-tax',
      label: 'CA Tax/Invoice',
      status: 'PENDING',
      detail: gstCodeNote,
    },
    {
      id: 'legal',
      label: 'Legal Labour/DPDP',
      status: 'PENDING',
      detail: policyPack
        ? `${policyPack.packId} · ${legalBlockerCount} PENDING_COUNSEL statutory blocker(s)`
        : `${city.state} shops/labour compliance & DPDP grievance contact pending`,
    },
    {
      id: 'agencies',
      label: 'Verified Agencies',
      status: 'PENDING',
      detail: isPilot
        ? `Target: verified ${city.name} (${city.code}) staffing agencies onboarded with KYC`
        : 'Queued behind Active City pilot readiness in Multi-City Rollout',
    },
    {
      id: 'hotels',
      label: 'Paying Hotels',
      status: 'PENDING',
      detail: isPilot
        ? 'Target: signed pilot hotel/banquet venues with prepaid readiness'
        : 'Queued behind Active City pilot readiness in Multi-City Rollout',
    },
    {
      id: 'e2e',
      label: 'E2E Test',
      status: 'PENDING',
      detail: 'Database-backed E2E + mobile gate QR field rehearsal required before launch',
    },
    {
      id: 'unit-econ',
      label: 'Unit Economics',
      status: 'PENDING',
      detail: 'Margin floor verification on real completed shifts pending',
    },
    {
      id: 'ops-signoff',
      label: 'Ops Sign-Off',
      status: 'PENDING',
      detail: 'Written operator go-live sign-off required to unlock city',
    },
  ];
}

export function CityReadinessPanel() {
  const { t } = useI18n();
  const ft = useFeatureText();
  const cities = useMemo(() => listLaunchCities(), []);
  const [selectedCode, setSelectedCode] = useState<string>(cities[0]?.code ?? 'VIZ');
  const [showMap, setShowMap] = useState(false);

  const selectedCity = useMemo(
    () => cities.find((c) => c.code === selectedCode) ?? cities[0],
    [cities, selectedCode]
  );

  const selectedGates = useMemo(
    () => (selectedCity ? evaluateCityGates(selectedCity) : []),
    [selectedCity]
  );

  const selectedPolicyPack = useMemo(
    () => (selectedCity ? getPolicyPackForCity(selectedCity.code) : undefined),
    [selectedCity]
  );

  const selectedPolicyBlockers = useMemo(() => {
    if (!selectedCity || !selectedPolicyPack) return [];
    const target = selectedCity.launchStatus === 'PILOT' ? 'PILOT' : 'ACTIVE';
    return getPolicyPackBlockers(selectedPolicyPack, target, SEEDED_POLICY_PACKS);
  }, [selectedCity, selectedPolicyPack]);

  const previewCoords = selectedCity ? CITY_PREVIEW_GATE_COORDS[selectedCity.code] : undefined;

  const readyCount = selectedGates.filter((g) => g.status === 'READY').length;
  const pendingCount = selectedGates.length - readyCount;
  const activationAllowed =
    selectedGates.length === 8 && pendingCount === 0 && selectedPolicyBlockers.length === 0;

  return (
    <section
      aria-label={t('city.ariaPanel')}
      className="min-w-0 max-w-full [overflow-wrap:anywhere] bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-lg p-5 space-y-5"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[var(--ao-border)] pb-4">
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-[var(--ao-ink)] flex items-center gap-2">
            <MapPin className="h-4 w-4 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
            <span>{t('city.title')}</span>
          </h2>
          <p className="text-xs text-[var(--ao-muted)]">{t('city.subtitle')}</p>
        </div>
        <span
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono font-semibold border rounded-md shrink-0 w-fit ${
            activationAllowed
              ? 'bg-[var(--ao-success-bg)] text-[var(--ao-success-fg)] border-[var(--ao-success-border)]'
              : 'bg-[var(--ao-danger-bg)] text-[var(--ao-danger-fg)] border-[var(--ao-danger-border)]'
          }`}
        >
          {activationAllowed ? (
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          ) : (
            <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          )}
          <span>{activationAllowed ? t('city.readyForLaunch') : t('city.activationBlocked')}</span>
        </span>
      </div>

      {/* City Selector */}
      <div
        role="tablist"
        aria-label={t('city.ariaTabs')}
        className="flex items-center gap-2 overflow-x-auto pb-1"
      >
        {cities.map((city) => {
          const isSelected = city.code === selectedCity?.code;
          const isPilot = city.launchStatus === 'PILOT';
          return (
            <button
              key={city.code}
              type="button"
              role="tab"
              aria-selected={isSelected}
              onClick={() => setSelectedCode(city.code)}
              className={`min-h-11 px-3.5 py-2 text-xs font-medium rounded-md border whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ao-focus-ring)] ${
                isSelected
                  ? 'bg-[var(--ao-ink)] text-white border-[var(--ao-ink)]'
                  : 'bg-[var(--ao-tonal-soft)] text-[var(--ao-ink)] border-[var(--ao-border-strong)] hover:bg-[var(--ao-border)]'
              }`}
            >
              <span className="font-mono font-semibold">{city.code}</span>
              <span className="ml-1.5">
                {city.name.split(' ')[0]}
                {isPilot ? ' · ' + ft("cityReadiness.pilot001", "Pilot #001") : ''}
              </span>
            </button>
          );
        })}
      </div>

      {/* Selected City 8-Gate Detail */}
      {selectedCity && (
        <div className="space-y-4">
          <div className="bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] rounded-lg p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5 text-xs">
              <div className="text-sm font-semibold text-[var(--ao-ink)]">
                {selectedCity.name} ({selectedCity.code}){' '}
                <span className="font-mono text-xs font-normal text-[var(--ao-muted)]">
                  · {selectedCity.launchStatus === 'PILOT' ? ft("cityReadiness.pilot001", "Pilot #001") : ft("cityReadiness.plannedOrder", "Planned #{order}", { order: selectedCity.launchOrder })}
                </span>
              </div>
              <div className="text-[var(--ao-muted)]">
                {selectedCity.state} · {selectedCity.currency} · {selectedCity.timezone} · {t('city.languagesLabel')}:{' '}
                <span className="font-mono uppercase">{selectedCity.defaultLangOrder.join(' / ')}</span> · {t('city.geofenceLabel')}:{' '}
                <span className="font-mono">
                  {selectedPolicyPack?.defaultGeofenceRadiusMeters ?? selectedCity.defaultGeofenceRadiusMeters}m
                </span>
              </div>
              <div className="text-[var(--ao-ink-soft)]">
                {t('city.policyPackLabel')}:{' '}
                <span className="font-mono font-semibold">
                  {selectedPolicyPack ? `${selectedPolicyPack.packId} (${selectedPolicyPack.stateIso} → GST ${selectedPolicyPack.gstStateCode})` : t('city.noPolicyDraft')}
                </span>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {selectedPolicyPack && (
                <div
                  data-testid="policy-blocker-count"
                  className="text-xs font-mono text-[var(--ao-warn-fg)] bg-[var(--ao-warn-bg)] border border-[var(--ao-warn-border)] px-2.5 py-1.5 rounded w-fit"
                >
                  {t('city.policyBlockersLabel')}: {selectedPolicyBlockers.length}
                </div>
              )}
              <div className="text-xs font-mono text-[var(--ao-danger-fg)] bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] px-2.5 py-1.5 rounded w-fit">
                {readyCount} / {selectedGates.length} {t('city.readyLabel')} · {pendingCount} {t('city.pendingLabel')} · {t('city.activationBlocked')}
              </div>
            </div>
          </div>

          {selectedPolicyBlockers.length > 0 && (
            <div className="bg-[var(--ao-warn-bg)] border border-[var(--ao-warn-border)] rounded-lg px-4 py-3 space-y-1.5">
              <div className="text-xs font-semibold text-[var(--ao-warn-fg)] font-mono">
                {selectedPolicyPack?.packId} — {selectedPolicyBlockers.length} {t('city.policyBlockersLabel')}
              </div>
              <ul className="grid grid-cols-1 md:grid-cols-2 gap-1 text-[11px] text-[var(--ao-warn-fg)] font-mono">
                {selectedPolicyBlockers.map((blocker) => (
                  <li key={`${blocker.code}-${blocker.field}`}>
                    • {blocker.field}: {blocker.code}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {previewCoords && selectedPolicyPack && (
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => setShowMap((prev) => !prev)}
                className="min-h-11 px-4 py-2 text-xs font-medium bg-[var(--ao-surface)] border border-[var(--ao-border-strong)] text-[var(--ao-ink)] rounded-md hover:bg-[var(--ao-tonal-soft)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ao-focus-ring)]"
              >
                {showMap ? t('city.hideMapBtn') : t('city.showMapBtn')}
              </button>
              {showMap && (
                <Suspense
                  fallback={
                    <div className="p-4 text-xs text-[var(--ao-muted)] bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] rounded-lg">
                      {t('city.loadingMap')}
                    </div>
                  }
                >
                  <LazyVenueGeofenceCard
                    venueName={selectedCity.name}
                    gateLabel={previewCoords.gateLabel}
                    gate={{ lat: previewCoords.lat, lng: previewCoords.lng }}
                    radiusMeters={selectedPolicyPack.defaultGeofenceRadiusMeters}
                  />
                </Suspense>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {selectedGates.map((gate, idx) => (
              <div
                key={gate.id}
                className={`p-3.5 rounded-lg border space-y-1.5 text-xs ${
                  gate.status === 'READY'
                    ? 'bg-[var(--ao-success-bg)] border-[var(--ao-success-border)] text-[var(--ao-success-fg)]'
                    : 'bg-[var(--ao-warn-bg)] border-[var(--ao-warn-border)] text-[var(--ao-warn-fg)]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[var(--ao-ink)]">
                    {idx + 1}. {({ "Config": ft("cityReadiness.config", "Config"), "CA Tax/Invoice": ft("cityReadiness.caTaxInvoice", "CA Tax/Invoice"), "Legal Labour/DPDP": ft("cityReadiness.legalLabourDpdp", "Legal Labour/DPDP"), "Verified Agencies": ft("cityReadiness.verifiedAgencies", "Verified Agencies"), "Paying Hotels": ft("cityReadiness.payingHotels", "Paying Hotels"), "E2E Test": ft("cityReadiness.e2eTest", "E2E Test"), "Unit Economics": ft("cityReadiness.unitEconomics", "Unit Economics"), "Ops Sign-Off": ft("cityReadiness.opsSignOff", "Ops Sign-Off") } as Record<string, string>)[gate.label] ?? gate.label}
                  </span>
                  {gate.status === 'READY' ? (
                    <CheckCircle2 className="h-4 w-4 text-[var(--ao-success-fg)] shrink-0" aria-hidden="true" />
                  ) : (
                    <Clock className="h-4 w-4 text-[var(--ao-warn-fg)] shrink-0" aria-hidden="true" />
                  )}
                </div>
                <div className="font-mono text-[10px] font-semibold">
                  {({ READY: ft("cityReadiness.ready", "READY"), PENDING: ft("cityReadiness.pending", "PENDING"), BLOCKED: ft("cityReadiness.blocked", "BLOCKED") })[gate.status]}
                </div>
                <p className="text-[11px] text-[var(--ao-muted)]">{({ "Queued behind Active City pilot readiness in Multi-City Rollout": ft("cityReadiness.queuedBehindActiveCityPilotReadinessInMulti", "Queued behind Active City pilot readiness in Multi-City Rollout"), "Target: signed pilot hotel/banquet venues with prepaid readiness": ft("cityReadiness.targetSignedPilotHotelBanquetVenuesWithPrepaid", "Target: signed pilot hotel/banquet venues with prepaid readiness"), "Database-backed E2E + mobile gate QR field rehearsal required before launch": ft("cityReadiness.databaseBackedE2eMobileGateQrFieldRehearsal", "Database-backed E2E + mobile gate QR field rehearsal required before launch"), "Margin floor verification on real completed shifts pending": ft("cityReadiness.marginFloorVerificationOnRealCompletedShiftsPending", "Margin floor verification on real completed shifts pending"), "Written operator go-live sign-off required to unlock city": ft("cityReadiness.writtenOperatorGoLiveSignOffRequiredTo", "Written operator go-live sign-off required to unlock city") } as Record<string, string>)[gate.detail] ?? gate.detail}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Compact All-Cities Summary Table */}
      <div className="min-w-0 max-w-full overflow-x-auto border border-[var(--ao-border)] rounded-lg">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="bg-[var(--ao-tonal-soft)] border-b border-[var(--ao-border)] text-[var(--ao-muted)] uppercase tracking-wider text-[11px]">
              <th className="py-2.5 px-3 whitespace-nowrap">{t('city.colCity')}</th>
              <th className="py-2.5 px-3 whitespace-nowrap">{t('city.colStage')}</th>
              <th className="py-2.5 px-3 whitespace-nowrap">{t('city.colGst')}</th>
              <th className="py-2.5 px-3 whitespace-nowrap">{t('city.colPolicyBlockers')}</th>
              <th className="py-2.5 px-3 whitespace-nowrap">{t('city.colGates')}</th>
              <th className="py-2.5 px-3 whitespace-nowrap">{t('city.colActivation')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--ao-border)]">
            {cities.map((city) => {
              const gates = evaluateCityGates(city);
              const ready = gates.filter((g) => g.status === 'READY').length;
              const pack = getPolicyPackForCity(city.code);
              const blockers = pack
                ? getPolicyPackBlockers(
                    pack,
                    city.launchStatus === 'PILOT' ? 'PILOT' : 'ACTIVE',
                    SEEDED_POLICY_PACKS
                  )
                : null;
              return (
                <tr key={city.code} className="hover:bg-[var(--ao-tonal-soft)]">
                  <td className="py-2.5 px-3 font-medium text-[var(--ao-ink)] whitespace-nowrap">
                    {city.name} <span className="font-mono text-[var(--ao-muted)]">({city.code})</span>
                  </td>
                  <td className="py-2.5 px-3 font-mono whitespace-nowrap text-[var(--ao-ink-soft)]">
                    {city.launchStatus === 'PILOT' ? ft("cityReadiness.pilot001", "Pilot #001") : ft("cityReadiness.plannedOrder", "Planned #{order}", { order: city.launchOrder })}
                  </td>
                  <td className="py-2.5 px-3 font-mono whitespace-nowrap text-[var(--ao-warn-fg)]">
                    {city.stateGstCodePlaceholder}
                  </td>
                  <td className="py-2.5 px-3 font-mono whitespace-nowrap text-[var(--ao-warn-fg)]">
                    {blockers ? `${blockers.length} (${pack?.packId})` : t('city.noPolicyDraft')}
                  </td>
                  <td className="py-2.5 px-3 font-mono whitespace-nowrap text-[var(--ao-ink)]">
                    {ready} / {gates.length}
                  </td>
                  <td className="py-2.5 px-3 whitespace-nowrap">
                    <span className="inline-flex items-center px-2 py-0.5 text-[10px] font-mono font-semibold bg-[var(--ao-danger-bg)] text-[var(--ao-danger-fg)] border border-[var(--ao-danger-border)] rounded">
                      {t('city.activationBlocked')}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
