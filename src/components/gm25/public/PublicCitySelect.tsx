import React from 'react';
import type { PanIndiaCityCode } from '../../../domain/gm25/gm25PublicIntakeContract';

/** Browser-safe list; server contract imports node:crypto and cannot be bundled. */
export const PUBLIC_CITY_LABELS = {
  DELHI_NCR: 'Delhi NCR', JAIPUR: 'Jaipur', CHANDIGARH: 'Chandigarh', LUCKNOW: 'Lucknow',
  MUMBAI: 'Mumbai', PUNE: 'Pune', AHMEDABAD: 'Ahmedabad', GOA: 'Goa',
  BENGALURU: 'Bengaluru', HYDERABAD: 'Hyderabad', CHENNAI: 'Chennai', KOCHI: 'Kochi',
  VISAKHAPATNAM: 'Visakhapatnam', KOLKATA: 'Kolkata', BHUBANESWAR: 'Bhubaneswar',
  GUWAHATI: 'Guwahati', MULTI_CITY_PAN_INDIA: 'Multi-City Pan-India Group',
} satisfies Record<PanIndiaCityCode, string>;

export function PublicCitySelect({ id, city, onChange }: {
  id: string; city: PanIndiaCityCode | ''; onChange: (city: PanIndiaCityCode | '') => void;
}) {
  return <div className="space-y-1">
    <label htmlFor={id} className="block text-xs font-semibold text-[var(--ao-ink)]">City / operating region</label>
    <select id={id} required value={city} onChange={(e) => {
      const value = e.target.value;
      if (value === '' || Object.hasOwn(PUBLIC_CITY_LABELS, value)) onChange(value as PanIndiaCityCode | '');
    }} className="ao-focus w-full min-h-11 px-3 py-2 text-sm rounded-lg border border-[var(--ao-border-control)] bg-[var(--ao-surface)] text-[var(--ao-ink)]">
      <option value="">Select city</option>
      {Object.entries(PUBLIC_CITY_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </select>
  </div>;
}
