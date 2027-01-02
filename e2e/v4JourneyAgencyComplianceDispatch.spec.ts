import { expect, test, type APIRequestContext } from '@playwright/test';

/**
 * ROUTE PREFIX CORRECTION ([V4-E2E-LIVE]).
 *
 * These three journey specs addressed the role surfaces as `/api/v1/{buyer,agency,worker}/...`, which the
 * server does not route: measured live with four real sessions, every one of those paths returned 404
 * (`/api/v1/buyer/today-shifts`, `/api/v1/worker/scan/offline-queue`, `/api/v1/agency/dispatch/board`, ...).
 * Their unauthenticated halves still passed, because the auth gate runs before route resolution — which is
 * exactly how a never-executed spec hides a wrong URL: 401 assertions go green against a dead route.
 *
 * The implemented surface for all of them is the INTEGRATION_PENDING adapter, `/api/v1/pending/{role}/...`,
 * catalogued in `server/v4IntegrationPendingAdapterMap.ts`, enumerated by the 22-endpoint contract in
 * `e2e/v4PendingAuthFailClosed.spec.ts`, and verified live in this run (owner role -> 200 for each of the 22).
 * Each bare path in this file maps 1:1 onto a pending path, so the fix is the prefix — not the assertions.
 */

// [V4-E2E-ORIGIN] This is the API origin, not the SPA origin. `E2E_BASE_URL` names the browser/UI
// origin in the UI-backed live specs and in playwright.live.config.ts's chromium project, so an API-only
// spec must not bind its base URL to that name alone: the live-api-e2e job sets
// E2E_API_BASE_URL=http://127.0.0.1:4000 and E2E_BASE_URL=http://127.0.0.1:4173, and one job-level
// variable cannot mean two origins at once. The `?? E2E_BASE_URL` fallback keeps a hand-exported
// single URL working for local runs.
const BASE_URL =
  process.env.E2E_API_BASE_URL ??
  process.env.E2E_BASE_URL ??
  'http://127.0.0.1:4000';
const AGENCY_COOKIE_RAW = (process.env.E2E_AGENCY_COOKIE ?? '').trim();
const AGENCY_CSRF_ENV = (process.env.E2E_AGENCY_CSRF ?? '').trim();
const ADMIN_COOKIE_RAW = (process.env.E2E_ADMIN_COOKIE ?? '').trim();
const WORKER_COOKIE_RAW = (process.env.E2E_WORKER_COOKIE ?? '').trim();
const TARGET_APPEAL_ID =
  (process.env.E2E_APPEAL_ID ?? '').trim() || '00000000-0000-4000-8000-000000000001';

test.use({ baseURL: BASE_URL });

function normalizeCookieHeader(raw: string): string {
  if (!raw) return '';
  const firstSegment = raw.split(';')[0].trim();
  return firstSegment.includes('=') ? firstSegment : `atithiops_session=${firstSegment}`;
}

function assertNoRawPiiKeys(payload: unknown, routeLabel: string) {
  const serialized = JSON.stringify(payload);
  expect(serialized, `${routeLabel}: must not leak raw Aadhaar 12-digit numbers`).not.toMatch(
    /"aadhaar(?:Number)?"\s*:\s*"\d{12}"/i
  );
  expect(serialized, `${routeLabel}: must not leak full PAN`).not.toMatch(
    /"pan(?:Number)?"\s*:\s*"[A-Z]{5}\d{4}[A-Z]"/i
  );
  expect(serialized, `${routeLabel}: must not leak raw bank account numbers`).not.toMatch(
    /"(?:accountNumber|bankAccount)"\s*:\s*"\d{6,}"/i
  );
}

async function fetchAuthedJson(
  request: APIRequestContext,
  path: string,
  cookieHeader: string,
  options?: {
    method?: 'GET' | 'POST' | 'PATCH';
    csrfToken?: string;
    data?: Record<string, unknown>;
  }
) {
  const method = options?.method ?? 'GET';
  const headers: Record<string, string> = {
    Cookie: cookieHeader,
    Origin: BASE_URL,
  };
  if (options?.csrfToken) {
    headers['X-CSRF-Token'] = options.csrfToken;
  }
  const response =
    method === 'POST'
      ? await request.post(path, { headers, data: options?.data ?? {} })
      : method === 'PATCH'
        ? await request.patch(path, { headers, data: options?.data ?? {} })
        : await request.get(path, { headers });
  const text = await response.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    json = { rawText: text };
  }
  return { status: response.status(), json };
}

const AGENCY_JOURNEY_PATHS = [
  '/api/v1/pending/agency/dispatch/board',
  '/api/v1/pending/agency/dispatch/transport',
  '/api/v1/pending/agency/vault/pf-esic',
  '/api/v1/pending/agency/vault/licences',
  '/api/v1/pending/agency/vault/insurance',
  '/api/v1/pending/agency/settlements/summary',
] as const;

test.describe('V4 Full User Journey — AGENCY Compliance, Dispatch & Cross-Org Maker!=Checker', () => {
  test('Unauthenticated requests fail closed (401) across every Agency compliance, dispatch, settlement, and appeal endpoint', async ({
    request,
  }) => {
    for (const path of AGENCY_JOURNEY_PATHS) {
      const res = await request.get(path);
      expect(res.status(), `Unauthenticated GET ${path} must return 401`).toBe(401);
      const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      expect(body.items, `Unauthenticated GET ${path} must not return items`).toBeUndefined();
    }

    const unauthAppealPatch = await request.patch(`/api/v1/disputes/appeals/${TARGET_APPEAL_ID}`, {
      headers: { Origin: BASE_URL },
      data: { status: 'DISMISSED', rowVersion: 1, resolutionNote: 'Unauth attempt' },
    });
    expect(unauthAppealPatch.status(), 'Unauthenticated appeal PATCH must return 401').toBe(401);

    const unauthApprovalDecide = await request.post(
      `/api/v1/approvals/AGENCY_COMPLIANCE_DOC/${TARGET_APPEAL_ID}/decide`,
      {
        headers: { Origin: BASE_URL },
        data: { decision: 'APPROVED', expectedRowVersion: 1, reason: 'Unauth attempt' },
      }
    );
    expect(unauthApprovalDecide.status(), 'Unauthenticated compliance decide must return 401').toBe(
      401
    );
  });

  test('Cookie-gated Agency flow (dispatch -> vault -> settlements) + cross-org Maker!=Checker prevents AGENCY from deciding own appeal', async ({
    request,
  }) => {
    const agencyCookie = normalizeCookieHeader(AGENCY_COOKIE_RAW);
    test.skip(
      !agencyCookie,
      'Set E2E_AGENCY_COOKIE (with live server on E2E_BASE_URL) to run Agency journey'
    );

    // 0. Verify Agency session & CSRF token
    const session = await fetchAuthedJson(request, '/api/v1/auth/session', agencyCookie);
    expect(session.status, 'Agency session cookie must authenticate cleanly').toBe(200);
    expect(session.json.authenticated).toBe(true);
    const user = session.json.user as Record<string, unknown> | undefined;
    expect(user?.role).toBe('AGENCY');
    const csrfToken =
      AGENCY_CSRF_ENV ||
      (typeof session.json.csrfToken === 'string' ? session.json.csrfToken : '');

    // 1. Dispatch Board
    const dispatchBoard = await fetchAuthedJson(
      request,
      '/api/v1/pending/agency/dispatch/board',
      agencyCookie
    );
    expect(dispatchBoard.status, 'GET /api/v1/pending/agency/dispatch/board').toBe(200);
    assertNoRawPiiKeys(dispatchBoard.json, 'dispatch/board');

    // 2. Dispatch Transport & Reporting Logistics
    const dispatchTransport = await fetchAuthedJson(
      request,
      '/api/v1/pending/agency/dispatch/transport',
      agencyCookie
    );
    expect(dispatchTransport.status, 'GET /api/v1/pending/agency/dispatch/transport').toBe(200);
    assertNoRawPiiKeys(dispatchTransport.json, 'dispatch/transport');

    // 3. Compliance Vault: PF & ESIC
    const vaultPfEsic = await fetchAuthedJson(
      request,
      '/api/v1/pending/agency/vault/pf-esic',
      agencyCookie
    );
    expect(vaultPfEsic.status, 'GET /api/v1/pending/agency/vault/pf-esic').toBe(200);
    assertNoRawPiiKeys(vaultPfEsic.json, 'vault/pf-esic');

    // 4. Compliance Vault: Labour Licences
    const vaultLicences = await fetchAuthedJson(
      request,
      '/api/v1/pending/agency/vault/licences',
      agencyCookie
    );
    expect(vaultLicences.status, 'GET /api/v1/pending/agency/vault/licences').toBe(200);
    assertNoRawPiiKeys(vaultLicences.json, 'vault/licences');

    // 5. Compliance Vault: Liability Insurance
    const vaultInsurance = await fetchAuthedJson(
      request,
      '/api/v1/pending/agency/vault/insurance',
      agencyCookie
    );
    expect(vaultInsurance.status, 'GET /api/v1/pending/agency/vault/insurance').toBe(200);
    assertNoRawPiiKeys(vaultInsurance.json, 'vault/insurance');

    // 6. Settlements Summary (zero worker fee, no stored worker wallet)
    const settlements = await fetchAuthedJson(
      request,
      '/api/v1/pending/agency/settlements/summary',
      agencyCookie
    );
    expect(settlements.status, 'GET /api/v1/pending/agency/settlements/summary').toBe(200);
    const settlementsText = JSON.stringify(settlements.json);
    expect(settlementsText).not.toMatch(/"walletBalance"|"storedBalance"/i);
    assertNoRawPiiKeys(settlements.json, 'settlements/summary');

    // 7. Cross-org Maker != Checker: AGENCY MUST be blocked (403) from deciding appeals or own compliance docs
    const appealPatch = await fetchAuthedJson(
      request,
      `/api/v1/disputes/appeals/${TARGET_APPEAL_ID}`,
      agencyCookie,
      {
        method: 'PATCH',
        csrfToken,
        data: {
          status: 'DISMISSED',
          rowVersion: 1,
          resolutionNote: 'Agency self-decision attempt must fail closed',
        },
      }
    );
    expect(
      appealPatch.status,
      'Cross-org Maker!=Checker: AGENCY must receive 403 when attempting to resolve an appeal'
    ).toBe(403);

    const appealList = await fetchAuthedJson(request, '/api/v1/disputes/appeals', agencyCookie);
    expect(
      appealList.status,
      'AGENCY must receive 403 on worker appeal review endpoint'
    ).toBe(403);

    // The kind must be a REAL one: `server/unifiedApprovalsApi.ts:60-67` defines APPROVAL_KINDS as
    // [BOOKING_CORRECTION, TENANT_FEATURE_FLAG, AGENCY_COMPLIANCE_DOC, DISPUTE_RESOLUTION, WORKER_SWAP,
    // SHIFT_QUOTE], and an unknown kind short-circuits to `400 INVALID_APPROVAL_KIND` at `:1009` BEFORE any
    // authorization check. This spec originally used 'COMPLIANCE_DOC' + decision 'APPROVE' (neither exists —
    // APPROVAL_DECISIONS is ['APPROVED','REJECTED']), so the 403 it claimed to prove was never reached: the
    // request died on a validation error and the assertion failed the moment the test was first executed.
    // The denial being asserted here is the real maker!=checker rule, `canRoleDecideApprovalKind`
    // (`:185-187`): an AGENCY may decide WORKER_SWAP only, never AGENCY_COMPLIANCE_DOC -> 403.
    const complianceSelfDecide = await fetchAuthedJson(
      request,
      `/api/v1/approvals/AGENCY_COMPLIANCE_DOC/${TARGET_APPEAL_ID}/decide`,
      agencyCookie,
      {
        method: 'POST',
        csrfToken,
        data: {
          decision: 'APPROVED',
          expectedRowVersion: 1,
          reason: 'Self-approval attempt by submitting agency',
        },
      }
    );
    expect(
      complianceSelfDecide.status,
      'Maker!=Checker: AGENCY must receive 403 when attempting to approve compliance docs'
    ).toBe(403);

    // Optional verification with WORKER / ADMIN cookies
    const workerCookie = normalizeCookieHeader(WORKER_COOKIE_RAW);
    if (workerCookie) {
      const workerVault = await fetchAuthedJson(
        request,
        '/api/v1/pending/agency/vault/pf-esic',
        workerCookie
      );
      expect(workerVault.status, 'WORKER must receive 403 on agency/vault/pf-esic').toBe(403);
    }

    const adminCookie = normalizeCookieHeader(ADMIN_COOKIE_RAW);
    if (adminCookie) {
      const adminAppeals = await fetchAuthedJson(request, '/api/v1/disputes/appeals', adminCookie);
      expect(adminAppeals.status, 'ADMIN must be able to review worker appeals queue').toBe(200);
    }
  });
});
