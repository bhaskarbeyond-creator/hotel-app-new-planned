/**
 * Pan-India Multi-Tenant City Configuration Registry (`tenant_id` + `city_code` keyed).
 *
 * Pure TypeScript config module with:
 *   - ZERO React/DOM/UI imports and ZERO CSS additions
 *   - Honest pre-settlement statuses (`PILOT_READY`, `CONFIGURED_NOT_LIVE`, `PLANNED`)
 *   - Strict fail-closed resolution (`resolveCityConfig` returns `null` for unknown codes
 *     or mismatched tenants — NEVER silently defaults to any fallback city)
 */

export type PanIndiaLaunchStatus =
  | 'PILOT_READY'
  | 'CONFIGURED_NOT_LIVE'
  | 'PLANNED';

export type PanIndiaLocale =
  | 'en'
  | 'hi'
  | 'te'
  | 'kn'
  | 'mr'
  | 'ta'
  | 'bn'
  | 'ml'
  | 'gu'
  | 'kok';

export interface PanIndiaCityConfig {
  readonly tenant_id: string;
  readonly city_code: string;
  readonly cityName: string;
  readonly state: string;
  readonly gstStateCode: string;
  readonly gstConfirmedByCa: false;
  readonly timezone: 'Asia/Kolkata';
  readonly currency: 'INR';
  readonly supportedLocales: readonly PanIndiaLocale[];
  readonly launchStatus: PanIndiaLaunchStatus;
  readonly liveSettled: false;
  readonly defaultGeofenceRadiusMeters: number;
}

export type TenantCityCompositeKey = `${string}:${string}`;

export const DEFAULT_INDIA_TENANT_ID = 'tenant-india-core';

export const PAN_INDIA_CITY_CONFIGS: readonly PanIndiaCityConfig[] = [
  {
    tenant_id: DEFAULT_INDIA_TENANT_ID,
    city_code: 'HYD',
    cityName: 'Hyderabad',
    state: 'Telangana',
    gstStateCode: '36',
    gstConfirmedByCa: false,
    timezone: 'Asia/Kolkata',
    currency: 'INR',
    supportedLocales: ['en', 'te', 'hi'],
    launchStatus: 'CONFIGURED_NOT_LIVE',
    liveSettled: false,
    defaultGeofenceRadiusMeters: 300,
  },
  {
    tenant_id: DEFAULT_INDIA_TENANT_ID,
    city_code: 'BLR',
    cityName: 'Bengaluru',
    state: 'Karnataka',
    gstStateCode: '29',
    gstConfirmedByCa: false,
    timezone: 'Asia/Kolkata',
    currency: 'INR',
    supportedLocales: ['en', 'kn', 'hi'],
    launchStatus: 'CONFIGURED_NOT_LIVE',
    liveSettled: false,
    defaultGeofenceRadiusMeters: 300,
  },
  {
    tenant_id: DEFAULT_INDIA_TENANT_ID,
    city_code: 'BOM',
    cityName: 'Mumbai',
    state: 'Maharashtra',
    gstStateCode: '27',
    gstConfirmedByCa: false,
    timezone: 'Asia/Kolkata',
    currency: 'INR',
    supportedLocales: ['en', 'hi', 'mr'],
    launchStatus: 'CONFIGURED_NOT_LIVE',
    liveSettled: false,
    defaultGeofenceRadiusMeters: 300,
  },
  {
    tenant_id: DEFAULT_INDIA_TENANT_ID,
    city_code: 'DEL',
    cityName: 'Delhi-NCR',
    state: 'Delhi',
    gstStateCode: '07',
    gstConfirmedByCa: false,
    timezone: 'Asia/Kolkata',
    currency: 'INR',
    supportedLocales: ['en', 'hi'],
    launchStatus: 'CONFIGURED_NOT_LIVE',
    liveSettled: false,
    defaultGeofenceRadiusMeters: 300,
  },
  {
    tenant_id: DEFAULT_INDIA_TENANT_ID,
    city_code: 'MAA',
    cityName: 'Chennai',
    state: 'Tamil Nadu',
    gstStateCode: '33',
    gstConfirmedByCa: false,
    timezone: 'Asia/Kolkata',
    currency: 'INR',
    supportedLocales: ['en', 'ta', 'hi'],
    launchStatus: 'PLANNED',
    liveSettled: false,
    defaultGeofenceRadiusMeters: 300,
  },
  {
    tenant_id: DEFAULT_INDIA_TENANT_ID,
    city_code: 'CCU',
    cityName: 'Kolkata',
    state: 'West Bengal',
    gstStateCode: '19',
    gstConfirmedByCa: false,
    timezone: 'Asia/Kolkata',
    currency: 'INR',
    supportedLocales: ['en', 'bn', 'hi'],
    launchStatus: 'PLANNED',
    liveSettled: false,
    defaultGeofenceRadiusMeters: 300,
  },
  {
    tenant_id: DEFAULT_INDIA_TENANT_ID,
    city_code: 'PNQ',
    cityName: 'Pune',
    state: 'Maharashtra',
    gstStateCode: '27',
    gstConfirmedByCa: false,
    timezone: 'Asia/Kolkata',
    currency: 'INR',
    supportedLocales: ['en', 'mr', 'hi'],
    launchStatus: 'PLANNED',
    liveSettled: false,
    defaultGeofenceRadiusMeters: 250,
  },
  {
    tenant_id: DEFAULT_INDIA_TENANT_ID,
    city_code: 'JAI',
    cityName: 'Jaipur',
    state: 'Rajasthan',
    gstStateCode: '08',
    gstConfirmedByCa: false,
    timezone: 'Asia/Kolkata',
    currency: 'INR',
    supportedLocales: ['en', 'hi'],
    launchStatus: 'PLANNED',
    liveSettled: false,
    defaultGeofenceRadiusMeters: 250,
  },
  {
    tenant_id: DEFAULT_INDIA_TENANT_ID,
    city_code: 'COK',
    cityName: 'Kochi',
    state: 'Kerala',
    gstStateCode: '32',
    gstConfirmedByCa: false,
    timezone: 'Asia/Kolkata',
    currency: 'INR',
    supportedLocales: ['en', 'ml', 'hi'],
    launchStatus: 'PLANNED',
    liveSettled: false,
    defaultGeofenceRadiusMeters: 250,
  },
  {
    tenant_id: DEFAULT_INDIA_TENANT_ID,
    city_code: 'GOI',
    cityName: 'Goa',
    state: 'Goa',
    gstStateCode: '30',
    gstConfirmedByCa: false,
    timezone: 'Asia/Kolkata',
    currency: 'INR',
    supportedLocales: ['en', 'kok', 'hi'],
    launchStatus: 'PLANNED',
    liveSettled: false,
    defaultGeofenceRadiusMeters: 300,
  },
  {
    tenant_id: DEFAULT_INDIA_TENANT_ID,
    city_code: 'VIZ',
    cityName: 'Visakhapatnam',
    state: 'Andhra Pradesh',
    gstStateCode: '37',
    gstConfirmedByCa: false,
    timezone: 'Asia/Kolkata',
    currency: 'INR',
    supportedLocales: ['en', 'te', 'hi'],
    launchStatus: 'PILOT_READY',
    liveSettled: false,
    defaultGeofenceRadiusMeters: 250,
  },
  {
    tenant_id: DEFAULT_INDIA_TENANT_ID,
    city_code: 'VGA',
    cityName: 'Vijayawada',
    state: 'Andhra Pradesh',
    gstStateCode: '37',
    gstConfirmedByCa: false,
    timezone: 'Asia/Kolkata',
    currency: 'INR',
    supportedLocales: ['te', 'en', 'hi'],
    launchStatus: 'CONFIGURED_NOT_LIVE',
    liveSettled: false,
    defaultGeofenceRadiusMeters: 250,
  },
  {
    tenant_id: DEFAULT_INDIA_TENANT_ID,
    city_code: 'AMD',
    cityName: 'Ahmedabad',
    state: 'Gujarat',
    gstStateCode: '24',
    gstConfirmedByCa: false,
    timezone: 'Asia/Kolkata',
    currency: 'INR',
    supportedLocales: ['en', 'gu', 'hi'],
    launchStatus: 'PLANNED',
    liveSettled: false,
    defaultGeofenceRadiusMeters: 250,
  },
];

export function formatTenantCityKey(
  tenantId: string,
  cityCode: string
): TenantCityCompositeKey {
  return `${tenantId.trim()}:${cityCode.trim().toUpperCase()}`;
}

export function buildTenantCityRegistryMap(
  configs: readonly PanIndiaCityConfig[] = PAN_INDIA_CITY_CONFIGS
): ReadonlyMap<TenantCityCompositeKey, PanIndiaCityConfig> {
  const map = new Map<TenantCityCompositeKey, PanIndiaCityConfig>();
  const seenCodesPerTenant = new Map<string, Set<string>>();

  for (const entry of configs) {
    const tenantId = entry.tenant_id.trim();
    const cityCode = entry.city_code.trim().toUpperCase();
    if (!tenantId || !/^[A-Z]{3}$/.test(cityCode)) {
      throw new Error(`Invalid pan-India city config key (${entry.tenant_id}:${entry.city_code})`);
    }
    let tenantCodes = seenCodesPerTenant.get(tenantId);
    if (!tenantCodes) {
      tenantCodes = new Set<string>();
      seenCodesPerTenant.set(tenantId, tenantCodes);
    }
    if (tenantCodes.has(cityCode)) {
      throw new Error(`Duplicate city_code "${cityCode}" for tenant "${tenantId}"`);
    }
    tenantCodes.add(cityCode);
    map.set(formatTenantCityKey(tenantId, cityCode), Object.freeze({ ...entry }));
  }

  return map;
}

export const PAN_INDIA_CITY_BY_TENANT_AND_CODE: ReadonlyMap<
  TenantCityCompositeKey,
  PanIndiaCityConfig
> = buildTenantCityRegistryMap();

const CITY_BY_CODE: ReadonlyMap<string, PanIndiaCityConfig> = new Map(
  PAN_INDIA_CITY_CONFIGS.map((entry) => [entry.city_code, Object.freeze({ ...entry })])
);

/**
 * Resolves a city configuration strictly by `cityCode` (and optional `tenantId`).
 * Returns `null` for blank/unknown codes or tenant mismatches — NEVER defaults to any fallback city.
 */
export function resolveCityConfig(
  cityCode: string,
  tenantId?: string,
  registryMap: ReadonlyMap<
    TenantCityCompositeKey,
    PanIndiaCityConfig
  > = PAN_INDIA_CITY_BY_TENANT_AND_CODE
): PanIndiaCityConfig | null {
  if (typeof cityCode !== 'string') {
    return null;
  }
  const normalizedCode = cityCode.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(normalizedCode)) {
    return null;
  }

  if (tenantId !== undefined) {
    const normalizedTenant = typeof tenantId === 'string' ? tenantId.trim() : '';
    if (!normalizedTenant) {
      return null;
    }
    return registryMap.get(formatTenantCityKey(normalizedTenant, normalizedCode)) ?? null;
  }

  if (registryMap === PAN_INDIA_CITY_BY_TENANT_AND_CODE) {
    return CITY_BY_CODE.get(normalizedCode) ?? null;
  }

  for (const entry of registryMap.values()) {
    if (entry.city_code === normalizedCode) {
      return entry;
    }
  }
  return null;
}

export function requireCityConfig(cityCode: string, tenantId?: string): PanIndiaCityConfig {
  const resolved = resolveCityConfig(cityCode, tenantId);
  if (!resolved) {
    throw new Error(`UNKNOWN_CITY_CONFIG:${String(cityCode)}`);
  }
  return resolved;
}

export function listPanIndiaCities(tenantId?: string): readonly PanIndiaCityConfig[] {
  if (tenantId !== undefined) {
    const normalizedTenant = tenantId.trim();
    return PAN_INDIA_CITY_CONFIGS.filter((c) => c.tenant_id === normalizedTenant);
  }
  return PAN_INDIA_CITY_CONFIGS;
}
