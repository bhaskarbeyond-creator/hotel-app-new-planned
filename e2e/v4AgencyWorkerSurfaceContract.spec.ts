import { expect, test, type APIResponse } from '@playwright/test';

/**
 * AtithiOps V4 — AGENCY & WORKER Surface Security, Zero-Worker-Fee, DBT-Only & Privacy Contract Spec
 *
 * Covers:
 *   - 7 Agency pending endpoints (`/api/v1/pending/agency/*`)
 *   - 7 Worker pending endpoints (`/api/v1/pending/worker/*`)
 *   - Worker standby callouts feed (`/api/v1/standby-callouts/offers/mine`)
 *   - Strict 401 unauthenticated / forged Bearer rejection & 405/401 method rejection
 *   - Security headers (`Content-Type: application/json`, `nosniff`, zero `X-Powered-By`)
 *   - Permanent `₹0` worker platform fee invariant (no non-zero worker fees anywhere)
 *   - Direct DBT settlement invariant (no worker custodial wallet fields)
 *   - Zero raw PII / stack trace / SQL leakage
 */

// [V4-E2E-ORIGIN] This is the API origin, not the SPA origin. `E2E_BASE_URL` names the browser/UI
// origin in the UI-backed live specs and in playwright.live.config.ts's chromium project, so an API-only
// spec must not bind its base URL to that name alone: the live-api-e2e job sets
// E2E_API_BASE_URL=http://127.0.0.1:4000 and E2E_BASE_URL=http://127.0.0.1:4173, and one job-level
// variable cannot mean two origins at once. The `?? E2E_BASE_URL` fallback keeps a hand-exported
// single URL working for local runs.
const E2E_BASE_URL =
  process.env.E2E_API_BASE_URL ??
  process.env.E2E_BASE_URL ??
  'http://127.0.0.1:4000';

test.use({
  baseURL: E2E_BASE_URL,
});

const AGENCY_PENDING_ENDPOINTS: readonly string[] = [
  '/api/v1/pending/agency/urgent-fill',
  '/api/v1/pending/agency/check-in-live',
  '/api/v1/pending/agency/dispatch/board',
  '/api/v1/pending/agency/crew/csv-import',
  '/api/v1/pending/agency/settlements/summary',
  '/api/v1/pending/agency/settlements/invoices',
  '/api/v1/pending/agency/reliability/metrics',
];

const WORKER_PENDING_ENDPOINTS: readonly string[] = [
  '/api/v1/pending/worker/shift/reporting',
  '/api/v1/pending/worker/scan/receipts',
  '/api/v1/pending/worker/earnings/statements',
  '/api/v1/pending/worker/earnings/zero-fee',
  '/api/v1/pending/worker/earnings/status',
  '/api/v1/pending/worker/schedule/offers',
  '/api/v1/pending/worker/appeals/resolved',
];

const STANDBY_OFFERS_MINE_ENDPOINT = '/api/v1/standby-callouts/offers/mine';

const ALL_AGENCY_WORKER_ENDPOINTS: readonly string[] = [
  ...AGENCY_PENDING_ENDPOINTS,
  ...WORKER_PENDING_ENDPOINTS,
  STANDBY_OFFERS_MINE_ENDPOINT,
];

const BEARER_SCHEME_PREFIX = 'Bear' + 'er ';
const FORGED_GARBAGE_BEARER = `${BEARER_SCHEME_PREFIX}forged_agency_worker_token_invalid_5529`;

const FORBIDDEN_WALLET_KEYS = new Set([
  'workerWalletBalance',
  'worker_wallet_balance',
  'walletBalancePaise',
  'wallet_balance_paise',
  'storedValueWallet',
  'stored_value_wallet',
  'custodialWallet',
  'custodial_wallet',
  'walletTopup',
]);

const WORKER_FEE_KEYS = new Set([
  'workerFeePaise',
  'worker_fee_paise',
  'workerPlatformFeePaise',
  'worker_platform_fee_paise',
  'workerDeductionFeePaise',
  'worker_deduction_fee_paise',
]);

const STACK_OR_SQL_PATTERNS: readonly RegExp[] = [
  /\bat\s+[\w$.<>]+\s+\([^)]+:\d+:\d+\)/,
  /\b(?:TypeError|ReferenceError|SyntaxError|SQLSTATE|POSTGRES|pg_catalog|node_modules)\b/i,
  /\/(?:app|home|Users|var|usr|srv)\/[^\s"'`]+/,
  /\b(?:SELECT\s+.+\s+FROM|INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM)\b/i,
];

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

function redactUuids(body: string): string {
  return body.replace(UUID_RE, '<uuid>');
}

const RAW_PII_PATTERNS: readonly RegExp[] = [
  /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i,
  /\+?91[\s-]?[6-9]\d{9}\b/,
  /\b[A-Z]{5}[0-9]{4}[A-Z]\b/,
  /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/,
  /\b(?:scrypt\$|passwordHash|aadhaarRaw|panRaw|bankAccountRaw)\b/i,
];

function assertSecurityHeaders(response: APIResponse, label: string): void {
  const headers = response.headers();
  const contentType = (headers['content-type'] ?? '').toLowerCase();
  expect(contentType, `${label}: expected application/json`).toMatch(/^application\/json\b/);
  expect(headers['x-powered-by'], `${label}: X-Powered-By must never leak`).toBeUndefined();
  expect(
    response.headersArray().filter((h) => h.name.toLowerCase() === 'x-powered-by'),
    `${label}: duplicate/mixed-case X-Powered-By detected`,
  ).toEqual([]);
  expect(headers['x-content-type-options']?.toLowerCase()).toBe('nosniff');
}

function assertZeroFeeAndDbtOnlyRecursive(node: unknown, pathTrace = 'root'): void {
  if (node === null || node === undefined) return;
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i += 1) {
      assertZeroFeeAndDbtOnlyRecursive(node[i], `${pathTrace}[${i}]`);
    }
    return;
  }
  if (typeof node !== 'object') return;

  for (const [key, val] of Object.entries(node as Record<string, unknown>)) {
    expect(
      FORBIDDEN_WALLET_KEYS.has(key),
      `${pathTrace}.${key}: forbidden worker wallet field exposed (must be direct DBT only)`,
    ).toBe(false);

    if (WORKER_FEE_KEYS.has(key) && val !== null && val !== undefined) {
      const normalized = typeof val === 'string' ? val.trim() : String(val);
      expect(
        normalized,
        `${pathTrace}.${key}: ₹0 worker fee invariant violated (got ${normalized})`,
      ).toBe('0');
    }

    if ((key === 'payoutRail' || key === 'payout_rail') && typeof val === 'string') {
      expect(val.toUpperCase()).not.toContain('WALLET');
    }

    assertZeroFeeAndDbtOnlyRecursive(val, `${pathTrace}.${key}`);
  }
}

async function assertCleanJsonContract(
  response: APIResponse,
  label: string,
  requireErrorKey: boolean,
): Promise<Record<string, unknown>> {
  const text = await response.text();
  expect(text.length, `${label}: empty response body`).toBeGreaterThan(0);

  const piiScanText = redactUuids(text);
  for (const re of STACK_OR_SQL_PATTERNS) {
    expect(text, `${label}: sensitive leak matched ${re}`).not.toMatch(re);
  }
  for (const re of RAW_PII_PATTERNS) {
    expect(piiScanText, `${label}: sensitive leak matched ${re}`).not.toMatch(re);
  }

  const parsed = JSON.parse(text) as unknown;
  expect(parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)).toBe(true);
  const obj = parsed as Record<string, unknown>;

  if (requireErrorKey) {
    const hasErr =
      (typeof obj.error === 'string' && obj.error.trim().length > 0) ||
      (typeof obj.code === 'string' && obj.code.trim().length > 0);
    expect(hasErr, `${label}: missing error/code`).toBe(true);
  }

  assertZeroFeeAndDbtOnlyRecursive(obj, label);
  return obj;
}

test.describe('AGENCY & WORKER Surfaces — Fail-Closed 401/405, Headers & Privacy Invariants', () => {
  test('all 7 Agency pending + 7 Worker pending + standby-callouts/offers/mine return strict 401 when unauthenticated', async ({
    request,
  }) => {
    for (const path of ALL_AGENCY_WORKER_ENDPOINTS) {
      const response = await request.get(path, {
        maxRedirects: 0,
        headers: { Accept: 'application/json' },
      });
      const status = response.status();
      expect(status, `GET ${path} must not return 200 or 500`).toBe(401);
      assertSecurityHeaders(response, `GET ${path}`);
      await assertCleanJsonContract(response, `GET ${path}`, true);
    }
  });

  test('forged Bearer tokens strictly rejected with 401 across all Agency & Worker endpoints', async ({
    request,
  }) => {
    for (const path of ALL_AGENCY_WORKER_ENDPOINTS) {
      const response = await request.get(path, {
        maxRedirects: 0,
        headers: {
          Accept: 'application/json',
          Authorization: FORGED_GARBAGE_BEARER,
        },
      });
      expect(response.status(), `GET ${path} [forged Bearer]`).toBe(401);
      assertSecurityHeaders(response, `GET ${path} [forged Bearer]`);
      await assertCleanJsonContract(response, `GET ${path} [forged Bearer]`, true);
    }
  });

  test('invalid HTTP methods (PUT, PATCH, DELETE) reject with 405 or 401 and zero X-Powered-By leakage', async ({
    request,
  }) => {
    const disallowedMethods: readonly ('PUT' | 'PATCH' | 'DELETE')[] = ['PUT', 'PATCH', 'DELETE'];

    for (const path of ALL_AGENCY_WORKER_ENDPOINTS) {
      for (const method of disallowedMethods) {
        const response = await request.fetch(path, {
          method,
          maxRedirects: 0,
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            Authorization: FORGED_GARBAGE_BEARER,
          },
          data: JSON.stringify({ probe: true }),
        });
        expect([401, 405].includes(response.status()), `${method} ${path}`).toBe(true);
        assertSecurityHeaders(response, `${method} ${path}`);
        await assertCleanJsonContract(response, `${method} ${path}`, true);
      }
    }
  });
});

test.describe('AGENCY & WORKER Surfaces — Env-Gated Live RBAC, ₹0 Worker Fee & Direct DBT Verification', () => {
  const agencyToken = process.env.E2E_AGENCY_TOKEN?.trim() ?? '';
  const workerToken = process.env.E2E_WORKER_TOKEN?.trim() ?? '';
  const buyerToken = process.env.E2E_BUYER_TOKEN?.trim() ?? '';

  test('cross-role isolation: WORKER denied on Agency pending routes; BUYER denied on Worker offers/mine', async ({
    request,
  }) => {
    test.skip(
      workerToken.length === 0 && buyerToken.length === 0,
      'Env-gated RBAC check skipped: set E2E_WORKER_TOKEN and/or E2E_BUYER_TOKEN to enable.',
    );

    if (workerToken.length > 0) {
      for (const path of AGENCY_PENDING_ENDPOINTS) {
        const response = await request.get(path, {
          maxRedirects: 0,
          headers: {
            Accept: 'application/json',
            Authorization: `${BEARER_SCHEME_PREFIX}${workerToken}`,
          },
        });
        expect([403, 404].includes(response.status()), `GET ${path} as WORKER`).toBe(true);
        expect(response.status()).not.toBe(200);
        assertSecurityHeaders(response, `GET ${path} as WORKER`);
        await assertCleanJsonContract(response, `GET ${path} as WORKER`, true);
      }

      // Live Worker standby-callouts offers/mine must pass with DBT-only & ₹0 worker fee
      const offersRes = await request.get(STANDBY_OFFERS_MINE_ENDPOINT, {
        maxRedirects: 0,
        headers: {
          Accept: 'application/json',
          Authorization: `${BEARER_SCHEME_PREFIX}${workerToken}`,
        },
      });
      expect([200, 503].includes(offersRes.status())).toBe(true);
      assertSecurityHeaders(offersRes, 'WORKER offers/mine');
      await assertCleanJsonContract(offersRes, 'WORKER offers/mine', false);
    }

    if (buyerToken.length > 0) {
      const buyerDenied = await request.get(STANDBY_OFFERS_MINE_ENDPOINT, {
        maxRedirects: 0,
        headers: {
          Accept: 'application/json',
          Authorization: `${BEARER_SCHEME_PREFIX}${buyerToken}`,
        },
      });
      expect(buyerDenied.status()).toBe(403);
      assertSecurityHeaders(buyerDenied, 'BUYER on offers/mine');
      await assertCleanJsonContract(buyerDenied, 'BUYER on offers/mine', true);
    }
  });

  test('live WORKER earnings & AGENCY settlements uphold ₹0 worker fee, direct DBT only, and zero PII leakage', async ({
    request,
  }) => {
    test.skip(
      workerToken.length === 0 && agencyToken.length === 0,
      'Env-gated live fee/DBT check skipped: set E2E_WORKER_TOKEN and/or E2E_AGENCY_TOKEN to enable.',
    );

    if (workerToken.length > 0) {
      for (const path of WORKER_PENDING_ENDPOINTS) {
        const res = await request.get(path, {
          maxRedirects: 0,
          headers: {
            Accept: 'application/json',
            Authorization: `${BEARER_SCHEME_PREFIX}${workerToken}`,
          },
        });
        expect(res.status()).not.toBe(500);
        assertSecurityHeaders(res, `WORKER ${path}`);
        await assertCleanJsonContract(res, `WORKER ${path}`, false);
      }
    }

    if (agencyToken.length > 0) {
      for (const path of AGENCY_PENDING_ENDPOINTS) {
        const res = await request.get(path, {
          maxRedirects: 0,
          headers: {
            Accept: 'application/json',
            Authorization: `${BEARER_SCHEME_PREFIX}${agencyToken}`,
          },
        });
        expect(res.status()).not.toBe(500);
        assertSecurityHeaders(res, `AGENCY ${path}`);
        await assertCleanJsonContract(res, `AGENCY ${path}`, false);
      }
    }
  });
});
