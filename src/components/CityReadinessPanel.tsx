/**
 * AtithiOps V14.33 / V14.41 — Multi-City 8-Gate Activation Readiness Panel
 *
 * Consumes src/data/cityLaunchConfig.ts and live computed blockers from
 * src/domain/policyPack.ts (`getPolicyPackBlockers`). Explicitly shows
 * ACTIVATION BLOCKED whenever any mandatory gate or policy blocker is pending.
 * Strictly lazy-loads Leaflet VenueGeofenceCard on user toggle.
 */

import React, { Suspense, lazy, useMemo, useState } from 'react';
import { CheckCircle2, Clock, MapPin, ShieldAlert } from 'lucide-react';
import { listLaunchCities, type CityLaunchConfig } from '../data/cityLaunchConfig';
import {
  CITY_PREVIEW_GATE_COORDS,
  SEEDED_POLICY_PACKS,
  getPolicyPackForCity,
} from '../data/policyPacks';
import { getPolicyPackBlockers } from '../domain/policyPack';
import { useI18n } from '../i18n';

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
        ? 'Target: verified Vizag pilot staffing agencies onboarded with KYC'
        : 'Queued behind Vizag Pilot #001 completion',
    },
    {
      id: 'hotels',
      label: 'Paying Hotels',
      status: 'PENDING',
      detail: isPilot
        ? 'Target: signed pilot hotel/banquet venues with prepaid readiness'
        : 'Queued behind Vizag Pilot #001 completion',
    },
    {
      id: 'e2e',
      label: 'E2E Test',
      status: 'PENDING',
      detail: 'Live PG16 + mobile gate QR field rehearsal required before launch',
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
      className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-5"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#E2E8F0] pb-4">
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-[#0F172A] flex items-center gap-2">
            <MapPin className="h-4 w-4 text-[#1D4ED8] shrink-0" aria-hidden="true" />
            <span>{t('city.title')}</span>
          </h2>
          <p className="text-xs text-[#475569]">{t('city.subtitle')}</p>
        </div>
        <span
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono font-semibold border rounded-md shrink-0 w-fit ${
            activationAllowed
              ? 'bg-[#F0FDF4] text-[#14532D] border-[#86EFAC]'
              : 'bg-[#FEF2F2] text-[#7F1D1D] border-[#FECACA]'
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
              className={`min-h-11 px-3.5 py-2 text-xs font-medium rounded-md border whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] ${
                isSelected
                  ? 'bg-[#0F172A] text-white border-[#0F172A]'
                  : 'bg-[#F8FAFC] text-[#0F172A] border-[#CBD5E1] hover:bg-[#E2E8F0]'
              }`}
            >
              <span className="font-mono font-semibold">{city.code}</span>
              <span className="ml-1.5">
                {city.name.split(' ')[0]}
                {isPilot ? ' · Pilot #001' : ''}
              </span>
            </button>
          );
        })}
      </div>

      {/* Selected City 8-Gate Detail */}
      {selectedCity && (
        <div className="space-y-4">
          <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5 text-xs">
              <div className="text-sm font-semibold text-[#0F172A]">
                {selectedCity.name} ({selectedCity.code}){' '}
                <span className="font-mono text-xs font-normal text-[#475569]">
                  · {selectedCity.launchStatus === 'PILOT' ? 'Pilot #001' : `Planned #${selectedCity.launchOrder}`}
                </span>
              </div>
              <div className="text-[#475569]">
                {selectedCity.state} · {selectedCity.currency} · {selectedCity.timezone} · {t('city.languagesLabel')}:{' '}
                <span className="font-mono uppercase">{selectedCity.defaultLangOrder.join(' / ')}</span> · {t('city.geofenceLabel')}:{' '}
                <span className="font-mono">
                  {selectedPolicyPack?.defaultGeofenceRadiusMeters ?? selectedCity.defaultGeofenceRadiusMeters}m
                </span>
              </div>
              <div className="text-[#334155]">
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
                  className="text-xs font-mono text-[#78350F] bg-[#FFFBEB] border border-[#FDE68A] px-2.5 py-1.5 rounded w-fit"
                >
                  {t('city.policyBlockersLabel')}: {selectedPolicyBlockers.length}
                </div>
              )}
              <div className="text-xs font-mono text-[#7F1D1D] bg-[#FEF2F2] border border-[#FECACA] px-2.5 py-1.5 rounded w-fit">
                {readyCount} / {selectedGates.length} {t('city.readyLabel')} · {pendingCount} {t('city.pendingLabel')} · ACTIVATION BLOCKED
              </div>
            </div>
          </div>

          {selectedPolicyBlockers.length > 0 && (
            <div className="bg-[#FFFBEB] border border-[#FDE68A] rounded-lg px-4 py-3 space-y-1.5">
              <div className="text-xs font-semibold text-[#78350F] font-mono">
                {selectedPolicyPack?.packId} — {selectedPolicyBlockers.length} {t('city.policyBlockersLabel')}
              </div>
              <ul className="grid grid-cols-1 md:grid-cols-2 gap-1 text-[11px] text-[#78350F] font-mono">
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
                className="min-h-11 px-4 py-2 text-xs font-medium bg-white border border-[#CBD5E1] text-[#0F172A] rounded-md hover:bg-[#F8FAFC] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
              >
                {showMap ? t('city.hideMapBtn') : t('city.showMapBtn')}
              </button>
              {showMap && (
                <Suspense
                  fallback={
                    <div className="p-4 text-xs text-[#475569] bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg">
                      {t('city.loadingMap')}
                    </div>
                  }
                >
                  <LazyVenueGeofenceCard
                    venueName={selectedCity.name}
                    gateLabel={previewCoords.gateLabel}
                    gate={{ lat: previewCoords.lat, lng: previewCoords.lng }}
                    radiusMeters={selectedPolicyPack.defaultGeofenceRadiusMeters}
                    workerPin={{ lat: previewCoords.sampleWorkerLat, lng: previewCoords.sampleWorkerLng }}
                    accuracyMeters={25}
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
                    ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#14532D]'
                    : 'bg-[#FFFBEB] border-[#FDE68A] text-[#78350F]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[#0F172A]">
                    {idx + 1}. {gate.label}
                  </span>
                  {gate.status === 'READY' ? (
                    <CheckCircle2 className="h-4 w-4 text-[#15803D] shrink-0" aria-hidden="true" />
                  ) : (
                    <Clock className="h-4 w-4 text-[#B45309] shrink-0" aria-hidden="true" />
                  )}
                </div>
                <div className="font-mono text-[10px] font-semibold">
                  {gate.status}
                </div>
                <p className="text-[11px] leading-relaxed text-[#475569]">{gate.detail}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Compact All-Cities Summary Table */}
      <div className="overflow-x-auto border border-[#E2E8F0] rounded-lg">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[#475569] uppercase tracking-wider text-[11px]">
              <th className="py-2.5 px-3 whitespace-nowrap">{t('city.colCity')}</th>
              <th className="py-2.5 px-3 whitespace-nowrap">{t('city.colStage')}</th>
              <th className="py-2.5 px-3 whitespace-nowrap">{t('city.colGst')}</th>
              <th className="py-2.5 px-3 whitespace-nowrap">{t('city.colPolicyBlockers')}</th>
              <th className="py-2.5 px-3 whitespace-nowrap">{t('city.colGates')}</th>
              <th className="py-2.5 px-3 whitespace-nowrap">{t('city.colActivation')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#F1F5F9]">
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
                <tr key={city.code} className="hover:bg-[#F8FAFC]">
                  <td className="py-2.5 px-3 font-medium text-[#0F172A] whitespace-nowrap">
                    {city.name} <span className="font-mono text-[#64748B]">({city.code})</span>
                  </td>
                  <td className="py-2.5 px-3 font-mono whitespace-nowrap text-[#334155]">
                    {city.launchStatus === 'PILOT' ? 'PILOT #001' : `PLANNED #${city.launchOrder}`}
                  </td>
                  <td className="py-2.5 px-3 font-mono whitespace-nowrap text-[#92400E]">
                    {city.stateGstCodePlaceholder}
                  </td>
                  <td className="py-2.5 px-3 font-mono whitespace-nowrap text-[#78350F]">
                    {blockers ? `${blockers.length} (${pack?.packId})` : t('city.noPolicyDraft')}
                  </td>
                  <td className="py-2.5 px-3 font-mono whitespace-nowrap text-[#0F172A]">
                    {ready} / {gates.length}
                  </td>
                  <td className="py-2.5 px-3 whitespace-nowrap">
                    <span className="inline-flex items-center px-2 py-0.5 text-[10px] font-mono font-semibold bg-[#FEF2F2] text-[#7F1D1D] border border-[#FECACA] rounded">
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
