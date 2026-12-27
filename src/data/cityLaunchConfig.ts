/**
 * AtithiOps V14.32 — Multi-City Launch Configuration Registry
 *
 * Vizag (VIZ) is Pilot City #1. Six expansion cities are pre-configured as
 * ready-to-activate PLANNED entries with conservative geofence defaults,
 * language order, INR currency, Asia/Kolkata timezone, and placeholder state
 * GST codes clearly marked pending CA confirmation.
 */

import type { SupportedLang } from '../i18n';

export type CityLaunchStatus = 'PILOT' | 'PLANNED';

export interface CityLaunchConfig {
  readonly code: string;
  readonly id: string;
  readonly name: string;
  readonly state: string;
  readonly launchStatus: CityLaunchStatus;
  readonly launchOrder: number;
  readonly defaultLangOrder: readonly SupportedLang[];
  readonly currency: 'INR';
  readonly timezone: 'Asia/Kolkata';
  readonly defaultGeofenceRadiusMeters: number;
  /** Two-digit GST state code placeholder — requires CA confirmation before billing. */
  readonly stateGstCodePlaceholder: string;
  readonly gstCodeConfirmedByCa: false;
  readonly notes: string;
}

export const CITY_LAUNCH_REGISTRY: readonly CityLaunchConfig[] = [
  {
    code: 'VIZ',
    id: 'city-vizag',
    name: 'Visakhapatnam (Vizag)',
    state: 'Andhra Pradesh',
    launchStatus: 'PILOT',
    launchOrder: 1,
    defaultLangOrder: ['en', 'te', 'hi'],
    currency: 'INR',
    timezone: 'Asia/Kolkata',
    defaultGeofenceRadiusMeters: 250,
    stateGstCodePlaceholder: '37-AP-PENDING-CA',
    gstCodeConfirmedByCa: false,
    notes: 'Pilot City #1 — initial banquet & hotel staffing corridor.',
  },
  {
    code: 'VGA',
    id: 'city-vijayawada',
    name: 'Vijayawada',
    state: 'Andhra Pradesh',
    launchStatus: 'PLANNED',
    launchOrder: 2,
    defaultLangOrder: ['te', 'en', 'hi'],
    currency: 'INR',
    timezone: 'Asia/Kolkata',
    defaultGeofenceRadiusMeters: 250,
    stateGstCodePlaceholder: '37-AP-PENDING-CA',
    gstCodeConfirmedByCa: false,
    notes: 'Wave 2 AP expansion — convention & wedding banquet cluster.',
  },
  {
    code: 'HYD',
    id: 'city-hyderabad',
    name: 'Hyderabad',
    state: 'Telangana',
    launchStatus: 'PLANNED',
    launchOrder: 3,
    defaultLangOrder: ['en', 'te', 'hi'],
    currency: 'INR',
    timezone: 'Asia/Kolkata',
    defaultGeofenceRadiusMeters: 300,
    stateGstCodePlaceholder: '36-TS-PENDING-CA',
    gstCodeConfirmedByCa: false,
    notes: 'High-density metro hospitality & MICE venue market.',
  },
  {
    code: 'TIR',
    id: 'city-tirupati',
    name: 'Tirupati',
    state: 'Andhra Pradesh',
    launchStatus: 'PLANNED',
    launchOrder: 4,
    defaultLangOrder: ['te', 'en', 'hi'],
    currency: 'INR',
    timezone: 'Asia/Kolkata',
    defaultGeofenceRadiusMeters: 250,
    stateGstCodePlaceholder: '37-AP-PENDING-CA',
    gstCodeConfirmedByCa: false,
    notes: 'Pilgrimage & peak-season hotel hospitality demand.',
  },
  {
    code: 'RJA',
    id: 'city-rajahmundry',
    name: 'Rajahmundry',
    state: 'Andhra Pradesh',
    launchStatus: 'PLANNED',
    launchOrder: 5,
    defaultLangOrder: ['te', 'en', 'hi'],
    currency: 'INR',
    timezone: 'Asia/Kolkata',
    defaultGeofenceRadiusMeters: 250,
    stateGstCodePlaceholder: '37-AP-PENDING-CA',
    gstCodeConfirmedByCa: false,
    notes: 'Godavari region wedding & catering agency corridor.',
  },
  {
    code: 'MAA',
    id: 'city-chennai',
    name: 'Chennai',
    state: 'Tamil Nadu',
    launchStatus: 'PLANNED',
    launchOrder: 6,
    defaultLangOrder: ['en', 'hi', 'te'],
    currency: 'INR',
    timezone: 'Asia/Kolkata',
    defaultGeofenceRadiusMeters: 300,
    stateGstCodePlaceholder: '33-TN-PENDING-CA',
    gstCodeConfirmedByCa: false,
    notes: 'Tamil language pack planned prior to Chennai activation.',
  },
  {
    code: 'BLR',
    id: 'city-bengaluru',
    name: 'Bengaluru',
    state: 'Karnataka',
    launchStatus: 'PLANNED',
    launchOrder: 7,
    defaultLangOrder: ['en', 'hi', 'te'],
    currency: 'INR',
    timezone: 'Asia/Kolkata',
    defaultGeofenceRadiusMeters: 300,
    stateGstCodePlaceholder: '29-KA-PENDING-CA',
    gstCodeConfirmedByCa: false,
    notes: 'Kannada language pack planned prior to Bengaluru activation.',
  },
];

export function getPilotCity(): CityLaunchConfig {
  const pilot = CITY_LAUNCH_REGISTRY.find((c) => c.launchStatus === 'PILOT');
  if (!pilot) {
    throw new Error('CITY_LAUNCH_REGISTRY must define a PILOT city.');
  }
  return pilot;
}

export function getCityByCode(code: string): CityLaunchConfig | undefined {
  const normalized = code.trim().toUpperCase();
  return CITY_LAUNCH_REGISTRY.find((c) => c.code === normalized);
}

export function listPlannedCities(): readonly CityLaunchConfig[] {
  return CITY_LAUNCH_REGISTRY.filter((c) => c.launchStatus === 'PLANNED').sort(
    (a, b) => a.launchOrder - b.launchOrder
  );
}

export function listLaunchCities(): readonly CityLaunchConfig[] {
  return [...CITY_LAUNCH_REGISTRY].sort((a, b) => a.launchOrder - b.launchOrder);
}
