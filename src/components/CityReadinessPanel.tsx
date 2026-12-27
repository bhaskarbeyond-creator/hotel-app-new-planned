/**
 * AtithiOps V14.33 — Multi-City 8-Gate Activation Readiness Panel
 *
 * Consumes src/data/cityLaunchConfig.ts and shows honest activation status
 * across Vizag (Pilot #001) and six planned expansion cities.
 * Explicitly shows ACTIVATION BLOCKED whenever any mandatory gate is pending.
 */

import React, { useMemo, useState } from 'react';
import { CheckCircle2, Clock, MapPin, ShieldAlert } from 'lucide-react';
import { listLaunchCities, type CityLaunchConfig } from '../data/cityLaunchConfig';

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
  return [
    {
      id: 'config',
      label: 'Config',
      status: 'READY',
      detail: `${city.code} · ${city.currency} · ${city.timezone} · ${city.defaultGeofenceRadiusMeters}m geofence`,
    },
    {
      id: 'ca-tax',
      label: 'CA Tax/Invoice',
      status: 'PENDING',
      detail: `${city.stateGstCodePlaceholder} · §393 & SAC 998513/14/19/96/315 pending CA confirmation`,
    },
    {
      id: 'legal',
      label: 'Legal Labour/DPDP',
      status: 'PENDING',
      detail: `${city.state} shops/labour compliance & DPDP grievance contact pending`,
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
  const cities = useMemo(() => listLaunchCities(), []);
  const [selectedCode, setSelectedCode] = useState<string>(cities[0]?.code ?? 'VIZ');

  const selectedCity = useMemo(
    () => cities.find((c) => c.code === selectedCode) ?? cities[0],
    [cities, selectedCode]
  );

  const selectedGates = useMemo(
    () => (selectedCity ? evaluateCityGates(selectedCity) : []),
    [selectedCity]
  );
  const readyCount = selectedGates.filter((g) => g.status === 'READY').length;
  const pendingCount = selectedGates.length - readyCount;
  const activationAllowed = selectedGates.length === 8 && pendingCount === 0;

  return (
    <section
      aria-label="Multi-City 8-Gate Readiness Panel"
      className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-5"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#E2E8F0] pb-4">
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-[#0F172A] flex items-center gap-2">
            <MapPin className="h-4 w-4 text-[#1D4ED8] shrink-0" aria-hidden="true" />
            <span>Multi-City 8-Gate Activation Readiness</span>
          </h2>
          <p className="text-xs text-[#475569]">
            Vizag (<span className="font-mono font-semibold text-[#0F172A]">VIZ</span>) is Pilot #001. Six expansion cities remain pre-configured and blocked until all 8 mandatory gates pass.
          </p>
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
          <span>{activationAllowed ? 'READY FOR LAUNCH' : 'ACTIVATION BLOCKED'}</span>
        </span>
      </div>

      {/* City Selector */}
      <div
        role="tablist"
        aria-label="Select city to inspect activation gates"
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
                {selectedCity.state} · {selectedCity.currency} · {selectedCity.timezone} · Languages:{' '}
                <span className="font-mono uppercase">{selectedCity.defaultLangOrder.join(' / ')}</span> · Geofence:{' '}
                <span className="font-mono">{selectedCity.defaultGeofenceRadiusMeters}m</span>
              </div>
            </div>
            <div className="text-xs font-mono text-[#7F1D1D] bg-[#FEF2F2] border border-[#FECACA] px-2.5 py-1.5 rounded w-fit shrink-0">
              {readyCount} / {selectedGates.length} ready · {pendingCount} pending · ACTIVATION BLOCKED
            </div>
          </div>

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
              <th className="py-2.5 px-3 whitespace-nowrap">City</th>
              <th className="py-2.5 px-3 whitespace-nowrap">Stage</th>
              <th className="py-2.5 px-3 whitespace-nowrap">GST Placeholder</th>
              <th className="py-2.5 px-3 whitespace-nowrap">Gates</th>
              <th className="py-2.5 px-3 whitespace-nowrap">Activation</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#F1F5F9]">
            {cities.map((city) => {
              const gates = evaluateCityGates(city);
              const ready = gates.filter((g) => g.status === 'READY').length;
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
                  <td className="py-2.5 px-3 font-mono whitespace-nowrap text-[#0F172A]">
                    {ready} / {gates.length}
                  </td>
                  <td className="py-2.5 px-3 whitespace-nowrap">
                    <span className="inline-flex items-center px-2 py-0.5 text-[10px] font-mono font-semibold bg-[#FEF2F2] text-[#7F1D1D] border border-[#FECACA] rounded">
                      ACTIVATION BLOCKED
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
