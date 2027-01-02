#!/usr/bin/env npx tsx
/**
 * [V4-E2E-LIVE] E2E auth fixture: mint REAL session cookies for the four pending-role surfaces.
 *
 * Why this file exists
 * --------------------
 * Eleven tests across the live-API E2E specs are written as *optional* RBAC matrices: they call
 * `test.skip(!cookie, 'Set E2E_*_COOKIE to run …')`. Nothing in this repository ever produced those
 * cookies — `grep -rln E2E_BUYER_COOKIE` matches only the four consuming specs, never a producer or a CI
 * env — so in every run those eleven tests were skipped, and a job that ran them would have been green
 * while asserting nothing about authorization. Fail-closed-only coverage (401/403/405) proves the doors
 * are locked; it never proves the right person can walk through them.
 *
 * This script closes that gap for CI by doing what a developer does by hand:
 *   1. seed two isolated tenants with five users each via the repo's OWN fixture helper
 *      (`e2e/fixtures/core15.pg16.ts` -> `seedIsolatedCore15Tenants`), so no password logic is duplicated;
 *   2. log each role in over HTTP against the live API (`POST /api/v1/auth/login`), so the cookie it emits
 *      is a genuine server-issued session, not a forged one;
 *   3. print shell assignments for `E2E_<ROLE>_COOKIE`, `E2E_<ROLE>_TOKEN` and `E2E_<ROLE>_CSRF` for all four
 *      roles, because the specs gate on cookies and on bearer tokens in different files.
 *
 * Login is exercised over HTTP on purpose: the cookie name, the digest, and the `Set-Cookie` attributes are
 * all server decisions, and a fixture that bypassed them would silently drift from what the specs send.
 *
 * Usage (from a checkout with a running API on $E2E_API_BASE_URL):
 *   npx tsx scripts/e2e-live-auth-fixture.mts --env            # shell `export` lines
 *   npx tsx scripts/e2e-live-auth-fixture.mts                  # JSON (for tooling/asserts)
 *   npx tsx scripts/e2e-live-auth-fixture.mts --require-all    # exit non-zero unless all 4 roles logged in
 *
 * Exit codes: 0 ok, 1 login/seed failure, 2 usage/environment error.
 */
import crypto from 'node:crypto';
import type { Pool } from 'pg';
import { parseArgs } from 'node:util';
import {
  createIsolatedPg16Pool,
  seedIsolatedCore15Tenants,
  type Core15Pg16Fixture,
  type SeededTenantFixture,
} from '../e2e/fixtures/core15.pg16';
import { withTenantTx } from '../server/db';
import { SESSION_COOKIE_NAME } from '../server/cookieSession';

type Role = 'ADMIN' | 'BUYER' | 'AGENCY' | 'WORKER';

const ROLE_ENV: Record<Role, string> = {
  ADMIN: 'E2E_ADMIN_COOKIE',
  BUYER: 'E2E_BUYER_COOKIE',
  AGENCY: 'E2E_AGENCY_COOKIE',
  WORKER: 'E2E_WORKER_COOKIE',
};

// Three of the live specs (`v4AdminSurfaceContract`, `v4BuyerSurfaceContract`,
// `v4AgencyWorkerSurfaceContract`) gate their RBAC matrices on `E2E_<ROLE>_TOKEN` and send
// `Authorization: Bearer <token>`, while the other three gate on `E2E_<ROLE>_COOKIE`. The server issues BOTH
// forms from one login: `/api/v1/auth/login` sets the `__Host-ao_session` cookie and returns a signed product
// session token as `token` in the JSON body (`server/productApi.ts:3531` signs it via
// `signProductSessionToken`, `:3581` puts it in the response). Emitting only cookies would therefore leave
// six authorization tests skipped in a job that looks green.
const ROLE_TOKEN_ENV: Record<Role, string> = {
  ADMIN: 'E2E_ADMIN_TOKEN',
  BUYER: 'E2E_BUYER_TOKEN',
  AGENCY: 'E2E_AGENCY_TOKEN',
  WORKER: 'E2E_WORKER_TOKEN',
};

/**
 * Flag parsing is confined to `parseCliArgs()`, called only from the CLI entry point.
 *
 * This module is ALSO imported at run time by `e2e/fixtures/liveAuth.globalSetup.ts`, and `parseArgs` reads
 * `process.argv` by default — which inside a Playwright run is `['node', 'playwright', 'test', '--config=…']`.
 * A module-level call therefore threw `TypeError: Unexpected argument 'test'` and killed the whole config load.
 * Library code must not inspect the host process's argv.
 */
function parseCliArgs() {
  const { values } = parseArgs({
    options: {
      env: { type: 'boolean', default: false },
      'require-all': { type: 'boolean', default: false },
      'api-base': { type: 'string', default: process.env.E2E_API_BASE_URL ?? 'http://127.0.0.1:4000' },
    },
  });
  return values;
}

interface LoginResult {
  role: Role;
  email: string;
  status: number;
  cookieHeader: string | null;
  bearerToken: string | null;
  csrfToken: string | null;
  error: string | null;
}

function firstCookieValue(setCookie: string | null): string | null {
  if (!setCookie) return null;
  const pair = setCookie.split(';')[0] ?? '';
  const value = pair.slice(pair.indexOf('=') + 1).trim();
  return value.length > 0 ? value : null;
}

async function loginAt(
  apiBase: string,
  email: string,
  password: string
): Promise<{
  status: number;
  cookieHeader: string | null;
  bearerToken: string | null;
  csrfToken: string | null;
  error: string | null;
}> {
  const res = await fetch(`${apiBase}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const rawSetCookie = res.headers.get('set-cookie');
  const value = firstCookieValue(rawSetCookie);
  let csrfToken: string | null = null;
  let bearerToken: string | null = null;
  let error: string | null = null;
  try {
    const json = (await res.json()) as { csrfToken?: string; token?: string; error?: string };
    csrfToken = typeof json.csrfToken === 'string' ? json.csrfToken : null;
    bearerToken = typeof json.token === 'string' ? json.token : null;
    error = typeof json.error === 'string' ? json.error : null;
  } catch {
    error = `NON_JSON_RESPONSE_${res.status}`;
  }
  return {
    status: res.status,
    cookieHeader: value ? `${SESSION_COOKIE_NAME}=${value}` : null,
    bearerToken,
    csrfToken,
    error,
  };
}

/**
 * Read-scope seed: the rows the live RBAC specs prove isolation *against*.
 *
 * `v4AdminSurfaceContract` asserts that a non-ADMIN principal may read `/api/v1/governance/cities` and
 * `/api/v1/governance/templates` but only within its own scope. With those tables empty the assertion passes
 * vacuously, which is the hollow-green this repository keeps hunting down — an empty `items: []` proves
 * nothing about RLS or about the `approvedOnly` filter. So the fixture plants a distinguishable row per
 * tenant, obeying every CHECK on the two tables:
 *   city_launch_configs: city_code ^[A-Z]{2,8}$, pilot_tier in (DARK, PILOT_ONLY, GENERAL),
 *                        chk_city_launch_not_dark_enabled (DARK may not be launch_enabled),
 *                        FK (tenant_id, updated_by_user_id) -> users(tenant_id, id)
 *   notification_templates: template_key ^[a-z0-9_.-]{3,64}$, purpose 1..64, locale in (en, te, hi),
 *                           body_template 1..500, UNIQUE (tenant_id, template_key, locale)
 * The unapproved template is the probe: it must be visible to ADMIN and invisible to BUYER/AGENCY/WORKER.
 */
const READ_SCOPE_PROBE_KEYS = {
  cityA: 'BLR',
  cityB: 'HYD',
  approvedTemplate: 'e2e.approved.notice',
  draftTemplate: 'e2e.draft.notice',
} as const;

async function seedReadScopeRows(pool: Pool, fixture: Core15Pg16Fixture): Promise<void> {
  const plan: Array<{ tenant: SeededTenantFixture; cityCode: string; cityName: string }> = [
    { tenant: fixture.tenantA, cityCode: READ_SCOPE_PROBE_KEYS.cityA, cityName: 'Bengaluru' },
    { tenant: fixture.tenantB, cityCode: READ_SCOPE_PROBE_KEYS.cityB, cityName: 'Hyderabad' },
  ];

  for (const entry of plan) {
    await withTenantTx(pool, { tenantId: entry.tenant.tenantId }, async (client) => {
      await client.query(
        `INSERT INTO atithi_product_v1.city_launch_configs (
             id, tenant_id, city_code, city_name, launch_enabled, pilot_tier, updated_by_user_id
           ) VALUES ($1::uuid, $2::uuid, $3, $4, true, 'PILOT_ONLY', $5::uuid)
           ON CONFLICT (tenant_id, city_code) DO NOTHING`,
        [
          crypto.randomUUID(),
          entry.tenant.tenantId,
          entry.cityCode,
          entry.cityName,
          entry.tenant.admin.userId,
        ]
      );
      for (const [key, approved] of [
        [READ_SCOPE_PROBE_KEYS.approvedTemplate, true],
        [READ_SCOPE_PROBE_KEYS.draftTemplate, false],
      ] as const) {
        await client.query(
          `INSERT INTO atithi_product_v1.notification_templates (
               id, tenant_id, template_key, purpose, locale, body_template, approved
             ) VALUES ($1::uuid, $2::uuid, $3, 'E2E read-scope probe', 'en', 'Hello {{name}}', $4)
             ON CONFLICT (tenant_id, template_key, locale) DO NOTHING`,
          [crypto.randomUUID(), entry.tenant.tenantId, key, approved]
        );
      }
    });
  }
}

export interface MintedCredentials {
  env: Record<string, string>;
  results: LoginResult[];
}

/**
 * Seed two tenants, log in one user per pending role, and return the env assignments the live specs read.
 *
 * Exported for `e2e/fixtures/liveAuth.globalSetup.ts`, which calls this after Playwright has started the API
 * webServer and before any worker spawns — so the credentials exist in `process.env` for every spec instead of
 * depending on a CI step remembering to export them.
 */
export async function mintRoleCredentials(options: {
  apiBase: string;
  databaseUrl: string;
  includeReadScopeSeed?: boolean;
}): Promise<MintedCredentials> {
  const pool = createIsolatedPg16Pool(options.databaseUrl);
  const results: LoginResult[] = [];
  try {
    const fixture = await seedIsolatedCore15Tenants(pool);
    await seedReadScopeRows(pool, fixture);
    const wanted: Array<{ role: Role; email: string; password: string }> = [
      { role: 'ADMIN', email: fixture.tenantA.admin.email, password: fixture.tenantA.admin.password },
      { role: 'BUYER', email: fixture.tenantA.buyer.email, password: fixture.tenantA.buyer.password },
      { role: 'AGENCY', email: fixture.tenantA.agency.email, password: fixture.tenantA.agency.password },
      { role: 'WORKER', email: fixture.tenantA.worker1.email, password: fixture.tenantA.worker1.password },
    ];
    for (const account of wanted) {
      const attempt = await loginAt(options.apiBase, account.email, account.password);
      results.push({ role: account.role, email: account.email, ...attempt });
    }
  } finally {
    await pool.end();
  }

  const env: Record<string, string> = {};
  for (const r of results) {
    if (!r.cookieHeader || !r.bearerToken) continue;
    env[ROLE_ENV[r.role]] = r.cookieHeader;
    env[`${ROLE_ENV[r.role]}_CSRF`] = r.csrfToken ?? '';
    env[ROLE_TOKEN_ENV[r.role]] = r.bearerToken;
  }
  return { env, results };
}

async function main(): Promise<number> {
  const flags = parseCliArgs();
  const apiBase = String(flags['api-base']);
  const databaseUrl = (process.env.DATABASE_URL_OWNER ?? process.env.DATABASE_URL ?? '').trim();
  if (!databaseUrl) {
    process.stderr.write('[e2e-auth-fixture] DATABASE_URL_OWNER (or DATABASE_URL) is required\n');
    return 2;
  }

  const { env, results } = await mintRoleCredentials({ apiBase, databaseUrl });

  const ok = results.filter((r) => r.cookieHeader !== null && r.bearerToken !== null);
  const failed = results.filter((r) => r.cookieHeader === null || r.bearerToken === null);

  if (flags.env) {
    // Emitted from the SAME map globalSetup assigns, so the CLI path and the Playwright path cannot drift.
    for (const [name, value] of Object.entries(env)) {
      process.stdout.write(`export ${name}=${JSON.stringify(value)}\n`);
    }
  } else {
    process.stdout.write(
      `${JSON.stringify({ apiBase, cookieName: SESSION_COOKIE_NAME, results }, null, 2)}\n`
    );
  }

  process.stderr.write(
    `[e2e-auth-fixture] logins ok=${ok.length}/${results.length}` +
      (failed.length ? ` failed=${failed.map((f) => `${f.role}:${f.status}:${f.error ?? 'no-cookie'}`).join(',')}` : '') +
      '\n'
  );

  if (flags['require-all'] && ok.length !== results.length) return 1;
  return ok.length > 0 ? 0 : 1;
}

// Guarded so `e2e/fixtures/liveAuth.globalSetup.ts` can import `mintRoleCredentials` from this file without
// executing the CLI (and without process.exit() killing the Playwright runner).
if (process.argv[1] && process.argv[1].endsWith('e2e-live-auth-fixture.mts')) {
  main().then(
    (code) => process.exit(code),
    (error) => {
      process.stderr.write(`[e2e-auth-fixture] FATAL ${(error as Error)?.message ?? String(error)}\n`);
      process.exit(1);
    }
  );
}
