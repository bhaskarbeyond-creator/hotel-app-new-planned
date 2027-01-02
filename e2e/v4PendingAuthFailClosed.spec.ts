/**
 * AtithiOps V4 — 22 Pending Endpoints Fail-Closed Auth, RBAC & Leak Guard Spec
 *
 * Covers all 22 authenticated `INTEGRATION_PENDING` endpoints across all 4 surfaces:
 *   - 7 BUYER  : /api/v1/pending/buyer/{today-shifts,shift-feed,gate/checkouts,gate/supervisor-pad,invoices/payment-status,compliance/records,compliance/muster-archive}
 *   - 7 AGENCY : /api/v1/pending/agency/{dispatch/board,dispatch/transport,dispatch/reports,vault/pf-esic,vault/licences,vault/insurance,settlements/summary}
 *   - 1 ADMIN  : /api/v1/pending/admin/compliance/vendor-docs
 *   - 7 WORKER : /api/v1/pending/worker/{scan/offline-queue,scan/receipts,scan/fallback,scan/history,earnings/statements,earnings/zero-fee,earnings/status}
 *
 * Contracts verified via real Playwright APIRequestContext HTTP calls (zero mocks/stubs):
 *   1. Unauthenticated GET returns strict 401 (`UNAUTHENTICATED`) with zero stack traces, SQL, or PII.
 *   2. Unauthenticated POST and DELETE fail closed (`401` or `405`, never `200`/`500`) with zero leaks.
 *   3. Optional env-gated (`E2E_BUYER_COOKIE`, `E2E_AGENCY_COOKIE`, `E2E_WORKER_COOKIE`, `E2E_ADMIN_COOKIE`)
 *      cross-role `403 FORBIDDEN` matrix and invalid pagination (`limit=0`, `limit=101`) rejection.
 */

import {
  expect,
  test,
  type APIRequestContext,
  type APIResponse,
  type PlaywrightWorkerArgs,
} from '@playwright/test';

export type PendingOwnerRole = 'BUYER' | 'AGENCY' | 'ADMIN' | 'WORKER';

export interface PendingEndpointSpec {
  readonly ownerRole: PendingOwnerRole;
  readonly destinationId: string;
  readonly path: `/api/v1/pending/${string}`;
}

export const PENDING_ENDPOINTS_22: readonly PendingEndpointSpec[] = [
  // 7 BUYER endpoints
  {
    ownerRole: 'BUYER',
    destinationId: 'buyer.home.today-shifts',
    path: '/api/v1/pending/buyer/today-shifts',
  },
  {
    ownerRole: 'BUYER',
    destinationId: 'buyer.home.shift-feed',
    path: '/api/v1/pending/buyer/shift-feed',
  },
  {
    ownerRole: 'BUYER',
    destinationId: 'buyer.gate.checkouts',
    path: '/api/v1/pending/buyer/gate/checkouts',
  },
  {
    ownerRole: 'BUYER',
    destinationId: 'buyer.gate.supervisor-pad',
    path: '/api/v1/pending/buyer/gate/supervisor-pad',
  },
  {
    ownerRole: 'BUYER',
    destinationId: 'buyer.invoices.payment-status',
    path: '/api/v1/pending/buyer/invoices/payment-status',
  },
  {
    ownerRole: 'BUYER',
    destinationId: 'buyer.compliance.records',
    path: '/api/v1/pending/buyer/compliance/records',
  },
  {
    ownerRole: 'BUYER',
    destinationId: 'buyer.compliance.muster-archive',
    path: '/api/v1/pending/buyer/compliance/muster-archive',
  },

  // 7 AGENCY endpoints
  {
    ownerRole: 'AGENCY',
    destinationId: 'agency.dispatch.board',
    path: '/api/v1/pending/agency/dispatch/board',
  },
  {
    ownerRole: 'AGENCY',
    destinationId: 'agency.dispatch.transport',
    path: '/api/v1/pending/agency/dispatch/transport',
  },
  {
    ownerRole: 'AGENCY',
    destinationId: 'agency.dispatch.reports',
    path: '/api/v1/pending/agency/dispatch/reports',
  },
  {
    ownerRole: 'AGENCY',
    destinationId: 'agency.vault.pf-esic',
    path: '/api/v1/pending/agency/vault/pf-esic',
  },
  {
    ownerRole: 'AGENCY',
    destinationId: 'agency.vault.licences',
    path: '/api/v1/pending/agency/vault/licences',
  },
  {
    ownerRole: 'AGENCY',
    destinationId: 'agency.vault.insurance',
    path: '/api/v1/pending/agency/vault/insurance',
  },
  {
    ownerRole: 'AGENCY',
    destinationId: 'agency.settlements.summary',
    path: '/api/v1/pending/agency/settlements/summary',
  },

  // 1 ADMIN endpoint
  {
    ownerRole: 'ADMIN',
    destinationId: 'admin.compliance.vendor-docs',
    path: '/api/v1/pending/admin/compliance/vendor-docs',
  },

  // 7 WORKER endpoints
  {
    ownerRole: 'WORKER',
    destinationId: 'worker.scan.offline-queue',
    path: '/api/v1/pending/worker/scan/offline-queue',
  },
  {
    ownerRole: 'WORKER',
    destinationId: 'worker.scan.receipts',
    path: '/api/v1/pending/worker/scan/receipts',
  },
  {
    ownerRole: 'WORKER',
    destinationId: 'worker.scan.fallback',
    path: '/api/v1/pending/worker/scan/fallback',
  },
  {
    ownerRole: 'WORKER',
    destinationId: 'worker.scan.history',
    path: '/api/v1/pending/worker/scan/history',
  },
  {
    ownerRole: 'WORKER',
    destinationId: 'worker.earnings.statements',
    path: '/api/v1/pending/worker/earnings/statements',
  },
  {
    ownerRole: 'WORKER',
    destinationId: 'worker.earnings.zero-fee',
    path: '/api/v1/pending/worker/earnings/zero-fee',
  },
  {
    ownerRole: 'WORKER',
    destinationId: 'worker.earnings.status',
    path: '/api/v1/pending/worker/earnings/status',
  },
] as const;

const ROLE_COOKIE_ENV_MAP: ReadonlyArray<{
  role: PendingOwnerRole;
  envName: 'E2E_BUYER_COOKIE' | 'E2E_AGENCY_COOKIE' | 'E2E_WORKER_COOKIE' | 'E2E_ADMIN_COOKIE';
}> = [
  { role: 'BUYER', envName: 'E2E_BUYER_COOKIE' },
  { role: 'AGENCY', envName: 'E2E_AGENCY_COOKIE' },
  { role: 'WORKER', envName: 'E2E_WORKER_COOKIE' },
  { role: 'ADMIN', envName: 'E2E_ADMIN_COOKIE' },
] as const;

const STACK_TRACE_PATTERNS: readonly RegExp[] = [
  /\bat\s+(?:async\s+)?[A-Za-z0-9_$.<>]+\s*\([^)]*:\d+:\d+\)/,
  /^\s*at\s+\S+:\d+:\d+/m,
  /\b(?:TypeError|ReferenceError|SyntaxError|RangeError|AggregateError)\s*:/,
  /node_modules[\\/]/i,
  /[\\/](?:server|src)[\\/][^"'\s]+\.(?:ts|tsx|js|mjs)(?::\d+)?/i,
];

const SQL_LEAK_PATTERNS: readonly RegExp[] = [
  /\b(?:SELECT\s+[\s\S]{1,120}\s+FROM|INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM)\b/i,
  /\b(?:atithi_product_v1|pg_roles|pg_catalog|information_schema|SQLSTATE|set_config|SET\s+LOCAL\s+ROLE|rolbypassrls|rolsuper)\b/i,
  /syntax error at or near|relation\s+"[^"]+"\s+does not exist/i,
];

const PII_OR_SECRET_PATTERNS: readonly RegExp[] = [
  /\b[A-Z]{5}\d{4}[A-Z]\b/, // Indian PAN
  /\+91[\s-]?[6-9]\d{9}\b/, // Indian E.164 mobile
  /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i, // Email address
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\./, // Raw JWT
  /\bBearer\s+[A-Za-z0-9._-]{8,}/i, // Raw Bearer token
];

const FORBIDDEN_SENSITIVE_KEYS = new Set([
  'passwordhash',
  'password_hash',
  'aadhaar',
  'aadhar',
  'pan',
  'pan_number',
  'otp',
  'secret',
  'tokenhash',
  'token_hash',
  'apikey',
  'api_key',
  'upi_id',
  'bank_account_no',
  'phonehash',
  'phone_hash',
  'stack',
  'sql',
  'query',
]);

// [V4-E2E-ORIGIN] API origin resolution, deliberately NOT led by `E2E_BASE_URL`.
//
// This resolver used to put `E2E_BASE_URL` first. In the live-api-e2e job that variable names the SPA origin
// (the vite preview on :4173, because `server/index.ts` serves no SPA), so leading with it aimed all 22
// pending-endpoint probes at the static preview and every unauthenticated GET returned 404 instead of 401 -
// a fail-CLOSED auth assertion silently satisfied by a missing route. API-first ordering is the fix; the
// project `baseURL` fixture (set to :4000 by playwright.live.config.ts's `api` project) and the legacy
// single-URL `E2E_BASE_URL` remain as fallbacks so local runs still work.
// The final default is :4000, not :3000: nothing in this repository listens on 3000, so a stale default only
// turns a misconfiguration into a confusing ECONNREFUSED.
function resolveTargetBaseUrl(baseURL?: string): string {
  const raw =
    process.env.E2E_API_BASE_URL?.trim() ||
    process.env.PLAYWRIGHT_API_BASE_URL?.trim() ||
    process.env.API_BASE_URL?.trim() ||
    baseURL?.trim() ||
    process.env.E2E_BASE_URL?.trim() ||
    'http://127.0.0.1:4000';
  return raw.replace(/\/+$/, '');
}

function normalizeCookieHeader(raw: string | undefined): string | null {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return null;
  return trimmed.includes('=') ? trimmed : `__Host-ao_session=${trimmed}`;
}

/**
 * Guard for every `test.skip(!cookie, ...)` in this spec.
 *
 * A skipped authorization test is the most dangerous kind of green: the job passes while the RBAC matrix it
 * exists to prove is never executed. So when CI opts into strictness with `E2E_REQUIRE_ROLE_COOKIES=1`
 * (which `.github/workflows/ci.yml` does, right after running `scripts/e2e-live-auth-fixture.mts`), a missing
 * cookie is a hard failure instead of a skip. Locally, without the flag, the optional checks still skip so a
 * developer can run the spec against a bare server.
 */
function requireRoleCookiesOrSkip(configuredCount: number): void {
  if (configuredCount > 0) return;
  if (process.env.E2E_REQUIRE_ROLE_COOKIES === '1') {
    throw new Error(
      'E2E_REQUIRE_ROLE_COOKIES=1 but no E2E_{ADMIN,BUYER,AGENCY,WORKER}_COOKIE is set: the auth fixture ' +
        '(scripts/e2e-live-auth-fixture.mts) failed or did not run. Refusing to report a green RBAC matrix.'
    );
  }
  test.skip(
    true,
    'Optional env-gated check skipped: provide E2E_BUYER_COOKIE, E2E_AGENCY_COOKIE, E2E_WORKER_COOKIE, and/or E2E_ADMIN_COOKIE.'
  );
}

function getConfiguredRoleCookies(): Array<{
  role: PendingOwnerRole;
  envName: string;
  cookieHeader: string;
}> {
  const active: Array<{ role: PendingOwnerRole; envName: string; cookieHeader: string }> = [];
  for (const entry of ROLE_COOKIE_ENV_MAP) {
    const normalized = normalizeCookieHeader(process.env[entry.envName]);
    if (normalized) {
      active.push({ role: entry.role, envName: entry.envName, cookieHeader: normalized });
    }
  }
  return active;
}

function collectSensitiveKeyPaths(value: unknown, prefix = ''): string[] {
  if (value === null || typeof value !== 'object') return [];
  if (Array.isArray(value)) {
    return value.flatMap((item, idx) => collectSensitiveKeyPaths(item, `${prefix}[${idx}]`));
  }
  const hits: string[] = [];
  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    const nextPath = prefix ? `${prefix}.${key}` : key;
    if (FORBIDDEN_SENSITIVE_KEYS.has(key.toLowerCase())) {
      hits.push(nextPath);
    }
    hits.push(...collectSensitiveKeyPaths(nested, nextPath));
  }
  return hits;
}

function assertZeroStackSqlOrPiiLeak(
  rawText: string,
  parsedJson: Record<string, unknown> | null,
  label: string
): void {
  for (const re of STACK_TRACE_PATTERNS) {
    expect(re.test(rawText), `${label}: response leaked stack trace matching ${re}`).toBe(false);
  }
  for (const re of SQL_LEAK_PATTERNS) {
    expect(re.test(rawText), `${label}: response leaked SQL internals matching ${re}`).toBe(false);
  }
  // Strip RFC-4122 UUIDs & ISO timestamps before scanning for 12-digit Aadhaar-like numbers
  const stripped = rawText
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[1-7][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/gi, '')
    .replace(/\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})\b/g, '');
  expect(
    /\b[2-9]\d{3}[\s-]?\d{4}[\s-]?\d{4}\b/.test(stripped),
    `${label}: response leaked Aadhaar-like 12-digit PII`
  ).toBe(false);

  for (const re of PII_OR_SECRET_PATTERNS) {
    expect(re.test(rawText), `${label}: response leaked PII/secret matching ${re}`).toBe(false);
  }

  if (parsedJson) {
    const keyHits = collectSensitiveKeyPaths(parsedJson);
    expect(keyHits, `${label}: response leaked sensitive keys: ${keyHits.join(', ')}`).toEqual([]);
  }
}

async function readJsonResponse(
  res: APIResponse,
  label: string
): Promise<{ rawText: string; json: Record<string, unknown> | null }> {
  const rawText = await res.text();
  const contentType = (res.headers()['content-type'] ?? '').toLowerCase();
  if (!contentType.includes('application/json')) {
    return { rawText, json: null };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    throw new Error(`${label}: invalid JSON body (${String(err)}): ${rawText.slice(0, 200)}`);
  }
  expect(
    parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed),
    `${label}: expected JSON object error envelope`
  ).toBe(true);
  return { rawText, json: parsed as Record<string, unknown> };
}

async function withIsolatedApiContext<T>(
  baseURL: string,
  playwright: PlaywrightWorkerArgs['playwright'],
  extraHTTPHeaders: Record<string, string>,
  fn: (ctx: APIRequestContext) => Promise<T>
): Promise<T> {
  const ctx = await playwright.request.newContext({
    baseURL,
    extraHTTPHeaders: {
      Accept: 'application/json',
      ...extraHTTPHeaders,
    },
  });
  try {
    return await fn(ctx);
  } finally {
    await ctx.dispose();
  }
}

test.describe('V4 Pending 22 Endpoints — Fail-Closed Auth, Method, RBAC & Pagination Contract', () => {
  test('catalog invariant: covers exactly 22 unique INTEGRATION_PENDING endpoints (7 BUYER, 7 AGENCY, 1 ADMIN, 7 WORKER)', () => {
    expect(PENDING_ENDPOINTS_22).toHaveLength(22);
    expect(new Set(PENDING_ENDPOINTS_22.map((e) => e.path)).size).toBe(22);
    expect(new Set(PENDING_ENDPOINTS_22.map((e) => e.destinationId)).size).toBe(22);

    const counts: Record<PendingOwnerRole, number> = {
      BUYER: 0,
      AGENCY: 0,
      ADMIN: 0,
      WORKER: 0,
    };
    for (const ep of PENDING_ENDPOINTS_22) {
      expect(ep.path.startsWith('/api/v1/pending/')).toBe(true);
      counts[ep.ownerRole] += 1;
    }

    expect(counts).toEqual({
      BUYER: 7,
      AGENCY: 7,
      ADMIN: 1,
      WORKER: 7,
    });
  });

  test('1. Unauthenticated GET returns strict 401 (UNAUTHENTICATED) with zero stack traces, SQL, or PII across all 22 endpoints', async ({
    playwright,
    baseURL,
  }) => {
    const targetBase = resolveTargetBaseUrl(baseURL);
    await withIsolatedApiContext(targetBase, playwright, {}, async (anonCtx) => {
      for (const endpoint of PENDING_ENDPOINTS_22) {
        await test.step(`GET ${endpoint.path} -> 401 UNAUTHENTICATED`, async () => {
          const res = await anonCtx.get(`${targetBase}${endpoint.path}`);
          expect(
            res.status(),
            `Expected 401 UNAUTHENTICATED for unauthenticated GET ${endpoint.path}`
          ).toBe(401);

          const { rawText, json } = await readJsonResponse(res, `GET ${endpoint.path}`);
          expect(json, `GET ${endpoint.path}: expected application/json 401 envelope`).not.toBeNull();

          if ('ok' in json!) {
            expect(json!.ok, `GET ${endpoint.path}: ok must be false`).toBe(false);
          }
          const code = typeof json!.code === 'string' ? json!.code : json!.error;
          expect(code, `GET ${endpoint.path}: expected UNAUTHENTICATED error code`).toBe(
            'UNAUTHENTICATED'
          );
          expect('data' in json! ? json!.data : undefined).toBeUndefined();
          expect('items' in json! ? json!.items : undefined).toBeUndefined();

          assertZeroStackSqlOrPiiLeak(rawText, json, `GET ${endpoint.path}`);
        });
      }
    });
  });

  test('2. Unauthenticated POST and DELETE fail closed (401 or 405, never 200/500) with zero leaks across all 22 endpoints', async ({
    playwright,
    baseURL,
  }) => {
    const targetBase = resolveTargetBaseUrl(baseURL);
    await withIsolatedApiContext(targetBase, playwright, {}, async (anonCtx) => {
      for (const endpoint of PENDING_ENDPOINTS_22) {
        await test.step(`POST ${endpoint.path} -> 401 or 405`, async () => {
          const postRes = await anonCtx.post(`${targetBase}${endpoint.path}`, {
            headers: {
              'Content-Type': 'application/json',
              Origin: targetBase,
            },
            data: {},
          });
          expect(
            [401, 405],
            `Unauthenticated POST ${endpoint.path} must fail closed with 401 or 405, got ${postRes.status()}`
          ).toContain(postRes.status());
          expect(postRes.status()).not.toBe(200);
          expect(postRes.status()).not.toBe(201);
          expect(postRes.status()).toBeLessThan(500);

          const { rawText, json } = await readJsonResponse(postRes, `POST ${endpoint.path}`);
          if (json && 'ok' in json) {
            expect(json.ok).toBe(false);
          }
          assertZeroStackSqlOrPiiLeak(rawText, json, `POST ${endpoint.path}`);
        });

        await test.step(`DELETE ${endpoint.path} -> 401 or 405`, async () => {
          const delRes = await anonCtx.delete(`${targetBase}${endpoint.path}`, {
            headers: {
              Origin: targetBase,
            },
          });
          expect(
            [401, 405],
            `Unauthenticated DELETE ${endpoint.path} must fail closed with 401 or 405, got ${delRes.status()}`
          ).toContain(delRes.status());
          expect(delRes.status()).not.toBe(200);
          expect(delRes.status()).not.toBe(204);
          expect(delRes.status()).toBeLessThan(500);

          const { rawText, json } = await readJsonResponse(delRes, `DELETE ${endpoint.path}`);
          if (json && 'ok' in json) {
            expect(json.ok).toBe(false);
          }
          assertZeroStackSqlOrPiiLeak(rawText, json, `DELETE ${endpoint.path}`);
        });
      }
    });
  });

  /**
   * The authorization matrix, measured live (4 real server-issued sessions from
   * `scripts/e2e-live-auth-fixture.mts`, PG 16.16 + `app_runtime`):
   *
   *   owner role      ADMIN BUYER AGENCY WORKER
   *   BUYER (x7)       200   200    403    403
   *   AGENCY (x7)      200   403    200    403
   *   ADMIN (x1)       200   403    403    403
   *   WORKER (x7)      403   403    403    200
   *
   * The original expectation — "any role that is not the owner gets 403" — was WRONG for ADMIN and is why
   * this test failed the first time it ever ran. ADMIN is a documented cross-surface support read, not a
   * bug: `server/v4PendingBuyerApi.ts:17` states "Strict 403 FORBIDDEN for WORKER, AGENCY, SYSTEM, or any
   * role outside {BUYER, ADMIN}", `:411` implements exactly that, and `server/v4PendingBuyerApi.test.ts:234`
   * ([PB-02]) pins "rejects WORKER, AGENCY, SYSTEM roles with 403 FORBIDDEN while permitting BUYER and
   * ADMIN". An E2E that demanded 403 for ADMIN would be asserting a contract no test in the repo does.
   *
   * The override is NOT unscoped, and that is what is asserted instead: it covers BUYER and AGENCY
   * surfaces only. WORKER surfaces stay owner-only (ADMIN=403) and ADMIN-only surfaces stay ADMIN-only, so
   * the rule below is a strict partial order rather than a blanket pass.
   */
  const ADMIN_SUPPORT_READ_SURFACES = new Set<PendingOwnerRole>(['BUYER', 'AGENCY']);

  function expectedStatusForActor(actorRole: PendingOwnerRole, ownerRole: PendingOwnerRole): number {
    if (actorRole === ownerRole) return 200;
    if (actorRole === 'ADMIN' && ADMIN_SUPPORT_READ_SURFACES.has(ownerRole)) return 200;
    return 403;
  }

  test('3a. Env-gated cross-role authorization matrix across all 22 endpoints', async ({
    playwright,
    baseURL,
  }) => {
    const configuredCookies = getConfiguredRoleCookies();
    requireRoleCookiesOrSkip(configuredCookies.length);

    const targetBase = resolveTargetBaseUrl(baseURL);
    for (const actor of configuredCookies) {
      await withIsolatedApiContext(
        targetBase,
        playwright,
        { Cookie: actor.cookieHeader },
        async (actorCtx) => {
          const foreignEndpoints = PENDING_ENDPOINTS_22.filter(
            (ep) => ep.ownerRole !== actor.role
          );
          for (const endpoint of foreignEndpoints) {
            const expected = expectedStatusForActor(actor.role, endpoint.ownerRole);
            await test.step(
              `${actor.role} cookie -> GET ${endpoint.path} (${endpoint.ownerRole}-owned) -> ${expected}`,
              async () => {
                const res = await actorCtx.get(`${targetBase}${endpoint.path}`);
                expect(
                  res.status(),
                  `${actor.envName} (${actor.role}) on ${endpoint.path} (${endpoint.ownerRole}-owned) must be ${expected}, got ${res.status()}`
                ).toBe(expected);

                const { rawText, json } = await readJsonResponse(
                  res,
                  `CROSS-ROLE ${actor.role} GET ${endpoint.path}`
                );
                expect(json, `Expected JSON envelope for ${endpoint.path}`).not.toBeNull();

                if (expected === 403) {
                  if ('ok' in json!) {
                    expect(json!.ok).toBe(false);
                  }
                  const code = typeof json!.code === 'string' ? json!.code : json!.error;
                  expect(code).toBe('FORBIDDEN');
                  // A denial must not smuggle the payload past the status code.
                  expect('data' in json! ? json!.data : undefined).toBeUndefined();
                } else {
                  // ADMIN support read: the override must still be an ENVELOPE-shaped success and must
                  // never widen what a caller can see — no raw identifiers or PII in the body.
                  expect(json!.ok).toBe(true);
                  const data = json!.data as { items?: unknown } | undefined;
                  expect(data, `ADMIN support read on ${endpoint.path} must return data`).toBeDefined();
                  expect(Array.isArray(data!.items), `${endpoint.path} data.items must be an array`).toBe(
                    true
                  );
                }

                assertZeroStackSqlOrPiiLeak(
                  rawText,
                  json,
                  `CROSS-ROLE ${actor.role} GET ${endpoint.path}`
                );
              }
            );
          }
        }
      );
    }
  });

  /**
   * Pagination contract, now unified across the pending routers: `server/v4PendingPagination.ts`.
   *
   *   ?limit=0|-5|abc   -> 400 INVALID_LIMIT   (never 401, never 5xx)
   *   ?limit=101|100000 -> 200, data.limit = 100, items.length <= 100
   *
   * This test used to assert something looser and to document a real divergence instead of hiding it:
   *
   *   BUYER / AGENCY / ADMIN routers          WORKER router
   *   ?limit=0|-5|abc -> 400 INVALID_LIMIT   ?limit=0|-5|abc -> 400 INVALID_PAGINATION
   *   ?limit=101      -> 200, data.limit=100 ?limit=101      -> 400 INVALID_PAGINATION
   *
   * It accepted EITHER code and EITHER status, which was the honest thing to do while the two policies
   * genuinely differed — narrowing it then would have deleted a behavioural difference from view. The
   * divergence has now been resolved in the product (WORKER was the lone outlier; the canonical helpers in
   * `server/keyset.ts:163-169` and `server/v4PaginationCursorCodec.ts` already clamped under
   * `INVALID_LIMIT`), so this spec narrows with it: one code, one policy, and the tolerance for
   * `INVALID_PAGINATION` / `400`-on-over-max is gone. `server/v4PendingPaginationGuard.test.ts` keeps the
   * routers pointed at the shared parser so the tolerance cannot creep back.
   *
   * Clamping is asserted, not excused: a 200 must echo `limit === 100` for an over-max request, so a router
   * that starts honouring the caller's number (or raising the ceiling) fails here even if it keeps returning
   * 200. `clampProofCount` below makes the assertion non-vacuous — if no endpoint ever echoed a numeric
   * `limit`, this test would pass while proving nothing, so that case is made an explicit failure.
   */
  const MAX_PAGE_LIMIT = 100;
  const REJECTED_LIMITS = ['0', '-5', 'abc'] as const;
  const OVER_MAX_LIMITS = ['101', '100000'] as const;
  let clampProofCount = 0;
  // Measured against a live server: BUYER and WORKER echo `data.limit`, the AGENCY handler (which also serves
  // /api/v1/pending/admin/compliance/*, see server/index.ts:1407) does NOT. So for those surfaces the exact
  // ceiling check cannot run here, and pretending otherwise would make `clampProofCount` look satisfied while
  // a whole family silently asserted only `items.length <= 100` against empty pages. They are recorded instead.
  const echoAbsorbingPaths = new Set<string>();
  const nonEchoingPaths = new Set<string>();

  test('3b. Env-gated pagination: invalid limits fail closed, over-max limits clamp to the ceiling', async ({
    playwright,
    baseURL,
  }) => {
    const configuredCookies = getConfiguredRoleCookies();
    requireRoleCookiesOrSkip(configuredCookies.length);

    const targetBase = resolveTargetBaseUrl(baseURL);
    for (const actor of configuredCookies) {
      await withIsolatedApiContext(
        targetBase,
        playwright,
        { Cookie: actor.cookieHeader },
        async (actorCtx) => {
          const ownedEndpoints = PENDING_ENDPOINTS_22.filter(
            (ep) => ep.ownerRole === actor.role || expectedStatusForActor(actor.role, ep.ownerRole) === 200
          );
          for (const endpoint of ownedEndpoints) {
            for (const badLimit of REJECTED_LIMITS) {
              await test.step(
                `${actor.role} cookie -> GET ${endpoint.path}?limit=${badLimit} -> 400 INVALID_LIMIT`,
                async () => {
                  const res = await actorCtx.get(`${targetBase}${endpoint.path}?limit=${badLimit}`);
                  expect(
                    res.status(),
                    `${actor.envName} must not be rejected as 401 when verifying pagination on ${endpoint.path}`
                  ).not.toBe(401);
                  expect(
                    res.status(),
                    `${endpoint.path}?limit=${badLimit} must fail closed with 400, got ${res.status()}`
                  ).toBe(400);

                  const { rawText, json } = await readJsonResponse(
                    res,
                    `PAGINATION ${actor.role} GET ${endpoint.path}?limit=${badLimit}`
                  );
                  expect(json, `Expected JSON error envelope for ${endpoint.path}?limit=${badLimit}`).not.toBeNull();
                  if ('ok' in json!) {
                    expect(json!.ok).toBe(false);
                  }
                  // Unified: exactly one code. `INVALID_PAGINATION` was the WORKER-only name and must not
                  // reappear here; if it does, a router has grown a private pagination policy again.
                  expect(
                    json!.code,
                    `${endpoint.path}?limit=${badLimit} must report INVALID_LIMIT, got ${json!.code}`
                  ).toBe('INVALID_LIMIT');
                  assertZeroStackSqlOrPiiLeak(
                    rawText,
                    json,
                    `PAGINATION ${actor.role} GET ${endpoint.path}?limit=${badLimit}`
                  );
                }
              );
            }
            for (const overMax of OVER_MAX_LIMITS) {
              await test.step(
                `${actor.role} cookie -> GET ${endpoint.path}?limit=${overMax} -> clamped to ${MAX_PAGE_LIMIT}`,
                async () => {
                  const res = await actorCtx.get(`${targetBase}${endpoint.path}?limit=${overMax}`);
                  // Unified policy: an over-max limit clamps. A 400 here means a router re-diverged.
                  expect(
                    res.status(),
                    `${endpoint.path}?limit=${overMax} must clamp to a 200 page, got ${res.status()}`
                  ).toBe(200);

                  const { rawText, json } = await readJsonResponse(
                    res,
                    `CLAMP ${actor.role} GET ${endpoint.path}?limit=${overMax}`
                  );
                  expect(json!.ok).toBe(true);
                  const data = json!.data as { limit?: number; items?: unknown[] } | undefined;
                  expect(data, `${endpoint.path} clamp check needs a data envelope`).toBeDefined();
                  if (typeof data!.limit === 'number') {
                    clampProofCount += 1;
                    echoAbsorbingPaths.add(endpoint.path);
                    // Exact, not merely <=: clamping to the ceiling is the contract, so echoing the caller's
                    // number (or any other value) fails even while staying under the cap.
                    expect(
                      data!.limit,
                      `${endpoint.path}?limit=${overMax} must echo the ceiling, got data.limit=${data!.limit}`
                    ).toBe(MAX_PAGE_LIMIT);
                  }
                  if (typeof data!.limit !== 'number') {
                    nonEchoingPaths.add(endpoint.path);
                  }
                  if (Array.isArray(data!.items)) {
                    expect(
                      data!.items.length,
                      `${endpoint.path}?limit=${overMax} returned ${data!.items.length} rows, above the ceiling`
                    ).toBeLessThanOrEqual(MAX_PAGE_LIMIT);
                  }
                  assertZeroStackSqlOrPiiLeak(
                    rawText,
                    json,
                    `CLAMP ${actor.role} GET ${endpoint.path}?limit=${overMax}`
                  );
                }
              );
            }
          }
        }
      );
    }
    // Non-vacuity: the clamp assertions above are only meaningful if endpoints actually echoed their page size.
    // `> 0` alone would be satisfied by one surface while an entire family asserted nothing, so the bar is the
    // two surfaces that are known to echo (BUYER and WORKER) and the count is tracked per distinct path.
    expect(
      clampProofCount,
      'pending endpoints must echo data.limit for an over-max request, otherwise the clamp assertion is vacuous'
    ).toBeGreaterThan(0);
    expect(
      echoAbsorbingPaths.size,
      `expected >= 2 distinct endpoints to echo data.limit, got ${echoAbsorbingPaths.size} ` +
        `[${[...echoAbsorbingPaths].join(', ')}]`
    ).toBeGreaterThanOrEqual(2);
    test.info().annotations.push({
      type: 'clamp-coverage',
      description:
        `exact ceiling check ran on ${echoAbsorbingPaths.size} endpoint(s); ` +
        `${nonEchoingPaths.size} endpoint(s) omit data.limit and are covered only by items.length <= ${MAX_PAGE_LIMIT} ` +
        'plus server/v4PendingAgencyApi.test.ts, which asserts the bound at the SQL parameter' +
        (nonEchoingPaths.size ? ` [non-echoing: ${[...nonEchoingPaths].join(', ')}]` : ''),
    });
  });
});
