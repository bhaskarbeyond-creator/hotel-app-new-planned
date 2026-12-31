/**
 * Locked Public API Contract & Invariant Validator (`PACK-W30`).
 *
 * Ensures backward-compatibility and security invariants across all 6 core endpoints:
 *   - `/api/health`
 *   - `/api/v1/auth/login`
 *   - `/api/v1/reports-exports/*`
 *   - `/api/v1/finance-controls/*`
 *   - `/api/v1/ext-038/*`
 *   - `/api/v1/wave-x/*`
 *
 * Enforced lock invariants:
 *   - Strict `roles` enum = `['ADMIN', 'BUYER', 'AGENCY', 'WORKER']` (4 authenticated roles only).
 *   - Permanent `workerFeePaise === 0` (rejects any non-zero worker fee).
 *   - Honest `live: false` on unconfigured external integrations (blocks fake `live: true`).
 *   - Explicit `503` error envelope `{ ok: false, error, code? }`.
 */

export const LOCKED_APP_ROLES = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER'] as const;
export type LockedAppRole = (typeof LOCKED_APP_ROLES)[number];

export const LOCKED_API_ENDPOINTS = [
  '/api/health',
  '/api/v1/auth/login',
  '/api/v1/reports-exports/*',
  '/api/v1/finance-controls/*',
  '/api/v1/ext-038/*',
  '/api/v1/wave-x/*',
] as const;

export type LockedApiEndpoint = (typeof LOCKED_API_ENDPOINTS)[number];

export interface LockedEndpointContractSpec {
  readonly endpoint: LockedApiEndpoint;
  readonly method: 'GET' | 'POST' | 'ANY';
  readonly required200Fields: readonly string[];
  readonly required503Fields: readonly ['ok', 'error'];
  readonly requiresZeroWorkerFeeWhenPresent: boolean;
  readonly requiresConfiguredAdapterForLiveTrue: boolean;
}

export const LOCKED_API_CONTRACT_SNAPSHOT: Readonly<
  Record<LockedApiEndpoint, LockedEndpointContractSpec>
> = {
  '/api/health': {
    endpoint: '/api/health',
    method: 'GET',
    required200Fields: ['status', 'service', 'databaseConnected'],
    required503Fields: ['ok', 'error'],
    requiresZeroWorkerFeeWhenPresent: true,
    requiresConfiguredAdapterForLiveTrue: true,
  },
  '/api/v1/auth/login': {
    endpoint: '/api/v1/auth/login',
    method: 'POST',
    required200Fields: ['user'],
    required503Fields: ['ok', 'error'],
    requiresZeroWorkerFeeWhenPresent: true,
    requiresConfiguredAdapterForLiveTrue: true,
  },
  '/api/v1/reports-exports/*': {
    endpoint: '/api/v1/reports-exports/*',
    method: 'ANY',
    required200Fields: ['ok'],
    required503Fields: ['ok', 'error'],
    requiresZeroWorkerFeeWhenPresent: true,
    requiresConfiguredAdapterForLiveTrue: true,
  },
  '/api/v1/finance-controls/*': {
    endpoint: '/api/v1/finance-controls/*',
    method: 'ANY',
    required200Fields: ['ok', 'workerFeePaise'],
    required503Fields: ['ok', 'error'],
    requiresZeroWorkerFeeWhenPresent: true,
    requiresConfiguredAdapterForLiveTrue: true,
  },
  '/api/v1/ext-038/*': {
    endpoint: '/api/v1/ext-038/*',
    method: 'ANY',
    required200Fields: ['ok'],
    required503Fields: ['ok', 'error'],
    requiresZeroWorkerFeeWhenPresent: true,
    requiresConfiguredAdapterForLiveTrue: true,
  },
  '/api/v1/wave-x/*': {
    endpoint: '/api/v1/wave-x/*',
    method: 'ANY',
    required200Fields: ['ok', 'workerFeePaise'],
    required503Fields: ['ok', 'error'],
    requiresZeroWorkerFeeWhenPresent: true,
    requiresConfiguredAdapterForLiveTrue: true,
  },
};

export interface ContractValidationOptions {
  readonly adapterConfigured?: boolean;
}

export interface ContractValidationResult {
  readonly ok: boolean;
  readonly endpoint: LockedApiEndpoint;
  readonly statusCode: number;
  readonly violations: readonly string[];
}

const ALLOWED_ROLE_SET = new Set<string>(LOCKED_APP_ROLES);

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function isNonEmptyString(val: unknown): val is string {
  return typeof val === 'string' && val.trim().length > 0;
}

function collectRecursiveInvariantViolations(
  node: unknown,
  adapterConfigured: boolean,
  pathPrefix: string,
  violations: string[]
): void {
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i += 1) {
      collectRecursiveInvariantViolations(node[i], adapterConfigured, `${pathPrefix}[${i}]`, violations);
    }
    return;
  }
  if (!isPlainRecord(node)) {
    return;
  }

  for (const [key, val] of Object.entries(node)) {
    const fieldPath = pathPrefix ? `${pathPrefix}.${key}` : key;

    if (key === 'role') {
      if (!isNonEmptyString(val) || !ALLOWED_ROLE_SET.has(val)) {
        violations.push(`INVALID_ROLE_CONTRACT at ${fieldPath}: "${String(val)}"`);
      }
    }

    if (key === 'roles') {
      if (!Array.isArray(val) || val.length === 0) {
        violations.push(`INVALID_ROLES_ARRAY at ${fieldPath}`);
      } else {
        for (const r of val) {
          if (!isNonEmptyString(r) || !ALLOWED_ROLE_SET.has(r)) {
            violations.push(`INVALID_ROLE_CONTRACT at ${fieldPath}: "${String(r)}"`);
          }
        }
      }
    }

    if (key === 'workerFeePaise' || key === 'worker_fee_paise') {
      if (val !== 0 && val !== 0n) {
        violations.push(`NON_ZERO_WORKER_FEE at ${fieldPath}: ${String(val)}`);
      }
    }

    if (key === 'live' && val === true) {
      const nodeConfigured =
        'configured' in node ? node.configured === true : adapterConfigured;
      if (!adapterConfigured || !nodeConfigured) {
        violations.push(`FAKE_LIVE_INTEGRATION_CLAIM at ${fieldPath}: live=true without configured adapter`);
      }
    }

    if (typeof val === 'object' && val !== null) {
      collectRecursiveInvariantViolations(val, adapterConfigured, fieldPath, violations);
    }
  }
}

/**
 * Validates any locked API endpoint payload against backward-compatible required fields,
 * 503 error envelope contracts, strict 4-role enum, ₹0 worker fee, and honest `live: false`.
 */
export function validateApiContractEnvelope(
  endpoint: LockedApiEndpoint,
  statusCode: number,
  payload: unknown,
  options: ContractValidationOptions = {}
): ContractValidationResult {
  const spec = LOCKED_API_CONTRACT_SNAPSHOT[endpoint];
  const violations: string[] = [];
  const adapterConfigured = options.adapterConfigured === true;

  if (!spec) {
    return {
      ok: false,
      endpoint,
      statusCode,
      violations: [`UNKNOWN_CONTRACT_ENDPOINT: ${String(endpoint)}`],
    };
  }

  if (!isPlainRecord(payload)) {
    return {
      ok: false,
      endpoint,
      statusCode,
      violations: ['PAYLOAD_MUST_BE_JSON_OBJECT'],
    };
  }

  if (statusCode === 503) {
    if (payload.ok !== false) {
      violations.push('INVALID_503_ENVELOPE: missing ok=false');
    }
    if (!isNonEmptyString(payload.error)) {
      violations.push('INVALID_503_ENVELOPE: missing non-empty error string');
    }
    if (payload.code !== undefined && !isNonEmptyString(payload.code)) {
      violations.push('INVALID_503_ENVELOPE: optional code must be non-empty string');
    }
    if (payload.live !== undefined && payload.live !== false) {
      violations.push('INVALID_503_ENVELOPE: live must be false on 503');
    }
  } else if (statusCode >= 200 && statusCode < 300) {
    for (const reqField of spec.required200Fields) {
      if (!(reqField in payload) || payload[reqField] === undefined) {
        violations.push(`MISSING_REQUIRED_FIELD: ${reqField}`);
      }
    }

    if (endpoint === '/api/health') {
      if (payload.status !== 'ok') {
        violations.push('HEALTH_200_MUST_HAVE_STATUS_OK');
      }
      if (!isNonEmptyString(payload.service)) {
        violations.push('HEALTH_MISSING_SERVICE');
      }
      if (typeof payload.databaseConnected !== 'boolean') {
        violations.push('HEALTH_MISSING_DATABASE_CONNECTED_BOOLEAN');
      }
    }

    if (endpoint === '/api/v1/auth/login') {
      const userObj = payload.user;
      if (!isPlainRecord(userObj)) {
        violations.push('LOGIN_MISSING_USER_OBJECT');
      } else {
        if (!isNonEmptyString(userObj.id) && !isNonEmptyString(userObj.sub)) {
          violations.push('LOGIN_USER_MISSING_ID_OR_SUB');
        }
        if (!isNonEmptyString(userObj.role) || !ALLOWED_ROLE_SET.has(userObj.role)) {
          violations.push(`LOGIN_INVALID_ROLE: "${String(userObj.role)}"`);
        }
        if (!isNonEmptyString(userObj.tenantId)) {
          violations.push('LOGIN_USER_MISSING_TENANT_ID');
        }
      }
    }

    if (
      endpoint === '/api/v1/reports-exports/*' ||
      endpoint === '/api/v1/finance-controls/*' ||
      endpoint === '/api/v1/ext-038/*' ||
      endpoint === '/api/v1/wave-x/*'
    ) {
      if (payload.ok !== true) {
        violations.push('SLICE_2XX_MUST_HAVE_OK_TRUE');
      }
    }
  } else {
    violations.push(`UNEXPECTED_STATUS_CODE_FOR_CONTRACT: ${statusCode}`);
  }

  collectRecursiveInvariantViolations(payload, adapterConfigured, '', violations);

  return {
    ok: violations.length === 0,
    endpoint,
    statusCode,
    violations,
  };
}
